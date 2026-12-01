/**
 * Cliente da API Gemini (camada multi-provedor com Gemini como provedor prioritário, §18).
 * Regras: orçamento por agente, registro de consumo, pausa quando a cota acaba,
 * e NUNCA simular resposta de IA quando a chamada falha (§29.1).
 */
import {randomUUID} from 'node:crypto';
import type { LocalDatabase } from '../db/database';
import type { SecretStore } from '../security/secrets';
import { effectiveAiLimits,readAiLimits } from '../control/ai-limits';
import {ProviderPool,chatProviderTransport,retryAfterDelay,type Credential} from './provider-pool';

export const GEMINI_MODELS = {
  fast: 'gemini-2.5-flash',
  balanced: 'gemini-2.5-pro',
  cheap: 'gemini-2.5-flash-lite',
} as const;
export type GeminiModel = (typeof GEMINI_MODELS)[keyof typeof GEMINI_MODELS];

export interface GeminiBudget {
  /** Máximo de tokens de entrada por chamada. */
  maxInputTokens: number;
  /** Máximo de tokens de saída por chamada. */
  maxOutputTokens: number;
  /** Custo máximo acumulado (USD) por dia, por conta. */
  dailyCostLimitUsd: number;
}

export const DEFAULT_BUDGET: GeminiBudget = {
  maxInputTokens: 60_000,
  maxOutputTokens: 4_096,
  dailyCostLimitUsd: 3,
};

/** Preços de referência (USD por 1M tokens). Podem ser sobrescritos em settings. */
export const PRICE_TABLE: Record<string, { input: number; output: number }> = {
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gemini-2.5-pro': { input: 1.25, output: 10 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4 },
};

export interface GeminiCallInput {
  agentKey: string;
  model: GeminiModel;
  systemPrompt: string;
  userContent: string;
  /** Internal, server-rendered 640x360 PNG only. */
  visionPng?: string;
  /** Internal selection for explicit credential tests only. */
  credentialId?:string;
  /** Internal deterministic evaluator; never supplied by IPC. */
  qualityCheck?:(text:string)=>'VALID'|'INVALID'|'NOT_EVALUATED';
  /** Internal account/policy-scoped cache only for closed visual diagnoses. */
  visionCacheScope?:string;
  accountId?: string;
  temperature?: number;
  budget?: Partial<GeminiBudget>;
  /** Injeção de transporte para testes. */
  transport?: GeminiTransport;
}

export type GeminiTransport = (req: {
  model: string;
  apiKey: string;
  body: unknown;
  signal?: AbortSignal;
}) => Promise<{ ok: boolean; status: number; json: unknown; retryAfterMs?:number }>;

export type GeminiCallResult =
  | {
      ok: true;
      text: string;
      tokensIn: number;
      tokensOut: number;
      costUsd: number;
      model: string;
      latencyMs: number;
      cached?:boolean;
      quality?:'VALID'|'INVALID'|'NOT_EVALUATED';
      credentialId?:string;
    }
  | {
      ok: false;
      errorCode: 'NO_KEY' | 'BUDGET_EXCEEDED' | 'QUOTA' | 'RATE_LIMIT' | 'HTTP_ERROR' | 'EMPTY_RESPONSE' | 'NETWORK';
      message: string;
      /** true quando a causa é limite/cota: o sistema deve pausar chamadas externas. */
      pauseExternal: boolean;
      /** Local per-credential limit, not a global policy rejection. */
      credentialLimit?:boolean;
    };

export const GEMINI_KEY_NAME = 'gemini.apiKey';

/** Transporte HTTP real (fetch nativo). Isolado para permitir testes determinísticos. */
export const httpTransport: GeminiTransport = async ({ model, apiKey, body, signal }) => {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    redirect:'error',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(60_000),
  });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, retryAfterMs:retryAfterDelay(res.headers.get('retry-after')) };
};

function estimateTokens(text: string): number {
  // Heurística conservadora: ~4 caracteres por token.
  return Math.ceil(text.length / 4);
}

export class GeminiClient {
  private busy=false;
  readonly providers:ProviderPool;
  constructor(
    private readonly db: LocalDatabase,
    private readonly secrets: SecretStore,
    private readonly transport: GeminiTransport = httpTransport,
    private readonly alternateTransport:typeof chatProviderTransport=chatProviderTransport,
  ) {this.providers=new ProviderPool(db,secrets);}

