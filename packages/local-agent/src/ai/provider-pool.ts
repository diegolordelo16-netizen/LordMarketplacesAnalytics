import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import type {SecretStore} from '../security/secrets';
import type {GeminiTransport} from './gemini-client';
import {reliability,defaultScoring,scoringSchema,type Sample,benchmarkSchema,type Benchmark} from './reliability';
import {adaptiveOpsSchema,defaultAdaptiveOps,degradation,quotaProjection,chooseEconomical} from './adaptive-operations';
import {discoverModels,modelInfoSchema,type ModelInfo} from './model-catalog';

export const providerSchema=z.enum(['gemini','openrouter','mistral','huggingface','cloudflare']);
export const credentialInputSchema=z.object({
 provider:providerSchema,label:z.string().trim().min(1).max(80),
 apiKey:z.string().trim().min(12).max(2000).regex(/^[\x21-\x7e]+$/),
 model:z.string().trim().max(180).regex(/^[A-Za-z0-9@._:/-]*$/).default(''),
 quotaGroup:z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9_.:-]+$/).default('default'),
 cloudAccount:z.string().regex(/^[a-fA-F0-9]{32}$/).optional(),
 priority:z.number().int().min(1).max(1000000).default(100),
 text:z.boolean().default(false),vision:z.boolean().default(true),
 inputPrice:z.number().finite().min(0).max(1000),outputPrice:z.number().finite().min(0).max(1000),
 enabled:z.boolean().default(true),
 dailyTokens:z.number().int().min(0).max(100000000).default(100000000),
 dailyRequests:z.number().int().min(0).max(1000000).default(1000000),
 dailyUsd:z.number().finite().min(0).max(3).default(3),
}).strict().superRefine((i,ctx)=>{
 if(!i.text&&!i.vision)ctx.addIssue({code:'custom',message:'selecione texto ou visão'});
 if(i.provider!=='gemini'&&!i.model)ctx.addIssue({code:'custom',message:'modelo obrigatório'});
 if(i.provider==='gemini'&&i.model&&!/^gemini-[A-Za-z0-9.-]+$/.test(i.model))ctx.addIssue({code:'custom',message:'modelo Gemini inválido'});
 if(i.provider==='cloudflare'&&(!i.cloudAccount||!i.model.startsWith('@cf/')))ctx.addIssue({code:'custom',message:'conta e modelo Workers AI obrigatórios'});
 if(i.provider!=='cloudflare'&&i.cloudAccount)ctx.addIssue({code:'custom',message:'conta Cloudflare não aplicável'});
 if(i.provider==='openrouter'&&(i.inputPrice===0||i.outputPrice===0)&&!i.model.endsWith(':free'))ctx.addIssue({code:'custom',message:'modelo OpenRouter gratuito deve terminar em :free; para outros informe estimativas de preço'});
});
export type CredentialInput=z.infer<typeof credentialInputSchema>;
export type Credential=CredentialInput&{id:string};
export const routingPolicySchema=z.object({adaptive:z.boolean(),minimumSamples:z.number().int().min(3).max(100).default(5)}).strict();
const ROUTING='lord_control:ai_routing_policy';
const MONITOR='lord_control:ai_monitor_policy';
const SCORING='lord_control:ai_scoring_policy';
const ADAPTIVE_OPS='lord_control:ai_adaptive_ops';
export type BenchmarkSchedule={id:string;credential_id:string;credential_revision:string;model:string;task:Benchmark;interval_minutes:number;owner_id:string;enabled:number;next_at:string;last_at:string|null;last_status:string|null};
export const monitorPolicySchema=z.object({enabled:z.boolean(),intervalMinutes:z.number().int().min(5).max(1440),ownerId:z.string().min(1).max(256)}).strict();
const PREFIX='ai.provider.';
const QUOTA='lord_control:ai_quota:';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export class ProviderPool{
 constructor(private db:LocalDatabase,private secrets:SecretStore){}
 entries():Credential[]{
  return this.db.rows<{key:string}>('SELECT key FROM secrets WHERE substr(key,1,?)=? ORDER BY key',PREFIX.length,PREFIX).flatMap(({key})=>{
   const plain=this.secrets.get(key);if(!plain)return [];
   try{return [{...credentialInputSchema.parse(JSON.parse(plain)),id:key.slice(PREFIX.length)}];}catch{return [];}
  }).sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id));
 }
 add(input:unknown):string{
  const i=credentialInputSchema.parse(input);
  if(this.entries().some(x=>x.provider===i.provider&&x.apiKey===i.apiKey)||i.provider==='gemini'&&this.secrets.get('gemini.apiKey')===i.apiKey)throw Error('chave já cadastrada');
  const id=randomUUID();this.secrets.set(PREFIX+id,JSON.stringify(i));return id;
 }
 remove(id:string){if(!this.entries().some(x=>x.id===id))throw Error('credencial inexistente');this.secrets.delete(PREFIX+id);}
 toggle(id:string,enabled:boolean){const x=this.entries().find(e=>e.id===id);if(!x)throw Error('credencial inexistente');const {id:_,...i}=x;this.secrets.set(PREFIX+id,JSON.stringify({...i,enabled}));}
 update(id:string,patch:unknown){
  const old=this.entries().find(e=>e.id===id);if(!old)throw Error('credencial inexistente');
  if(!patch||typeof patch!=='object'||Array.isArray(patch)||'provider' in patch||'quotaGroup' in patch||'cloudAccount' in patch)throw Error('identidade do provedor/grupo é imutável; cadastre outra credencial se necessário');
  const {id:_,...prior}=old;const next=credentialInputSchema.parse({...prior,...patch});
  if(this.entries().some(x=>x.id!==id&&x.provider===next.provider&&x.apiKey===next.apiKey)||next.provider==='gemini'&&this.secrets.get('gemini.apiKey')===next.apiKey)throw Error('chave já cadastrada');
  this.secrets.set(PREFIX+id,JSON.stringify(next));
 }
 legacy():Credential[]{const apiKey=this.secrets.get('gemini.apiKey');return apiKey?[{id:'legacy',provider:'gemini',label:'Gemini principal',apiKey,model:'',quotaGroup:'default',priority:0,text:true,vision:true,inputPrice:0,outputPrice:0,enabled:true,dailyTokens:100000000,dailyRequests:1000000,dailyUsd:3}]:[];}
 all(){return [...this.legacy(),...this.entries()];}
 revision(x:Credential){return this.secrets.signAuditCheckpoint(JSON.stringify([x.provider,x.apiKey,x.model,x.text,x.vision]));}
 policy(){const row=this.db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',ROUTING);return row?routingPolicySchema.parse(JSON.parse(row.value_json)):{adaptive:false,minimumSamples:5};}
 setPolicy(input:unknown){const p=routingPolicySchema.parse(input);this.db.db.prepare('INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(ROUTING,JSON.stringify(p),new Date().toISOString());return p;}
 scoringPolicy(){const row=this.db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',SCORING);return row?scoringSchema.parse(JSON.parse(row.value_json)):defaultScoring;}
 setScoring(input:unknown){const p=scoringSchema.parse(input);this.db.db.prepare('INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(SCORING,JSON.stringify(p),new Date().toISOString());return p;}
 taskSample(x:Credential,task:string,modality:string,model:string):Sample{
  return this.db.row<Sample>("SELECT COUNT(*) samples,COALESCE(SUM(status='OK'),0) successes,COALESCE(SUM(quality='VALID'),0) valid,COALESCE(SUM(quality='INVALID'),0) invalid,AVG(CASE WHEN status='OK' THEN latency_ms END) latency,AVG(cost_usd) cost FROM ai_provider_attempts WHERE credential_id=? AND credential_revision=? AND task=? AND modality=? AND model=? AND status<>'PENDING' AND started_at>=?",x.id,this.revision(x),task,modality,model,new Date(Date.now()-30*86400000).toISOString())!;
 }
 reliabilityOverview(limit:number){
  const policy=this.scoringPolicy(),minimum=this.policy().minimumSamples;
  return this.all().flatMap(x=>this.db.rows<Sample&{task:string;modality:string;model:string}>("SELECT task,modality,model,COUNT(*) samples,COALESCE(SUM(status='OK'),0) successes,COALESCE(SUM(quality='VALID'),0) valid,COALESCE(SUM(quality='INVALID'),0) invalid,AVG(CASE WHEN status='OK' THEN latency_ms END) latency,AVG(cost_usd) cost FROM ai_provider_attempts WHERE credential_id=? AND credential_revision=? AND status<>'PENDING' AND started_at>=? GROUP BY task,modality,model ORDER BY samples DESC LIMIT ?",x.id,this.revision(x),new Date(Date.now()-30*86400000).toISOString(),limit).map(s=>({...s,credentialId:x.id,provider:x.provider,score:reliability(s,minimum,policy)}))).sort((a,b)=>b.samples-a.samples).slice(0,limit);
 }
 adaptiveOps(){const row=this.db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',ADAPTIVE_OPS);return row?adaptiveOpsSchema.parse(JSON.parse(row.value_json)):defaultAdaptiveOps;}
 setAdaptiveOps(input:unknown){const p=adaptiveOpsSchema.parse(input);this.db.db.prepare('INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(ADAPTIVE_OPS,JSON.stringify(p),new Date().toISOString());return p;}
 setBenchmarkSchedule(id:string,task:Benchmark,legacyModel:string|undefined,interval:number,ownerId:string){
  const entry=this.all().find(x=>x.id===id&&x.enabled&&(task==='vision'?x.vision:x.text));
  if(!entry||id!=='legacy'&&legacyModel)throw Error('credencial e modalidade incompatíveis');
  benchmarkSchema.parse(task);
  const model=entry.model||legacyModel||'gemini-2.5-flash-lite';
  const revision=this.revision(entry),next=new Date(Date.now()+interval*60000).toISOString();
  const old=this.db.row<{id:string}>('SELECT id FROM ai_benchmark_schedules WHERE credential_id=? AND credential_revision=? AND model=? AND task=?',id,revision,model,task);
  if(!old&&(this.db.row<{n:number}>('SELECT COUNT(*) n FROM ai_benchmark_schedules')?.n??0)>=200)throw Error('limite de 200 agendamentos');
  const scheduleId=old?.id??randomUUID();
  this.db.db.prepare('INSERT INTO ai_benchmark_schedules(id,credential_id,credential_revision,model,task,interval_minutes,owner_id,enabled,next_at) VALUES(?,?,?,?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET interval_minutes=excluded.interval_minutes,owner_id=excluded.owner_id,enabled=1,next_at=excluded.next_at').run(scheduleId,id,revision,model,task,interval,ownerId,next);
  return scheduleId;
 }
 benchmarkSchedules(){return this.db.rows('SELECT id,credential_id,model,task,interval_minutes,owner_id,enabled,next_at,last_at,last_status FROM ai_benchmark_schedules ORDER BY next_at,id LIMIT 200');}
 removeBenchmarkSchedule(id:string){return this.db.db.prepare('DELETE FROM ai_benchmark_schedules WHERE id=?').run(id).changes>0;}
 dueBenchmark(now=new Date().toISOString()){return this.db.row<BenchmarkSchedule>('SELECT * FROM ai_benchmark_schedules WHERE enabled=1 AND next_at<=? ORDER BY next_at,id LIMIT 1',now)??undefined;}
 claimBenchmark(s:BenchmarkSchedule,now=Date.now()){return this.db.db.prepare("UPDATE ai_benchmark_schedules SET next_at=?,last_at=?,last_status='STARTED' WHERE id=? AND enabled=1 AND next_at=?").run(new Date(now+s.interval_minutes*60000).toISOString(),new Date(now).toISOString(),s.id,s.next_at).changes===1;}
 finishBenchmark(id:string,status:string,disable=false){this.db.db.prepare('UPDATE ai_benchmark_schedules SET last_status=?,enabled=CASE WHEN ? THEN 0 ELSE enabled END WHERE id=?').run(status,disable?1:0,id);}
 taskPeriod(x:Credential,task:string,modality:string,model:string,from:number,to:number):Sample{
  return this.db.row<Sample>("SELECT COUNT(*) samples,COALESCE(SUM(status='OK'),0) successes,COALESCE(SUM(quality='VALID'),0) valid,COALESCE(SUM(quality='INVALID'),0) invalid,AVG(CASE WHEN status='OK' THEN latency_ms END) latency,AVG(cost_usd) cost FROM ai_provider_attempts WHERE credential_id=? AND credential_revision=? AND task=? AND modality=? AND model=? AND status<>'PENDING' AND started_at>=? AND started_at<?",x.id,this.revision(x),task,modality,model,new Date(from).toISOString(),new Date(to).toISOString())!;
 }
 degradationOverview(limit:number){
  const now=Date.now(),cut=now-7*86400000,p=this.adaptiveOps(),entries=this.all();
  return this.reliabilityOverview(limit).flatMap(r=>{const x=entries.find(e=>e.id===r.credentialId);if(!x)return [];return [{credentialId:r.credentialId,model:r.model,task:r.task,modality:r.modality,...degradation(this.taskPeriod(x,r.task,r.modality,r.model,cut,now+1),this.taskPeriod(x,r.task,r.modality,r.model,now-30*86400000,cut),p)}];});
 }
 rankings(limit:number){
  const entries=this.all(),r=this.reliabilityOverview(200).filter(s=>entries.some(e=>e.id===s.credentialId&&e.enabled));
  const sorted=r.sort((a,b)=>a.task.localeCompare(b.task)||a.modality.localeCompare(b.modality)||(b.score??-1)-(a.score??-1)||a.credentialId.localeCompare(b.credentialId));
  const counts=new Map<string,number>();
  return sorted.map(s=>{const key=s.task+'|'+s.modality,n=(counts.get(key)??0)+1;if(s.score!==null)counts.set(key,n);return {...s,rank:s.score===null?null:n};}).slice(0,limit);
 }
 quotaForecast(){
  return this.all().map(x=>{const u=this.usage(x.id),h=this.db.row<{requests:number;tokens:number;cost:number}>('SELECT COUNT(*) requests,COALESCE(SUM(tokens_in+tokens_out),0) tokens,COALESCE(SUM(cost_usd),0) cost FROM ai_provider_attempts WHERE credential_id=? AND started_at>=?',x.id,new Date(Date.now()-7*86400000).toISOString())!;
  return {credentialId:x.id,requests:quotaProjection(x.dailyRequests,u.requests,h.requests),tokens:quotaProjection(x.dailyTokens,u.tokensIn+u.tokensOut,h.tokens),usd:quotaProjection(x.dailyUsd,u.costUsd,h.cost)};});
 }
 optimize(entries:Credential[],task:string,modality:string,model:string){
  if(task==='system.key_test'||task.startsWith('benchmark.'))return entries;
  const p=this.adaptiveOps();return chooseEconomical(entries,x=>this.taskSample(x,task,modality,x.model||model),x=>x.priority,p);
 }
 recoveryFailure(x:Credential){
  if(!this.adaptiveOps().recovery)return;
  const recent=this.db.rows<{status:string}>("SELECT status FROM ai_provider_attempts WHERE credential_id=? AND credential_revision=? AND started_at>=? ORDER BY started_at DESC,rowid DESC LIMIT 8",x.id,this.revision(x),new Date(Date.now()-86400000).toISOString());
  let n=0;for(const r of recent){if(!['NETWORK','HTTP_ERROR','EMPTY_RESPONSE'].includes(r.status))break;n++;}
  if(n>=2)this.pause(x,false,Math.min(60*60000,60000*2**(n-1)));
 }
 monitorPolicy(){
  const r=this.db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',MONITOR);
  const p=monitorPolicySchema.safeParse(r?JSON.parse(r.value_json):null);
  return p.success?p.data:{enabled:false,intervalMinutes:60,ownerId:''};
 }
 setMonitorPolicy(input:unknown){const p=monitorPolicySchema.parse(input);this.db.db.prepare('INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(MONITOR,JSON.stringify(p),new Date().toISOString());return p;}
 dueCatalog(intervalMinutes:number){
  const now=Date.now();
  return this.all().filter(x=>x.enabled&&this.pausedUntil(x)<=now).map(x=>({x,c:this.catalog(x)})).filter(({c})=>!c.checkedAt||now-Date.parse(c.checkedAt)>=intervalMinutes*60000).sort((a,b)=>(a.c.checkedAt??'').localeCompare(b.c.checkedAt??'')||a.x.id.localeCompare(b.x.id))[0]?.x;
 }
 catalogHistory(limit:number){return this.db.rows('SELECT credential_id,provider,model,checked_at,status,latency_ms,model_count,free_count FROM ai_catalog_history ORDER BY id DESC LIMIT ?',limit);}
 monitorSummary(){return this.db.rows("SELECT credential_id,provider,model,COUNT(*) checks,SUM(status='OK') successes,AVG(latency_ms) latencyMs,MAX(checked_at) lastAt FROM ai_catalog_history WHERE checked_at>=? GROUP BY credential_id,provider,model ORDER BY checks DESC LIMIT 200",new Date(Date.now()-30*86400000).toISOString());}
 async refreshCatalog(id:string,fetcher:typeof fetch=fetch){
  const entry=this.all().find(x=>x.id===id&&x.enabled);if(!entry)throw Error('credencial ativa necessária');
  const revision=this.revision(entry),now=new Date().toISOString();
  const old=this.db.row<{credential_revision:string;checked_at:string}>('SELECT credential_revision,checked_at FROM ai_model_catalogs WHERE credential_id=?',id);
  if(old?.credential_revision===revision&&Date.now()-Date.parse(old.checked_at)<60000)throw Error('catálogo consultado recentemente');
  this.db.db.prepare("INSERT INTO ai_model_catalogs(credential_id,credential_revision,checked_at,status,models_json) VALUES(?,?,?,'PENDING','[]') ON CONFLICT(credential_id) DO UPDATE SET credential_revision=excluded.credential_revision,checked_at=excluded.checked_at,status='PENDING',models_json='[]',latency_ms=NULL").run(id,revision,now);
  const result=await discoverModels(entry,fetcher);
  const current=this.all().find(x=>x.id===id&&x.enabled);
  if(!current||this.revision(current)!==revision)throw Error('credencial alterada durante consulta');
  this.db.transaction(()=>{
   this.db.db.prepare('UPDATE ai_model_catalogs SET status=?,models_json=?,latency_ms=? WHERE credential_id=? AND credential_revision=? AND checked_at=?').run(result.status,JSON.stringify(result.models),result.latencyMs,id,revision,now);
   this.db.db.prepare('INSERT INTO ai_catalog_history(credential_id,credential_revision,provider,model,checked_at,status,latency_ms,model_count,free_count) VALUES(?,?,?,?,?,?,?,?,?)').run(id,revision,entry.provider,entry.model||'AUTO',now,result.status,result.latencyMs,result.models.length,result.models.filter(m=>m.priceClass==='FREE_MODEL').length);
   this.db.db.prepare('DELETE FROM ai_catalog_history WHERE checked_at<?').run(new Date(Date.now()-90*86400000).toISOString());
   this.db.db.exec('DELETE FROM ai_catalog_history WHERE id IN (SELECT id FROM ai_catalog_history ORDER BY id DESC LIMIT -1 OFFSET 20000)');
  });
  return this.catalog(current);
 }
 catalog(x:Credential){
  const row=this.db.row<{checked_at:string;status:string;models_json:string;latency_ms:number|null}>('SELECT checked_at,status,models_json,latency_ms FROM ai_model_catalogs WHERE credential_id=? AND credential_revision=?',x.id,this.revision(x));
  if(!row)return {checkedAt:null,status:'UNTESTED',stale:true,models:[] as ModelInfo[],latencyMs:null};
  const stale=Date.now()-Date.parse(row.checked_at)>86400000;
  return {checkedAt:row.checked_at,status:row.status,stale,models:row.status==='OK'?z.array(modelInfoSchema).max(500).parse(JSON.parse(row.models_json)):[],latencyMs:row.latency_ms};
 }
 useFreeModel(id:string,model:string){
  const x=this.entries().find(e=>e.id===id&&e.enabled);if(!x)throw Error('credencial adicional ativa necessária');
  const catalog=this.catalog(x),m=catalog.models.find(m=>m.id===model);
  if(catalog.stale||catalog.status!=='OK'||!m||m.priceClass!=='FREE_MODEL'||(x.vision&&m.vision!==true)||(x.text&&m.text!==true))throw Error('modelo gratuito compatível não confirmado pelo catálogo recente');
  this.update(id,{model,inputPrice:0,outputPrice:0});
 }
 recoverNetwork(x:Credential){
  const recent=this.db.rows<{status:string}>("SELECT status FROM ai_provider_attempts WHERE credential_id=? AND credential_revision=? AND started_at>=? ORDER BY started_at DESC,rowid DESC LIMIT 6",x.id,this.revision(x),new Date(Date.now()-86400000).toISOString());
  let n=0;for(const r of recent){if(r.status!=='NETWORK')break;n++;}
  if(n>=2)this.pause(x,false,Math.min(30*60000,60000*2**(n-2)));
 }
 private group(x:Credential){return x.provider+':'+(x.provider==='cloudflare'?x.cloudAccount:x.quotaGroup);}
 private cooldownKey(x:Credential,group:boolean){return QUOTA+hash(group?this.group(x):x.id);}
 private until(key:string){const r=this.db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',key);if(!r)return 0;const v=Number(JSON.parse(r.value_json));return Number.isFinite(v)?v:0;}
 pausedUntil(x:Credential){return Math.max(this.until(this.cooldownKey(x,true)),this.until(this.cooldownKey(x,false)));}
 pause(x:Credential,group:boolean,ms:number){const key=this.cooldownKey(x,group),until=Math.max(this.until(key),Date.now()+ms);this.db.db.prepare('INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(key,JSON.stringify(until),new Date().toISOString());}
 usage(id:string){return this.db.row<{requests:number;successes:number;tokensIn:number;tokensOut:number;costUsd:number;estimatedRequests:number;latencyMs:number|null;lastAt:string|null}>("SELECT COUNT(*) requests,COALESCE(SUM(status='OK'),0) successes,COALESCE(SUM(tokens_in),0) tokensIn,COALESCE(SUM(tokens_out),0) tokensOut,COALESCE(SUM(cost_usd),0) costUsd,COALESCE(SUM(estimated),0) estimatedRequests,AVG(latency_ms) latencyMs,MAX(started_at) lastAt FROM ai_provider_attempts WHERE credential_id=? AND started_at>=?",id,new Date(Date.now()-86400000).toISOString())!;}
 available(x:Credential,reservedTokens:number,cost:number){const u=this.usage(x.id);return u.requests+1<=x.dailyRequests&&u.tokensIn+u.tokensOut+reservedTokens<=x.dailyTokens&&u.costUsd+cost<=x.dailyUsd;}
 learn(x:Credential,task:string,modality:string,model:string){return this.db.row<{samples:number;successes:number;latency:number|null}>("SELECT COUNT(*) samples,COALESCE(SUM(status='OK'),0) successes,AVG(CASE WHEN status='OK' THEN latency_ms END) latency FROM ai_provider_attempts WHERE credential_id=? AND credential_revision=? AND task=? AND modality=? AND model=? AND status<>'PENDING' AND started_at>=?",x.id,this.revision(x),task,modality,model,new Date(Date.now()-30*86400000).toISOString())!;}
 rank(entries:Credential[],task:string,modality:string,model:string){
  const policy=this.policy();const weighted=this.scoringPolicy();if((!policy.adaptive&&!weighted.enabled)||task==='system.key_test'||task.startsWith('benchmark.'))return entries;
  if(weighted.enabled){const scores=new Map(entries.map(x=>[x.id,reliability(this.taskSample(x,task,modality,x.model||model),policy.minimumSamples,weighted)]));return [...entries].sort((a,b)=>a.priority-b.priority||((scores.get(b.id)??-1)-(scores.get(a.id)??-1))||a.id.localeCompare(b.id));}
  const scores=new Map(entries.map(x=>[x.id,this.learn(x,task,modality,x.model||model)]));
  // Preserve explicit priority; prefer sufficient task/modality/model evidence within each tier.
  return [...entries].sort((a,b)=>{const priority=a.priority-b.priority;if(priority)return priority;const l=scores.get(a.id)!,r=scores.get(b.id)!;const lKnown=l.samples>=policy.minimumSamples,rKnown=r.samples>=policy.minimumSamples;if(lKnown!==rKnown)return lKnown?-1:1;if(!lKnown)return a.id.localeCompare(b.id);return (r.successes/r.samples-l.successes/l.samples)||((l.latency??Infinity)-(r.latency??Infinity))||a.id.localeCompare(b.id);});
 }
 event(requestId:string,task:string,credentialId:string|null,reason:string){this.db.db.prepare('INSERT INTO ai_provider_routing_events(request_id,at,credential_id,task,reason) VALUES(?,?,?,?,?)').run(requestId,new Date().toISOString(),credentialId,task,reason);}
 history(limit:number){return this.db.rows('SELECT id,request_id,at,credential_id,task,reason FROM ai_provider_routing_events ORDER BY id DESC LIMIT ?',limit);}
 performance(limit:number){return this.db.rows("SELECT credential_id,provider,model,task,modality,COUNT(*) samples,SUM(status='OK') successes,AVG(CASE WHEN status='OK' THEN latency_ms END) latencyMs,SUM(quality='VALID') qualityValid,SUM(quality='INVALID') qualityInvalid FROM ai_provider_attempts WHERE status<>'PENDING' AND started_at>=? GROUP BY credential_id,provider,model,task,modality ORDER BY samples DESC LIMIT ?",new Date(Date.now()-30*86400000).toISOString(),limit);}
 publicList(){return this.entries().map(({apiKey,...x})=>({...x,hint:'••••'+apiKey.slice(-4),pausedUntil:this.pausedUntil({...x,apiKey})}));}
 overview(){return this.all().map(x=>{const {apiKey,...safe}=x,u=this.usage(x.id),pausedUntil=this.pausedUntil(x);const last=this.db.row<{status:string}>('SELECT status FROM ai_provider_attempts WHERE credential_id=? AND credential_revision=? ORDER BY started_at DESC,id DESC LIMIT 1',x.id,this.revision(x));return {...safe,hint:'••••'+apiKey.slice(-4),pausedUntil,usage:u,catalog:this.catalog(x),availability:!x.enabled?'DISABLED':pausedUntil>Date.now()?'COOLDOWN':!this.available(x,1,0)?'LOCAL_QUOTA':last?.status==='OK'?'LAST_OK':last?.status==='PENDING'?'UNCERTAIN':last?'LAST_ERROR':'UNTESTED'};});}
}
export function retryAfterDelay(raw:string|null,now=Date.now()):number|undefined{
 if(!raw?.trim())return undefined;
 const seconds=/^\d+$/.test(raw.trim())?Number(raw)*1000:Date.parse(raw)-now;
 return Number.isFinite(seconds)&&seconds>0?Math.min(seconds,30*86400000):undefined;
}
/** Fixed provider origins only; never forward credentials to user-supplied URLs or redirects. */
export async function chatProviderTransport(entry:Credential,req:Parameters<GeminiTransport>[0],fetcher:typeof fetch=fetch):ReturnType<GeminiTransport>{
 const endpoints={openrouter:'https://openrouter.ai/api/v1/chat/completions',mistral:'https://api.mistral.ai/v1/chat/completions',huggingface:'https://router.huggingface.co/v1/chat/completions',cloudflare:'https://api.cloudflare.com/client/v4/accounts/'+entry.cloudAccount+'/ai/v1/chat/completions'};
 if(entry.provider==='gemini')throw Error('transporte incorreto');
 const body=req.body as {systemInstruction:{parts:{text:string}[]};contents:{parts:({text:string}|{inlineData:{mimeType:string;data:string}})[]}[];generationConfig:{temperature:number;maxOutputTokens:number}};
 const user=body.contents[0]!.parts.map(p=>'text'in p?{type:'text',text:p.text}:{type:'image_url',image_url:{url:'data:image/png;base64,'+p.inlineData.data}});
 const response=await fetcher(endpoints[entry.provider],{method:'POST',redirect:'error',headers:{authorization:'Bearer '+entry.apiKey,'content-type':'application/json'},signal:req.signal,body:JSON.stringify({model:entry.model,messages:[{role:'system',content:body.systemInstruction.parts[0]!.text},{role:'user',content:user.length===1&&user[0]?.type==='text'?user[0].text:user}],max_tokens:body.generationConfig.maxOutputTokens,temperature:body.generationConfig.temperature,stream:false})});
 let parsed:{choices?:{message?:{content?:string};finish_reason?:string}[];usage?:{prompt_tokens?:number;completion_tokens?:number};error?:{code?:number}}|null=null;
 try{parsed=await response.json() as typeof parsed;}catch{}
 const p=parsed as {choices?:{message?:{content?:string};finish_reason?:string}[];usage?:{prompt_tokens?:number;completion_tokens?:number};error?:{code?:number}}|null;
 const code=p?.error?.code,status=response.ok&&typeof code==='number'&&code>=400&&code<=599?code:response.status;
 const retry=retryAfterDelay(response.headers.get('retry-after'));
 return {ok:response.ok&&!p?.error,status,retryAfterMs:retry,json:{candidates:[{content:{parts:[{text:typeof p?.choices?.[0]?.message?.content==='string'?p.choices[0].message.content:''}]},finishReason:p?.choices?.[0]?.finish_reason}],usageMetadata:{promptTokenCount:p?.usage?.prompt_tokens,candidatesTokenCount:p?.usage?.completion_tokens}}};
}