  assertIdle():void{if(this.busy)throw Error('chamada de IA em andamento');}
  setKey(key: string): void {
    if(this.busy)throw Error('chamada em andamento');
    if(this.providers.entries().some(e=>e.provider==='gemini'&&e.apiKey===key))throw Error('chave já cadastrada');
    this.secrets.set(GEMINI_KEY_NAME, key);
  }

  clearKey(): void {
    if(this.busy)throw Error('aguarde o término da chamada Gemini em andamento');
    this.secrets.delete(GEMINI_KEY_NAME);
  }

  hasKey(): boolean {
    return this.secrets.has(GEMINI_KEY_NAME)||this.providers.entries().some(e=>e.enabled);
  }

  keyHint(): string | null {
    return this.secrets.hint(GEMINI_KEY_NAME);
  }

  spentTodayUsd(accountId?: string): number {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const row = accountId
      ? (this.db.db
          .prepare('SELECT COALESCE(SUM(cost_usd),0) AS s FROM gemini_usage WHERE at >= ? AND account_id = ?')
          .get(since, accountId) as { s: number })
      : (this.db.db.prepare('SELECT COALESCE(SUM(cost_usd),0) AS s FROM gemini_usage WHERE at >= ?').get(since) as {
          s: number;
        });
    return row.s;
  }

  /** Chamada com orçamento, registro de consumo e tratamento honesto de falhas. */
  async call(input: GeminiCallInput): Promise<GeminiCallResult> {
    if(this.busy)return {ok:false,errorCode:'RATE_LIMIT',message:'Já existe chamada externa em andamento; aguarde sua conclusão.',pauseExternal:false};
    this.busy=true;
    try{
      const requestId=randomUUID(),modality=input.visionPng?'VISION':'TEXT';
      const task=input.agentKey;
      const policy=effectiveAiLimits(this.db,input.accountId);
      if(!policy.enabled)return {ok:false,errorCode:'BUDGET_EXCEEDED',message:'IA externa desativada pela política.',pauseExternal:true};
      if(task==='workspace.debate'&&policy.model)input={...input,model:policy.model};
      const entries=this.providers.all();
      const ranked=this.providers.rank(entries.filter(e=>e.enabled&&(!input.credentialId||input.credentialId===e.id)&&(input.visionPng?e.vision:e.text)),task,modality,input.model);
      const eligible=input.credentialId?ranked:this.providers.optimize(ranked,task,modality,input.model);
      if(eligible[0]?.id!==ranked[0]?.id)this.providers.event(requestId,task,eligible[0]?.id??null,'COST_OPTIMIZED_QUALIFIED');
      if(!eligible.length){this.providers.event(requestId,task,null,'NO_COMPATIBLE_CREDENTIAL');return {ok:false,errorCode:'NO_KEY',message:'Nenhuma credencial compatível configurada.',pauseExternal:true};}
      const deadline=Date.now()+(input.visionPng?20000:60000);
      let attempts=0,last:GeminiCallResult={ok:false,errorCode:'RATE_LIMIT',message:'Credenciais compatíveis em pausa de cota.',pauseExternal:true};
      for(const entry of eligible){
        const cached=this.readVisionCache(input,entry);if(cached){this.providers.event(requestId,task,entry.id,'CACHE_HIT');return cached;}
        if(this.providers.pausedUntil(entry)>Date.now()){this.providers.event(requestId,task,entry.id,'SKIP_COOLDOWN');continue;}
        if(attempts>=5||deadline-Date.now()<500){this.providers.event(requestId,task,null,'STOP_ATTEMPT_OR_TIME_LIMIT');break;}
        const result=await this.callOnce(input,entry,deadline,requestId,attempts+1);
        if(result.ok){this.providers.event(requestId,task,entry.id,'SUCCESS');return result;}
        last=result;
        if(result.credentialLimit){this.providers.event(requestId,task,entry.id,'SKIP_LOCAL_QUOTA');continue;}
        attempts++;
        // Only definitive quota/auth rejection permits failover. Never repeat an uncertain charge or bypass local limits.
        if(!result.pauseExternal||!['RATE_LIMIT','QUOTA','NO_KEY'].includes(result.errorCode)){this.providers.event(requestId,task,entry.id,'STOP_'+result.errorCode);return result;}
        this.providers.event(requestId,task,entry.id,'FALLBACK_'+result.errorCode);
      }
      this.providers.event(requestId,task,null,'EXHAUSTED');return last;
    }finally{this.busy=false;}
  }

  private visionCacheKey(input:GeminiCallInput,entry:Credential):string|null{
    if(input.agentKey!=='capture.vision'||!input.accountId||!input.visionPng||!input.visionCacheScope||input.credentialId||input.temperature!==0)return null;
    return this.secrets.signAuditCheckpoint(JSON.stringify(['vision-cache-v1',input.accountId,input.visionCacheScope,entry.id,this.providers.revision(entry),entry.model||input.model,input.systemPrompt,input.userContent,input.visionPng,input.budget??{}]));
  }
  private readVisionCache(input:GeminiCallInput,entry:Credential):GeminiCallResult|null{
    const key=this.visionCacheKey(input,entry);if(!key)return null;
    const row=this.db.row<{diagnosis:string;tokens_in:number;tokens_out:number;cost_usd:number;model:string}>('SELECT diagnosis,tokens_in,tokens_out,cost_usd,model FROM ai_vision_response_cache WHERE cache_key=? AND account_id=? AND credential_id=? AND credential_revision=? AND created_at>=?',key,input.accountId,entry.id,this.providers.revision(entry),new Date(Date.now()-86400000).toISOString());
    if(!row||!['TABLE_LAYOUT_CHANGED','LABELS_CHANGED','CHART_ONLY','EMPTY_OR_LOADING','UNSUPPORTED_LAYOUT'].includes(row.diagnosis))return null;
    this.recordMemorySavings(input.accountId!,'EXACT_VISION',entry.id,row.tokens_in+row.tokens_out,row.cost_usd);
    return {ok:true,text:row.diagnosis,tokensIn:0,tokensOut:0,costUsd:0,model:row.model,latencyMs:0,cached:true};
  }
  recordMemorySavings(accountId:string,kind:'EXACT_VISION'|'LAYOUT_MEMORY',credentialId:string|null=null,tokens:number|null=null,cost:number|null=null){
    this.db.db.prepare('INSERT INTO ai_cache_savings(id,at,account_id,credential_id,kind,tokens_avoided,estimated_usd) VALUES(?,?,?,?,?,?,?)').run(randomUUID(),new Date().toISOString(),accountId,credentialId,kind,tokens,cost);
  }
  savings(){
    return this.db.rows("SELECT kind,COUNT(*) hits,COALESCE(SUM(tokens_avoided),0) knownTokensAvoided,COALESCE(SUM(estimated_usd),0) estimatedUsdAvoided,COUNT(tokens_avoided) quantifiedHits FROM ai_cache_savings WHERE at>=? GROUP BY kind",new Date(Date.now()-30*86400000).toISOString());
  }
  private saveVisionCache(input:GeminiCallInput,entry:Credential,text:string,tokensIn:number,tokensOut:number,cost:number,model:string){
    const key=this.visionCacheKey(input,entry),accountId=input.accountId;if(!key||!accountId)return;
    this.db.transaction(()=>{
      this.db.db.prepare('DELETE FROM ai_vision_response_cache WHERE created_at<?').run(new Date(Date.now()-86400000).toISOString());
      this.db.db.prepare('INSERT OR REPLACE INTO ai_vision_response_cache(cache_key,account_id,credential_id,credential_revision,model,diagnosis,tokens_in,tokens_out,cost_usd,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(key,accountId,entry.id,this.providers.revision(entry),model,text.trim(),tokensIn,tokensOut,cost,new Date().toISOString());
      this.db.db.exec('DELETE FROM ai_vision_response_cache WHERE cache_key IN (SELECT cache_key FROM ai_vision_response_cache ORDER BY created_at DESC,cache_key LIMIT -1 OFFSET 1000)');
    });
  }
  private async callOnce(input:GeminiCallInput,entry:Credential,deadline:number,requestId:string,attempt:number):Promise<GeminiCallResult>{
    const started = Date.now();
    const configured=effectiveAiLimits(this.db,input.accountId);
    if(!configured.enabled)return {ok:false,errorCode:'BUDGET_EXCEEDED',message:'IA externa desativada pela política.',pauseExternal:true};
    const requested={...DEFAULT_BUDGET,...input.budget};
    const budget={maxInputTokens:Math.min(requested.maxInputTokens,configured.maxInputTokens),maxOutputTokens:Math.min(requested.maxOutputTokens,configured.maxOutputTokens,input.agentKey==='capture.vision'?64:4096),dailyCostLimitUsd:Math.min(requested.dailyCostLimitUsd,configured.dailyCostLimitUsd)};
    if(!Number.isSafeInteger(budget.maxInputTokens)||budget.maxInputTokens<1||!Number.isSafeInteger(budget.maxOutputTokens)||budget.maxOutputTokens<1)return {ok:false,errorCode:'BUDGET_EXCEEDED',message:'limites de tokens inválidos',pauseExternal:true};
    if(input.agentKey==='workspace.debate'&&configured.model)input={...input,model:configured.model};

    const apiKey=entry.apiKey;
    const model=entry.model||input.model;
    const estimatedIn = estimateTokens(input.systemPrompt + input.userContent) + (input.visionPng ? 2048 : 0);
    if (estimatedIn > budget.maxInputTokens) {
      return {
        ok: false,
        errorCode: 'BUDGET_EXCEEDED',
        message: `prompt estimado em ${estimatedIn} tokens excede o limite de ${budget.maxInputTokens}`,
        pauseExternal: false,
      };
    }

    const since=new Date(Date.now()-86400000).toISOString();
    const tokens=(accountId?:string)=>this.db.row<{n:number}>('SELECT COALESCE(SUM(tokens_in+tokens_out),0) n FROM gemini_usage WHERE at>=? AND (? IS NULL OR account_id=?)',since,accountId??null,accountId??null)?.n??0;
    const global=readAiLimits(this.db).limits;
    const reservedTokens=estimatedIn+budget.maxOutputTokens;
    if(tokens()+reservedTokens>global.dailyTokenLimit||(input.accountId&&tokens(input.accountId)+reservedTokens>configured.dailyTokenLimit))return {ok:false,errorCode:'BUDGET_EXCEEDED',message:'limite acumulado estimado de tokens atingido',pauseExternal:true};
    const price = entry.id==='legacy' ? (PRICE_TABLE[input.model] ?? PRICE_TABLE['gemini-2.5-flash']!) : {input:entry.inputPrice,output:entry.outputPrice};
    const estimatedCost =
      (estimatedIn / 1_000_000) * price.input + (budget.maxOutputTokens / 1_000_000) * price.output;
    if (!Number.isFinite(budget.dailyCostLimitUsd)||budget.dailyCostLimitUsd<=0||this.spentTodayUsd() + estimatedCost > Math.min(requested.dailyCostLimitUsd,global.dailyCostLimitUsd)||this.spentTodayUsd(input.accountId)+estimatedCost>budget.dailyCostLimitUsd) {
      return {
        ok: false,
        errorCode: 'BUDGET_EXCEEDED',
        message: `limite diário de US$ ${budget.dailyCostLimitUsd} atingido; chamadas externas pausadas`,
        pauseExternal: true,
      };
    }

    if(!this.providers.available(entry,reservedTokens,estimatedCost))return {ok:false,errorCode:'BUDGET_EXCEEDED',message:'Limite local da credencial atingido.',pauseExternal:true,credentialLimit:true};
    const body = {
      systemInstruction: { parts: [{ text: input.systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: input.userContent }, ...(input.visionPng ? [{ inlineData: { mimeType: 'image/png', data: input.visionPng } }] : [])] }],
      generationConfig: {
        temperature: input.temperature ?? 0.3,
        maxOutputTokens: budget.maxOutputTokens,
      },
    };

    // Reserve both global and credential budgets before dispatch. A crash leaves a visible
    // uncertain reservation; no credential can be retried merely to clear this reservation.
    const attemptId=randomUUID(),modality=input.visionPng?'VISION':'TEXT';
    const usageId=this.db.transaction(()=>{
      const row=this.db.db.prepare("INSERT INTO gemini_usage(account_id,at,agent_key,model,tokens_in,tokens_out,cost_usd,status,error) VALUES(?,?,?,?,?,?,?,'ERROR','IN_FLIGHT_COST_UNCERTAIN')")
      .run(input.accountId??null,new Date().toISOString(),input.agentKey,entry.provider==='gemini'?model:entry.provider+':'+model,estimatedIn,budget.maxOutputTokens,estimatedCost);
      this.db.db.prepare("INSERT INTO ai_provider_attempts(id,request_id,credential_id,credential_revision,provider,model,task,modality,account_id,attempt,started_at,status,tokens_in,tokens_out,cost_usd,estimated) VALUES(?,?,?,?,?,?,?,?,?,?,?,'PENDING',?,?,?,1)")
      .run(attemptId,requestId,entry.id,this.providers.revision(entry),entry.provider,model,input.agentKey,modality,input.accountId??null,attempt,new Date().toISOString(),estimatedIn,budget.maxOutputTokens,estimatedCost);
      this.providers.event(requestId,input.agentKey,entry.id,attempt===1?'ATTEMPT':'FALLBACK_ATTEMPT');
      return row.lastInsertRowid;
    });
    const record = (tokensIn:number,tokensOut:number,cost:number,status:string,error:string|undefined,attemptStatus:string,estimated:boolean,quality:'NOT_EVALUATED'|'VALID'|'INVALID'='NOT_EVALUATED') => this.db.transaction(()=>{
      this.db.db.prepare('UPDATE gemini_usage SET tokens_in=?,tokens_out=?,cost_usd=?,status=?,error=? WHERE rowid=?').run(tokensIn,tokensOut,cost,status,error??null,usageId);
      this.db.db.prepare('UPDATE ai_provider_attempts SET finished_at=?,status=?,tokens_in=?,tokens_out=?,cost_usd=?,estimated=?,latency_ms=?,quality=? WHERE id=?').run(new Date().toISOString(),attemptStatus,tokensIn,tokensOut,cost,estimated?1:0,Date.now()-started,quality,attemptId);
    });

    let res: Awaited<ReturnType<GeminiTransport>>;
    try {
      const req={model,apiKey,body,signal:AbortSignal.timeout(Math.max(1,deadline-Date.now()))};
      res=entry.provider==='gemini'?await (input.transport??this.transport)(req):await this.alternateTransport(entry,req);
    } catch {
      record(estimatedIn,budget.maxOutputTokens,estimatedCost,'ERROR','NETWORK_COST_UNCERTAIN','NETWORK',true);
      this.providers.recoverNetwork(entry);
      this.providers.recoveryFailure(entry);
      return {
        ok: false,
        errorCode: 'NETWORK',
        message: 'Falha de rede no provedor; orçamento estimado reservado, custo real não confirmado.',
        pauseExternal: false,
      };
    }


    if (!res.ok) {
      const status = res.status;
      if(status===429||status===402)this.providers.pause(entry,true,Math.max(15*60_000,res.retryAfterMs??0));
      if(status===401||status===403)this.providers.pause(entry,false,5*60_000);
      const errorCode: 'RATE_LIMIT' | 'NO_KEY' | 'HTTP_ERROR' | 'QUOTA' =
        status === 429 ? 'RATE_LIMIT' : status===402?'QUOTA':status === 403 || status === 401 ? 'NO_KEY' : 'HTTP_ERROR';
      const uncertain=status>=500||status===408;
      record(estimatedIn, uncertain?budget.maxOutputTokens:0, uncertain?estimatedCost:(estimatedIn / 1_000_000) * price.input, 'ERROR', `HTTP ${status}${uncertain?' COST_UNCERTAIN':''}`,errorCode,true);
      if(uncertain)this.providers.recoveryFailure(entry);
      return {
        ok: false,
        errorCode,
        message:status===429||status===402?'Cota ou limite do provedor atingido.':status===401||status===403?'Credencial inválida ou sem permissão.':`erro HTTP ${status} no provedor`,
        pauseExternal: status === 429 || status===402 || status === 403 || status === 401,
      };
    }

    const parsed = res.json as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    } | null;

    const parts=Array.isArray(parsed?.candidates?.[0]?.content?.parts)?parsed.candidates[0]!.content!.parts!:[];
    const text=parts.map(p=>typeof p?.text==='string'?p.text:'').join('');
    if (!text.trim()) {
      record(estimatedIn, budget.maxOutputTokens, estimatedCost, 'EMPTY','COST_UNCERTAIN','EMPTY_RESPONSE',true);
      this.providers.recoveryFailure(entry);
      return { ok: false, errorCode: 'EMPTY_RESPONSE', message: 'Provedor devolveu resposta vazia ou inválida', pauseExternal: false };
    }

    const validTokens=(v:unknown,fallback:number)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:fallback;
    const tokensIn = validTokens(parsed?.usageMetadata?.promptTokenCount,estimatedIn);
    const tokensOut = validTokens(parsed?.usageMetadata?.candidatesTokenCount,estimateTokens(text));
    const cost = (tokensIn / 1_000_000) * price.input + (tokensOut / 1_000_000) * price.output;
    const actual=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
    const quality=input.agentKey==='capture.vision'?(['TABLE_LAYOUT_CHANGED','LABELS_CHANGED','CHART_ONLY','EMPTY_OR_LOADING','UNSUPPORTED_LAYOUT'].includes(text.trim())?'VALID':'INVALID'):input.agentKey==='system.key_test'?(text.trim().toUpperCase()===(input.visionPng?'TABLE':'OK')?'VALID':'INVALID'):input.qualityCheck?input.qualityCheck(text):'NOT_EVALUATED';
    const estimated=!actual(parsed?.usageMetadata?.promptTokenCount)||!actual(parsed?.usageMetadata?.candidatesTokenCount);
    if(quality==='INVALID'&&!input.qualityCheck){record(tokensIn,tokensOut,cost,'ERROR','INVALID_RESPONSE','EMPTY_RESPONSE',estimated,quality);return {ok:false,errorCode:'EMPTY_RESPONSE',message:'Resposta reprovada na validação local.',pauseExternal:false};}
    record(tokensIn,tokensOut,cost,'OK',undefined,'OK',estimated,quality);
    if(quality==='VALID'&&input.agentKey==='capture.vision')this.saveVisionCache(input,entry,text,tokensIn,tokensOut,cost,entry.provider==='gemini'?model:entry.provider+':'+model);

    return {
      ok: true,
      text,
      tokensIn,
      tokensOut,
      costUsd: Math.round(cost * 1e6) / 1e6,
      model: entry.provider==='gemini'?model:entry.provider+':'+model,
      latencyMs: Date.now() - started,
      quality,credentialId:entry.id,
    };
  }

  /** Teste explícito de chave: devolve o resultado real, sem mascarar falha. */
  async testKey(credentialId:string='legacy',visionPng?:string): Promise<GeminiCallResult> {
    return this.call({
      agentKey: 'system.key_test',
      model: GEMINI_MODELS.cheap,
      systemPrompt: visionPng?'Identifique a figura da imagem e responda TABLE se houver uma tabela/retângulo.':'Responda apenas OK.',
      userContent: visionPng?'Qual figura está na imagem?':'ping',
      ...(credentialId?{credentialId}:{}),...(visionPng?{visionPng}:{}),
      budget: { maxOutputTokens: 8 },
    });
  }
}

/** Decisão de uso do Gemini vs. geração local (§13.2: redução progressiva de chamadas). */
export interface LearningCoverage {
  category: string;
  marketplace: string;
  patternValidations: number;
  patternSuccessRate: number;
  lastValidatedAt: string | null;
}

export function shouldCallGemini(params: {
  coverage: LearningCoverage | null;
  executionIndex: number;
  validationEveryN: number;
  hasDivergence: boolean;
  isNewCategory: boolean;
}): { call: boolean; reason: string } {
  if (params.isNewCategory) return { call: true, reason: 'categoria inédita: sem base local validada' };
  if (params.hasDivergence) return { call: true, reason: 'divergência detectada na validação local' };
  if (!params.coverage) return { call: true, reason: 'nenhum padrão local aprendido para este contexto' };
  if (params.coverage.patternValidations < 3) {
    return { call: true, reason: `apenas ${params.coverage.patternValidations} validações locais (mínimo 3)` };
  }
  if (params.coverage.patternSuccessRate < 0.9) {
    return { call: true, reason: `taxa de sucesso local ${(params.coverage.patternSuccessRate * 100).toFixed(0)}% abaixo de 90%` };
  }
  if (params.executionIndex % Math.max(1, params.validationEveryN) === 0) {
    return { call: true, reason: `auditoria amostral periódica (a cada ${params.validationEveryN} execuções)` };
  }
  return { call: false, reason: 'padrão local consolidado: geração sem consulta externa' };
}
