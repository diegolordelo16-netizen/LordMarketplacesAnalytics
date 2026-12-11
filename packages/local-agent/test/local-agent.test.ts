import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync, statSync, symlinkSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalDatabase } from '../src/db/database';
import { TaskScheduler } from '../src/scheduler/task-scheduler';
import { SecretStore, hashPassword, loadMachineSecret } from '../src/security/secrets';
import { GeminiClient } from '../src/ai/gemini-client';
import {chatProviderTransport,retryAfterDelay,type Credential} from '../src/ai/provider-pool';
import {parseModelCatalog,discoverModels} from '../src/ai/model-catalog';
import {renderVisionImage,validateVisionScreenshot} from '../src/ai/vision-image';
import * as localOcr from '../src/ai/local-ocr';
import * as localQwen from '../src/ai/local-qwen';
import vm from 'node:vm';
import { KnowledgeBase } from '../src/ai/knowledge-base';
import { AutoUpgradeEngine, applyUnifiedDiff, extractTargetPaths, validatePatchSyntax } from '../src/ai/auto-upgrade';
import { matchedSeoEvidence } from '../src/ai/agent-evidence';
import { runAgents, synthesize, type AgentContext } from '../src/ai/agents';
import { CaptureService } from '../src/capture/capture-service';
import { LocalService, redactPII } from '../src/service';
import { reserveScopedAction, scopeRecords, emptyScopeRule } from '../src/control/scoped-limits';
import { evaluateGuard, GUARD_CHECKS } from '../src/guard/automation-guard';
import { mercadoLivreAdapter, shopeeAdapter, amazonAdapter, adapterForUrl, unsupportedCapabilities } from '../src/adapters';

let dir: string;
let db: LocalDatabase;
let service: LocalService;
let token = '';

function build(fixtureAnswer = 'ok',dataDir?:string,parallelWorkerPath?:string): LocalService {
  const secrets = new SecretStore(db, join(dir, 'secrets'));
  const gemini = new GeminiClient(db, secrets, async () => ({
    ok: true,
    status: 200,
    json: { candidates: [{ content: { parts: [{ text: fixtureAnswer }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } },
  }));
  return new LocalService({
    ...(dataDir?{dataDir}:{}),
    ...(parallelWorkerPath?{parallelWorkerPath}:{}),
    db,
    secrets,
    tasks: new TaskScheduler(db),
    gemini,
    knowledge: new KnowledgeBase(db),
    autoUpgrade: new AutoUpgradeEngine(db, gemini, dir),
    capture: new CaptureService(db),
    version: '1.0.0-test',
  });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'mi-test-'));
  db = new LocalDatabase({ file: join(dir, 'test.db') });
  db.migrate();
  service = build();
  const boot = await call('auth.bootstrap', { email: 'admin@local.test', password: 'senha-forte-123', displayName: 'Admin' }, false);
  expect(boot.ok).toBe(true);
  const login = await call('auth.login', { email: 'admin@local.test', password: 'senha-forte-123' }, false);
  expect(login.ok).toBe(true);
  token = (login.result as { token: string }).token;
});

afterEach(() => {
  try {
    db.close();
  } catch {
    /* já fechado */
  }
  rmSync(dir, { recursive: true, force: true });
});

// Observed responses, not a claim of exhaustive business-rule coverage.
const verifiedPolicyBlocks=new Set<string>();
const ipcEvidence=new Map<string,{accepted:number;denied:number;rejected:number;codes:Record<string,number>}>();
const call = async (method: string, payload?: unknown, useToken = true) => {
  const result=await service.handle({ id:'r',protocolVersion:1,method,payload,token:useToken?token:undefined });
  const row=ipcEvidence.get(method)??{accepted:0,denied:0,rejected:0,codes:{}};
  const inner=result.result;
  if(result.ok&&!(inner&&typeof inner==='object'&&'ok' in inner&&inner.ok===false))row.accepted++;
  else {
    const code=result.error?.code??'HANDLER_REJECTED';
    if(code==='UNAUTHORIZED'||code==='FORBIDDEN')row.denied++;else row.rejected++;
    row.codes[code]=(row.codes[code]??0)+1;
  }
  ipcEvidence.set(method,row);return result;
};
afterAll(()=>{
  if(process.env.LORD_IPC_EVIDENCE!=='1')return;
  mkdirSync('ui-audit-artifacts',{recursive:true});
  writeFileSync('ui-audit-artifacts/ipc-observed.json',JSON.stringify(Object.fromEntries(ipcEvidence),null,2));
  writeFileSync('ui-audit-artifacts/ipc-policy-blocks.json',JSON.stringify([...verifiedPolicyBlocks],null,2));
});

function seedImportAccount(id: string): void {
  const at = '2026-11-25T12:00:00.000Z';
  db.db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id,'mercado_livre',`seller-${id}`,`Loja ${id}`,id,1,1,1,at,at);
}


describe('Control Center — limites de IA',()=>{
  it('herda restrições globais, bloqueia chamadas desativadas e aplica modelo e teto',async()=>{
    seedImportAccount('ai-policy-a');
    const base={enabled:true,maxInputTokens:60000,maxOutputTokens:4096,dailyCostLimitUsd:3,dailyTokenLimit:100000000,model:null};
    const g=await call('control.ai.set',{accountId:null,expectedRevision:null,limits:{...base,maxOutputTokens:32,dailyTokenLimit:1000,model:'gemini-2.5-flash-lite'},confirmed:true});
    expect(g.ok).toBe(true);
    expect((await call('control.ai.set',{accountId:'ai-policy-a',expectedRevision:null,limits:{...base,maxOutputTokens:64},confirmed:true})).ok).toBe(true);
    expect((await call('control.ai.get',{accountId:'ai-policy-a'})).result).toMatchObject({effective:{maxOutputTokens:32,dailyTokenLimit:1000,model:'gemini-2.5-flash-lite'}});
    const secrets=new SecretStore(db,join(dir,'ai-policy-secrets'));
    let requests=0,model='',body:unknown;
    const client=new GeminiClient(db,secrets,async req=>{requests++;model=req.model;body=req.body;return {ok:true,status:200,json:{candidates:[{content:{parts:[{text:'ok'}]}}],usageMetadata:{promptTokenCount:5,candidatesTokenCount:2}}};});
    client.setKey('AIzaSyTesteChaveComTamanhoSuficiente123');
    const input={agentKey:'workspace.debate',model:'gemini-2.5-flash' as const,systemPrompt:'Teste',userContent:'Olá',accountId:'ai-policy-a'};
    expect(await client.call(input)).toMatchObject({ok:true});
    expect(model).toBe('gemini-2.5-flash-lite');expect(body).toMatchObject({generationConfig:{maxOutputTokens:32}});
    const next=await call('control.ai.set',{accountId:null,expectedRevision:(g.result as {revision:string}).revision,limits:{...base,enabled:false},confirmed:true});
    expect(next.ok).toBe(true);
    expect(await client.call(input)).toMatchObject({ok:false,errorCode:'BUDGET_EXCEEDED'});
    expect(requests).toBe(1);
  });
});

describe('Lord Health — monitoramento contínuo',()=>{
  const policy={enabled:true,intervalMinutes:60,retainRuns:10,verifyDatabase:true,verifyAudit:true};
  it('é opt-in, verifica autoria e respeita a frequência e a revisão',async()=>{
    expect(service.processMonitor()).toMatchObject({ran:false,reason:'DISABLED'});
    expect((await call('control.monitor.get')).result).toMatchObject({policy:{enabled:false},last:null});
    const saved=await call('control.monitor.set',{expectedRevision:null,policy,confirmed:true});
    expect(saved.ok).toBe(true);
    expect((await call('control.monitor.set',{expectedRevision:null,policy,confirmed:true})).ok).toBe(false);
    expect(service.processMonitor()).toMatchObject({ran:true,report:{source:'SCHEDULED',technicalExecutor:'local_monitor',audit:{status:'BASELINE_CREATED'}}});
    expect(service.processMonitor()).toMatchObject({ran:false,reason:'NOT_DUE'});
    const rows=(await call('control.monitor.history',{})).result as Array<{initiator_user_id:string;source:string}>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.initiator_user_id).toBeTruthy();
    expect(rows[0]?.source).toBe('SCHEDULED');
    expect(db.row("SELECT actor_user_id FROM audit_log WHERE action='CONTROL_MONITOR_RUN'")).toMatchObject({actor_user_id:null});
    db.db.prepare('UPDATE users SET is_active=0 WHERE id=?').run(rows[0]!.initiator_user_id);
    expect(service.processMonitor()).toMatchObject({ran:false,reason:'OWNER_REVOKED'});
  });
  it('preserva selo anterior após adulteração e registra diagnóstico crítico',async()=>{
    expect((await call('control.monitor.set',{expectedRevision:null,policy,confirmed:true})).ok).toBe(true);
    expect((await call('control.monitor.run',{confirmed:true})).result).toMatchObject({ran:true,report:{audit:{status:'BASELINE_CREATED'}}});
    expect((await call('control.monitor.run',{confirmed:true})).result).toMatchObject({ran:true,report:{audit:{status:'OK'}}});
    const anchor=db.row<{value_json:string}>("SELECT value_json FROM settings WHERE key='lord_control:audit_monitor_anchor'")!.value_json;
    const seal=JSON.parse(anchor);
    db.db.prepare("UPDATE audit_log SET reason='alterado' WHERE id=?").run(seal.throughId);
    expect((await call('control.monitor.run',{confirmed:true})).result).toMatchObject({status:'CRITICAL',report:{audit:{status:'CRITICAL',detail:'PREFIX_CHANGED'}}});
    expect(db.row("SELECT value_json FROM settings WHERE key='lord_control:audit_monitor_anchor'")).toMatchObject({value_json:anchor});
    db.db.prepare("DELETE FROM settings WHERE key='lord_control:audit_monitor_anchor'").run();
    expect((await call('control.monitor.run',{confirmed:true})).result).toMatchObject({status:'CRITICAL',report:{audit:{status:'CRITICAL'}}});
  });
  it('limita o histórico sem apagar a auditoria dos comandos',async()=>{
    expect((await call('control.monitor.set',{expectedRevision:null,policy:{...policy,verifyDatabase:false,verifyAudit:false},confirmed:true})).ok).toBe(true);
    for(let i=0;i<12;i++)expect((await call('control.monitor.run',{confirmed:true})).ok).toBe(true);
    expect(db.row("SELECT COUNT(*) n FROM control_monitor_runs")).toMatchObject({n:10});
    expect(db.row("SELECT COUNT(*) n FROM audit_log WHERE action='CONTROL_MONITOR_RUN'")).toMatchObject({n:12});
    const page=(await call('control.monitor.history',{limit:2})).result as Array<{id:number}>;
    expect(page).toHaveLength(2);
    expect((await call('control.monitor.history',{limit:2,beforeId:page[1]!.id})).result).toHaveLength(2);
  });
});

describe('Growth E26 — previsão SKU',()=>{
 it('exige todas as semanas dos anúncios vinculados, deduplica revisões e audita a política',async()=>{
  const accountId='sku-forecast-a',other='sku-forecast-b',end='2025-03-01',at='2025-01-01T00:00:00.000Z';
  seedImportAccount(accountId);seedImportAccount(other);
  const sku=(await call('catalog.sku.upsert',{accountId,sku:'SKU-PREV'})).result as {id:string};
  const otherSku=(await call('catalog.sku.upsert',{accountId:other,sku:'OUTRO-SKU'})).result as {id:string};
  const insert=db.db.prepare('INSERT INTO listings(id,account_id,sku_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
  const snap=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
  const day=86400000,t=Date.parse(end+'T00:00:00Z');
  const weeks=Array.from({length:8},(_,i)=>({from:new Date(t-(8-i)*7*day).toISOString().slice(0,10),to:new Date(t-(7-i)*7*day-day).toISOString().slice(0,10)}));
  for(const id of ['sku-prev-a','sku-prev-b']){
   insert.run(id,accountId,sku.id,'mercado_livre',id,'Anúncio '+id,'ACTIVE',at,at);
   for(const [i,w] of weeks.entries()){
    snap.run(id+'-'+i,id,accountId,new Date(Date.parse('2025-03-02T12:00:00.000Z')+i*1000).toISOString(),at,JSON.stringify({units:10}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date='+w.from+'|end_date='+w.to+'|status=all'}));
   }
  }
  const w=weeks[0]!;
  snap.run('sku-revision-old','sku-prev-a',accountId,'2025-03-01T12:00:00.000Z',at,JSON.stringify({units:999}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date='+w.from+'|end_date='+w.to+'|status=all'}));
  expect((await call('growth.skuForecast.report',{accountId,end})).result).toMatchObject({status:'DISABLED',rows:[]});
  const policy={enabled:true,trainingWeeks:4,backtestWeeks:4,horizonWeeks:2,minTrainingUnits:10,maxWapePct:30,requireBeatBaseline:true,maxSkus:100};
  const saved=await call('growth.skuForecast.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
  const report=await call('growth.skuForecast.report',{accountId,end});expect(report.ok).toBe(true);
  expect(report.result).toMatchObject({totalSkus:1,rows:[{skuId:sku.id,completeWeeks:8,listingCount:2,status:'FORECAST_AVAILABLE',expectedWeeklyUnits:20,wapePct:0,horizon:[{expectedUnits:20},{expectedUnits:20}]}]});
  const detail={accountId,end,skuId:sku.id,expectedRevision:(saved.result as {revision:string}).revision};
  expect((await call('growth.skuForecast.detail',{...detail,evidenceWeek:{from:w.from,offset:1,limit:1}})).result).toMatchObject({row:{observations:expect.arrayContaining([expect.objectContaining({from:w.from,units:20,evidenceTotal:2,evidence:[{listingId:'sku-prev-b',observation:{id:'sku-prev-b-0',units:10,capturedAt:'2025-03-02T12:00:00.000Z',signature:JSON.stringify([['status','all']])}}]})]),backtest:expect.arrayContaining([expect.objectContaining({actual:20,prediction:20})])}});
  expect((await call('growth.skuForecast.detail',{...detail,skuId:otherSku.id})).ok).toBe(false);
  expect((await call('growth.skuForecast.report',{accountId:other,end,skuId:sku.id})).ok).toBe(false);
  expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_SKU_FORECAST_POLICY'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
  db.db.prepare('DELETE FROM listing_snapshots WHERE id=?').run('sku-prev-b-3');
  expect((await call('growth.skuForecast.report',{accountId,end})).result).toMatchObject({rows:[{completeWeeks:7,status:'INSUFFICIENT_EVIDENCE',expectedWeeklyUnits:null,horizon:[]}]});
  expect((await call('growth.skuForecast.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(false);
  expect((await call('growth.skuForecast.set',{accountId,expectedRevision:detail.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
  expect((await call('growth.skuForecast.detail',detail)).ok).toBe(false);
 });
});
describe('Growth E25 — matriz de portfólio',()=>{
  it('classifica produto agregado com conciliação, bloqueia falta de cobertura e isola a conta',async()=>{
    const accountId='portfolio-a',other='portfolio-b',end='2025-01-15',at='2025-01-01T00:00:00.000Z';
    seedImportAccount(accountId);seedImportAccount(other);
    const product=(await call('catalog.product.upsert',{accountId,name:'Produto matriz'})).result as {id:string};
    const sku=(await call('catalog.sku.upsert',{accountId,productId:product.id,sku:'SKU-MATRIZ'})).result as {id:string};
    const listing=db.db.prepare('INSERT INTO listings(id,account_id,sku_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
    const snapshots=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
    for(const id of ['portfolio-l1','portfolio-l2']){
      listing.run(id,accountId,sku.id,'mercado_livre',id,'Anúncio '+id,'ACTIVE',at,at);
      snapshots.run(id+'-prev',id,accountId,'2025-01-08T12:00:00.000Z',at,JSON.stringify({gmv:800,orders:10}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-01|end_date=2025-01-07|status=all'}));
      snapshots.run(id+'-now',id,accountId,'2025-01-15T12:00:00.000Z',at,JSON.stringify({gmv:1000,netRevenue:900,orders:15}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-08|end_date=2025-01-14|status=all'}));
      expect((await call('finance.realized.upsert',{accountId,listingId:id,periodStart:'2025-01-08T00:00:00.000Z',periodEnd:'2025-01-14T23:59:59.999Z',netRevenueCents:90000,productCostCents:60000,packagingCents:0,shippingCents:0,marketplaceFeesCents:0,taxesCents:0,adSpendCents:0,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{reference:'Relatório fixture'}})).ok).toBe(true);
    }
    expect((await call('growth.portfolio.report',{accountId,end})).result).toMatchObject({status:'DISABLED',rows:[]});
    const policy={enabled:true,days:7,groupBy:'product',minOrders:10,minGrowthPct:10,minMarginPct:15,maxGroups:100};
    const saved=await call('growth.portfolio.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
    expect((await call('growth.portfolio.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(false);
    const report=await call('growth.portfolio.report',{accountId,end});
    expect(report.ok).toBe(true);
    expect(report.result).toMatchObject({status:'AVAILABLE',totalGroups:1,coverageVerified:false,rows:[{id:'product:'+product.id,classification:'GROWTH_AND_MARGIN',listingCount:2,observedListings:2,reconciledListings:2,previousOrders:20,currentOrders:30,growthPct:50,profitCents:60000}]});
    const detail={accountId,end,groupId:'product:'+product.id,expectedRevision:(saved.result as {revision:string}).revision,offset:1,limit:1};
    expect((await call('growth.portfolio.evidence',detail)).result).toMatchObject({total:2,offset:1,evidence:[{listingId:'portfolio-l2',financeSource:'F_USER_INPUT'}]});
    expect((await call('growth.portfolio.evidence',{...detail,accountId:other})).ok).toBe(false);
    expect((await call('growth.portfolio.report',{accountId:other,end})).result).toMatchObject({status:'DISABLED',rows:[]});
    expect((await call('growth.portfolio.report',{accountId,end},false)).ok).toBe(false);
    expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_PORTFOLIO_POLICY'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
    db.db.prepare('DELETE FROM realized_profit_snapshots WHERE account_id=? AND listing_id=?').run(accountId,'portfolio-l2');
    expect((await call('growth.portfolio.report',{accountId,end})).result).toMatchObject({rows:[{classification:'INSUFFICIENT_EVIDENCE',profitCents:null,reconciledListings:1}]});
    db.db.prepare('DELETE FROM listing_snapshots WHERE id=?').run('portfolio-l2-prev');
    expect((await call('growth.portfolio.report',{accountId,end})).result).toMatchObject({rows:[{classification:'INSUFFICIENT_EVIDENCE',growthPct:null,observedListings:1}]});
    expect((await call('growth.portfolio.set',{accountId,expectedRevision:(saved.result as {revision:string}).revision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
    expect((await call('growth.portfolio.report',{accountId,end})).result).toMatchObject({status:'DISABLED',rows:[]});
  });
});
describe('Growth E15 — conteúdo e intenção',()=>{
  it('usa evidência pública de capa e termos da mesma conta, preservando opt-in',async()=>{
    const accountId='content-growth-a',other='content-growth-b',end='2025-01-15';
    seedImportAccount(accountId);seedImportAccount(other);
    const own=(await call('competitor.ownProduct.upsert',{accountId,marketplace:'mercado_livre',title:'Capacete teste',url:'https://produto.mercadolivre.com.br/MLB-1234567'})).result as {id:string};
    const record=await call('competitor.content.record',{accountId,ownProductId:own.id,side:'OWN',sourceClass:'A_PRIMARY_UI',sourceUrl:'https://produto.mercadolivre.com.br/MLB-1234567',images:[{url:'https://http2.mlstatic.com/image.jpg',role:'COVER',width:400,height:800,meanLuma:80,contrast:10}]});
    expect(record.ok).toBe(true);
    db.db.prepare('UPDATE competitor_content_observations SET captured_at=? WHERE account_id=?').run('2025-01-10T12:00:00.000Z',accountId);
    db.db.prepare('INSERT INTO search_snapshots(id,marketplace,account_id,term,captured_at,results_count) VALUES(?,?,?,?,?,?)').run('serp-content','mercado_livre',accountId,'comprar capacete','2025-01-10T12:00:00.000Z',10);
    expect((await call('growth.content.report',{accountId,end})).result).toMatchObject({status:'DISABLED',covers:[]});
    const config=(await call('growth.content.get',{accountId})).result as {policy:Record<string,unknown>};
    const saved=await call('growth.content.set',{accountId,expectedRevision:null,policy:{...config.policy,enabled:true,days:7,features:['coverAudit','intent']},confirmed:true});expect(saved.ok).toBe(true);
    expect((await call('growth.content.report',{accountId,end})).result).toMatchObject({status:'AVAILABLE',covers:[{ownProductId:own.id,width:400,height:800,status:'REVIEW_MEASURED_PROPERTIES'}],intents:[{term:'comprar capacete',classification:'PURCHASE',hypothesis:true}]});
    expect((await call('growth.content.report',{accountId:other,end})).result).toMatchObject({status:'DISABLED',covers:[],intents:[]});
  });
});
describe('Growth E14 — inteligência Ads',()=>{
  const accountId='ads-growth-a',other='ads-growth-b',end='2025-01-15';
  const policy={enabled:true,features:['budget','saturation','hours','dependency','scale'],days:7,maxItems:100,minSpendCents:1000,minClicks:20,minImpressions:1000,targetRoas:3,ctrDeclinePct:20,cpcIncreasePct:20,dependencyPct:60,minCoverageDays:14,maxStockAgeDays:7,maxTestIncreasePct:10,maxTestDailyIncreaseCents:2000,minHourlyOrders:5};
  it('analisa campanhas com janelas comparáveis, isola a conta e registra horários declarados',async()=>{
    seedImportAccount(accountId);seedImportAccount(other);
    const capture=async(from:string,to:string,at:string,metrics:Record<string,number>)=>call('capture.ingest',{marketplace:'mercado_livre',accountId,sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],evidence:{filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status=all'},pageKind:'seller_ads',url:'https://vendedores.mercadolivre.com.br/publicidade',details:[{kind:'AD_CAMPAIGN',externalId:'C1',metrics,evidence:{adSpend:'Investimento',adAttributedRevenue:'Receita atribuída',adClicks:'Cliques',paidImpressions:'Impressões pagas'}}]});
    expect((await capture('2025-01-01','2025-01-07','2025-01-08T12:00:00.000Z',{adSpend:100,adAttributedRevenue:400,adClicks:100,paidImpressions:1000})).ok).toBe(true);
    expect((await capture('2025-01-08','2025-01-14','2025-01-15T12:00:00.000Z',{adSpend:150,adAttributedRevenue:450,adClicks:80,paidImpressions:2000})).ok).toBe(true);
    expect((await call('growth.ads.report',{accountId,end})).result).toMatchObject({status:'DISABLED',campaigns:[]});
    const saved=await call('growth.ads.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
    const report=await call('growth.ads.report',{accountId,end});expect(report.ok).toBe(true);
    expect(report.result).toMatchObject({campaigns:[{comparable:true,roas:3,budgetStatus:'PROFIT_NOT_RECONCILED',saturationStatus:'SATURATION_SIGNAL'}]});
    const record={accountId,campaignRef:'C1',periodStart:'2025-01-08',periodEnd:end,reference:'Relatório horário UTC',buckets:[{hourUtc:10,spendCents:1000,attributedRevenueCents:5000,netAttributedRevenueCents:4500,otherCostsCents:2000,orders:8}],confirmed:true,confirmedCosts:true};
    expect((await call('growth.ads.hourlyRecord',{...record,accountId:other})).ok).toBe(false);
    expect((await call('growth.ads.hourlyRecord',{...record,buckets:[...record.buckets,...record.buckets]})).ok).toBe(false);
    const hourly=await call('growth.ads.hourlyRecord',record);expect(hourly.ok).toBe(true);
    expect((await call('growth.ads.hourlyRecord',record)).ok).toBe(false);
    expect((await call('growth.ads.report',{accountId,end})).result).toMatchObject({hourly:[{sourceClass:'F_USER_INPUT',buckets:[{hourUtc:10,profitCents:1500,status:'POSITIVE_REPORTED_PROFIT'}]}]});
    expect((await call('growth.ads.hourlyRevoke',{accountId,id:(hourly.result as {id:string}).id,reason:'Relatório corrigido',confirmed:true})).ok).toBe(true);
    expect((await call('growth.ads.report',{accountId,end})).result).toMatchObject({hourly:[]});
  });
});
describe('Growth E13 — preço observado',()=>{
  const accountId='pricing-a',other='pricing-b',listingId='pricing-listing',end='2025-01-15';
  const policy={enabled:true,features:['elasticity','competitivePrice','priceWar','discountWaste'],days:7,maxListings:100,minUnits:10,minVisits:100,minUnitPriceChangePct:5,maxCompetitorAgeDays:7,minRivals:2,rivalDropPct:5,minPriceGapPct:5};
  it('compara frete conhecido e detecta quedas paralelas de concorrentes aprovados',async()=>{
    seedImportAccount(accountId);
    const own=(await call('competitor.ownProduct.upsert',{accountId,marketplace:'mercado_livre',title:'Capacete teste',priceCents:10000,shippingCents:1000})).result as {id:string};
    const r=await call('competitor.search',{ownProductId:own.id,marketplaces:['mercado_livre'],sourceClass:'A_PRIMARY_UI',discoveryMethod:'BUSCA_ASSISTIDA',candidates:[
      {marketplace:'mercado_livre',externalId:'MLB1234567',title:'Capacete teste A',url:'https://produto.mercadolivre.com.br/MLB-1234567',priceCents:13000},
      {marketplace:'mercado_livre',externalId:'MLB1234568',title:'Capacete teste B',url:'https://produto.mercadolivre.com.br/MLB-1234568',priceCents:13000}
    ]});
    expect(r.ok).toBe(true);
    const relations=db.rows<{id:string}>('SELECT id FROM competitor_relations WHERE own_product_id=? ORDER BY id',own.id);
    expect(relations).toHaveLength(2);
    db.db.prepare('UPDATE own_products SET price_cents=10000,shipping_cents=1000,updated_at=? WHERE id=?').run('2025-01-14T12:00:00.000Z',own.id);
    for(const row of relations){
      expect((await call('competitor.approve',{relationId:row.id})).ok).toBe(true);
      expect((await call('competitor.monitoring.record',{relationId:row.id,capturedAt:'2025-01-05T12:00:00.000Z',priceCents:13000})).ok).toBe(true);
      expect((await call('competitor.monitoring.record',{relationId:row.id,capturedAt:'2025-01-12T12:00:00.000Z',priceCents:12000})).ok).toBe(true);
    }
    db.db.prepare('UPDATE competitor_monitoring_points SET shipping_cents=1000 WHERE relation_id=? AND captured_at=?').run(relations[0]!.id,'2025-01-12T12:00:00.000Z');
    expect((await call('growth.pricing.set',{accountId,expectedRevision:null,policy:{...policy,features:['competitivePrice','priceWar']},confirmed:true})).ok).toBe(true);
    const report=await call('growth.pricing.report',{accountId,end});
    expect(report.ok).toBe(true);
    expect(report.result).toMatchObject({comparisons:expect.arrayContaining([expect.objectContaining({status:'LOWER_DECLARED_TOTAL',ownTotalCents:11000,rivalTotalCents:13000}),expect.objectContaining({status:'INSUFFICIENT_EVIDENCE',rivalTotalCents:null})]),parallelDeclines:[{eligible:2,status:'PARALLEL_PRICE_DECLINES',declines:expect.arrayContaining([expect.objectContaining({dropPct:expect.any(Number)})])}]});
  });
  it('usa janelas capturadas e independentes do Growth anterior e exige evidência de promoção',async()=>{
    seedImportAccount(accountId);seedImportAccount(other);
    const at='2025-01-01T00:00:00.000Z';
    db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Produto','ACTIVE',at,at);
    const insert=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
    const evidence=(from:string,to:string,status='all')=>JSON.stringify({filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status='+status});
    insert.run('price-prev',listingId,accountId,'2025-01-08T01:00:00.000Z',at,JSON.stringify({gmv:1000,netRevenue:900,units:10,visits:200}),'A_PRIMARY_UI',evidence('2025-01-01','2025-01-07'));
    insert.run('price-now',listingId,accountId,'2025-01-15T01:00:00.000Z',at,JSON.stringify({gmv:1080,netRevenue:950,units:12,visits:220}),'A_PRIMARY_UI',evidence('2025-01-08','2025-01-14'));
    expect((await call('growth.pricing.report',{accountId,end})).result).toMatchObject({status:'DISABLED',listings:[]});
    const saved=await call('growth.pricing.set',{accountId,expectedRevision:null,policy,confirmed:true});
    expect(saved.ok).toBe(true);
    const out=await call('growth.pricing.report',{accountId,end});
    expect(out.ok).toBe(true);
    expect(out.result).toMatchObject({status:'AVAILABLE',listings:[{id:listingId,pricingStudy:{classification:'OBSERVED_UNIT_GMV_ASSOCIATION',currentUnitGmvCents:9000,previousUnitGmvCents:10000,unitGmvChangePct:-10,unitsChangePct:20,discountStatus:'DISCOUNT_NOT_CONFIRMED',causalProof:false}}]});
    const req={accountId,listingId,periodStart:'2025-01-08',periodEnd:'2025-01-14',reference:'Promoção declarada em relatório',confirmed:true};
    expect((await call('growth.pricing.discountRecord',{...req,accountId:other})).ok).toBe(false);
    const discount=await call('growth.pricing.discountRecord',req);expect(discount.ok).toBe(true);
    expect((await call('growth.pricing.discountRecord',req)).ok).toBe(false);
    expect((await call('growth.pricing.report',{accountId,end})).result).toMatchObject({listings:[{pricingStudy:{discountStatus:'PROFIT_NOT_RECONCILED'}}]});
    const id=(discount.result as {id:string}).id;
    expect((await call('growth.pricing.discountRevoke',{accountId,id,reason:'Registro revisado',confirmed:true})).ok).toBe(true);
    expect((await call('growth.pricing.report',{accountId,end})).result).toMatchObject({discountEvidence:[],listings:[{pricingStudy:{discountStatus:'DISCOUNT_NOT_CONFIRMED'}}]});
    db.db.prepare('UPDATE listing_snapshots SET evidence_json=? WHERE id=?').run(evidence('2025-01-08','2025-01-14','active'),'price-now');
    expect((await call('growth.pricing.report',{accountId,end})).result).toMatchObject({listings:[{pricingStudy:{classification:'INSUFFICIENT_EVIDENCE',arcElasticityProxy:null}}]});
    expect((await call('growth.pricing.report',{accountId:other,end})).result).toMatchObject({status:'DISABLED',listings:[]});
  });
});
describe('Growth E12 — inteligência comercial',()=>{
  const accountId='market-test',other='market-other';
  const policy={enabled:true,features:['hunter','underserved','trends','crossChannel','newCompetitors','complaints'],days:7,minSearches:100,minOffers:3,minSearchesPerOffer:10,trendIncreasePct:20,minReviewSample:10,minComplaintPct:15,minSearchRuns:1};
  const end='2025-11-22',current='2025-11-15',previous='2025-11-08';
  const record=(marketplace='mercado_livre',periodStart=current,periodEnd=end,searches=200)=>({topic:'Vestido teste',marketplace,method:'Brasil, buscas nativas e ofertas ativas, todos os filtros iguais',periodStart,periodEnd,evidenceRef:'Relatório de pesquisa comercial',metrics:{searches,activeOffers:10,reviewsSample:20,complaintReviews:5,themes:[{label:'Tamanho',count:3}]}});
  it('aplica opt-in, limites, janelas, fonte e isolamento; revogação preserva autoria',async()=>{
    seedImportAccount(accountId);seedImportAccount(other);
    expect((await call('growth.market.report',{accountId,end})).result).toMatchObject({status:'DISABLED',signals:[]});
    expect((await call('growth.market.record',{accountId,record:record(),confirmed:true})).ok).toBe(false);
    const saved=await call('growth.market.set',{accountId,expectedRevision:null,policy,confirmed:true});
    expect(saved.ok).toBe(true);
    expect((await call('growth.market.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(false);
    const first=await call('growth.market.record',{accountId,record:record(),confirmed:true});
    expect(first.ok).toBe(true);
    const id=(first.result as {id:string}).id;
    expect((await call('growth.market.record',{accountId,record:record(),confirmed:true})).ok).toBe(false);
    expect((await call('growth.market.record',{accountId,record:record('mercado_livre',previous,current,100),confirmed:true})).ok).toBe(true);
    expect((await call('growth.market.record',{accountId,record:record('shopee',current,end,150),confirmed:true})).ok).toBe(true);
    const output=(await call('growth.market.report',{accountId,end,limit:200})).result;
    expect(output).toMatchObject({status:'AVAILABLE',totalRecords:3,remoteWritesEnabled:false,signals:expect.arrayContaining([
      expect.objectContaining({feature:'hunter',marketplace:'mercado_livre',status:'RESEARCH_CANDIDATE',value:20}),
      expect.objectContaining({feature:'underserved',marketplace:'mercado_livre',status:'SUPPLY_GAP_SIGNAL',value:20}),
      expect.objectContaining({feature:'trends',marketplace:'mercado_livre',status:'EMERGING_SIGNAL',value:100}),
      expect.objectContaining({feature:'crossChannel',marketplace:'mercado_livre',value:5}),
      expect.objectContaining({feature:'complaints',marketplace:'mercado_livre',value:25}),
    ])});
    expect((await call('growth.market.report',{accountId:other,end})).result).toMatchObject({status:'DISABLED',signals:[]});
    expect((await call('growth.market.revoke',{accountId:other,id,reason:'Conta errada',confirmed:true})).ok).toBe(false);
    expect((await call('growth.market.revoke',{accountId,id,reason:'Relatório corrigido',confirmed:true})).ok).toBe(true);
    expect((await call('growth.market.report',{accountId,end})).result).toMatchObject({totalRecords:2});
    expect(db.row('SELECT created_by,revoked_by,revoke_reason FROM growth_market_research WHERE id=?',id)).toMatchObject({created_by:expect.any(String),revoked_by:expect.any(String),revoke_reason:'Relatório corrigido'});
  });
  it('detecta cartões novos na amostra, sem contar reenvio idêntico como nova coleta',async()=>{
    seedImportAccount(accountId);
    const own=(await call('competitor.ownProduct.upsert',{accountId,marketplace:'mercado_livre',title:'Vestido teste'})).result as {id:string};
    const capture={accountId,ownProductId:own.id,marketplace:'amazon',sourceUrl:'https://www.amazon.com.br/s?k=vestido',observedAt:new Date().toISOString(),candidates:[{externalId:'B012345678',title:'Vestido A',url:'https://www.amazon.com.br/dp/B012345678',priceCents:10000,sponsored:null,observedOrder:1}]};
    expect((await call('competitor.capturePublicSearch',capture)).ok).toBe(true);
    expect((await call('competitor.capturePublicSearch',capture)).ok).toBe(true);
    db.db.prepare('UPDATE competitor_public_search_observations SET observed_at=? WHERE account_id=?').run(previous+'T12:00:00.000Z',accountId);
    expect((await call('competitor.capturePublicSearch',{...capture,candidates:[...capture.candidates,{externalId:'B012345679',title:'Vestido B',url:'https://www.amazon.com.br/dp/B012345679',priceCents:12000,sponsored:false,observedOrder:2}]})).ok).toBe(true);
    db.db.prepare('UPDATE competitor_public_search_observations SET observed_at=? WHERE account_id=? AND observed_at>?').run(current+'T12:00:00.000Z',accountId,previous+'T12:00:00.000Z');
    const saved=await call('growth.market.set',{accountId,expectedRevision:null,policy,confirmed:true});
    expect(saved.ok).toBe(true);
    expect((await call('growth.market.report',{accountId,end})).result).toMatchObject({newCompetitors:[{externalId:'B012345679',title:'Vestido B',baselineRuns:1,currentRuns:1}]});
    expect((await call('growth.market.set',{accountId,expectedRevision:(saved.result as {revision:string}).revision,policy:{...policy,minSearchRuns:2},confirmed:true})).ok).toBe(true);
    expect((await call('growth.market.report',{accountId,end})).result).toMatchObject({newCompetitors:[]});
  });
  it('não fabrica dados nem aceita amostras inconsistentes ou períodos futuros',async()=>{
    seedImportAccount(accountId);
    expect((await call('growth.market.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(true);
    const v=record();
    expect((await call('growth.market.record',{accountId,record:{...v,metrics:{...v.metrics,complaintReviews:21}},confirmed:true})).ok).toBe(false);
    expect((await call('growth.market.record',{accountId,record:{...v,periodStart:'2099-01-01',periodEnd:'2099-01-08'},confirmed:true})).ok).toBe(false);
    expect((await call('growth.market.record',{accountId,record:{...v,metrics:{searches:200,activeOffers:null,reviewsSample:null,complaintReviews:null,themes:[]}},confirmed:true})).ok).toBe(true);
    const result=(await call('growth.market.report',{accountId,end})).result;
    expect(result).toMatchObject({signals:expect.arrayContaining([expect.objectContaining({feature:'hunter',status:'INSUFFICIENT_EVIDENCE',value:null}),expect.objectContaining({feature:'trends',value:null}),expect.objectContaining({feature:'complaints',value:null})])});
  });
});

describe('Control Center — escopos, reservas e saúde',()=>{
  it('combina políticas sem ampliar tetos e mantém isolamento',async()=>{
    seedImportAccount('limits-a');seedImportAccount('limits-b');
    const base=emptyScopeRule(),global={kind:'INSTALLATION',ref:'global',accountId:null};
    const saved=await call('control.scope.set',{scope:global,rule:{...base,maxDailyBudgetIncreaseCents:1000,maxWeeklyBudgetIncreaseCents:1500},expectedRevision:null,confirmed:true});
    expect(saved.ok).toBe(true);
    expect((await call('control.scope.set',{scope:global,rule:base,expectedRevision:null,confirmed:true})).ok).toBe(false);
    const scope={kind:'ACCOUNT',ref:'limits-a',accountId:'limits-a'};
    expect((await call('control.scope.set',{scope,rule:{...base,maxDailyBudgetIncreaseCents:700,denied:['DUPLICATE']},expectedRevision:null,confirmed:true})).ok).toBe(true);
    expect((await call('control.scope.effective',{accountId:'limits-a'})).result).toMatchObject({rule:{maxDailyBudgetIncreaseCents:700,maxWeeklyBudgetIncreaseCents:1500,denied:['DUPLICATE']}});
    expect((await call('control.scope.effective',{accountId:'limits-b'})).result).toMatchObject({rule:{maxDailyBudgetIncreaseCents:1000,denied:[]}});
    const records=scopeRecords(db),now='2026-01-05T12:00:00.000Z';
    const reserve=(accountId:string,id:string,amount:number,at=now,action:'CAMPAIGN'|'DUPLICATE'='CAMPAIGN')=>db.transaction(()=>reserveScopedAction(db,records,{accountId,marketplace:'mercado_livre',campaignRef:'campaign-1'},action,amount,id,null,null,at));
    reserve('limits-a','one',600);
    expect(()=>reserve('limits-a','two',101)).toThrow();
    reserve('limits-b','three',400);
    expect(()=>reserve('limits-b','four',1)).toThrow();
    expect(()=>reserve('limits-a','denied',0,now,'DUPLICATE')).toThrow();
    expect(()=>reserve('limits-b','three',0)).toThrow();
    expect(()=>db.transaction(()=>{reserve('limits-b','rollback',0);throw Error('abort');})).toThrow();
    expect(db.row("SELECT COUNT(*) n FROM control_action_reservations")).toMatchObject({n:2});
    reserve('limits-a','next-day',500,'2026-01-06T12:00:01.000Z');
    expect(()=>reserve('limits-b','weekly',1,'2026-01-06T12:00:01.000Z')).toThrow();
    expect((await call('control.scope.set',{scope:{kind:'LISTING',ref:'unknown',accountId:'limits-b'},rule:base,expectedRevision:null,confirmed:true})).ok).toBe(false);
    expect((await call('settings.set',{key:'lord_control:scope:fake',value:{}})).ok).toBe(false);
  });
  it('diagnostica integridade e persiste limites de saúde com revisão',async()=>{
    const first=await call('control.health.get',{integrity:true});
    expect(first.ok).toBe(true);
    expect(first.result).toMatchObject({externalConnectivityVerified:false,checks:expect.arrayContaining([{key:'sqlite_integrity',status:'OK',value:'ok',detail:expect.any(String)}])});
    const changed=await call('control.health.set',{expectedRevision:null,thresholds:{staleMinutes:15,failureWindowHours:12,failureLimit:1,rssLimitMb:256},confirmed:true});
    expect(changed.ok).toBe(true);
    expect((await call('control.health.set',{expectedRevision:null,thresholds:{staleMinutes:15,failureWindowHours:12,failureLimit:1,rssLimitMb:256},confirmed:true})).ok).toBe(false);
    expect((await call('control.health.get',{})).result).toMatchObject({thresholds:{staleMinutes:15,failureLimit:1},checks:expect.arrayContaining([expect.objectContaining({key:'sqlite_integrity',status:'NOT_CHECKED'})])});
  });
});

describe('Control Center A/B — parada, permissões, revisões e integridade',()=>{
  it('mantém parada global entre instâncias, bloqueia novos trabalhos e permite reconciliar',async()=>{
    const state=(await call('control.emergency.get')).result as {revision:string|null;paused:boolean};
    expect(state.paused).toBe(false);
    const stop=await call('control.emergency.set',{paused:true,expectedRevision:state.revision,confirmed:true});
    expect(stop.ok).toBe(true);
    const revision=(stop.result as {revision:string}).revision;
    expect((await call('control.emergency.set',{paused:false,expectedRevision:null,confirmed:true})).ok).toBe(false);
    expect((await call('sync.createAll',{scope:'ALL_ACTIVE_ACCOUNTS'})).error?.code).toBe('BLOCKED_BY_GUARD');
    expect((await call('agent.run',{})).error?.code).toBe('BLOCKED_BY_GUARD');
    expect((await call('task.claimNext',{})).error?.code).toBe('BLOCKED_BY_GUARD');
    expect((await call('task.claimNextPublish',{})).error?.code).toBe('BLOCKED_BY_GUARD');
    expect((await call('variation.api.editStock',{})).error?.code).toBe('BLOCKED_BY_GUARD');
    expect((await call('task.list',{})).ok).toBe(true);
    expect((await service.processScheduledWork()).analyses).toBe(0);
    service=build();
    expect((await call('control.emergency.get')).result).toMatchObject({paused:true,revision});
    expect((await call('settings.set',{key:'lord_control:emergency',value:{paused:false}})).ok).toBe(false);
    expect((await call('control.emergency.set',{paused:false,expectedRevision:revision,confirmed:true})).ok).toBe(true);
    expect((await call('control.emergency.get')).result).toMatchObject({paused:false});
  });
  it('restringe permissões de sessão existente sem elevar o perfil',async()=>{
    const created=await call('user.upsert',{email:'restricted@local.test',displayName:'Restrito',role:'operador',password:'senha-restrita-123'});
    expect(created.ok).toBe(true);
    const userId=(created.result as {id:string}).id;
    const login=await call('auth.login',{email:'restricted@local.test',password:'senha-restrita-123'},false);
    const otherToken=(login.result as {token:string}).token;
    const other=(method:string,payload:unknown={})=>service.handle({id:'other',method,payload,protocolVersion:1,token:otherToken});
    expect((await other('task.list')).ok).toBe(true);
    expect((await call('control.user.set',{userId,expectedRevision:null,denied:['manage_users'],confirmed:true})).ok).toBe(false);
    const changed=await call('control.user.set',{userId,expectedRevision:null,denied:['view_reports','execute_task'],confirmed:true});
    expect(changed.ok).toBe(true);
    expect((await other('task.list')).error?.code).toBe('FORBIDDEN');
    expect((await other('task.claimNext',{})).error?.code).toBe('FORBIDDEN');
    expect((await other('control.user.set',{userId,expectedRevision:null,denied:[],confirmed:true})).error?.code).toBe('FORBIDDEN');
    expect((await call('control.user.set',{userId,expectedRevision:null,denied:[],confirmed:true})).ok).toBe(false);
    expect((await call('control.user.set',{userId,expectedRevision:(changed.result as {revision:string}).revision,denied:[],confirmed:true})).ok).toBe(true);
    expect((await other('task.list')).ok).toBe(true);
  });
  it('restaura revisão sem apagar histórico e impede uso de outra loja',async()=>{
    seedImportAccount('policy-restore-a');seedImportAccount('policy-restore-b');
    const accountId='policy-restore-a';
    const data=(await call('control.policy.get',{accountId})).result as any;
    const next={...data.policy,days:30};
    const saved=await call('control.policy.set',{accountId,expectedRevision:null,policy:next,confirmed:true});
    expect(saved.ok).toBe(true);
    const revision=(saved.result as {revision:string}).revision;
    const rows=(await call('control.policy.history',{accountId})).result as Array<{id:number}>;
    expect(rows).toHaveLength(1);
    expect((await call('control.policy.restore',{accountId:'policy-restore-b',expectedRevision:revision,historyId:rows[0]!.id,confirmed:true})).ok).toBe(false);
    const restored=await call('control.policy.restore',{accountId,expectedRevision:revision,historyId:rows[0]!.id,confirmed:true});
    expect(restored.result).toMatchObject({policy:{days:7}});
    expect((restored.result as {revision:string}).revision).not.toBe(revision);
    expect((await call('control.policy.history',{accountId})).result).toHaveLength(2);
  });
  it('verifica selo após novos eventos e detecta modificação ou assinatura falsa',async()=>{
    const signed=await call('control.audit.seal',{confirmed:true});
    expect(signed.ok).toBe(true);
    const seal=signed.result as {throughId:number;signature:string};
    expect((await call('control.audit.verify',seal)).result).toMatchObject({valid:true});
    expect((await call('control.audit.verify',{...seal,signature:'0'.repeat(64)})).result).toMatchObject({valid:false,reason:'INVALID_SIGNATURE'});
    db.db.prepare("UPDATE audit_log SET reason='alterado' WHERE id=?").run(seal.throughId);
    expect((await call('control.audit.verify',seal)).result).toMatchObject({valid:false,reason:'PREFIX_CHANGED'});
  });
});

describe('Control Center — auditoria e revogação',()=>{
  it('bloqueia comandos quando a auditoria inicial falha e não grava segredos',async()=>{
    seedImportAccount('audit-block');
    const control=(await call('control.policy.get',{accountId:'audit-block'})).result as any;
    db.db.exec("CREATE TRIGGER reject_ipc_audit BEFORE INSERT ON audit_log WHEN NEW.action='IPC_COMMAND' BEGIN SELECT RAISE(ABORT,'audit offline'); END");
    const failed=await call('control.policy.set',{accountId:'audit-block',expectedRevision:null,policy:control.policy,confirmed:true});
    expect(failed.error?.code).toBe('AUDIT_UNAVAILABLE');
    expect(db.row('SELECT key FROM settings WHERE key=?','growth_control:audit-block')).toBeNull();
    db.db.exec('DROP TRIGGER reject_ipc_audit');
    const rejected=await call('control.policy.set',{accountId:'audit-block',expectedRevision:null,policy:control.policy,confirmed:true,actor_user_id:'forged-user',password:'test-secret-never-log'});
    expect(rejected.ok).toBe(false);
    const log=JSON.stringify(db.rows("SELECT * FROM audit_log WHERE action='IPC_COMMAND' AND account_id='audit-block'"));
    expect(log).not.toContain('test-secret-never-log');
    expect(log).not.toContain('forged-user');
  });
  it('revoga análise e coleta agendadas quando o autor perde acesso',async()=>{
    seedImportAccount('audit-revoked');
    const create=await call('user.upsert',{email:'revoked@local.test',displayName:'Operador',role:'operador',password:'senha-revogada-123'});
    expect(create.ok).toBe(true);
    const owner=(create.result as {id:string}).id;
    const login=await call('auth.login',{email:'revoked@local.test',password:'senha-revogada-123'},false);
    const ownerToken=(login.result as {token:string}).token;
    const schedule=(method:string,payload:unknown)=>service.handle({id:'schedule',method,protocolVersion:1,token:ownerToken,payload});
    const analysis=await schedule('analysis.schedule.create',{accountId:'audit-revoked',mode:'RAPIDA',days:7,cadence:'daily'});
    const sync=await schedule('sync.schedule.create',{accountId:'audit-revoked',scope:'ACCOUNT',cadence:'daily'});
    expect(analysis.ok).toBe(true);expect(sync.ok).toBe(true);
    const analysisId=(analysis.result as {id:string}).id,syncId=(sync.result as {id:string}).id;
    db.db.prepare("UPDATE analysis_schedules SET next_run_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(analysisId);
    db.db.prepare("UPDATE sync_schedules SET next_run_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(syncId);
    expect((await call('user.setActive',{userId:owner,isActive:false})).ok).toBe(true);
    const processed=await service.processScheduledWork();
    expect(processed).toMatchObject({analyses:0,syncs:0});
    expect(db.row('SELECT enabled FROM analysis_schedules WHERE id=?',analysisId)).toMatchObject({enabled:0});
    expect(db.row('SELECT enabled FROM sync_schedules WHERE id=?',syncId)).toMatchObject({enabled:0});
    const logs=db.rows<{actor_user_id:string|null;after_json:string}>("SELECT actor_user_id,after_json FROM audit_log WHERE action='SCHEDULE_COMMAND' AND result='DENIED' AND account_id=?",'audit-revoked');
    expect(logs).toHaveLength(2);
    expect(logs.every(x=>x.actor_user_id===null&&JSON.parse(x.after_json).initiatorUserId===owner)).toBe(true);
  });
});

describe('Rastreabilidade IPC — pesquisa competitiva autônoma',()=>{
  it('registra execução autorizada, isola a conta e exige evidência nova para concluir',async()=>{
    const accountId='autonomous-ipc-a',other='autonomous-ipc-b';seedImportAccount(accountId);seedImportAccount(other);
    const created=await call('competitor.ownProduct.upsert',{accountId,marketplace:'mercado_livre',title:'Produto IPC autônomo',brand:'Marca CI',researchOnly:true});
    expect(created.ok).toBe(true);
    const ownProductId=(created.result as {id:string}).id;
    expect((await call('competitor.autonomous',{action:'enqueue',accountId:other,ownProductId,marketplaces:['mercado_livre']})).ok).toBe(false);
    expect((await call('competitor.autonomous',{action:'enqueue',accountId,ownProductId,marketplaces:['mercado_livre'],cycles:1})).result).toMatchObject({queued:1});
    const claim=await call('competitor.autonomous',{action:'claim'});
    expect(claim.ok).toBe(true);
    const job=claim.result as {id:string;lease:string;claimed:boolean;ownProductId:string};
    expect(job).toMatchObject({claimed:true,ownProductId});
    expect((await call('competitor.autonomous',{action:'finish',id:job.id,lease:job.lease,outcomes:[{marketplace:'mercado_livre',status:'OBSERVED',observedCards:1}]})).result).toMatchObject({status:'NOT_VERIFIED',verified:false,remaining:1});
    expect((await call('competitor.autonomous',{action:'resume',accountId,id:job.id})).ok).toBe(true);
    const retry=(await call('competitor.autonomous',{action:'claim'})).result as {id:string;lease:string};
    expect(retry.id).toBe(job.id);
    const captured=await call('competitor.capturePublicSearch',{accountId,ownProductId,marketplace:'mercado_livre',sourceUrl:'https://lista.mercadolivre.com.br/produto',observedAt:new Date().toISOString(),candidates:[{externalId:'MLB987654',title:'Produto IPC concorrente',url:'https://produto.mercadolivre.com.br/MLB-987654-produto',priceCents:12000,sponsored:null,observedOrder:1,soldLowerBound:100,soldEvidence:'+100 vendidos'}]});
    expect(captured.ok).toBe(true);
    expect((await call('competitor.autonomous',{action:'finish',id:retry.id,lease:retry.lease,outcomes:[{marketplace:'mercado_livre',status:'OBSERVED',observedCards:1}]})).result).toMatchObject({status:'OBSERVED',verified:true,remaining:0});
    expect((await call('competitor.autonomous',{action:'list',accountId})).result).toEqual(expect.arrayContaining([expect.objectContaining({id:job.id,status:'OBSERVED'})]));
    expect((await call('competitor.autonomous',{action:'list',accountId:other})).result).toEqual([]);
  });
});

describe('Plano de busca competitiva',()=>{
  it('prepara links públicos sem inventar candidatos e isola a conta',async()=>{
    const accountId='search-plan-a',other='search-plan-b';seedImportAccount(accountId);seedImportAccount(other);
    const own=await call('competitor.ownProduct.upsert',{accountId,marketplace:'mercado_livre',title:'Capacete teste',brand:'Marca',model:'Modelo',attributes:{material:'ABS'}});
    const id=(own.result as {id:string}).id;
    const r=await call('competitor.searchPlan',{accountId,ownProductId:id,marketplaces:['mercado_livre','shopee','amazon']});
    expect(r.result).toMatchObject({links:expect.arrayContaining([{marketplace:'amazon',kind:'TITLE',term:'Capacete teste',url:'https://www.amazon.com.br/s?k=Capacete%20teste',targetResults:20}])});
    expect((await call('competitor.searchPlan',{accountId:other,ownProductId:id,marketplaces:['amazon']})).ok).toBe(false);
    const capture={accountId,ownProductId:id,marketplace:'amazon',sourceUrl:'https://www.amazon.com.br/s?k=capacete',observedAt:new Date().toISOString(),candidates:[{externalId:'B012345678',title:'Capacete teste',url:'https://www.amazon.com.br/dp/B012345678',priceCents:29900,sponsored:null,observedOrder:1}]};
    expect((await call('competitor.capturePublicSearch',{...capture,accountId:other})).ok).toBe(false);
    expect((await call('competitor.capturePublicSearch',{...capture,candidates:[{...capture.candidates[0],url:'https://wrong.com/dp/B012345678'}]})).ok).toBe(false);
    expect((await call('competitor.capturePublicSearch',capture)).result).toMatchObject({observedCards:1,coverageVerified:false});
    expect(db.row('SELECT observed_order,price_cents,sponsored FROM competitor_public_search_observations WHERE account_id=?',accountId)).toMatchObject({observed_order:1,price_cents:29900,sponsored:null});
    const relation=db.row<{id:string}>('SELECT id FROM competitor_relations WHERE own_product_id=?',id)!;
    expect((await call('competitor.monitoring.history',{relationId:relation.id,accountId})).result).toMatchObject({publicObservations:[{observed_order:1,price_cents:29900}]});
    expect((await call('competitor.monitoring.history',{relationId:relation.id,accountId:other})).ok).toBe(false);
    expect((await call('competitor.approve',{relationId:relation.id})).ok).toBe(true);
    const latest={...capture,observedAt:new Date(Date.now()+1000).toISOString(),candidates:[{...capture.candidates[0],priceCents:28900}]};
    // Public observations are only eligible after their timestamp, so use historical timestamps.
    latest.observedAt=new Date(Date.now()-1000).toISOString();
    expect((await call('competitor.capturePublicSearch',latest)).ok).toBe(true);
    expect((await call('competitor.capturePublicSearch',latest)).ok).toBe(true);
    expect(db.row('SELECT COUNT(*) n FROM competitor_monitoring_points WHERE relation_id=?',relation.id)).toMatchObject({n:1});
    expect((await call('competitor.monitoring.record',{relationId:relation.id,capturedAt:'2025-01-01T00:00:00.000Z',priceCents:1})).ok).toBe(true);
    expect((await call('competitor.monitoring.history',{relationId:relation.id,accountId,limit:1})).result).toMatchObject({points:[{price_cents:28900}]});
    expect((await call('competitor.monitoring.set',{relationId:relation.id,state:'PAUSADO'})).ok).toBe(true);
    expect((await call('competitor.monitoring.record',{relationId:relation.id,priceCents:2})).ok).toBe(false);
    expect((await call('competitor.capturePublicSearch',{...latest,observedAt:new Date().toISOString()})).ok).toBe(true);
    expect(db.row('SELECT COUNT(*) n FROM competitor_monitoring_points WHERE relation_id=?',relation.id)).toMatchObject({n:2});
    expect((await call('competitor.approve',{relationId:relation.id})).ok).toBe(true);
    expect((await call('competitor.monitoring.record',{relationId:relation.id,priceCents:3,promotions:['Cupom observado']})).ok).toBe(true);
    expect((await call('competitor.evidence.compare',{relationId:relation.id,accountId})).result).toMatchObject({promotions:['Cupom observado']});

  });
});
describe('Pós-venda lexical por conta',()=>{
  it('preserva fonte, distingue menções de problemas comprovados e evita cruzamento de loja',async()=>{
    const accountId='voc-insights-a',other='voc-insights-b';seedImportAccount(accountId);seedImportAccount(other);
    await call('voc.ingest',{accountId,kind:'QUESTION',text:'Qual o tamanho e medida?'});
    await call('voc.ingest',{accountId,kind:'QUESTION',text:'Qual o tamanho?'});
    await call('voc.ingest',{accountId:other,kind:'COMPLAINT',text:'Produto com defeito'});
    const result=await call('voc.insights',{accountId,days:30});
    expect(result.result).toMatchObject({analyzed:2,groups:[{category:'SIZE_FIT',source:'F_USER_INPUT',count:2,recurring:true,classification:'LEXICAL_MENTION_NOT_CONFIRMED_PROBLEM'}]});
    expect(JSON.stringify(result)).not.toContain('QUALITY');
  });
});
describe('SEO externo integrado',()=>{
  it('isola histórico por loja, compara amostras e executa monitoramento opt-in sem repetir',async()=>{
    const accountId='seo-local-a',other='seo-local-b';seedImportAccount(accountId);seedImportAccount(other);
    vi.stubEnv('MI_DATAFORSEO_LOGIN','fixture-user');vi.stubEnv('MI_DATAFORSEO_PASSWORD','fixture-secret');vi.stubEnv('MI_DATAFORSEO_ENABLE_SCHEDULES','false');
    let count=0;
    vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{
      count++;
      const request=JSON.parse(String(init.body))[0];
      const items=request.target?[{keyword_data:{keyword:request.target==='own.com'?'capacete':'luva moto',keyword_info:{search_volume:100},keyword_properties:{keyword_difficulty:20}},ranked_serp_element:{serp_item:{rank_absolute:3}}}]:
        [{type:'organic',domain:'own.com',rank_absolute:4,url:'https://own.com/'}];
      return Response.json({status_code:20000,cost:0.01,tasks:[{status_code:20000,result:[{items,total_count:1}]}]});
    }));
    try{
      const query=(target:string)=>call('seo.external.research',{accountId,mode:'ranked',query:target,confirmed:true});
      const first=(await query('own.com')).result as {id:string},second=(await query('rival.com')).result as {id:string};
      expect(first.id).toBeTruthy();expect(second.id).toBeTruthy();
      expect((await call('seo.external.get',{accountId,id:first.id})).result).toMatchObject({id:first.id,rows:expect.any(Array)});
      expect((await call('seo.external.get',{accountId:other,id:first.id})).ok).toBe(false);
      expect((await call('seo.external.history',{accountId:other})).result).toEqual([]);
      expect((await call('seo.external.gap',{accountId,ownId:first.id,otherId:second.id})).result).toMatchObject({rows:[{keyword:'luva moto',comparison:'NOT_OBSERVED_IN_OWN_SAMPLE'}]});
      expect((await call('seo.external.groups',{accountId,id:first.id})).result).toMatchObject({groups:[{members:[{keyword:'capacete',opportunitySignal:null}]}]});
      expect(JSON.stringify((await call('seo.external.history',{accountId})).result)).not.toContain('fixture-secret');
      const periodStart='2025-01-01T00:00:00.000Z',periodEnd='2025-01-31T23:59:59.999Z';
      const stamp='2025-01-01T00:00:00.000Z';
      db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('seo-catalog-match',accountId,'mercado_livre','MLB987654321','Capacete','ACTIVE',stamp,stamp);
      const joined=await call('seo.external.opportunities',{accountId,id:first.id,periodStart,periodEnd});
      expect(joined.result).toMatchObject({rows:[{keyword:'capacete',matches:[{listingId:'seo-catalog-match',profitCents:null,stock:null,status:'INSUFFICIENT_DATA'}]}]});
      expect((await call('seo.external.opportunities',{accountId:other,id:first.id,periodStart,periodEnd})).ok).toBe(false);
      const watch=(await call('seo.watch.create',{accountId,keyword:'capacete',domain:'own.com',intervalDays:1,maxRuns:1,confirmedPaidSchedule:true})).result as {id:string};
      expect(watch.id).toBeTruthy();db.db.prepare("UPDATE seo_rank_watches SET next_run_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(watch.id);
      await service.processScheduledWork();expect(count).toBe(2);
      vi.stubEnv('MI_DATAFORSEO_ENABLE_SCHEDULES','true');await service.processScheduledWork();await service.processScheduledWork();expect(count).toBe(3);
      expect((await call('seo.watch.history',{accountId,id:watch.id})).result).toMatchObject([{position:4,status:'OBSERVED',costUsd:0.01}]);
      expect((await call('seo.watch.history',{accountId:other,id:watch.id})).ok).toBe(false);
      expect((await call('seo.watch.list',{accountId})).result).toMatchObject([{id:watch.id,remaining:0,enabled:0}]);
      // The original watch is retained for audit and has a unique account/keyword/domain/device/location key.
      expect((await call('seo.watch.create',{accountId,keyword:'capacete',domain:'own.com',intervalDays:1,maxRuns:1,confirmedPaidSchedule:true})).ok).toBe(false);
      const activeWatchResponse=await call('seo.watch.create',{accountId,keyword:'luva moto',domain:'own.com',intervalDays:1,maxRuns:1,confirmedPaidSchedule:true});
      expect(activeWatchResponse.ok,JSON.stringify(activeWatchResponse.error)).toBe(true);
      const activeWatch=activeWatchResponse.result as {id:string};
      expect(activeWatch.id).toBeTruthy();
      expect((await call('seo.watch.disable',{accountId,id:activeWatch.id})).ok).toBe(true);
      expect((await call('seo.watch.list',{accountId})).result).toEqual(expect.arrayContaining([expect.objectContaining({id:activeWatch.id,enabled:0})]));
      const config=await call('seo.config.save',{login:'encrypted-login',password:'encrypted-password',enableSchedules:false});expect(config.result).toMatchObject({configured:true,source:'LOCAL_ENCRYPTED',schedulesEnabled:false});expect(JSON.stringify(config)).not.toContain('encrypted-password');
      expect((await call('seo.config.status')).result).toMatchObject({configured:true,source:'LOCAL_ENCRYPTED',schedulesEnabled:false});
      expect((await call('seo.config.clear',{})).result).toMatchObject({configured:false,schedulesEnabled:false});
    }finally{vi.unstubAllGlobals();vi.unstubAllEnvs();}
  });
});

describe('capacidades adicionais 3.10.3', () => {
  it('persiste mais de 200 páginas, mantém filtros e retoma somente pendências no mesmo lote lógico', async () => {
    seedImportAccount('acct-sync-large');
    const { batchId } = (await call('sync.createAll',{scope:'ACCOUNT',accountId:'acct-sync-large',browserRequest:true})).result as {batchId:string};
    const url = (n:number) => 'https://vendedores.mercadolivre.com.br/pedidos?page='+n+'&start_date=2026-11-01&end_date=2026-11-30';
    const pages = Array.from({length:205},(_,i)=>({page:i+1,url:url(i+1),pageKind:'seller_orders',ok:true}));
    const leaseToken=(await call('sync.claimAccount',{batchId,accountId:'acct-sync-large'})).result as {leaseToken:string};
    const payload={batchId,accountId:'acct-sync-large',leaseToken:leaseToken.leaseToken,pagesScanned:205,pagesSucceeded:205,pages,seenUrls:pages.map(p=>p.url),pendingLinks:[{url:url(206),label:'próxima'}],maxPages:205,receiptProtocol:1};
    expect((await call('sync.accountProgress',payload)).ok).toBe(true);
    expect((await call('sync.accountProgress',{...payload,pages:pages.slice(0,204),pagesScanned:204,pagesSucceeded:204,seenUrls:pages.slice(0,204).map(p=>p.url)})).ok).toBe(false);
    expect((await call('sync.completeAccount',{batchId,accountId:'acct-sync-large',leaseToken:leaseToken.leaseToken,status:'COMPLETED',pagesScanned:205,pagesSucceeded:205})).ok).toBe(false);
    expect((await call('sync.completeAccount',{batchId,accountId:'acct-sync-large',leaseToken:leaseToken.leaseToken,status:'PARTIAL',pagesScanned:205,pagesSucceeded:205})).ok).toBe(true);
    const retried=await call('sync.retryFailed',{batchId,browserRequest:true});
    expect(retried.ok).toBe(true);
    const retryId=(retried.result as {batchId:string}).batchId;
    const info=(await call('sync.list',{batchId:retryId})).result as any;
    expect(info.batch.logical_batch_id).toBe(batchId);
    expect(info.accounts[0].pages_succeeded).toBe(205);
    expect(JSON.parse(info.accounts[0].progress_json).pendingLinks[0].url).toBe(url(206));
    expect(info.pageRuns).toHaveLength(205);
    const compact=(await call('sync.list',{batchId:retryId,compact:true,pageLimit:100,pageOffset:100})).result as any;
    expect(compact.totalPageRuns).toBe(205);
    expect(compact.pageRuns).toHaveLength(100);
    expect(compact.pageRuns[0].page_no).toBe(101);
    expect(compact.accounts[0].progress_json).toBeUndefined();
    expect(compact.accounts[0].pendingPages).toBe(1);
  });
  it('exclui outro navegador e outro lote; depois de expirar rejeita o token antigo', async () => {
    seedImportAccount('acct-lease');
    const first=(await call('sync.createAll',{scope:'ACCOUNT',accountId:'acct-lease'})).result as {batchId:string};
    const second=(await call('sync.createAll',{scope:'ACCOUNT',accountId:'acct-lease'})).result as {batchId:string};
    const req={batchId:first.batchId,accountId:'acct-lease'};
    const claim=(await call('sync.claimAccount',req)).result as {claimed:boolean;leaseToken:string};
    expect(claim.claimed).toBe(true);
    expect((await call('sync.claimAccount',{...req,batchId:second.batchId})).result).toMatchObject({claimed:false});
    expect((await call('sync.claimAccount',req)).result).toMatchObject({claimed:false});
    expect((await call('sync.claimAccount',{...req,leaseToken:claim.leaseToken})).result).toMatchObject({claimed:true});
    expect(JSON.stringify((await call('sync.list',{batchId:first.batchId})).result)).not.toContain('lease_hash');
    db.db.prepare("UPDATE sync_batch_accounts SET lease_expires_at='2000-01-01T00:00:00.000Z' WHERE batch_id=?").run(first.batchId);
    const renewed=(await call('sync.claimAccount',req)).result as {claimed:boolean;leaseToken:string};
    expect(renewed.claimed).toBe(true);
    expect(renewed.leaseToken).not.toBe(claim.leaseToken);
    expect((await call('sync.completeAccount',{...req,leaseToken:claim.leaseToken,status:'FAILED'})).ok).toBe(false);
    expect((await call('sync.completeAccount',{...req,leaseToken:renewed.leaseToken,status:'FAILED'})).ok).toBe(true);
    expect((await call('sync.claimAccount',{...req,batchId:second.batchId})).result).toMatchObject({claimed:true});
  });

  it('resume pós-venda por loja, janela e fonte e preserva notas ausentes',async()=>{
    const accountId='voc-overview',other='voc-overview-other';
    seedImportAccount(accountId);seedImportAccount(other);
    const recent=new Date(Date.now()-86400000).toISOString();
    const old=new Date(Date.now()-40*86400000).toISOString();
    const capture=await call('voc.ingestBatch',{accountId,items:[
      {kind:'REVIEW',text:'Ótimo produto',rating:4,observedAt:recent},
      {kind:'REVIEW',text:'Produto recebido',observedAt:recent},
      {kind:'REVIEW',text:'Avaliação antiga',rating:1,observedAt:old},
      {kind:'RETURN_REASON',text:'Tamanho divergente',externalRef:'return-1',observedAt:recent},
      {kind:'RETURN_REASON',text:'Tamanho divergente',externalRef:'return-2',observedAt:recent},
    ]});
    expect(capture.ok).toBe(true);
    expect((await call('voc.ingest',{accountId,kind:'REVIEW',text:'Registro manual',rating:2})).ok).toBe(true);
    expect((await call('voc.ingest',{accountId:other,kind:'QUESTION',text:'Prazo?'})).ok).toBe(true);
    expect((await call('capture.ingest',{marketplace:'mercado_livre',accountId,pageKind:'seller_reputation',url:'https://vendedores.mercadolivre.com.br/reputacao',sourceClass:'A_PRIMARY_UI',referenceAt:recent,collectedAt:recent,method:'content_script_dom',listings:[],accountMetrics:{reviewRating:4.5}})).ok).toBe(true);
    expect((await call('voc.overview',{accountId})).result).toMatchObject({
      summary:[
        {kind:'RETURN_REASON',source_class:'A_PRIMARY_UI',count:2,rated:0,average_rating:null},
        {kind:'REVIEW',source_class:'A_PRIMARY_UI',count:2,rated:1,average_rating:4},
        {kind:'REVIEW',source_class:'F_USER_INPUT',count:1,rated:1,average_rating:2},
      ],
      reputation:[{rating:4.5,reviewCount:null,partial:false}],
      returnReasons:[{reason:'Tamanho divergente',source_class:'A_PRIMARY_UI',count:2}],
    });
    expect((await call('voc.overview',{accountId:other})).result).toMatchObject({summary:[{kind:'QUESTION',rated:0,average_rating:null}],reputation:[]});
    expect((await call('voc.overview',{accountId:'unknown'})).ok).toBe(false);
  });

  it('compara a captura mais recente de concorrência sem misturar dados antigos ou lojas',async()=>{
    const accountId='comp-evidence-account',other='comp-evidence-other',relationId='comp-evidence-relation';
    seedImportAccount(accountId);seedImportAccount(other);
    const old='2025-01-01T12:00:00.000Z',recent='2025-01-02T12:00:00.000Z';
    db.db.prepare(`INSERT INTO own_products(id,account_id,marketplace,title,price_cents,shipping_cents,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?)`).run('comp-own',accountId,'mercado_livre','Produto próprio',1000,500,old,old);
    db.db.prepare(`INSERT INTO competitor_candidates(id,own_product_id,marketplace,title,source_class,discovery_method,first_seen_at,last_seen_at)
      VALUES(?,?,?,?,?,?,?,?)`).run('comp-candidate','comp-own','mercado_livre','Concorrente','A_PRIMARY_UI','TEST',old,old);
    db.db.prepare(`INSERT INTO competitor_relations(id,own_product_id,candidate_id,relation_kind,status,similarity_pct,rationale_json,suggested_by,suggested_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(relationId,'comp-own','comp-candidate','DIRETO','APROVADO',100,'{}','RULES',old);
    const source={relationId,sourceClass:'A_PRIMARY_UI'};
    expect((await call('competitor.evidence.record',{...source,capturedAt:recent,priceCents:1100,sponsored:false})).ok).toBe(true);
    expect((await call('competitor.evidence.record',{...source,capturedAt:old,priceCents:900,shippingCents:999,sponsored:true})).ok).toBe(true);
    expect((await call('competitor.evidence.record',{...source,capturedAt:'2099-01-01T00:00:00.000Z',priceCents:0})).ok).toBe(false);
    expect((await call('competitor.evidence.compare',{relationId,accountId:other})).ok).toBe(false);
    expect((await call('competitor.evidence.compare',{relationId,accountId})).result).toMatchObject({
      observedAt:recent,priceDifferenceCents:100,shippingDifferenceCents:null,sponsored:false,
    });
    expect(db.row('SELECT last_seen_at FROM competitor_candidates WHERE id=?','comp-candidate')).toMatchObject({last_seen_at:recent});
    const base={accountId,ownProductId:'comp-own',sourceClass:'F_USER_INPUT'};
    expect((await call('competitor.content.record',{...base,side:'OWN',description:'Capacete seguro leve',promotions:['Cupom 10%'],images:[{dhash64:'0000000000000000',sha256:'a'.repeat(64)}]})).ok).toBe(true);
    expect((await call('competitor.content.record',{...base,side:'RIVAL',relationId,description:'Capacete seguro esportivo',promotions:['Cupom 10%','Frete promocional'],images:[{dhash64:'000000000000000f',sha256:'b'.repeat(64)}]})).ok).toBe(true);
    expect((await call('competitor.content.record',{...base,accountId:other,side:'OWN',description:'intruso'})).ok).toBe(false);
    expect((await call('competitor.content.record',{...base,side:'RIVAL',relationId,sourceClass:'A_PRIMARY_UI',sourceUrl:'https://www.amazon.com.br/dp/B012345678',description:'origem incorreta'})).ok).toBe(false);
    const evidence=await call('competitor.evidence.compare',{relationId,accountId});
    expect(evidence.result).toMatchObject({content:{
      description:{comparison:{lexicalSimilarityPct:50,rivalOnlyTerms:['esportivo']},own:{sourceClass:'F_USER_INPUT'}},
      promotions:{comparison:{common:['Cupom 10%'],rivalOnly:['Frete promocional']}},
      images:{comparison:{identicalPairs:0,comparableVisualPairs:1,bestMatches:[{visualSimilarityPct:93.8}]}},
    }});

  });

  it('consulta volume Google Ads no recorte BR e conserva zero e ausência de dados',async()=>{
    const accountId='google-volume-br';
    seedImportAccount(accountId);
    const input={accountId,terms:['Capacete','capacete','Sem medida','Outro'],login:'fixture@example.test',password:'fixture-password',confirmedPaidRequest:true};
    let taskStatus=20000;
    const fetchMock=vi.fn(async (url:string,init:RequestInit)=>{
      expect(url).toBe('https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/live');
      expect(init.redirect).toBe('error');
      expect(JSON.parse(String(init.body))).toEqual([{keywords:['Capacete','Sem medida','Outro'],location_code:2076,language_code:'pt',search_partners:false}]);
      return Response.json({status_code:20000,cost:0.02,tasks:[{status_code:taskStatus,result:[
        {keyword:'capacete',search_volume:0,competition:'LOW',competition_index:0,
          monthly_searches:[{year:2025,month:2,search_volume:null},{year:2025,month:3,search_volume:0}]},
        {keyword:'sem medida',search_volume:null},
        {keyword:'fora da consulta',search_volume:400},
      ]}]});
    });
    vi.stubGlobal('fetch',fetchMock);
    try{
      expect((await call('keyword.googleVolume',{...input,confirmedPaidRequest:false})).ok).toBe(false);
      expect((await call('keyword.googleVolume',{...input,terms:['emoji 😀']})).ok).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      const result=await call('keyword.googleVolume',input);
      expect(result.result).toMatchObject({source:'GOOGLE_ADS_VIA_DATAFORSEO',country:'BR',providerCostUsd:0.02,items:[
        {term:'Capacete',volume:0,competitionIndex:0,monthly:[{year:2025,month:3,volume:0},{year:2025,month:2,volume:null}]},
        {term:'Sem medida',volume:null},
        {term:'Outro',volume:null},
      ]});
      expect(JSON.stringify(result)).not.toContain(input.password);
      taskStatus=40501;
      expect((await call('keyword.googleVolume',input)).ok).toBe(false);
    }finally{
      vi.unstubAllGlobals();
    }
  });

  it('persiste detalhes de campanha e variação por conta sem somar aos totais e rejeita escopo inválido',async()=>{
    seedImportAccount('acct-details');
    seedImportAccount('acct-details-other');
    const at='2026-11-27T12:00:00.000Z';
    const base={marketplace:'mercado_livre',accountId:'acct-details',pageKind:'seller_ads',url:'https://vendedores.mercadolivre.com.br/publicidade',sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[]};
    const campaign={kind:'AD_CAMPAIGN',externalId:'C1',metrics:{adSpend:12.5},evidence:{adSpend:'Investimento: R$ 12,50'}};
    const data={...base,captureKey:'b'.repeat(64),details:[campaign]};
    const first=await call('capture.ingest',data);
    expect(first.ok).toBe(true);
    expect((first.result as any).detailRowsIngested).toBe(1);
    expect((await call('capture.ingest',data)).result).toEqual(first.result);
    const rows=(await call('capture.details',{accountId:base.accountId})).result as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0].metrics.adSpend).toBe(12.5);
    expect((await call('capture.details',{accountId:'acct-details-other'})).result).toEqual([]);
    expect(db.row<{total:number}>('SELECT COUNT(*) total FROM account_snapshots WHERE account_id=?',base.accountId)?.total).toBe(0);
    expect((await call('capture.ingest',{...base,captureKey:'c'.repeat(64),details:[{...campaign,kind:'LISTING_VARIANT'}]})).ok).toBe(false);
    expect((await call('capture.ingest',{...base,captureKey:'d'.repeat(64),details:[{...campaign,evidence:{}}]})).ok).toBe(false);
    expect((await call('capture.ingest',{...base,pageKind:'seller_listings',captureKey:'e'.repeat(64),details:[campaign]})).ok).toBe(false);
  });

  it('vincula feedback somente a anúncio da mesma conta e preserva ID externo pendente',async()=>{
    seedImportAccount('acct-voc-link');seedImportAccount('acct-voc-other');
    const at='2026-11-27T12:00:00.000Z';
    const base={marketplace:'mercado_livre',accountId:'acct-voc-link',pageKind:'seller_listings',url:'https://vendedores.mercadolivre.com.br/anuncios',sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom'};
    expect((await call('capture.ingest',{...base,listings:[{listingId:'MLB123456',price:20}]})).ok).toBe(true);
    const payload={accountId:base.accountId,items:[{kind:'REVIEW',text:'Produto excelente',externalRef:'R1',externalListingId:'MLB123456'},{kind:'QUESTION',text:'Tem estoque?',externalRef:'Q1',externalListingId:'MLB999999'}]};
    expect((await call('voc.ingestBatch',payload)).result).toMatchObject({linked:1,unresolved:1});
    const rows=(await call('voc.items',{accountId:base.accountId})).result as any[];
    expect(rows.find(row=>row.kind==='REVIEW').linked_external_id).toBe('MLB123456');
    expect(rows.find(row=>row.kind==='QUESTION').listing_id).toBeNull();
    expect((await call('voc.items',{accountId:'acct-voc-other'})).result).toEqual([]);
    expect((await call('capture.ingest',{...base,listings:[{listingId:'MLB999999',price:10}]})).ok).toBe(true);
    expect(((await call('voc.items',{accountId:base.accountId})).result as any[]).find(row=>row.kind==='QUESTION').linked_external_id).toBe('MLB999999');
    expect((await call('voc.ingestBatch',{accountId:base.accountId,items:[{...payload.items[0],externalListingId:'MLB999999'}]})).ok).toBe(false);
  });

  it('armazena taxas de reputação sem convertê-las em números de pedidos',async()=>{
    seedImportAccount('acct-reputation');
    const at='2026-11-27T12:00:00.000Z';
    const payload={marketplace:'mercado_livre',accountId:'acct-reputation',pageKind:'seller_reputation',url:'https://vendedores.mercadolivre.com.br/reputacao',sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',accountMetrics:{complaintRatePct:1.5,lateShipmentRatePct:2}};
    expect((await call('capture.ingest',payload)).result).toMatchObject({ok:true,accountSnapshotsIngested:1});
    const rows=(await call('capture.accountSnapshots',{accountId:payload.accountId})).result as any[];
    expect(rows[0].metrics).toEqual({complaintRatePct:1.5,lateShipmentRatePct:2});
    expect((await call('capture.ingest',{...payload,accountMetrics:{complaintRatePct:101}})).result).toMatchObject({ok:false});
  });

  it('persiste gráfico isolado com evidência e conta, sem criar total de loja',async()=>{
    seedImportAccount('acct-chart');seedImportAccount('acct-chart-other');
    const at='2026-11-27T12:00:00.000Z';
    const point={chartId:'sales',chartTitle:'Vendas por dia',series:'Receita (R$)',dimension:'2026-11-26',value:100.5,unit:'BRL',raw:'R$ 100,50'};
    const payload={marketplace:'mercado_livre',accountId:'acct-chart',pageKind:'seller_dashboard',url:'https://vendedores.mercadolivre.com.br/resumo',sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',captureKey:'c'.repeat(64),chartPoints:[point]};
    const result=await call('capture.ingest',payload);
    expect(result.result).toMatchObject({ok:true,chartPointsIngested:1,accountSnapshotsIngested:0});
    expect((await call('capture.ingest',payload)).result).toEqual(result.result);
    expect((await call('capture.chartPoints',{accountId:payload.accountId})).result).toEqual([expect.objectContaining({chart_id:'sales',dimension:'2026-11-26',value:100.5,raw_text:'R$ 100,50'})]);
    expect((await call('capture.chartPoints',{accountId:'acct-chart-other'})).result).toEqual([]);
    expect((await call('capture.ingest',{...payload,captureKey:'d'.repeat(64),chartPoints:[point,point]})).ok).toBe(false);
  });

  it('persiste páginas SPA na mesma URL apenas no lote avançado e preserva identidade ao retomar',async()=>{
    seedImportAccount('acct-spa');
    const req={scope:'ACCOUNT',accountId:'acct-spa',browserRequest:true,collectionMode:'ADVANCED_LISTINGS'};
    expect((await call('sync.createAll',{...req,scope:'ALL_ACTIVE_ACCOUNTS'})).ok).toBe(false);
    const {batchId}=(await call('sync.createAll',req)).result as {batchId:string};
    const {leaseToken}=(await call('sync.claimAccount',{batchId,accountId:req.accountId})).result as {leaseToken:string};
    const url='https://vendedores.mercadolivre.com.br/anuncios';
    const pages=[1,2].map(n=>({page:n,pageKind:'seller_listings',url,spaPage:n,listingFingerprint:String(n).repeat(64),listingIds:['MLB12345'+n],filterSignature:'',ok:true}));
    const payload={batchId,accountId:req.accountId,leaseToken,pagesScanned:2,pagesSucceeded:2,pages,seenUrls:[url],pendingLinks:[{url,label:'retomada'}],maxPages:5,unsupportedLinks:true};
    expect((await call('sync.accountProgress',payload)).ok).toBe(true);
    expect((await call('sync.accountProgress',{...payload,pages:[pages[0],{...pages[1],listingFingerprint:'a'.repeat(64)}]})).ok).toBe(false);
    expect((await call('sync.completeAccount',{batchId,accountId:req.accountId,leaseToken,status:'PARTIAL',pagesScanned:2,pagesSucceeded:2})).ok).toBe(true);
    const retry=(await call('sync.retryFailed',{batchId,browserRequest:true})).result as {batchId:string};
    const info=(await call('sync.list',{batchId:retry.batchId})).result as any;
    expect(info.batch.collection_mode).toBe('ADVANCED_LISTINGS');
    expect(info.pageRuns.map((page:any)=>page.spa_page)).toEqual([1,2]);
    expect(JSON.parse(info.accounts[0].progress_json).pages[1].listingIds).toEqual(['MLB123452']);
  });

  it('confirma a conta detectada antes de permitir seu aprendizado', async () => {
    const accountId = 'mercado_livre:ui:teste';
    const account = { accountId, marketplace: 'mercado_livre', displayName: 'Loja detectada', handle: 'Loja detectada', confidence: 0.6, verifiedByUser: false };
    const route = { accountId, origin: 'https://vendedores.mercadolivre.com.br', route: '/anuncios', pageKind: 'seller_listings' };
    expect((await call('account.upsert', account)).ok).toBe(true);
    expect((await call('navigation.observe', route)).ok).toBe(false);
    expect((await call('account.confirmDetected', { accountId })).ok).toBe(false);
    expect((await call('account.setActive', { accountId, isActive: false })).ok).toBe(true);
    expect((await call('account.confirmDetected', { accountId, confirmed: true })).ok).toBe(false);
    expect((await call('account.setActive', { accountId, isActive: true })).ok).toBe(true);
    expect((await call('account.confirmDetected', { accountId, confirmed: true })).ok).toBe(true);
    expect((await call('account.list')).result).toEqual([expect.objectContaining({
      id: accountId, display_name: account.displayName, detection_confidence: 0.6, verified_by_user: 1,
    })]);
    expect((await call('navigation.observe', route)).result).toEqual({ ok: true });
  });

  it('aprende somente rotas estruturais de contas verificadas, com isolamento e exclusão',async()=>{
    seedImportAccount('acct-learn-a');seedImportAccount('acct-learn-b');
    const accountId='acct-learn-a',origin='https://vendedores.mercadolivre.com.br';
    const payload={accountId,origin,route:'/reputacao',pageKind:'seller_reputation'};
    expect((await call('navigation.observe',payload)).result).toEqual({ok:true});
    expect((await call('navigation.observe',payload)).result).toEqual({ok:true});
    expect((await call('navigation.list',{accountId,origin})).result).toEqual([expect.objectContaining({route:'/reputacao',observations:2})]);
    expect((await call('navigation.list',{accountId:'acct-learn-b',origin})).result).toEqual([]);
    for(const invalid of [{...payload,route:'/reputacao/editar'},{...payload,route:'/reputacao?token=secret'},{...payload,route:'/reputacao/cliente'},{...payload,origin:'https://example.com'},{...payload,pageKind:'seller_listing_edit'},{...payload,rawText:'secret'}]){
      expect((await call('navigation.observe',invalid)).ok).toBe(false);
    }
    expect((await call('navigation.observe',{...payload,route:'/orders',pageKind:'seller_orders',fromRoute:'/reputacao'})).ok).toBe(true);
    expect((await call('navigation.observe',{...payload,route:'/stock',pageKind:'seller_inventory',fromRoute:'/unknown'})).ok).toBe(false);
    expect((await call('navigation.graph',{accountId,origin})).result).toEqual([expect.objectContaining({from_route:'/reputacao',to_route:'/orders',observations:1})]);
    expect((await call('navigation.graph',{accountId:'acct-learn-b',origin})).result).toEqual([]);
    expect((await call('navigation.observe',{...payload,fromRoute:'/reputacao',actionKind:'SPA_NEXT'})).ok).toBe(true);
    expect((await call('navigation.observe',{...payload,fromRoute:'/orders',actionKind:'FILTER_CHANGE'})).ok).toBe(false);
    const summary=(await call('navigation.summary',{accountId})).result as any;
    expect(summary.actions).toEqual([expect.objectContaining({route:'/reputacao',action_kind:'SPA_NEXT',observations:1})]);
    expect(summary.routes).toHaveLength(2);expect(summary.transitions).toHaveLength(1);
    expect((await call('navigation.clear',{accountId,origin})).result).toEqual({ok:true});
    expect((await call('navigation.graph',{accountId,origin})).result).toEqual([]);
    expect((await call('navigation.list',{accountId,origin})).result).toEqual([]);
  });

  it('persiste identidade SPA geral e rejeita regressão ou troca de fingerprint',async()=>{
    seedImportAccount('acct-spa-general');
    const accountId='acct-spa-general';
    const {batchId}=(await call('sync.createAll',{scope:'ACCOUNT',accountId,browserRequest:true})).result as {batchId:string};
    const {leaseToken}=(await call('sync.claimAccount',{batchId,accountId})).result as {leaseToken:string};
    const url='https://vendedores.mercadolivre.com.br/reputacao';
    const pages=[1,2].map(n=>({page:n,pageKind:'seller_reputation',url,spaPage:n,spaFingerprint:String(n).repeat(64),filterSignature:'',ok:true}));
    const payload={batchId,accountId,leaseToken,pagesScanned:2,pagesSucceeded:2,pages,seenUrls:[url],pendingLinks:[],maxPages:5};
    expect((await call('sync.accountProgress',payload)).ok).toBe(true);
    expect((await call('sync.accountProgress',{...payload,pages:[pages[0],{...pages[1],spaFingerprint:'a'.repeat(64)}]})).ok).toBe(false);
    expect((await call('sync.accountProgress',{...payload,pages:[pages[0],{...pages[1],spaFingerprint:undefined}]})).ok).toBe(false);
    const info=(await call('sync.list',{batchId})).result as any;
    expect(info.pageRuns.map((p:any)=>p.spa_page)).toEqual([1,2]);
    expect(JSON.parse(info.accounts[0].progress_json).pages[1].spaFingerprint).toBe('2'.repeat(64));
  });

  it('recibo de captura evita snapshots duplicados após resposta perdida e vincula URL e conta', async () => {
    seedImportAccount('acct-receipt');
    const at='2026-11-27T12:00:00.000Z';
    const payload={captureKey:'a'.repeat(64),marketplace:'mercado_livre',accountId:'acct-receipt',pageKind:'seller_dashboard',url:'https://vendedores.mercadolivre.com.br/resumo',sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],accountMetrics:{orders:12,gmv:200}};
    const first=await call('capture.ingest',payload);
    expect(first.ok).toBe(true);
    expect((first.result as {ok:boolean}).ok).toBe(true);
    expect((await call('capture.ingest',{...payload,collectedAt:'2026-11-27T12:01:00.000Z'})).result).toEqual(first.result);
    expect(db.row<{total:number}>('SELECT COUNT(*) total FROM account_snapshots WHERE account_id=?','acct-receipt')?.total).toBe(1);
    expect((await call('capture.ingest',{...payload,url:'https://vendedores.mercadolivre.com.br/pedidos'})).ok).toBe(false);
    expect((await call('capture.ingest',{...payload,marketplace:'shopee'})).ok).toBe(false);
    const filtered={...payload,captureKey:'f'.repeat(64),filterSignature:'period=last 7 days',collectedAt:'2026-11-27T12:03:00.000Z'};
    const filteredResult=await call('capture.ingest',filtered);
    expect(filteredResult.ok).toBe(true);
    expect((await call('capture.ingest',filtered)).result).toEqual(filteredResult.result);
    expect((await call('capture.ingest',{...filtered,filterSignature:'period=last 30 days'})).ok).toBe(false);
    expect((await call('capture.ingest',{...payload,filterSignature:'period=last 7 days'})).ok).toBe(false);
    expect(db.row<{total:number}>('SELECT COUNT(*) total FROM account_snapshots WHERE account_id=?','acct-receipt')?.total).toBe(2);
    const voice={captureKey:'a'.repeat(64),sourceUrl:payload.url,accountId:payload.accountId,items:[{kind:'QUESTION',text:'O produto está disponível?'}]};
    expect((await call('voc.ingestBatch',voice)).ok).toBe(true);
    expect((await call('voc.ingestBatch',voice)).ok).toBe(true);
    expect(db.row<{total:number}>('SELECT COUNT(*) total FROM customer_voice_items WHERE account_id=?','acct-receipt')?.total).toBe(1);
    expect((await call('voc.ingestBatch',{...voice,filterSignature:'period=last 30 days'})).ok).toBe(false);
  });

  it('entrega à extensão apenas lotes solicitados pelo dashboard e protege a retomada', async () => {
    seedImportAccount('acct-browser-request');
    const payload = { scope: 'ACCOUNT', accountId: 'acct-browser-request' };
    const direct = await call('sync.createAll', payload);
    expect(direct.ok).toBe(true);
    expect((await call('sync.claimBrowserRequest', {})).result).toEqual({ claimed: false });

    const queued = await call('sync.createAll', { ...payload, browserRequest: true });
    const { batchId } = queued.result as { batchId: string };
    expect(queued.ok).toBe(true);
    const attempts = await Promise.all([call('sync.claimBrowserRequest', {}), call('sync.claimBrowserRequest', {})]);
    expect(attempts.map((result) => result.result)).toEqual([
      { claimed: true, batchId, recoveredStaleLease: false }, { claimed: false },
    ]);
    const lease = (await call('sync.claimAccount',{batchId,accountId:payload.accountId})).result as {claimed:boolean;leaseToken:string};
    expect(lease.claimed).toBe(true);
    expect((await call('sync.claimAccount',{batchId,accountId:payload.accountId})).result).toMatchObject({claimed:false});
    const firstPage = 'https://vendedores.mercadolivre.com.br/resumo';
    const pending = 'https://vendedores.mercadolivre.com.br/vendas';
    expect((await call('sync.accountProgress', {
      batchId, accountId: payload.accountId, leaseToken:lease.leaseToken, pagesScanned: 1, pagesSucceeded: 1,
      pages: [{ page: 1, pageKind: 'seller_dashboard', url: firstPage, ok: true }],
      pendingLinks: [{ url: pending, label: 'Vendas' }], seenUrls: [firstPage], maxPages: 8,
    })).ok).toBe(true);
    const premature = await call('sync.completeAccount', { batchId, accountId: payload.accountId, leaseToken:lease.leaseToken, status: 'COMPLETED', pagesScanned: 1, pagesSucceeded: 1 });
    expect(premature.error?.message).toContain('páginas pendentes');
    db.db.prepare("UPDATE sync_batches SET browser_claimed_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(batchId);
    expect((await call('sync.claimBrowserRequest', {})).result).toEqual({ claimed: false });
    db.db.prepare("UPDATE sync_batch_accounts SET progress_updated_at='2000-01-01T00:00:00.000Z' WHERE batch_id=?").run(batchId);
    expect((await call('sync.claimBrowserRequest', {})).result).toEqual({ claimed: true, batchId, recoveredStaleLease: true });
    expect((await call('sync.list', { batchId })).result).toMatchObject({
      accounts: [{ status: 'RUNNING', pages_scanned: 1 }],
      pageRuns: [{ page_no: 1, page_url: firstPage }],
    });
  });

  it('semeia marketplaces e permite lote em todas as contas de marketplaces habilitados', async () => {
    seedImportAccount('acct-sync-ml');
    const at = '2026-11-25T12:00:00.000Z';
    db.db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run('acct-sync-shopee','shopee','seller-shopee','Loja Shopee','seller-shopee',1,1,1,at,at);
    const created = await call('sync.createAll', { scope: 'ALL_ENABLED_MARKETPLACES' });
    expect(created.ok).toBe(true);
    const result = created.result as { batchId: string; accounts: Array<{ account_id: string; marketplace: string }> };
    expect(result.accounts.map((a) => a.marketplace)).toEqual(['mercado_livre','shopee']);
    const mlClaim=(await call('sync.claimAccount',{batchId:result.batchId,accountId:'acct-sync-ml'})).result as {leaseToken:string};
    const mlPages=[1,2].map(page=>({page,pageKind:'seller_orders',url:'https://vendedores.mercadolivre.com.br/pedidos?page='+page,ok:true}));
    expect((await call('sync.completeAccount',{batchId:result.batchId,accountId:'acct-sync-ml',leaseToken:mlClaim.leaseToken,status:'COMPLETED',pagesScanned:2,pagesSucceeded:2})).ok).toBe(false);
    expect((await call('sync.accountProgress',{batchId:result.batchId,accountId:'acct-sync-ml',leaseToken:mlClaim.leaseToken,pagesScanned:2,pagesSucceeded:2,pages:mlPages,seenUrls:mlPages.map(p=>p.url),pendingLinks:[],maxPages:50})).ok).toBe(true);
    const first = await call('sync.completeAccount', { batchId: result.batchId, accountId: 'acct-sync-ml', leaseToken:mlClaim.leaseToken, status: 'COMPLETED', pagesScanned: 2, pagesSucceeded: 2 });
    expect(first.ok).toBe(true);
    const shClaim=(await call('sync.claimAccount',{batchId:result.batchId,accountId:'acct-sync-shopee'})).result as {leaseToken:string};
    const second = await call('sync.completeAccount', { batchId: result.batchId, accountId: 'acct-sync-shopee', leaseToken:shClaim.leaseToken, status: 'SKIPPED', pagesScanned: 0, pagesSucceeded: 0, error: 'aba não aberta' });
    expect((second.result as { batchStatus: string }).batchStatus).toBe('PARTIAL');
  });

  it('persiste modos operacionais sem liberar publicações nem escritas remotas', async () => {
    const changed = await call('operation.mode.set', { mode: 'AUTO_PILOT' });
    expect(changed.ok).toBe(true);
    expect((changed.result as any).remoteWritesEnabled).toBe(false);
    expect((changed.result as any).policy.publish).toBe(false);
    expect((changed.result as any).policy.requireHumanApproval).toBe(true);
    const loaded = await call('operation.mode.get', {});
    expect((loaded.result as any).mode).toBe('AUTO_PILOT');
    expect((loaded.result as any).hardLimits.campaignExecution).toBe(false);
  });

  it('calcula lucro realizado somente de valores e evidência informados', async () => {
    seedImportAccount('acct-realized');
    const payload = {
      accountId: 'acct-realized', periodStart: '2026-11-01T00:00:00.000Z', periodEnd: '2026-11-30T23:59:59.000Z',
      netRevenueCents: 100000, productCostCents: 30000, packagingCents: 2000, shippingCents: 5000,
      marketplaceFeesCents: 8000, taxesCents: 3000, adSpendCents: 4000, refundsCents: 1000,
      returnLogisticsCents: 500, cancellationLossCents: 500, otherCostsCents: 1000,
      sourceClass: 'F_USER_INPUT', evidence: { source: 'relatório de conciliação', file: 'conciliação-novembro.csv' },
    };
    const upsert = await call('finance.realized.upsert', payload);
    expect(upsert.ok).toBe(true);
    expect((upsert.result as any).realizedProfitCents).toBe(45000);
    expect((upsert.result as any).classification).toBe('REALIZED_FROM_REPORTED_INPUT');
    const summary = await call('finance.realized.summary', { accountId: 'acct-realized' });
    expect((summary.result as any).realizedProfitCents).toBe(45000);
    expect((await call('finance.realized.summary',{accountId:'acct-realized',periodStart:'2025-01-01T00:00:00.000Z',periodEnd:'2025-01-02T00:00:00.000Z'})).result).toMatchObject({realizedProfitCents:null,netRevenueCents:null,confidence:'NO_DATA'});
    expect((await call('finance.realized.upsert',{...payload,periodStart:'2026-11-15T00:00:00.000Z'})).ok).toBe(true);
    expect((await call('finance.realized.summary',{accountId:'acct-realized'})).result).toMatchObject({realizedProfitCents:null,confidence:'CONFLICTING_RECORDS',overlappingPeriods:true});
  });


  it('rentabilidade exige registros do mesmo período e não confunde falta de dados com margem negativa',async()=>{
    const accountId='acct-profitability';seedImportAccount(accountId);
    const at='2025-01-31T23:59:59.999Z',periodStart='2025-01-01T00:00:00.000Z';
    for(const id of ['profit-negative','profit-missing'])db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(id,accountId,'mercado_livre',id,id,'ACTIVE',at,at);
    const payload={accountId,listingId:'profit-negative',periodStart,periodEnd:at,netRevenueCents:10000,productCostCents:9000,packagingCents:100,shippingCents:1000,marketplaceFeesCents:1000,taxesCents:100,adSpendCents:500,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{source:'relatório de teste'}};
    expect((await call('finance.realized.upsert',{...payload,adSpendCents:undefined})).ok).toBe(false);
    expect((await call('finance.realized.upsert',payload)).ok).toBe(true);
    const data=(await call('finance.profitability',{accountId,periodStart,periodEnd:at})).result as any;
    expect(data.listings.find((l:any)=>l.id==='profit-negative')).toMatchObject({profitCents:-1700,marginPct:-17,negative:true,status:'RECORDED'});
    expect(data.listings.find((l:any)=>l.id==='profit-missing')).toMatchObject({profitCents:null,negative:false,status:'NO_DATA'});
    expect((await call('finance.realized.upsert',{...payload,sourceClass:'B_PLATFORM_EXPORT'})).ok).toBe(true);
    const conflicted=(await call('finance.profitability',{accountId,periodStart,periodEnd:at})).result as any;
    expect(conflicted.listings.find((l:any)=>l.id==='profit-negative')).toMatchObject({profitCents:null,status:'CONFLICT'});
  });

  it('estoque distingue zero de ausência, calcula cobertura apenas com janela explícita e preserva conta',async()=>{
    const accountId='acct-inventory-5';seedImportAccount(accountId);seedImportAccount('acct-inventory-other-5');
    const at=new Date().toISOString();
    for(const id of ['inventory-zero','inventory-known','inventory-unknown'])db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(id,accountId,'mercado_livre',id,id,'ACTIVE',at,at);
    const insert=db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES (?,?,?,?,?,?,?,?)');
    const evidence=JSON.stringify({filtersAndPeriod:'start_date=2025-01-01|end_date=2025-01-07'});
    insert.run('inv-s1','inventory-zero',accountId,at,at,JSON.stringify({stockAvailable:0,units:7,adSpend:20,questionsPending:2}),'A_PRIMARY_UI',evidence);
    insert.run('inv-s2','inventory-known',accountId,at,at,JSON.stringify({stockAvailable:14,units:7}),'A_PRIMARY_UI',evidence);
    const result=(await call('inventory.dashboard',{accountId,days:30})).result as any;
    expect(result.items.find((l:any)=>l.id==='inventory-zero')).toMatchObject({stock:0,coverageDays:0,signals:expect.arrayContaining(['OUT_OF_STOCK','LOW_COVERAGE','ADS_SPEND_WITH_ZERO_STOCK_OBSERVED','PENDING_QUESTIONS'])});
    expect(result.items.find((l:any)=>l.id==='inventory-known')).toMatchObject({coverageDays:14,signals:[]});
    expect(result.items.find((l:any)=>l.id==='inventory-unknown')).toMatchObject({stock:null,coverageDays:null,signals:[]});
    expect((await call('inventory.dashboard',{accountId:'acct-inventory-other-5'})).result).toMatchObject({items:[]});
  });

  it('Ads limita escopo, não duplica campanha e calcula TACoS somente com janelas compatíveis',async()=>{
    const accountId='acct-ads-5';seedImportAccount(accountId);
    const at='2025-01-08T12:00:00.000Z',from='2025-01-08T00:00:00.000Z',to='2025-01-08T23:59:59.999Z';
    const evidence={filtersAndPeriod:'start_date=2025-01-01|end_date=2025-01-07|status=all'};
    const base={marketplace:'mercado_livre',accountId,sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],evidence};
    const detail={kind:'AD_CAMPAIGN',externalId:'C5',metrics:{adSpend:100,adAttributedRevenue:0},evidence:{adSpend:'Investimento',adAttributedRevenue:'Receita atribuída'}};
    expect((await call('capture.ingest',{...base,pageKind:'seller_ads',url:'https://vendedores.mercadolivre.com.br/publicidade',accountMetrics:{adSpend:100},details:[detail]})).ok).toBe(true);
    expect((await call('capture.ingest',{...base,pageKind:'seller_dashboard',url:'https://vendedores.mercadolivre.com.br/vendas',accountMetrics:{gmv:1000}})).ok).toBe(true);
    const result=(await call('ads.dashboard',{accountId,from,to})).result as any;
    expect(result).toMatchObject({tacosPct:10,items:[{external_id:'C5',signal:'REVIEW_SPEND',verified:true}]});
    const costs={productCostCents:15000,packagingCents:0,shippingCents:0,marketplaceFeesCents:0,taxesCents:0,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0};
    const rec={accountId,snapshotId:result.items[0].id,netAttributedRevenueCents:20000,costs,sourceReference:'Relatório conciliado de campanha',confirmedSameScope:true};
    expect((await call('ads.reconcile',{...rec,costs:{productCostCents:15000}})).ok).toBe(false);
    expect((await call('ads.reconcile',rec)).result).toMatchObject({profitCents:-5000,classification:'REPORTED_ATTRIBUTED_PROFIT'});
    expect((await call('ads.dashboard',{accountId,from,to})).result).toMatchObject({items:[{profitCents:-5000,signal:'REPORTED_NEGATIVE_ATTRIBUTED_PROFIT'}]});

    expect((await call('ads.dashboard',{accountId,from,to,externalId:'C5'})).result).toMatchObject({tacosPct:null});
    db.db.prepare("UPDATE account_snapshots SET evidence_json=? WHERE account_id=? AND page_kind='seller_dashboard'").run(JSON.stringify({filtersAndPeriod:'start_date=2025-01-02|end_date=2025-01-07|status=all'}),accountId);
    expect((await call('ads.dashboard',{accountId,from,to})).result).toMatchObject({tacosPct:null});
  });


  it('orçamento diário autorizado exige baseline, conta e documento novos, sem repetição',async()=>{
    const accountId='acct-budget-5',other='acct-budget-other-5';seedImportAccount(accountId);seedImportAccount(other);
    const campaignRef='C-BUDGET',proposal=(await call('campaign.change.prepare',{accountId,marketplace:'mercado_livre',campaignRef,baseline:{dailyBudgetCents:1000},changes:{dailyBudgetCents:1200},reason:'Teste orçamento'})).result as any;
    const ctx={accountId,campaignRef,sourcePath:'https://vendedores.mercadolivre.com.br/publicidade',documentNonce:'11111111-1111-4111-8111-111111111111',budgetCents:1000,proposalId:proposal.id};
    expect((await call('campaign.budget.claim',{preflightSupported:true,...ctx,confirmed:true})).ok).toBe(false);
    expect((await call('campaign.change.review',{accountId,proposalId:proposal.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(true);
    for(const bad of [{accountId:other},{budgetCents:999},{sourcePath:'https://www.mercadolivre.com.br/publicidade'},{sourcePath:'https://vendedores.mercadolivre.com.br/publicidade?token=abc'},{campaignRef:'OTHER'},{confirmed:false}]){
      expect((await call('campaign.budget.claim',{preflightSupported:true,...ctx,confirmed:true,...bad})).ok).toBe(false);
    }
    expect((await call('campaign.budget.claim',{preflightSupported:true,...ctx,confirmed:true})).ok).toBe(false);
    const limits={maxCampaignDailyBudgetCents:1100,minVariationPriceCents:100,maxVariationPriceCents:100000,maxVariationStock:100,maxVariationPriceChangePct:20};
    expect((await call('operation.limits.set',{accountId,limits,confirmed:true})).ok).toBe(true);
    expect((await call('campaign.budget.claim',{preflightSupported:true,...ctx,confirmed:true})).ok).toBe(false);
    expect((await call('operation.limits.set',{accountId,limits:{...limits,maxCampaignDailyBudgetCents:1500},confirmed:true})).ok).toBe(true);
    expect((await call('campaign.budget.claim',{...ctx,confirmed:true})).ok).toBe(false);
    const claim=await call('campaign.budget.claim',{preflightSupported:true,...ctx,confirmed:true});
    expect(claim.ok).toBe(true);
    const grant=claim.result as any;
    expect(grant).toMatchObject({beforeCents:1000,targetCents:1200,accountId,campaignRef});
    const click={kind:'CAMPAIGN',id:grant.id,token:grant.token};
    expect((await call('control.browser.preflight',{...click,token:'22222222-2222-4222-8222-222222222222'})).ok).toBe(false);
    const stopped=await call('control.emergency.set',{paused:true,expectedRevision:null,confirmed:true});
    expect(stopped.ok).toBe(true);
    expect((await call('control.browser.preflight',click)).error?.code).toBe('BLOCKED_BY_GUARD');
    expect((await call('control.emergency.set',{paused:false,expectedRevision:(stopped.result as {revision:string}).revision,confirmed:true})).ok).toBe(true);
    expect((await call('control.browser.preflight',click)).result).toMatchObject({allowed:true,executionId:grant.id});
    expect((await call('control.browser.preflight',click)).ok).toBe(false);
    expect(db.row('SELECT COUNT(*) n FROM control_browser_clicks WHERE execution_id=?',grant.id)).toMatchObject({n:1});
    expect(db.row("SELECT actor_user_id FROM audit_log WHERE action='CONTROL_BROWSER_CLICK' AND entity_id=?",grant.id)).toMatchObject({actor_user_id:expect.any(String)});

    expect((await call('campaign.budget.claim',{preflightSupported:true,...ctx,confirmed:true})).ok).toBe(false);
    expect((await call('campaign.budget.result',{id:grant.id,token:'22222222-2222-4222-8222-222222222222',outcome:'NEEDS_VERIFICATION',message:'Teste'})).ok).toBe(false);
    expect((await call('campaign.budget.result',{id:grant.id,token:grant.token,outcome:'NEEDS_VERIFICATION',message:'Teste'})).ok).toBe(true);
    expect((await call('campaign.budget.result',{id:grant.id,token:grant.token,outcome:'NEEDS_VERIFICATION',message:'Teste'})).ok).toBe(false);
    expect((await call('campaign.budget.verify',{...ctx,budgetCents:1200})).ok).toBe(false);
    const reload={...ctx,documentNonce:'33333333-3333-4333-8333-333333333333'};
    expect((await call('campaign.budget.verify',{...reload,budgetCents:999})).result).toMatchObject({status:'NEEDS_VERIFICATION',remoteVerified:false});
    expect((await call('campaign.budget.verify',{...reload,budgetCents:1200})).result).toMatchObject({status:'UI_READBACK_MATCHED',remoteVerified:false,uiReadbackMatched:true});
    expect((await call('campaign.budget.verify',{...reload,budgetCents:1200})).ok).toBe(false);
    const measure={accountId,proposalKind:'CAMPAIGN',proposalId:proposal.id};
    expect((await call('operation.measure',{...measure,accountId:other})).result).toMatchObject({status:'EXECUTION_EVIDENCE_REQUIRED'});
    db.db.prepare('UPDATE campaign_budget_executions SET created_at=?,updated_at=? WHERE id=?')
      .run('2025-01-08T12:00:00.000Z','2025-01-09T12:00:00.000Z',grant.id);
    const capture=async (from:string,to:string,at:string,adClicks:number,coverageWarnings?:string)=>{
      const response=await call('capture.ingest',{accountId,marketplace:'mercado_livre',url:ctx.sourcePath,
        pageKind:'seller_ads',sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],
        evidence:{filtersAndPeriod:`start_date=${from}|end_date=${to}|status=all`,...(coverageWarnings?{coverageWarnings}:{})},
        details:[{kind:'AD_CAMPAIGN',externalId:campaignRef,metrics:{adClicks},evidence:{adClicks:`Cliques: ${adClicks}`}}],
      });
      expect(response.ok).toBe(true);
    };
    await capture('2025-01-01','2025-01-07','2025-01-08T10:00:00.000Z',10);
    await capture('2025-01-09','2025-01-15','2025-01-16T10:00:00.000Z',99);
    expect((await call('operation.measure',measure)).result).toMatchObject({status:'INSUFFICIENT_COMPATIBLE_WINDOWS'});
    await capture('2025-01-10','2025-01-16','2025-01-17T10:00:00.000Z',12);
    await capture('2025-01-11','2025-01-17','2025-01-18T10:00:00.000Z',99,'COBERTURA_PARCIAL');
    expect((await call('operation.measure',measure)).result).toMatchObject({
      status:'OBSERVED_CHANGE',executionEvidence:'UI_READBACK_MATCHED',measurementScope:'CAMPAIGN',
      metrics:{adClicks:{before:10,after:12,delta:2}},remoteVerified:false,causalityVerified:false,
    });
    const items=(await call('campaign.budget.list',{accountId})).result as any[];
    expect(items).toHaveLength(1);expect(items[0].status).toBe('UI_READBACK_MATCHED');expect(items[0].token_hash).toBeUndefined();
    expect((await call('campaign.budget.list',{accountId:other})).result).toEqual([]);
  });

  it('autoriza pausa de campanha com orçamento constante e exige estado posterior em outro documento',async()=>{
    const accountId='campaign-status-account',campaignRef='P-1';
    seedImportAccount(accountId);
    const budget={dailyBudgetCents:1000};
    const proposal=(await call('campaign.change.prepare',{accountId,marketplace:'mercado_livre',campaignRef,
      baseline:{...budget,status:'ACTIVE'},changes:{...budget,status:'PAUSED'},reason:'Pausar campanha aprovada'})).result as {id:string};
    expect((await call('campaign.change.review',{accountId,proposalId:proposal.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(true);
    const limit={minVariationPriceCents:100,maxVariationPriceCents:10000,maxVariationStock:50,maxVariationPriceChangePct:20};
    const ctx={accountId,campaignRef,proposalId:proposal.id,sourcePath:'https://vendedores.mercadolivre.com.br/publicidade',
      documentNonce:'11111111-1111-4111-8111-111111111111',budgetCents:1000,campaignStatus:'ACTIVE',confirmed:true};
    expect((await call('operation.limits.set',{accountId,limits:{...limit,maxCampaignDailyBudgetCents:900},confirmed:true})).ok).toBe(true);
    expect((await call('campaign.budget.claim',{...ctx,preflightSupported:true})).ok).toBe(false);
    expect((await call('operation.limits.set',{accountId,limits:{...limit,maxCampaignDailyBudgetCents:1200},confirmed:true})).ok).toBe(true);
    expect((await call('campaign.budget.claim',{preflightSupported:true,...ctx,campaignStatus:undefined})).ok).toBe(false);
    const claimed=await call('campaign.budget.claim',{...ctx,preflightSupported:true});
    expect(claimed.ok).toBe(true);
    const grant=claimed.result as {id:string;token:string};
    expect(grant).toMatchObject({beforeStatus:'ACTIVE',targetStatus:'PAUSED',beforeCents:1000,targetCents:1000});
    expect((await call('campaign.budget.result',{id:grant.id,token:grant.token,outcome:'NEEDS_VERIFICATION',message:'Clique autorizado'})).ok).toBe(true);
    const {confirmed,...verified}=ctx;
    expect((await call('campaign.budget.verify',{...verified,campaignStatus:'PAUSED'})).ok).toBe(false);
    const fresh={...verified,documentNonce:'22222222-2222-4222-8222-222222222222'};
    expect((await call('campaign.budget.verify',fresh)).result).toMatchObject({status:'NEEDS_VERIFICATION'});
    expect((await call('campaign.budget.verify',{...fresh,campaignStatus:'PAUSED',budgetCents:1001})).result).toMatchObject({status:'NEEDS_VERIFICATION'});
    expect((await call('campaign.budget.verify',{...fresh,campaignStatus:'PAUSED'})).result).toMatchObject({status:'UI_READBACK_MATCHED',remoteVerified:false});
  });

  it('autoriza meta ROAS com orçamento constante e exige releitura correspondente',async()=>{
    const accountId='campaign-roas-shop',campaignRef='C-ROAS';seedImportAccount(accountId);
    const base={dailyBudgetCents:1000,roasTargetHundredths:500};
    const proposal=(await call('campaign.change.prepare',{accountId,marketplace:'mercado_livre',campaignRef,baseline:base,changes:{...base,roasTargetHundredths:650},reason:'Alteração de ROAS aprovada'})).result as {id:string};
    expect((await call('campaign.change.review',{accountId,proposalId:proposal.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(true);
    expect((await call('operation.limits.set',{accountId,confirmed:true,limits:{maxCampaignDailyBudgetCents:1200,minVariationPriceCents:100,maxVariationPriceCents:10000,maxVariationStock:50,maxVariationPriceChangePct:20}})).ok).toBe(true);
    const ctx={accountId,campaignRef,proposalId:proposal.id,sourcePath:'https://vendedores.mercadolivre.com.br/publicidade',
      documentNonce:'11111111-1111-4111-8111-111111111111',budgetCents:1000,roasTargetHundredths:500,confirmed:true};
    expect((await call('campaign.budget.claim',{preflightSupported:true,...ctx,roasTargetHundredths:501})).ok).toBe(false);
    const grant=(await call('campaign.budget.claim',{...ctx,preflightSupported:true})).result as {id:string;token:string};
    const changed=await call('control.scope.set',{scope:{kind:'ACCOUNT',ref:accountId,accountId},rule:{...emptyScopeRule(),denied:['CAMPAIGN']},expectedRevision:null,confirmed:true});
    expect(changed.ok).toBe(true);
    expect((await call('control.browser.preflight',{kind:'CAMPAIGN',id:grant.id,token:grant.token})).ok).toBe(false);
    expect(db.row('SELECT execution_id FROM control_browser_clicks WHERE execution_id=?',grant.id)).toBeNull();

    expect(grant).toMatchObject({beforeRoas:500,targetRoas:650,beforeCents:1000,targetCents:1000});
    expect((await call('campaign.budget.result',{id:grant.id,token:grant.token,outcome:'NEEDS_VERIFICATION',message:'Clique autorizado'})).ok).toBe(true);
    const {confirmed,...verified}=ctx;
    expect((await call('campaign.budget.verify',{...verified,roasTargetHundredths:650})).ok).toBe(false);
    const fresh={...verified,documentNonce:'22222222-2222-4222-8222-222222222222',roasTargetHundredths:650};
    expect((await call('campaign.budget.verify',{...fresh,budgetCents:1001})).result).toMatchObject({status:'NEEDS_VERIFICATION'});
    expect((await call('campaign.budget.verify',fresh)).result).toMatchObject({status:'UI_READBACK_MATCHED'});
  });

  it('cria variação legada pela API com loja validada, ID retornado e conferência independente',async()=>{
    const accountId='api-variant-shop',itemId='MLB1234567',listingId='api-item',at='2025-01-01T00:00:00.000Z';
    seedImportAccount(accountId);
    db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(listingId,accountId,'mercado_livre',itemId,'Anúncio','ACTIVE',at,at);
    const option={attributeCombinations:[{id:'COLOR',value_id:'2'}],pictureIds:['PIC1']};
    const draft=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Azul',options:[option],proposedPriceCents:1200,proposedStock:0})).result as {id:string};
    expect((await call('offer.variation.review',{accountId,id:draft.id,decision:'APPROVED',reason:'Teste de revisão'})).ok).toBe(true);
    expect((await call('operation.limits.set',{accountId,confirmed:true,limits:{
      maxCampaignDailyBudgetCents:2000,minVariationPriceCents:500,maxVariationPriceCents:2000,maxVariationStock:10,maxVariationPriceChangePct:20,
    }})).ok).toBe(true);
    const request={accountId,proposalId:draft.id,accessToken:'fixture-token-local',confirmed:true};
    let nickname='outra loja',created=false,postCount=0,failReadback=true,deleted=false,sold=0,deleteCount=0,hideCreated=false,sellerId=23,remoteStock=0,putCount=0;
    const mock=vi.fn(async (url:URL,init:RequestInit)=>{
      expect(url.origin).toBe('https://api.mercadolibre.com');
      expect(init.redirect).toBe('error');
      if(url.pathname==='/users/me')return Response.json({id:23,nickname,site_id:'MLB',tags:[]});
      if(url.pathname==='/items/'+itemId&&init.method==='PUT'){
        putCount++;
        const body=JSON.parse(String(init.body));
        expect(body.variations).toEqual([{id:'41'},{id:'42',available_quantity:3}]);
        remoteStock=3;return Response.json({id:itemId});
      }
      if(url.pathname==='/items/'+itemId)return Response.json({id:itemId,seller_id:sellerId,site_id:'MLB',currency_id:'BRL',status:'active',
        user_product_id:null,pictures:[{id:'PIC1'}],variations:[{id:41,attribute_combinations:[{id:'COLOR',value_id:'1'}]},
          ...(created&&!deleted&&!hideCreated?[{id:42,attribute_combinations:option.attributeCombinations,price:12,available_quantity:remoteStock,sold_quantity:sold}]:[])]});
      if(url.pathname==='/items/'+itemId+'/variations'&&init.method==='POST'){
        postCount++;
        expect(JSON.parse(String(init.body))).toEqual({attribute_combinations:option.attributeCombinations,price:12,available_quantity:0,sold_quantity:0,picture_ids:['PIC1']});
        created=true;return Response.json({id:42},{status:201});
      }
      if(url.pathname==='/items/'+itemId+'/variations/42'){
        if(init.method==='DELETE'){deleteCount++;deleted=true;return new Response(null,{status:204});}
        if(failReadback)throw Error('timeout simulado');
        return Response.json({id:42,price:12,available_quantity:remoteStock,picture_ids:['PIC1'],attribute_combinations:option.attributeCombinations});
      }
      throw Error('rota inesperada');
    });
    vi.stubGlobal('fetch',mock);
    try{
      expect((await call('variation.api.create',request)).ok).toBe(false);
      expect(postCount).toBe(0);
      nickname=accountId;
      const results=await Promise.all([call('variation.api.create',request),call('variation.api.create',request)]);
      expect(results.filter(r=>r.ok)).toHaveLength(1);
      expect(results.find(r=>r.ok)?.result).toMatchObject({status:'NEEDS_VERIFICATION',variationId:'42',remoteVerified:false});
      expect(postCount).toBe(1);
      failReadback=false;
      const {confirmed,...verify}=request;
      hideCreated=true;
      expect((await call('variation.api.verify',verify)).result).toMatchObject({status:'NEEDS_VERIFICATION',variationId:'42',remoteVerified:false});
      hideCreated=false;
      sellerId=24;
      expect((await call('variation.api.verify',verify)).ok).toBe(false);
      sellerId=23;
      expect((await call('variation.api.verify',verify)).result).toMatchObject({status:'REMOTE_VERIFIED',variationId:'42',remoteVerified:true});
      expect(postCount).toBe(1);
      const list=await call('variation.api.list',{accountId});
      expect(list.result).toMatchObject([{proposal_id:draft.id,variation_id:'42',status:'REMOTE_VERIFIED'}]);
      expect((await call('operation.measure',{accountId,proposalId:draft.id,proposalKind:'VARIATION'})).result).toMatchObject({
        status:'API_VARIATION_CONFIRMED',remoteVerified:true,causalityVerified:false,
        createdVariation:{externalId:'42',priceCents:1200,stock:0},
      });
      expect(JSON.stringify(list.result)).not.toContain(request.accessToken);
      const edit=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Editar estoque Azul',
        options:[{editVariationId:'42',beforePriceCents:1200,beforeStock:0}],proposedPriceCents:1200,proposedStock:3})).result as {id:string};
      expect((await call('offer.variation.review',{accountId,id:edit.id,decision:'APPROVED',reason:'Edição autorizada'})).ok).toBe(true);
      const editRequest={...request,proposalId:edit.id};
      remoteStock=1;
      expect((await call('variation.api.editStock',editRequest)).ok).toBe(false);
      expect(putCount).toBe(0);
      remoteStock=0;
      expect((await call('variation.api.editStock',editRequest)).result).toMatchObject({status:'REMOTE_VERIFIED',action:'EDIT_VARIATION',variationId:'42'});
      expect((await call('variation.api.editStock',editRequest)).ok).toBe(false);
      expect(putCount).toBe(1);
      expect((await call('operation.measure',{accountId,proposalId:edit.id,proposalKind:'VARIATION'})).result).toMatchObject({
        status:'API_VARIATION_STOCK_CONFIRMED',editedVariation:{externalId:'42',beforeStock:0,stock:3,priceCents:1200},
      });
      db.db.prepare("UPDATE listing_api_executions SET started_at=?,updated_at=? WHERE proposal_id=?").run('2025-01-08T12:00:00.000Z','2025-01-08T13:00:00.000Z',edit.id);
      const insertMetric=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
      insertMetric.run('api-before',listingId,accountId,'2025-01-07T23:59:59.999Z','2025-01-07T23:59:59.999Z',JSON.stringify({orders:10}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-01|end_date=2025-01-07|status=all'}));
      expect((await call('operation.measure',{accountId,proposalId:edit.id,proposalKind:'VARIATION'})).result).toMatchObject({measurementStatus:'INSUFFICIENT_COMPATIBLE_WINDOWS',remoteVerified:true,metrics:null});
      insertMetric.run('api-after',listingId,accountId,'2025-01-16T12:00:00.000Z','2025-01-16T12:00:00.000Z',JSON.stringify({orders:12}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-09|end_date=2025-01-15|status=all'}));
      expect((await call('operation.measure',{accountId,proposalId:edit.id,proposalKind:'VARIATION'})).result).toMatchObject({status:'API_VARIATION_STOCK_CONFIRMED',measurementStatus:'OBSERVED_CHANGE',measurementScope:'LISTING',metrics:{orders:{before:10,after:12,deltaPct:20}},remoteVerified:true,causalityVerified:false});
      remoteStock=0;
      const removal=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Remover Azul',
        options:[{removeVariationId:'42'}],proposedPriceCents:1200,proposedStock:0})).result as {id:string};
      expect((await call('offer.variation.review',{accountId,id:removal.id,decision:'APPROVED',reason:'Remoção autorizada'})).ok).toBe(true);
      const remove={...request,proposalId:removal.id};
      sold=1;
      expect((await call('variation.api.remove',remove)).ok).toBe(false);
      expect(deleteCount).toBe(0);
      sold=0;
      expect((await call('variation.api.remove',remove)).result).toMatchObject({status:'REMOTE_VERIFIED',action:'REMOVE_VARIATION',variationId:'42'});
      expect((await call('variation.api.remove',remove)).ok).toBe(false);
      expect(deleteCount).toBe(1);
      expect((await call('operation.measure',{accountId,proposalId:removal.id,proposalKind:'VARIATION'})).result).toMatchObject({
        status:'API_VARIATION_REMOVAL_CONFIRMED',removedVariation:{externalId:'42'},
      });

    }finally{
      vi.unstubAllGlobals();
    }
  });

  it('cria condição de venda User Products sem duplicar estoque ou aceitar oferta de outra loja',async()=>{
    const accountId='api-up-shop',itemId='MLB1234567',newId='MLB1234568',listingId='api-up-item',upId='MLBU1234567',at='2025-01-01T00:00:00.000Z';
    seedImportAccount(accountId);
    db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',itemId,'Anúncio UP','ACTIVE',at,at);
    const option={userProductId:upId,categoryId:'MLB1234',listingTypeId:'gold_pro',beforePriceCents:1000,beforeStock:3};
    const draft=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Oferta premium',options:[option],proposedPriceCents:1200,proposedStock:3})).result as {id:string};
    expect((await call('offer.variation.review',{accountId,id:draft.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(true);
    expect((await call('operation.limits.set',{accountId,confirmed:true,limits:{maxCampaignDailyBudgetCents:2000,minVariationPriceCents:500,maxVariationPriceCents:2000,maxVariationStock:10,maxVariationPriceChangePct:20}})).ok).toBe(true);
    let owner=24,created=false,posts=0,readback=false,total=1;
    const source={id:itemId,seller_id:23,site_id:'MLB',currency_id:'BRL',user_product_id:upId,category_id:'MLB1234',listing_type_id:'gold_special',buying_mode:'buy_it_now',condition:'new',catalog_listing:false,price:10,available_quantity:3,status:'active',variations:[],channels:['marketplace']};
    vi.stubGlobal('fetch',vi.fn(async(url:URL,init:RequestInit)=>{
      if(url.pathname==='/users/me')return Response.json({id:23,nickname:accountId,site_id:'MLB',tags:['user_product_seller']});
      if(url.pathname==='/items/'+itemId)return Response.json(source);
      if(url.pathname==='/user-products/'+upId)return Response.json({id:upId,user_id:owner,site_id:'MLB'});
      if(url.pathname==='/users/23/items/search')return Response.json({seller_id:23,results:[itemId],paging:{offset:0,total}});
      if(url.pathname==='/user-products/'+upId+'/items'&&init.method==='POST'){
        posts++;expect(JSON.parse(String(init.body))).toEqual({price:12,category_id:'MLB1234',currency_id:'BRL',buying_mode:'buy_it_now',listing_type_id:'gold_pro',channels:['marketplace'],catalog_listing:false});
        created=true;return Response.json({id:newId},{status:201});
      }
      if(url.pathname==='/items/'+newId&&created)return Response.json({...source,id:newId,price:12,listing_type_id:'gold_pro',seller_id:readback?23:24});
      throw Error('rota inesperada');
    }));
    try{
      const request={accountId,proposalId:draft.id,accessToken:'fixture-token-local',confirmed:true};
      expect((await call('variation.api.createUpOffer',request)).ok).toBe(false);expect(posts).toBe(0);
      owner=23;total=51;
      expect((await call('variation.api.createUpOffer',request)).ok).toBe(false);expect(posts).toBe(0);
      total=1;
      const results=await Promise.all([call('variation.api.createUpOffer',request),call('variation.api.createUpOffer',request)]);
      expect(results.filter(r=>r.ok)).toHaveLength(1);expect(posts).toBe(1);
      expect(results.find(r=>r.ok)?.result).toMatchObject({status:'NEEDS_VERIFICATION',variationId:newId,action:'CREATE_UP_OFFER'});
      const {confirmed,...verify}=request;readback=true;
      expect((await call('variation.api.verify',verify)).result).toMatchObject({status:'REMOTE_VERIFIED',variationId:newId});
      expect((await call('operation.measure',{accountId,proposalId:draft.id,proposalKind:'VARIATION'})).result).toMatchObject({status:'API_UP_OFFER_CONFIRMED',measurementScope:'USER_PRODUCT_ORIGINAL_VS_OFFER',createdOffer:{externalId:newId,stock:3},metrics:null,causalityVerified:false});
      const again=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Outra proposta da mesma oferta',options:[option],proposedPriceCents:1200,proposedStock:3})).result as {id:string};
      expect((await call('offer.variation.review',{accountId,id:again.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(true);
      expect((await call('variation.api.createUpOffer',{...request,proposalId:again.id})).ok).toBe(false);
      expect(posts).toBe(1);
    }finally{vi.unstubAllGlobals();}
  });

  it('autoriza variação simples e duplicação apenas com proposta, contexto e limites correspondentes',async()=>{
    const accountId='acct-browser-listing',other='acct-browser-other';seedImportAccount(accountId);seedImportAccount(other);
    const listingId='browser-listing',externalListingId='MLB1234567',at='2025-01-07T23:59:59.999Z';
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',externalListingId,'Teste','ACTIVE',at,at);
    db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES (?,?,?,?,?,?,?,?)').run('browser-baseline',listingId,accountId,at,at,'{}','A_PRIMARY_UI','{}');
    const proposal=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Cor',options:[{name:'Azul'}],proposedPriceCents:1200,proposedStock:5})).result as any;
    expect((await call('offer.variation.review',{accountId,id:proposal.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(true);
    const ctx={accountId,externalListingId,action:'CREATE_VARIATION',sourcePath:'https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/MLB1234567',documentNonce:'11111111-1111-4111-8111-111111111111',proposalId:proposal.id,confirmed:true};
    expect((await call('listing.browser.claim',{...ctx,preflightSupported:true})).ok).toBe(false);
    const limits={maxCampaignDailyBudgetCents:1500,minVariationPriceCents:100,maxVariationPriceCents:100000,maxVariationStock:100,maxVariationPriceChangePct:20};
    expect((await call('operation.limits.set',{accountId,limits,confirmed:true})).ok).toBe(true);
    for(const bad of [{accountId:other},{externalListingId:'MLB7654321'},{action:'EDIT_VARIATION'},{confirmed:false},{sourcePath:'https://www.mercadolivre.com.br/vendas/anuncios/editar/MLB1234567'}]){
      expect((await call('listing.browser.claim',{preflightSupported:true,...ctx,...bad})).ok).toBe(false);
    }
    const claim=await call('listing.browser.claim',{...ctx,preflightSupported:true});expect(claim.ok).toBe(true);
    const grant=claim.result as any;expect(grant.plan).toEqual({name:'Cor',option:'Azul',priceCents:1200,stock:5});
    expect((await call('control.browser.preflight',{kind:'LISTING',id:grant.id,token:grant.token})).result).toMatchObject({allowed:true});
    expect((await call('listing.browser.claim',{...ctx,preflightSupported:true})).ok).toBe(false);
    expect((await call('listing.browser.result',{id:grant.id,token:grant.token,outcome:'NEEDS_VERIFICATION',message:'Teste'})).ok).toBe(true);
    expect((await call('listing.browser.verify',{accountId,proposalId:proposal.id,observedExternalId:'V1'})).ok).toBe(false);
    expect((await call('listing.browser.list',{accountId:other})).result).toEqual([]);
    const duplicate=(await call('listing.change.prepare',{accountId,listingId,kind:'DUPLICATE',reason:'Teste duplicação'})).result as any;
    expect((await call('listing.change.review',{accountId,id:duplicate.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(true);
    const duplicateCtx={...ctx,proposalId:duplicate.id,action:'DUPLICATE',sourcePath:'https://vendedores.mercadolivre.com.br/vendas/anuncios'};
    expect((await call('listing.browser.claim',{...duplicateCtx,preflightSupported:true})).ok).toBe(false);
    db.db.prepare("UPDATE listing_browser_executions SET status='CANDIDATE_OBSERVED' WHERE id=?").run(grant.id);
    const duplication=await call('listing.browser.claim',{...duplicateCtx,preflightSupported:true});expect(duplication.ok).toBe(true);
    expect((duplication.result as any).plan).toEqual({originalTitle:'Teste'});
    const d=(duplication.result as any);
    expect((await call('control.browser.preflight',{kind:'LISTING',id:d.id,token:d.token})).result).toMatchObject({allowed:true});
    expect((await call('listing.browser.result',{id:d.id,token:d.token,outcome:'NEEDS_VERIFICATION',message:'Teste',duplicateReceipt:'Anúncio MLB1234567 duplicado com sucesso. Novo anúncio: MLB9876543'})).ok).toBe(true);
    expect((await call('listing.browser.verify',{accountId,proposalId:duplicate.id,observedExternalId:externalListingId})).ok).toBe(false);
    db.db.prepare("UPDATE listing_browser_executions SET created_at=?,updated_at=? WHERE id=?").run('2025-01-08T12:00:00.000Z','2025-01-08T13:00:00.000Z',d.id);
    const insertCopy=db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
    const insertSnap=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
    const captured='2025-01-16T12:00:00.000Z';
    insertCopy.run('wrong-copy',accountId,'mercado_livre','MLB8888888','Teste','ACTIVE',captured,captured);
    insertSnap.run('wrong-copy-snap','wrong-copy',accountId,captured,captured,'{}','A_PRIMARY_UI','{}');
    expect((await call('listing.browser.verify',{accountId,proposalId:duplicate.id,observedExternalId:'MLB8888888'})).ok).toBe(false);
    insertCopy.run('right-copy',accountId,'mercado_livre','MLB9876543','Teste','ACTIVE',captured,captured);
    insertSnap.run('right-copy-snap','right-copy',accountId,captured,captured,JSON.stringify({orders:12}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-09|end_date=2025-01-15|status=all'}));
    expect((await call('listing.browser.verify',{accountId,proposalId:duplicate.id,observedExternalId:'MLB9876543'})).result).toMatchObject({status:'UI_READBACK_MATCHED',duplicateOriginObserved:true,remoteVerified:false});
    db.db.prepare("UPDATE listing_browser_executions SET updated_at=? WHERE id=?").run('2025-01-08T13:00:00.000Z',d.id);
    db.db.prepare("UPDATE listing_snapshots SET metrics_json=?,evidence_json=? WHERE id=?").run(JSON.stringify({orders:10}),JSON.stringify({filtersAndPeriod:'start_date=2025-01-01|end_date=2025-01-07|status=all'}),'browser-baseline');
    expect((await call('operation.measure',{accountId,proposalKind:'LISTING_CHANGE',proposalId:duplicate.id})).result).toMatchObject({status:'DUPLICATE_STATE_CONFIRMED',measurementStatus:'OBSERVED_CHANGE',measurementScope:'DUPLICATE_ORIGINAL_VS_COPY',metrics:{orders:{before:10,after:12,deltaPct:20}},remoteVerified:false,causalityVerified:false});
    const rows=(await call('listing.browser.list',{accountId})).result as any[];
    expect(rows).toHaveLength(2);expect(rows.every(row=>row.token_hash===undefined)).toBe(true);
  });

  it('confere relatos de variação e duplicação com capturas posteriores da mesma loja',async()=>{
    const accountId='receipt-shop',other='receipt-other';
    seedImportAccount(accountId);seedImportAccount(other);
    const before='2025-01-07T12:00:00.000Z',performedAt='2025-01-08T12:00:00.000Z',after='2025-01-09T12:00:00.000Z';
    const parent='MLB1234567',listingId='receipt-original';
    const insertListing=db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)');
    insertListing.run(listingId,accountId,'mercado_livre',parent,'Produto','ACTIVE',before,before);
    const prepared=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Azul',options:[{externalId:'V1',beforePriceCents:1000,beforeStock:2}],proposedPriceCents:1200,proposedStock:5})).result as {id:string};
    expect((await call('offer.variation.review',{accountId,id:prepared.id,decision:'APPROVED',reason:'Teste de revisão'})).ok).toBe(true);
    db.db.prepare('UPDATE offer_variation_proposals SET updated_at=? WHERE id=?').run(before,prepared.id);
    const receipt={accountId,proposalKind:'VARIATION',proposalId:prepared.id,performedAt,evidenceReference:'Relatório do vendedor',confirmedManualExecution:true};
    expect((await call('operation.receipt.record',receipt)).ok).toBe(true);
    const verify={accountId,proposalKind:'VARIATION',proposalId:prepared.id,observedExternalId:'V1'};
    const capture=(shop:string,externalId:string,parentExternalId:string,at:string,price:number,stockAvailable:number)=>call('capture.ingest',{
      marketplace:'mercado_livre',accountId:shop,pageKind:'seller_listings',url:'https://vendedores.mercadolivre.com.br/anuncios',
      sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],
      details:[{kind:'LISTING_VARIANT',externalId,parentExternalId,label:'Azul',metrics:{price,stockAvailable},evidence:{price:'Preço: R$ '+price,stockAvailable:'Estoque: '+stockAvailable}}],
    });
    expect((await capture(accountId,'V1',parent,before,10,2)).ok).toBe(true);
    expect((await capture(other,'V1',parent,after,12,5)).ok).toBe(true);
    expect((await capture(accountId,'V1','MLB7654321',after,12,5)).ok).toBe(true);
    expect((await call('operation.receipt.verify',verify)).ok).toBe(false);
    expect((await capture(accountId,'V1',parent,after,12,5)).ok).toBe(true);
    expect((await call('operation.receipt.verify',{...verify,accountId:other})).ok).toBe(false);
    expect((await call('operation.receipt.verify',verify)).result).toMatchObject({status:'UI_READBACK_MATCHED',observedExternalId:'V1',remoteVerified:false});
    expect((await call('operation.receipt.verify',verify)).ok).toBe(false);
    expect((await call('operation.receipt.list',{accountId})).result).toMatchObject([{status:'HUMAN_REPORTED',observation:{status:'UI_READBACK_MATCHED'}}]);

    const measurement={accountId,proposalKind:'VARIATION',proposalId:prepared.id};
    expect((await call('operation.measure',measurement)).result).toMatchObject({
      status:'VARIATION_STATE_OBSERVED',metrics:null,remoteVerified:false,causalityVerified:false,
      variationObservation:{externalId:'V1',before:{priceCents:1000,stock:2},after:{priceCents:1200,stock:5}},
    });
    expect((await capture(accountId,'V1',parent,'2025-01-10T12:00:00.000Z',13,9)).ok).toBe(true);
    expect((await call('operation.measure',measurement)).result).toMatchObject({variationObservation:{after:{priceCents:1200,stock:5}}});

    db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES (?,?,?,?,?,?,?,?)').run('receipt-original-snapshot',listingId,accountId,before,before,'{}','A_PRIMARY_UI','{}');
    const duplicate=(await call('listing.change.prepare',{accountId,listingId,kind:'DUPLICATE',reason:'Teste de duplicação'})).result as {id:string};
    expect((await call('listing.change.review',{accountId,id:duplicate.id,decision:'APPROVED',reason:'Teste de revisão'})).ok).toBe(true);
    db.db.prepare('UPDATE listing_change_proposals SET updated_at=? WHERE id=?').run(before,duplicate.id);
    const duplication={...receipt,proposalKind:'LISTING_CHANGE',proposalId:duplicate.id};
    expect((await call('operation.receipt.record',duplication)).ok).toBe(true);
    expect((await call('operation.receipt.verify',{accountId,proposalKind:'LISTING_CHANGE',proposalId:duplicate.id,observedExternalId:parent})).ok).toBe(false);
    const copy='MLB3456789';
    expect((await call('capture.ingest',{marketplace:'mercado_livre',accountId,pageKind:'seller_listings',url:'https://vendedores.mercadolivre.com.br/anuncios',sourceClass:'A_PRIMARY_UI',referenceAt:after,collectedAt:after,method:'content_script_dom',listings:[{listingId:copy,title:'Produto',price:12}]})).ok).toBe(true);
    expect((await call('operation.receipt.verify',{accountId,proposalKind:'LISTING_CHANGE',proposalId:duplicate.id,observedExternalId:copy})).result).toMatchObject({status:'CANDIDATE_OBSERVED',observedExternalId:copy,remoteVerified:false});
    const second=(await call('listing.change.prepare',{accountId,listingId,kind:'DUPLICATE',reason:'Segunda proposta de duplicação'})).result as {id:string};
    expect((await call('listing.change.review',{accountId,id:second.id,decision:'APPROVED',reason:'Teste de revisão'})).ok).toBe(true);
    db.db.prepare('UPDATE listing_change_proposals SET updated_at=? WHERE id=?').run(before,second.id);
    expect((await call('operation.receipt.record',{...duplication,proposalId:second.id})).ok).toBe(true);
    expect((await call('operation.receipt.verify',{accountId,proposalKind:'LISTING_CHANGE',proposalId:second.id,observedExternalId:copy})).ok).toBe(false);
    const candidateMeasure={accountId,proposalKind:'LISTING_CHANGE',proposalId:duplicate.id};
    expect((await call('operation.measure',candidateMeasure)).result).toMatchObject({
      status:'CANDIDATE_STATE_OBSERVED',metrics:null,remoteVerified:false,causalityVerified:false,
      candidateObservation:{externalId:copy,priceCents:1200,stock:null},
    });
    expect((await call('operation.measure',{...candidateMeasure,accountId:other})).result)
      .toMatchObject({status:'EXECUTION_EVIDENCE_REQUIRED'});

  });

  it('persiste a captura exata antes e depois de uma edição assistida de variação',async()=>{
    const accountId='assisted-variation-edit';
    seedImportAccount(accountId);
    const listingId='assisted-variation-parent',externalListingId='MLB1234567',variationId='V1';
    const sourcePath='https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/'+externalListingId;
    const capture=(at:string,price:number,stock:number,coverageWarnings?:string)=>call('capture.ingest',{
      accountId,marketplace:'mercado_livre',url:sourcePath,pageKind:'seller_listing_edit',sourceClass:'A_PRIMARY_UI',
      referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],
      evidence:coverageWarnings?{coverageWarnings}:{},
      details:[{kind:'LISTING_VARIANT',externalId:variationId,parentExternalId:externalListingId,label:'Azul',
        metrics:{price,stockAvailable:stock},evidence:{price:'Preço: '+price,stockAvailable:'Estoque: '+stock}}],
    });
    const at='2025-01-01T12:00:00.000Z';
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(listingId,accountId,'mercado_livre',externalListingId,'Anúncio','ACTIVE',at,at);
    const prepared=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Azul',
      options:[{externalId:variationId,beforePriceCents:1000,beforeStock:3}],proposedPriceCents:1200,proposedStock:0})).result as {id:string};
    expect((await call('offer.variation.review',{accountId,id:prepared.id,decision:'APPROVED',reason:'Teste de revisão'})).ok).toBe(true);
    const limits={maxCampaignDailyBudgetCents:1500,minVariationPriceCents:100,maxVariationPriceCents:100000,maxVariationStock:100,maxVariationPriceChangePct:25};
    expect((await call('operation.limits.set',{accountId,limits,confirmed:true})).ok).toBe(true);
    const context={accountId,externalListingId,action:'EDIT_VARIATION',variationId,variationLabel:'Azul',beforePriceCents:1000,beforeStock:3,
      sourcePath,documentNonce:'11111111-1111-4111-8111-111111111111',proposalId:prepared.id,confirmed:true};
    expect((await capture(at,10,3,'COBERTURA_PARCIAL')).ok).toBe(true);
    expect((await call('listing.browser.claim',{...context,preflightSupported:true})).ok).toBe(false);
    const baselineAt='2025-01-02T12:00:00.000Z';
    expect((await capture(baselineAt,10,3)).result).toMatchObject({detailRowsIngested:1});
    const claim=await call('listing.browser.claim',{...context,preflightSupported:true});
    expect(claim.ok).toBe(true);
    const grant=claim.result as {id:string;token:string;plan:{baselineSnapshotId:string}};
    expect(grant.plan.baselineSnapshotId).toBeTruthy();
    expect((await call('listing.browser.result',{id:grant.id,token:grant.token,outcome:'NEEDS_VERIFICATION',message:'Salvamento acionado'})).ok).toBe(true);
    db.db.prepare('UPDATE listing_browser_executions SET created_at=?,updated_at=? WHERE id=?')
      .run('2025-01-04T12:00:00.000Z','2025-01-05T12:00:00.000Z',grant.id);
    expect((await capture('2025-01-03T12:00:00.000Z',9,8)).ok).toBe(true);
    const observedAt='2025-01-06T12:00:00.000Z';
    expect((await capture(observedAt,12,0)).result).toMatchObject({detailRowsIngested:1});
    expect((await call('listing.browser.verify',{accountId,proposalId:prepared.id,observedExternalId:variationId})).result)
      .toMatchObject({status:'UI_READBACK_MATCHED',baselineSnapshotId:grant.plan.baselineSnapshotId,remoteVerified:false});
    expect((await call('operation.measure',{accountId,proposalId:prepared.id,proposalKind:'VARIATION'})).result)
      .toMatchObject({status:'VARIATION_STATE_OBSERVED',variationObservation:{
        externalId:variationId,before:{capturedAt:baselineAt,priceCents:1000,stock:3},after:{capturedAt:observedAt,priceCents:1200,stock:0},
      }});
  });

  it('protege propostas de capa e variação por conta, aprovação e relato humano sem simular execução',async()=>{
    const accountId='acct-ops-5',other='acct-ops-other-5';seedImportAccount(accountId);seedImportAccount(other);
    const listingId='listing-ops-5',at='2025-01-07T23:59:59.999Z';
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB-OPS5','Teste','ACTIVE',at,at);
    const insert=db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES (?,?,?,?,?,?,?,?)');
    insert.run('ops-before',listingId,accountId,at,at,JSON.stringify({orders:10,gmv:100}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-01|end_date=2025-01-07|status=all'}));
    const media=(await call('media.add',{accountId,filename:'pixel.png',mimeType:'image/png',base64:'iVBORw0KGgo='})).result as any;
    const mediaId=media.id;
    const payload={accountId,listingId,kind:'COVER',mediaId,reason:'Teste de capa'};
    expect((await call('listing.change.prepare',{...payload,accountId:other})).ok).toBe(false);
    const prepared=await call('listing.change.prepare',payload);
    expect(prepared.ok).toBe(true);
    const id=(prepared.result as any).id;
    const receipt={accountId,proposalKind:'LISTING_CHANGE',proposalId:id,performedAt:'2025-01-08T12:00:00.000Z',evidenceReference:'Relatório de alteração',confirmedManualExecution:true};
    expect((await call('operation.receipt.record',receipt)).ok).toBe(false);
    expect((await call('listing.change.review',{accountId:other,id,decision:'APPROVED',reason:'Teste'})).ok).toBe(false);
    expect((await call('listing.change.review',{accountId,id,decision:'APPROVED',reason:'Teste'})).result).toMatchObject({status:'APPROVED',published:false});
    expect((await call('listing.change.review',{accountId,id,decision:'REJECTED',reason:'Teste'})).ok).toBe(false);
    db.db.prepare('UPDATE listing_change_proposals SET updated_at=? WHERE id=?').run('2025-01-08T10:00:00.000Z',id);
    expect((await call('operation.receipt.record',{...receipt,accountId:other})).ok).toBe(false);
    expect((await call('operation.receipt.record',receipt)).result).toMatchObject({status:'HUMAN_REPORTED',remoteVerified:false});
    expect((await call('operation.receipt.record',receipt)).ok).toBe(false);
    expect((await call('operation.receipt.list',{accountId:other})).result).toEqual([]);
    expect((await call('operation.measure',{accountId,proposalKind:'LISTING_CHANGE',proposalId:id})).result).toMatchObject({status:'INSUFFICIENT_COMPATIBLE_WINDOWS',remoteVerified:false});
    const after='2025-01-16T12:00:00.000Z';
    insert.run('ops-after',listingId,accountId,after,after,JSON.stringify({orders:12,gmv:120}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-09|end_date=2025-01-15|status=all'}));
    expect((await call('operation.measure',{accountId,proposalKind:'LISTING_CHANGE',proposalId:id})).result).toMatchObject({status:'OBSERVED_CHANGE',metrics:{orders:{before:10,after:12,deltaPct:20}},remoteVerified:false,causalityVerified:false});
    const campaign=(await call('campaign.change.prepare',{accountId,marketplace:'mercado_livre',campaignRef:'C-OPS',baseline:{budget:10},changes:{budget:15},reason:'Revisão de teste'})).result as any;
    expect((await call('campaign.change.review',{accountId:other,proposalId:campaign.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(false);
    expect((await call('campaign.change.review',{accountId,proposalId:campaign.id,decision:'APPROVED',reason:'Teste'})).result).toMatchObject({status:'APPROVED',changedRemotely:false});
    expect((await call('campaign.change.review',{accountId,proposalId:campaign.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(false);
    const variant=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Cor',options:[{name:'Azul'}]})).result as any;
    expect((await call('offer.variation.update',{accountId:other,id:variant.id,variationName:'Cor',options:[{name:'Preto'}]})).ok).toBe(false);
    expect((await call('offer.variation.update',{accountId,id:variant.id,variationName:'Cor',options:[{name:'Preto'}]})).result).toMatchObject({status:'DRAFT',published:false});
    expect((await call('offer.variation.delete',{accountId,id:variant.id})).ok).toBe(true);
    expect((await call('offer.variation.list',{accountId})).result).toEqual([]);
    const next=(await call('offer.variation.prepare',{accountId,listingId,variationName:'Tamanho',options:[{name:'M'}]})).result as any;
    expect((await call('offer.variation.review',{accountId:other,id:next.id,decision:'APPROVED',reason:'Teste'})).ok).toBe(false);
    expect((await call('offer.variation.review',{accountId,id:next.id,decision:'APPROVED',reason:'Teste'})).result).toMatchObject({status:'APPROVED',published:false});
    expect((await call('offer.variation.delete',{accountId,id:next.id})).ok).toBe(false);

  });

  it('armazena reclamações e motivos de devolução com deduplicação e redação de PII', async () => {
    seedImportAccount('acct-voc');
    const inserted = await call('voc.ingestBatch', { accountId: 'acct-voc', items: [
      { kind: 'COMPLAINT', text: 'Meu pedido atrasou, contato teste@example.com', externalRef: 'complaint-1' },
      { kind: 'RETURN_REASON', text: 'Produto chegou quebrado', externalRef: 'return-1' },
      { kind: 'COMPLAINT', text: 'Meu pedido atrasou, contato teste@example.com', externalRef: 'complaint-1' },
    ] });
    expect(inserted.ok).toBe(true);
    expect((inserted.result as any).inserted).toBe(2);
    expect((inserted.result as any).duplicates).toBe(1);
    const rows = db.rows<{ kind: string; text_redacted: string }>('SELECT kind,text_redacted FROM customer_voice_items WHERE account_id=? ORDER BY kind', 'acct-voc');
    expect(rows.some((row) => row.kind === 'COMPLAINT' && row.text_redacted.includes('[email]'))).toBe(true);
    expect(rows.some((row) => row.kind === 'RETURN_REASON')).toBe(true);
  });

  it('executa schedules vencidos em ciclos controlados e registra execuções', async () => {
    seedImportAccount('acct-schedule');
    const analysis = await call('analysis.schedule.create', { accountId: 'acct-schedule', mode: 'RAPIDA', days: 7, cadence: 'daily' });
    const report = await call('report.schedule.create', { accountId: 'acct-schedule', reportType: 'EXECUTIVO', format: 'json', cadence: 'daily' });
    expect(analysis.ok && report.ok).toBe(true);
    db.db.prepare("UPDATE analysis_schedules SET next_run_at='2000-01-01T00:00:00.000Z' WHERE id=?").run((analysis.result as any).id);
    db.db.prepare("UPDATE report_schedules SET next_run_at='2000-01-01T00:00:00.000Z' WHERE id=?").run((report.result as any).id);
    const processed = await service.processScheduledWork();
    expect(processed.analyses).toBe(1);
    expect(processed.reports).toBe(1);
    const runs = await call('report.schedule.runs', { scheduleId: (report.result as any).id });
    expect((runs.result as any[])).toHaveLength(1);
    expect((runs.result as any[])[0].status).toBe('COMPLETED');
  });

  it('importa texto de PDF digital apenas para staging e preserva revisão manual', async () => {
    seedImportAccount('acct-pdf');
    const pdf = '%PDF-1.4\n1 0 obj << >> stream\nBT /F1 12 Tf (Relatorio mensal) Tj ET\nendstream\nendobj\n%%EOF';
    const imported = await call('connector.import', { accountId: 'acct-pdf', fileName: 'relatorio.pdf', fileType: 'pdf', base64: Buffer.from(pdf, 'latin1').toString('base64') });
    expect(imported.ok).toBe(true);
    expect((imported.result as any).staged).toBe(true);
    expect((imported.result as any).status).toBe('PENDENTE_VALIDACAO');
    expect((imported.result as any).extractedTextChars).toBeGreaterThan(0);
    const job = db.row<{ status: string }>('SELECT status FROM import_jobs WHERE id=?', (imported.result as any).jobId);
    expect(job?.status).toBe('PENDENTE_VALIDACAO');
  });

  it('registra conectores externos como não conectados enquanto faltarem adapters OAuth/API', async () => {
    const registry = db.rows<{ id: string; status: string }>('SELECT id,status FROM connector_registry WHERE id IN (\'google_analytics4\',\'google_search_console\',\'google_trends_public\') ORDER BY id');
    expect(registry).toHaveLength(3);
    expect(registry.every((row) => row.status === 'NAO_CONECTADO')).toBe(true);
  });
});

describe('restauração segura de backup', () => {
  it('não reativa sessões do backup depois de restaurar', async () => {
    const backup = db.backup('sessão antiga');
    db.db.prepare("UPDATE auth_sessions SET revoked_at=?").run(new Date().toISOString());
    db.restoreBackup(backup.id);
    expect((await call('account.list')).error?.code).toBe('UNAUTHORIZED');
    const login = await call('auth.login', { email: 'admin@local.test', password: 'senha-forte-123' }, false);
    expect((login.result as { ok: boolean }).ok).toBe(true);
  });

  it('recusa restauração com leitor WAL ativo sem apagar o banco original', () => {
    db.db.exec('CREATE TABLE restore_busy_probe (value TEXT NOT NULL)');
    db.db.prepare('INSERT INTO restore_busy_probe VALUES (?)').run('antigo');
    const backup = db.backup('leitor ativo');
    const reader = new LocalDatabase({ file: db.file });
    try {
      reader.db.exec('BEGIN');
      reader.db.prepare('SELECT * FROM restore_busy_probe').all();
      db.db.prepare('UPDATE restore_busy_probe SET value=?').run('atual');
      db.db.exec('PRAGMA busy_timeout=50');
      expect(() => db.restoreBackup(backup.id)).toThrow(/ocupado/);
      expect(db.row<{value:string}>('SELECT value FROM restore_busy_probe')?.value).toBe('atual');
    } finally { reader.db.exec('ROLLBACK'); reader.close(); }
  });

  it('restaura somente backup registrado e validado, preservando o estado anterior', () => {
    db.db.exec('CREATE TABLE restore_probe (value TEXT NOT NULL)');
    db.db.prepare('INSERT INTO restore_probe(value) VALUES (?)').run('estado-original');
    const backup = db.backup('teste de restauração');
    db.db.prepare('UPDATE restore_probe SET value=?').run('estado-posterior');
    const restored = db.restoreBackup(backup.id);
    expect(db.row<{value:string}>('SELECT value FROM restore_probe')?.value).toBe('estado-original');
    expect(restored.integrity.ok).toBe(true);
    expect(restored.previousFile.endsWith('.bak')).toBe(true);
  });

  it('recusa backup adulterado pelo checksum registrado', () => {
    const backup = db.backup('teste checksum');
    writeFileSync(backup.path, 'arquivo alterado');
    expect(() => db.restoreBackup(backup.id)).toThrow(/checksum/);
  });

  it('expõe restauração por IPC apenas com confirmação explícita', async () => {
    db.db.exec('CREATE TABLE restore_ipc_probe (value TEXT NOT NULL)');
    db.db.prepare('INSERT INTO restore_ipc_probe(value) VALUES (?)').run('valor salvo');
    const backup = db.backup('teste IPC restore');
    db.db.prepare('UPDATE restore_ipc_probe SET value=?').run('valor novo');
    const rejected = await call('backup.restore', { backupId: backup.id, confirmed: false });
    expect(rejected.ok).toBe(false);
    const result = await call('backup.restore', { backupId: backup.id, confirmed: true });
    expect(result.ok).toBe(true);
    expect(db.row<{value:string}>('SELECT value FROM restore_ipc_probe')?.value).toBe('valor salvo');
  });
});

describe('evidência em snapshots individuais', () => {
  it('preserva rótulos financeiros e filtros/período em snapshots de anúncio', async () => {
    seedImportAccount('acct-listing-evidence');
    const at = '2026-11-26T15:00:00.000Z';
    const captured = await call('capture.ingest', {
      marketplace: 'mercado_livre', accountId: 'acct-listing-evidence', pageKind: 'product_detail',
      url: 'https://www.mercadolivre.com.br/anuncio/ML-TESTE-001', sourceClass: 'A_PRIMARY_UI',
      referenceAt: at, collectedAt: at, method: 'content_script_dom',
      listings: [{ listingId: 'ML-TESTE-001', title: 'Produto teste', gmv: 1200, netRevenue: 1080, commission: 72 }],
      evidence: { gmv: 'Faturamento bruto', netRevenue: 'Receita líquida', commission: 'Comissão', filtersAndPeriod: '["Período=Últimos 7 dias"]' },
    });
    expect(captured.ok).toBe(true);
    const row = db.row<{ evidence_json: string; metrics_json: string }>(
      'SELECT evidence_json,metrics_json FROM listing_snapshots WHERE account_id=?', 'acct-listing-evidence',
    );
    expect(JSON.parse(row!.evidence_json)).toMatchObject({
      gmv: 'Faturamento bruto', netRevenue: 'Receita líquida', commission: 'Comissão',
      filtersAndPeriod: '["Período=Últimos 7 dias"]',
    });
    expect(JSON.parse(row!.metrics_json)).toMatchObject({ gmv: 1200, netRevenue: 1080, commission: 72 });
  });
});

describe('captura Growth por anúncio',()=>{
  it('persiste novos indicadores com evidência individual, sem copiar para o anúncio vizinho',async()=>{
    seedImportAccount('acct-growth-funnel');
    const at='2025-01-20T12:00:00.000Z';
    const captured=await call('capture.ingest',{
      marketplace:'mercado_livre',accountId:'acct-growth-funnel',pageKind:'seller_listings',
      url:'https://vendedores.mercadolivre.com.br/anuncios',sourceClass:'A_PRIMARY_UI',
      referenceAt:at,collectedAt:at,method:'content_script_dom',
      listings:[{listingId:'GROWTH-A',totalImpressions:1000,checkoutStarts:12,funnelEvidence:{totalImpressions:'Impressões totais: 1000',checkoutStarts:'Checkouts iniciados: 12'}},{listingId:'GROWTH-B',visits:100}],
      evidence:{filtersAndPeriod:'start_date=2025-01-08|end_date=2025-01-14|status=all'}
    });
    expect(captured.ok).toBe(true);
    const rows=db.rows<{external_id:string;metrics_json:string;evidence_json:string}>('SELECT l.external_id,s.metrics_json,s.evidence_json FROM listing_snapshots s JOIN listings l ON l.id=s.listing_id WHERE s.account_id=? ORDER BY l.external_id','acct-growth-funnel');
    expect(rows).toHaveLength(2);
    expect(JSON.parse(rows[0]!.metrics_json)).toMatchObject({totalImpressions:1000,checkoutStarts:12});
    expect(JSON.parse(rows[0]!.evidence_json)).toMatchObject({listingFunnelEvidence:{checkoutStarts:'Checkouts iniciados: 12'}});
    expect(JSON.parse(rows[1]!.metrics_json).checkoutStarts).toBeUndefined();
    expect(JSON.parse(rows[1]!.evidence_json).listingFunnelEvidence).toBeUndefined();
  });
});

describe('captura de métricas agregadas da conta', () => {
  it('aceita página de Ads sem listingId e alimenta histórico com proveniência', async () => {
    seedImportAccount('acct-account-snapshot');
    const at = new Date().toISOString();
    const captured = await call('capture.ingest', {
      marketplace: 'mercado_livre', accountId: 'acct-account-snapshot', pageKind: 'seller_ads',
      url: 'https://www.mercadolivre.com.br/anuncios/publicidade', sourceClass: 'A_PRIMARY_UI',
      referenceAt: at, collectedAt: at, method: 'content_script_dom', listings: [],
      accountMetrics: { adSpend: 85.5, adClicks: 120, adAttributedRevenue: 410.25, adAttributedOrders: 7 },
      evidence: { adSpend: 'Investimento em publicidade', adClicks: 'Cliques em anúncios' },
    });
    expect(captured.ok).toBe(true);
    const result = captured.result as { accountSnapshotsIngested: number; listingsIngested: number };
    expect(result.accountSnapshotsIngested).toBe(1);
    expect(result.listingsIngested).toBe(0);
    expect(db.row<{ count:number }>('SELECT COUNT(*) AS count FROM account_snapshots WHERE account_id=?','acct-account-snapshot')?.count).toBe(1);
    expect(db.row<{ count:number }>("SELECT COUNT(*) AS count FROM data_provenance WHERE entity='account_snapshot' AND account_id=?",'acct-account-snapshot')?.count).toBe(4);
    const history = await call('kpi.history', { accountId: 'acct-account-snapshot', days: 30 });
    expect(history.ok).toBe(true);
    const points = (history.result as { points:Array<Record<string,unknown>> }).points;
    expect(points).toHaveLength(1);
    expect(points[0]!.adSpendCents).toBe(8550);
    expect(points[0]!.adAttributedRevenueCents).toBe(41025);
    expect(points[0]!.gmv).toBeNull();
  });

  it('armazena receita líquida e taxas observadas em métricas agregadas com evidência', async () => {
    seedImportAccount('acct-fees');
    const at = new Date().toISOString();
    const captured = await call('capture.ingest', {
      marketplace: 'mercado_livre', accountId: 'acct-fees', pageKind: 'seller_orders',
      url: 'https://www.mercadolivre.com.br/vendas/pedidos', sourceClass: 'A_PRIMARY_UI',
      referenceAt: at, collectedAt: at, method: 'content_script_dom', listings: [],
      accountMetrics: { gmv: 1000, netRevenue: 910, commission: 65, fixedFee: 5, shippingFee: 12, tax: 8, marketplaceFee: 3 },
      evidence: { netRevenue: 'Receita líquida', commission: 'Comissão', fixedFee: 'Tarifa fixa' },
    });
    expect(captured.ok).toBe(true);
    const row = db.row<{ metrics_json:string; evidence_json:string }>('SELECT metrics_json,evidence_json FROM account_snapshots WHERE account_id=?','acct-fees');
    expect(JSON.parse(row!.metrics_json)).toMatchObject({ netRevenue:910,commission:65,fixedFee:5,shippingFee:12,tax:8,marketplaceFee:3 });
    expect(JSON.parse(row!.evidence_json)).toMatchObject({ netRevenue:'Receita líquida',commission:'Comissão' });
    const history = await call('kpi.history', { accountId:'acct-fees',days:30 });
    const point = (history.result as {points:Array<Record<string,unknown>>}).points[0]!;
    expect(point.netRevenueCents).toBe(91000);
    expect(point.commission).toBe(65);
    expect(point.fixedFee).toBe(5);
  });

  it('recusa payload sem anúncios e sem métricas agregadas', async () => {
    seedImportAccount('acct-account-empty');
    const result = await call('capture.ingest', {
      marketplace: 'mercado_livre', accountId: 'acct-account-empty', pageKind: 'seller_ads',
      url: 'https://www.mercadolivre.com.br/anuncios/publicidade', sourceClass: 'A_PRIMARY_UI',
      referenceAt: '2026-11-26T13:00:00.000Z', collectedAt: '2026-11-26T13:00:00.000Z', method: 'content_script_dom', listings: [],
    });
    expect(result.result).toMatchObject({ ok: false, errors: [expect.stringContaining('captura sem anúncios, detalhes nem métricas de conta')] });
  });
});

describe('SKU e captura isolados por conta', () => {
  it('permite o mesmo código SKU em duas lojas e associa cada anúncio ao SKU correto', async () => {
    seedImportAccount('acct-sku-a');
    seedImportAccount('acct-sku-b');
    const capture = (accountId: string, listingId: string, at: string) => service.handle({
      id: `capture-${listingId}`, protocolVersion: 1, method: 'capture.ingest', token,
      payload: {
        marketplace: 'mercado_livre', accountId, pageKind: 'seller_listings',
        url: 'https://www.mercadolivre.com.br/anuncios', sourceClass: 'A_PRIMARY_UI',
        referenceAt: at, collectedAt: at, method: 'content_script_dom',
        listings: [{ listingId, sku: 'SKU-REPETIDO', title: `Produto ${listingId}`, stockAvailable: 4 }],
        evidence: { source: 'regression-test' },
      },
    });
    const atA = '2026-11-26T12:00:00.000Z';
    const atB = '2026-11-26T12:01:00.000Z';
    const resultA = await capture('acct-sku-a', 'ML-SKU-A', atA);
    const resultB = await capture('acct-sku-b', 'ML-SKU-B', atB);
    expect(resultA.ok).toBe(true);
    expect(resultB.ok).toBe(true);
    const rows = db.rows<{account_id:string;sku_id:string}>('SELECT account_id,sku_id FROM listings WHERE external_id IN (?,?) ORDER BY account_id','ML-SKU-A','ML-SKU-B');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.account_id).not.toBe(rows[1]!.account_id);
    expect(rows[0]!.sku_id).not.toBe(rows[1]!.sku_id);
    expect(db.row<{count:number}>('SELECT COUNT(*) AS count FROM skus WHERE sku_code=?','SKU-REPETIDO')?.count).toBe(2);
    expect(db.db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
  });
});

describe('adapter Amazon Seller Central', () => {
  it('reconhece somente o domínio Seller Central e declara captura parcial', () => {
    expect(adapterForUrl('https://sellercentral.amazon.com.br/myinventory/inventory')).toBe(amazonAdapter);
    expect(adapterForUrl('https://sellercentral.amazon.com/')).toBeNull();
    expect(amazonAdapter.capabilities.listing_capture).toBe('PARCIALMENTE_SUPORTADO');
    expect(amazonAdapter.capabilities.ads_capture).toBe('NAO_DISPONIVEL');
    expect(amazonAdapter.detectPage('https://sellercentral.amazon.com.br/myinventory/inventory', [])?.kind).toBe('seller_listings');
  });
});

describe('importação de arquivos em staging', () => {
  it('interpreta CSV e mantém as linhas pendentes de mapeamento, sem promover KPIs', async () => {
    seedImportAccount('acct-stage-csv');
    const response = await call('connector.import', {
      fileName: 'vendas.csv', fileType: 'csv', accountId: 'acct-stage-csv', csvText: 'pedido;valor\nP-1;19.90\nP-2;25.00',
    });
    expect(response.ok).toBe(true);
    const result = response.result as { jobId: string; rowCount: number; status: string; staged: boolean };
    expect(result.rowCount).toBe(2);
    expect(result.status).toBe('PENDENTE_VALIDACAO');
    expect(result.staged).toBe(true);
    expect((await call('connector.import.list',{accountId:'acct-stage-csv'})).result).toEqual([expect.objectContaining({id:result.jobId})]);
    expect((await call('connector.import.get',{accountId:'acct-stage-csv',jobId:result.jobId})).result).toMatchObject({id:result.jobId,rows:[{rowNumber:expect.any(Number),data:expect.any(Object)},{rowNumber:expect.any(Number),data:expect.any(Object)}]});
    expect((await call('connector.import.get',{accountId:'other',jobId:result.jobId})).ok).toBe(false);
    expect(db.row<{ count: number }>('SELECT COUNT(*) AS count FROM import_job_rows WHERE job_id=?', result.jobId)?.count).toBe(2);
    expect(db.row<{ status: string }>('SELECT status FROM import_jobs WHERE id=?', result.jobId)?.status).toBe('PENDENTE_VALIDACAO');
  });

  it('interpreta XLSX real e cria staging sem aplicar linhas ao catálogo', async () => {
    seedImportAccount('acct-stage-xlsx');
    const xlsx = readFileSync(new URL('./fixtures/tabular-mini.xlsx', import.meta.url)).toString('base64');
    const response = await call('connector.import', {
      fileName: 'relatorio.xlsx', fileType: 'xlsx', accountId: 'acct-stage-xlsx', base64: xlsx,
    });
    expect(response.ok).toBe(true);
    const result = response.result as { jobId: string; rowCount: number; previewRows: Array<Record<string, unknown>> };
    expect(result.rowCount).toBe(2);
    expect(result.previewRows[0]).toEqual({ Indicador: 'revenue', Valor: 1234.5 });
    expect(db.row<{ count: number }>('SELECT COUNT(*) AS count FROM import_job_rows WHERE job_id=?', result.jobId)?.count).toBe(2);
    expect(db.row<{ count: number }>('SELECT COUNT(*) AS count FROM catalog_products')?.count).toBe(0);
  });

  it('promove CSV mapeado para snapshots por conta e registra proveniência', async () => {
    const at = '2026-11-25T14:00:00.000Z';
    db.db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run('acct-import','mercado_livre','seller-import','Loja Importação','loja-import',1,1,1,at,at);
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('listing-import','acct-import','mercado_livre','ML-123','Produto teste','ACTIVE',at,at);
    const staged = await call('connector.import', {
      fileName: 'indicadores.csv', fileType: 'csv', accountId: 'acct-import',
      csvText: 'anuncio;faturamento;pedidos;data\nML-123;1.234,50;4;2026-11-25T14:00:00.000Z',
    });
    expect(staged.ok).toBe(true);
    const jobId = (staged.result as { jobId: string }).jobId;
    const committed = await call('connector.import.commit', {
      jobId, accountId: 'acct-import',
      mapping: { externalId: 'anuncio', capturedAt: 'data', metrics: { gmv: 'faturamento', orders: 'pedidos' } },
    });
    expect(committed.ok).toBe(true);
    const snapshot = db.row<{ metrics_json: string; source_class: string }>('SELECT metrics_json,source_class FROM listing_snapshots WHERE listing_id=?', 'listing-import');
    expect(snapshot?.source_class).toBe('F_USER_INPUT');
    expect(JSON.parse(snapshot!.metrics_json)).toEqual({ gmv: 1234.5, orders: 4 });
    expect(db.row<{ count: number }>("SELECT COUNT(*) AS count FROM data_provenance WHERE entity='listing_snapshot' AND entity_id=(SELECT id FROM listing_snapshots WHERE listing_id='listing-import')")?.count).toBe(2);
    expect(db.row<{ status: string }>('SELECT status FROM import_jobs WHERE id=?', jobId)?.status).toBe('IMPORTADO_VALIDADO');
  });
});

describe('comparação de períodos e entidades', () => {
  it('compara snapshots de dois períodos por anúncio sem somar capturas repetidas', async () => {
    const at='2026-11-01T00:00:00.000Z';
    seedImportAccount('acct-compare');
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('listing-compare','acct-compare','mercado_livre','ML-COMPARE','Anúncio comparável','ACTIVE',at,at);
    db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,quality_score) VALUES (?,?,?,?,?,?,?,?)')
      .run('snap-current','listing-compare','acct-compare','2026-11-20T12:00:00.000Z','2026-11-20T12:00:00.000Z',JSON.stringify({gmv:100,orders:2,visits:50,adSpend:10,adAttributedRevenue:30}),'F_USER_INPUT',0.8);
    db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,quality_score) VALUES (?,?,?,?,?,?,?,?)')
      .run('snap-previous','listing-compare','acct-compare','2026-10-20T12:00:00.000Z','2026-10-20T12:00:00.000Z',JSON.stringify({gmv:80,orders:1,visits:40,adSpend:10,adAttributedRevenue:20}),'F_USER_INPUT',0.8);
    const response=await call('kpi.compare.detail',{accountId:'acct-compare',groupBy:'listing',primaryFrom:'2026-11-01',primaryTo:'2026-11-30',comparisonFrom:'2026-10-01',comparisonTo:'2026-10-31'});
    expect(response.ok).toBe(true);
    const result=response.result as {rows:Array<{current:{metrics:Record<string,number|null>};previous:{metrics:Record<string,number|null>};deltaPct:Record<string,number|null>}>};
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.current.metrics.gmv).toBe(100);
    expect(result.rows[0]!.previous.metrics.gmv).toBe(80);
    expect(result.rows[0]!.deltaPct.gmv).toBe(25);
    expect(result.rows[0]!.current.metrics.roas).toBe(3);
  });

  it('only verifies equivalent closed source windows with the same listing and filters', async () => {
    seedImportAccount('acct-compare-verified');
    const accountId='acct-compare-verified',listingId='listing-compare-verified';
    const at='2025-01-01T00:00:00.000Z';
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','ML-VERIFIED','Comparável','ACTIVE',at,at);
    const insert=db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES (?,?,?,?,?,?,?,?)');
    const evidence=(from:string,to:string,status:string)=>JSON.stringify({filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status='+status});
    insert.run('verified-a',listingId,accountId,'2025-01-14T23:00:00.000Z','2025-01-14T23:00:00.000Z',JSON.stringify({gmv:120,orders:3}),'A_PRIMARY_UI',evidence('2025-01-08','2025-01-14','all'));
    insert.run('verified-b',listingId,accountId,'2025-01-07T23:00:00.000Z','2025-01-07T23:00:00.000Z',JSON.stringify({gmv:100,orders:2}),'A_PRIMARY_UI',evidence('2025-01-01','2025-01-07','all'));
    const payload={accountId,listingId,primaryFrom:'2025-01-08',primaryTo:'2025-01-14',comparisonFrom:'2025-01-01',comparisonTo:'2025-01-07'};
    const verified=await call('kpi.compare.detail',payload);
    expect(verified.ok).toBe(true);
    expect(verified.result).toMatchObject({rows:[{deltaPct:{gmv:20},verifiedDeltaPct:{gmv:20},comparisonQuality:{comparable:true}}]});
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=? WHERE id=?').run(JSON.stringify({gmv:80,orders:10,visits:200,adSpend:120,commission:20,stockAvailable:4}),'verified-a');
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=? WHERE id=?').run(JSON.stringify({gmv:100,orders:20,visits:200,adSpend:100,commission:10,stockAvailable:4}),'verified-b');
    const diagnostics=(await call('kpi.compare.detail',payload)).result as any;
    expect(diagnostics.rows[0].diagnostics.map((d:any)=>d.code)).toEqual(expect.arrayContaining(['SALES_DECLINE','ORDERS_DECLINE','COST_INCREASE','CVR_DECLINE']));
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=? WHERE id=?').run(JSON.stringify({gmv:120,orders:25,visits:200,stockAvailable:4}),'verified-a');
    const growth=(await call('kpi.compare.detail',payload)).result as any;
    expect(growth.rows[0].diagnostics.map((d:any)=>d.code)).toContain('GROWTH_REVIEW');

    expect((await call('kpi.compare.detail',payload)).result).toMatchObject({rows:[{growthOpportunity:null,revenueDrivers:null,financialGrowth:null}]});
    expect((await call('kpi.compare.detail',{...payload,sourceWindows:true})).ok).toBe(false);
    const control=(await call('control.policy.get',{accountId})).result as any;
    const policy={...control.policy,modules:{radar:{enabled:true,level:2},drivers:{enabled:true,level:2},simulator:{enabled:true,level:3},funnel:{enabled:true,level:1},underused:{enabled:true,level:2},financial:{enabled:true,level:3}}};
    const saved=await call('control.policy.set',{accountId,expectedRevision:null,policy,confirmed:true});
    expect(saved.ok).toBe(true);
    expect((await call('control.policy.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(false);
    expect((await call('settings.set',{key:'growth_control:'+accountId,value:policy})).ok).toBe(false);
    const policyEvents=db.rows<{actor_user_id:string;correlation_id:string}>("SELECT actor_user_id,correlation_id FROM audit_log WHERE action='GROWTH_POLICY_SET' AND account_id=?",accountId);
    expect(policyEvents).toHaveLength(1);
    expect(policyEvents[0]?.actor_user_id).toBeTruthy();
    const commandEvents=db.rows<{result:string;actor_user_id:string}>("SELECT result,actor_user_id FROM audit_log WHERE action='IPC_COMMAND' AND correlation_id=? ORDER BY id",policyEvents[0]!.correlation_id);
    expect(commandEvents.map(x=>x.result)).toEqual(['REQUESTED','STARTED','COMPLETED']);
    expect(commandEvents.every(x=>x.actor_user_id===policyEvents[0]!.actor_user_id)).toBe(true);
    const controlRevision=(saved.result as any).revision;
    const simulation={accountId,expectedRevision:controlRevision,incrementalGmvCents:100000,marginPct:30,extraCostCents:10000};
    expect((await call('control.simulate',simulation)).result).toMatchObject({projectedProfitCents:20000,classification:'MANUAL_ASSUMPTIONS',remoteWritesEnabled:false});
    expect((await call('control.simulate',{...simulation,incrementalGmvCents:policy.maxProjectedGmvCents+1})).ok).toBe(false);
    expect(db.row("SELECT COUNT(*) n FROM audit_log WHERE action='GROWTH_SIMULATE' AND account_id=?",accountId)).toMatchObject({n:1});
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=? WHERE id=?').run(JSON.stringify({gmv:6000,orders:60,visits:600,units:72,stockAvailable:120}),'verified-a');
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=? WHERE id=?').run(JSON.stringify({gmv:10000,orders:100,visits:1000,units:120,stockAvailable:300}),'verified-b');
    expect((await call('kpi.compare.detail',payload)).result).toMatchObject({rows:[{revenueDrivers:{deltaCents:-400000,drivers:{trafficCents:-400000,conversionCents:0,ticketCents:0}},growthOpportunity:{underused:true,best:{kind:'TRAFFIC',incrementalGmvCents:100000},funnel:{visits:600,orders:60,conversionPct:10,impressions:null}}}]});
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=?,evidence_json=? WHERE id=?').run(JSON.stringify({gmv:6000,netRevenue:4800,orders:60,visits:600,units:72,stockAvailable:120,organicImpressions:2000,paidImpressions:1000,addToCart:90}),JSON.stringify({filtersAndPeriod:'start_date=2025-01-08|end_date=2025-01-14|status=all',organicImpressions:'Impressões orgânicas',addToCart:'Adições ao carrinho'}),'verified-a');
    expect((await call('finance.realized.upsert',{accountId,listingId,periodStart:'2025-01-08T00:00:00.000Z',periodEnd:'2025-01-14T23:59:59.999Z',netRevenueCents:480000,productCostCents:240000,packagingCents:6000,shippingCents:12000,marketplaceFeesCents:6000,taxesCents:6000,adSpendCents:30000,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{reference:'fixture'}})).ok).toBe(true);
    expect((await call('kpi.compare.detail',payload)).result).toMatchObject({rows:[{financialGrowth:{status:'HISTORICAL_SCENARIO',profitCents:180000,projectedProfitBeforeExtraActionCostCents:30000},funnelDetails:{organicImpressions:2000,paidImpressions:null,addToCart:90,checkout:null}}]});
    const extraMetrics={gmv:6000,netRevenue:4800,orders:60,visits:600,units:72,stockAvailable:120,totalImpressions:3000,checkoutStarts:80};
    const extraEvidence={filtersAndPeriod:'start_date=2025-01-08|end_date=2025-01-14|status=all',totalImpressions:'page-level only',checkoutStarts:'page-level only'};
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=?,evidence_json=? WHERE id=?').run(JSON.stringify(extraMetrics),JSON.stringify(extraEvidence),'verified-a');
    expect((await call('kpi.compare.detail',payload)).result).toMatchObject({rows:[{funnelDetails:{totalImpressions:null,checkout:null}}]});
    db.db.prepare('UPDATE listing_snapshots SET evidence_json=? WHERE id=?').run(JSON.stringify({...extraEvidence,listingFunnelEvidence:{totalImpressions:'Total de impressões: 3000',checkoutStarts:'Checkouts iniciados: 80'}}),'verified-a');
    expect((await call('kpi.compare.detail',payload)).result).toMatchObject({rows:[{funnelDetails:{totalImpressions:3000,checkout:80}}]});
    db.db.prepare('DELETE FROM realized_profit_snapshots WHERE account_id=? AND listing_id=?').run(accountId,listingId);
    db.db.prepare('UPDATE listing_snapshots SET evidence_json=? WHERE id=?').run(evidence('2025-01-08','2025-01-14','all'),'verified-a');
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=? WHERE id=?').run(JSON.stringify({gmv:120,orders:25,visits:200,stockAvailable:4}),'verified-a');
    db.db.prepare('UPDATE listing_snapshots SET metrics_json=? WHERE id=?').run(JSON.stringify({gmv:100,orders:20,visits:200,adSpend:100,commission:10,stockAvailable:4}),'verified-b');

    db.db.prepare('UPDATE listing_snapshots SET evidence_json=? WHERE id=?').run(evidence('2025-01-01','2025-01-07','active'),'verified-b');
    const incompatible=await call('kpi.compare.detail',payload);
    expect((incompatible.result as any).rows[0].diagnostics).toEqual([]);
    expect(incompatible.result).toMatchObject({rows:[{revenueDrivers:{status:'INSUFFICIENT_EVIDENCE'},growthOpportunity:{status:'INSUFFICIENT_EVIDENCE',best:null}}]});
    expect(incompatible.result).toMatchObject({rows:[{deltaPct:{gmv:20},verifiedDeltaPct:{gmv:null},comparisonQuality:{sameFilters:false,comparable:false}}]});
    const unequal=await call('kpi.compare.detail',{...payload,primaryFrom:'2025-01-09'});
    expect(unequal.result).toMatchObject({rows:[{verifiedDeltaPct:{gmv:null},comparisonQuality:{equalDuration:false,comparable:false}}]});
    expect((await call('kpi.compare.detail',{...payload,listingId:'nonexistent'})).result).toMatchObject({rows:[]});
    insert.run('after-window-a',listingId,accountId,'2025-01-20T12:00:00.000Z','2025-01-20T12:00:00.000Z',JSON.stringify({gmv:6000,orders:60,visits:600,units:72,stockAvailable:120}),'A_PRIMARY_UI',evidence('2025-01-08','2025-01-14','all'));
    insert.run('after-window-b',listingId,accountId,'2025-01-20T13:00:00.000Z','2025-01-20T13:00:00.000Z',JSON.stringify({gmv:10000,orders:100,visits:1000,units:120,stockAvailable:300}),'A_PRIMARY_UI',evidence('2025-01-01','2025-01-07','all'));
    expect((await call('kpi.compare.detail',{...payload,sourceWindows:true})).result).toMatchObject({sourceWindows:true,rows:[{comparisonQuality:{comparable:true},growthOpportunity:{best:{incrementalGmvCents:100000}}}]});
    expect((await call('kpi.compare.detail',{...payload,accountId:undefined,sourceWindows:true})).ok).toBe(false);
    const currentControl=(await call('control.policy.get',{accountId})).result as any;
    expect((await call('control.policy.set',{accountId,expectedRevision:currentControl.revision,policy:{...currentControl.policy,paused:true},confirmed:true})).ok).toBe(true);
    expect((await call('control.simulate',simulation)).ok).toBe(false);
    expect((await call('kpi.compare.detail',{...payload,sourceWindows:true})).ok).toBe(false);
    expect((await call('kpi.compare.detail',payload)).result).toMatchObject({rows:[{growthOpportunity:null,revenueDrivers:null,financialGrowth:null}]});
    const campaignAt='2025-01-14T22:00:00.000Z';
    const base={marketplace:'mercado_livre',accountId,pageKind:'seller_ads',url:'https://vendedores.mercadolivre.com.br/publicidade',sourceClass:'A_PRIMARY_UI',referenceAt:campaignAt,collectedAt:campaignAt,method:'content_script_dom',listings:[],evidence:{filtersAndPeriod:'start_date=2025-01-08|end_date=2025-01-14|status=all'}};
    const detail=(externalId:string,adSpend:number,adAttributedRevenue:number)=>({kind:'AD_CAMPAIGN',externalId,metrics:{adSpend,adAttributedRevenue},evidence:{adSpend:'Investimento',adAttributedRevenue:'Receita atribuída'}});
    expect((await call('capture.ingest',{...base,details:[detail('C-loss',100,30),detail('C-positive',10,40)]})).ok).toBe(true);
    const campaignResult=(await call('kpi.compare.detail',{...payload,listingId:undefined})).result as any;
    expect(campaignResult.campaigns).toEqual([expect.objectContaining({campaignId:'C-loss',spend:100,attributedRevenue:30})]);
    expect((await call('kpi.compare.detail',payload)).result).toMatchObject({campaigns:[]});
    expect((await call('kpi.compare.detail',{...payload,listingId:undefined,groupBy:'marketplace'})).result).toMatchObject({rows:[{id:'mercado_livre',marketplace:'mercado_livre',comparisonQuality:{coverageVerified:false}}]});
    expect((await call('kpi.compare.detail',{...payload,listingId:undefined,primaryFrom:'2025-01-09'})).result).toMatchObject({campaigns:[]});
  });
});

describe('banco local', () => {
  it('aplica migrações e registra versão', () => {
    const rows = db.rows<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version');
    expect(rows.length).toBeGreaterThan(0);
    expect(db.integrityCheck().ok).toBe(true);
  });

  it('não aplica migração duas vezes', () => {
    const before = db.rows<{ version: number }>('SELECT version FROM schema_migrations').length;
    db.migrate();
    expect(db.rows<{ version: number }>('SELECT version FROM schema_migrations').length).toBe(before);
  });

  it('detecta alteração de migration já aplicada', () => {
    const migrationsDir = join(dir, 'migration-check');
    mkdirSync(migrationsDir, { recursive: true });
    const migrationFile = join(migrationsDir, '0001_probe.sql');
    writeFileSync(migrationFile, 'CREATE TABLE migration_probe (id TEXT PRIMARY KEY);', 'utf8');
    const probeDb = new LocalDatabase({ file: join(dir, 'migration-check.sqlite'), migrationsDir });
    try {
      expect(probeDb.migrate().applied).toEqual([1]);
      writeFileSync(join(migrationsDir, '0002_pending.sql'), 'CREATE TABLE pending_migration_probe (id TEXT PRIMARY KEY);', 'utf8');
      writeFileSync(migrationFile, 'CREATE TABLE migration_probe (id TEXT PRIMARY KEY, note TEXT);', 'utf8');
      expect(() => probeDb.migrate()).toThrow(/foi alterada depois de aplicada/);
      expect(probeDb.row<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pending_migration_probe'")).toBeNull();
    } finally {
      probeDb.close();
    }
  });

  it('detecta migration aplicada removida do pacote', () => {
    const migrationsDir = join(dir, 'missing-migration-check');
    mkdirSync(migrationsDir, { recursive: true });
    const migrationFile = join(migrationsDir, '0001_probe.sql');
    writeFileSync(migrationFile, 'CREATE TABLE missing_migration_probe (id TEXT PRIMARY KEY);', 'utf8');
    const probeDb = new LocalDatabase({ file: join(dir, 'missing-migration-check.sqlite'), migrationsDir });
    try {
      expect(probeDb.migrate().applied).toEqual([1]);
      rmSync(migrationFile);
      expect(() => probeDb.migrate()).toThrow(/já aplicada não existe no diretório/);
    } finally {
      probeDb.close();
    }
  });

  it('libera savepoints aninhados depois de rollback', () => {
    db.db.exec('CREATE TABLE nested_tx_probe (value TEXT PRIMARY KEY)');
    db.transaction(() => {
      expect(() => db.transaction(() => {
        db.db.prepare('INSERT INTO nested_tx_probe (value) VALUES (?)').run('rollback');
        throw new Error('rollback de teste');
      })).toThrow(/rollback de teste/);
      db.transaction(() => {
        db.db.prepare('INSERT INTO nested_tx_probe (value) VALUES (?)').run('commit');
      });
    });
    expect(db.rows<{ value: string }>('SELECT value FROM nested_tx_probe')).toEqual([{ value: 'commit' }]);
  });

  it('recupera a profundidade transacional após falha de COMMIT', () => {
    db.db.exec('CREATE TABLE tx_parent (id TEXT PRIMARY KEY); CREATE TABLE tx_child (id TEXT REFERENCES tx_parent(id) DEFERRABLE INITIALLY DEFERRED)');
    expect(()=>db.transaction(()=>{db.db.prepare('INSERT INTO tx_child VALUES (?)').run('missing')})).toThrow();
    db.transaction(()=>{db.db.prepare('INSERT INTO tx_parent VALUES (?)').run('valid')});
    expect(db.row('SELECT id FROM tx_parent')).toMatchObject({id:'valid'});
    expect(db.rows('SELECT id FROM tx_child')).toHaveLength(0);
  });

  it('gera backup verificável', () => {
    const b = db.backup('teste');
    expect(b.bytes).toBeGreaterThan(0);
    expect(b.checksum).toHaveLength(64);
    const rows = db.rows<{ path: string }>('SELECT path FROM backups');
    expect(rows.length).toBe(1);
  });
});

describe('autenticação e perfis', () => {
  it('rejeita bootstrap duplicado', async () => {
    const r = await service.handle({ id: 'x', protocolVersion: 1, method: 'auth.bootstrap', payload: { email: 'outro@local.test', password: 'senha-forte-123', displayName: 'Outro' } });
    expect(r.ok).toBe(true);
    expect((r.result as { ok: boolean }).ok).toBe(false);
  });

  it('rejeita senha errada', async () => {
    const r = await call('auth.login', { email: 'admin@local.test', password: 'errada' }, false);
    expect((r.result as { ok: boolean }).ok).toBe(false);
  });

  it('bloqueia método protegido sem token', async () => {
    const r = await call('task.list', {}, false);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('UNAUTHORIZED');
  });

  it('rejeita versão de protocolo incompatível antes de executar o método', async () => {
    const r = await service.handle({ id: 'future', protocolVersion: 2, method: 'ping', payload: {} });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('PROTOCOL_MISMATCH');
  });

  it('bloqueia método inexistente', async () => {
    const r = await call('metodo.fantasma', {});
    expect(r.ok).toBe(false);
    expect(['NOT_FOUND', 'VALIDATION_ERROR']).toContain(r.error?.code);
  });

  it('visualizador não pode executar tarefa nem chamar métodos de escrita sem permissão', async () => {
    const { hash, salt } = hashPassword('senha-visualizador-123');
    db.db
      .prepare('INSERT INTO users (id, email, display_name, role, password_hash, password_salt, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
      .run('u2', 'view@local.test', 'View', 'visualizador', hash, salt, new Date().toISOString());
    const login = await service.handle({ id: 'l', protocolVersion: 1, method: 'auth.login', payload: { email: 'view@local.test', password: 'senha-visualizador-123' } });
    expect(login.ok).toBe(true);
    const viewerToken = (login.result as { token: string }).token;
    const viewerCall = (method: string, payload: unknown = {}) =>
      service.handle({ id: 'viewer', protocolVersion: 1, method, payload, token: viewerToken });

    const task = await viewerCall('task.runNow', { taskId: 'missing' });
    expect(task.ok).toBe(false);
    expect(task.error?.code).toBe('FORBIDDEN');

    const cost = await viewerCall('finance.costs.upsert', { skuId: 'SKU1', unitCostCents: 1000 });
    expect(cost.ok).toBe(false);
    expect(cost.error?.code).toBe('FORBIDDEN');

    const competitor = await viewerCall('competitor.approve', { relationId: 'missing' });
    expect(competitor.ok).toBe(false);
    expect(competitor.error?.code).toBe('FORBIDDEN');

    const read = await viewerCall('competitor.list', { accountId: 'acc-test' });
    expect(read.ok).toBe(true);
  });

  it('não permite que uma sessão encerre a sessão de outro usuário', async () => {
    const { hash, salt } = hashPassword('senha-visualizador-456');
    db.db
      .prepare('INSERT INTO users (id, email, display_name, role, password_hash, password_salt, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
      .run('u3', 'other@local.test', 'Other', 'visualizador', hash, salt, new Date().toISOString());
    const login = await service.handle({ id: 'other-login', protocolVersion: 1, method: 'auth.login', payload: { email: 'other@local.test', password: 'senha-visualizador-456' } });
    const otherToken = (login.result as { token: string }).token;
    const attempt = await call('auth.logout', { token: otherToken });
    expect(attempt.ok).toBe(true);
    expect((attempt.result as { ok: boolean }).ok).toBe(false);
    const stillValid = await service.handle({ id: 'other-session', protocolVersion: 1, method: 'auth.session', payload: { token: otherToken } });
    expect((stillValid.result as { ok: boolean }).ok).toBe(true);
  });

  it('nega sessão de usuário inativo mesmo quando revogação não foi executada', async () => {
    db.db.prepare("UPDATE users SET is_active=0 WHERE email='admin@local.test'").run();
    expect((await call('account.list')).error?.code).toBe('UNAUTHORIZED');
  });
  it('nega sessão com data de expiração inválida', async () => {
    db.db.prepare("UPDATE auth_sessions SET expires_at='invalido'").run();
    expect((await call('account.list')).error?.code).toBe('UNAUTHORIZED');
  });
  it('revoga todas as sessões ao trocar senha', async () => {
    const admin = db.row<{ id: string }>("SELECT id FROM users WHERE email='admin@local.test'")!;
    const changed = await call('user.upsert', { id: admin.id, email: 'admin@local.test', displayName: 'Admin', role: 'super_admin', password: 'nova-senha-forte-123' });
    expect(changed.ok).toBe(true);
    expect((await call('account.list')).error?.code).toBe('UNAUTHORIZED');
    const login = await call('auth.login', { email: 'admin@local.test', password: 'nova-senha-forte-123' }, false);
    expect((login.result as { ok: boolean }).ok).toBe(true);
  });
  it('não sobrescreve cadastro de conta pertencente a outro marketplace', async () => {
    seedImportAccount('acct-scope');
    const result = await call('account.upsert', { marketplace: 'shopee', accountId: 'acct-scope', displayName: 'Outro', confidence: 1, verifiedByUser: true });
    expect(result.ok).toBe(false);
    expect(db.row('SELECT marketplace,display_name FROM accounts WHERE id=?', 'acct-scope')).toMatchObject({ marketplace: 'mercado_livre', display_name: 'Loja acct-scope' });
  });

  it('registra auditoria de login', async () => {
    const rows = db.rows<{ action: string; result: string }>('SELECT action, result FROM audit_log');
    expect(rows.some((r) => r.action === 'LOGIN' && r.result === 'OK')).toBe(true);
    expect(rows.some((r) => r.action === 'BOOTSTRAP')).toBe(true);
  });
});

describe('workspace 3.3.0', () => {
  it('ativa e desativa contas sem apagá-las', async () => {
    const created = await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:workspace', displayName: 'Workspace', confidence: 1, verifiedByUser: true });
    expect(created.ok).toBe(true);
    const disabled = await call('account.setActive', { accountId: 'ml:workspace', isActive: false });
    expect(disabled.ok).toBe(true);
    const rows = (await call('account.list')).result as Array<{ id: string; is_active: number }>;
    expect(rows.find((x) => x.id === 'ml:workspace')?.is_active).toBe(0);
    const enabled = await call('account.setActive', { accountId: 'ml:workspace', isActive: true });
    expect(enabled.ok).toBe(true);
  });

  it('administra usuários sem expor hashes e protege o último super_admin', async () => {
    const created = await call('user.upsert', { email: 'operator@local.test', displayName: 'Operador', role: 'operador', password: 'senha-operador-123' });
    expect(created.ok).toBe(true);
    const users = (await call('user.list')).result as Array<Record<string, unknown>>;
    expect(users.some((u) => u.email === 'operator@local.test')).toBe(true);
    expect(users.every((u) => !('password_hash' in u) && !('password_salt' in u))).toBe(true);
    const id = String((created.result as { id: string }).id);
    expect((await call('user.setActive', { userId: id, isActive: false })).ok).toBe(true);
    const lastAdmin = await call('user.setActive', { userId: String(db.rows<{ id: string }>("SELECT id FROM users WHERE role='super_admin'")[0]!.id), isActive: false });
    expect(lastAdmin.ok).toBe(false);
  });

  it('cadastra catálogo, SKU e custos vinculados', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:catalog', displayName: 'Catálogo', confidence: 1, verifiedByUser: true });
    const product = await call('catalog.product.upsert', { accountId: 'ml:catalog', name: 'Produto teste', brand: 'Marca', model: 'M1', category: 'Acessórios' });
    expect(product.ok).toBe(true);
    const productId = String((product.result as { id: string }).id);
    const sku = await call('catalog.sku.upsert', { accountId: 'ml:catalog', productId, sku: 'SKU-TEST-33', ean: '7890000000000', attributes: { color: 'preto' } });
    expect(sku.ok).toBe(true);
    expect((await call('catalog.sku.list', { accountId: 'ml:catalog' })).result).toHaveLength(1);
    await call('account.upsert', { marketplace: 'shopee', accountId: 'sh:other', displayName: 'Outra', confidence: 1, verifiedByUser: true });
    const crossAccount = await call('catalog.sku.upsert', { accountId: 'sh:other', productId, sku: 'SKU-CROSS-33' });
    expect(crossAccount.ok).toBe(false);
    const cost = await call('finance.costs.upsert', { accountId: 'ml:catalog', sku: 'SKU-TEST-33', costCents: 1250 });
    expect(cost.ok).toBe(true);
    expect(db.row<{ unit_cost_cents: number }>('SELECT unit_cost_cents FROM sku_costs WHERE sku_id = ?', String((sku.result as { id: string }).id))?.unit_cost_cents).toBe(1250);
  });

  it('armazena mídia local com assinatura e checksum', async () => {
    seedImportAccount('ml:catalog');
    const result = await call('media.add', { accountId: 'ml:catalog', filename: 'pixel.png', mimeType: 'image/png', base64: 'iVBORw0KGgo=', altText: 'Teste' });
    expect(result.ok).toBe(true);
    const id = String((result.result as { id: string }).id);
    const item = await call('media.get', { id, accountId: 'ml:catalog' });
    expect(item.ok).toBe(true);
    expect((item.result as { sha256: string }).sha256).toHaveLength(64);
    expect((await call('media.get', { id, accountId: 'other-account' })).ok).toBe(false);
    expect((await call('media.delete', { id, accountId: 'other-account' })).ok).toBe(false);
    expect((await call('media.delete', { id, accountId: 'ml:catalog' })).ok).toBe(true);
  });

  it('cria iniciativas Growth, calcula prioridade e altera status', async () => {
    const result = await call('growth.initiative.upsert', { title: 'Aumentar conversão', hypothesis: 'Fotos novas aumentam confiança', pillar: 'conversion_cro', reach: 100, impact: 4, confidence: 0.8, effort: 2, urgency: 1 });
    expect(result.ok).toBe(true);
    const id = String((result.result as { id: string }).id);
    const listed = await call('growth.initiatives');
    const row = (listed.result as Array<Record<string, unknown>>).find((x) => x.id === id);
    expect(Number(row?.priority_score)).toBeGreaterThan(0);
    expect((await call('growth.initiative.setStatus', { id, status: 'IN_PROGRESS' })).ok).toBe(true);
  });

  it('retorna comparação e modo de análise mesmo sem anúncios capturados', async () => {
    const compare = await call('kpi.compare', {});
    expect(compare.ok).toBe(true);
    const analysis = await call('analysis.run', { mode: 'RAPIDA', days: 30 });
    expect(analysis.ok).toBe(true);
    expect((analysis.result as { listingCount: number }).listingCount).toBe(0);
  });
});

describe('análise por produto de catálogo', () => {
  it('inclui apenas anúncios vinculados ao produto canônico dentro da conta', async () => {
    seedImportAccount('acct-product-analysis');
    seedImportAccount('acct-product-other');
    const product = await call('catalog.product.upsert', { accountId:'acct-product-analysis',name:'Capacete Modelo X' });
    const productId = (product.result as {id:string}).id;
    await call('catalog.sku.upsert', { accountId:'acct-product-analysis',productId,sku:'CAP-X-01' });
    const at = '2026-11-26T14:30:00.000Z';
    const captureListing = (accountId:string, externalId:string, sku:string) => call('capture.ingest', {
      marketplace:'mercado_livre',accountId,pageKind:'seller_listings',url:'https://www.mercadolivre.com.br/anuncios',
      sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',
      listings:[{listingId:externalId,sku,title:externalId,gmv:500,orders:5,visits:100}],
    });
    expect((await captureListing('acct-product-analysis','ML-PROD-1','CAP-X-01')).ok).toBe(true);
    expect((await captureListing('acct-product-other','ML-PROD-2','CAP-X-01')).ok).toBe(true);
    const result = await call('analysis.run', { mode:'RAPIDA',accountId:'acct-product-analysis',catalogProductId:productId,days:30 });
    expect(result.ok).toBe(true);
    expect((result.result as {scope:string;listingCount:number}).scope).toBe('catalog_product');
    expect((result.result as {listingCount:number;totalMatched:number;truncated:boolean}).listingCount).toBe(1);
    expect((result.result as {totalMatched:number}).totalMatched).toBe(1);
    expect((result.result as {truncated:boolean}).truncated).toBe(false);
    const single=await call('analysis.run',{mode:'360',accountId:'acct-product-analysis',listingId:'ML-PROD-1',agents:['finance'],days:30});
    expect(single.result).toMatchObject({listingCount:1,agents:['finance'],analyses:[{contextEvidence:{windowVerified:false,marginPct:null},director:{finalAction:null}}]});
  });
});

describe('captura e KPIs', () => {
  const payload = {
    marketplace: 'mercado_livre',
    accountId: 'ml:conta1',
    pageKind: 'seller_dashboard',
    url: 'https://www.mercadolivre.com.br/vendas',
    collectedAt: new Date().toISOString(),
    referenceAt: new Date().toISOString(),
    sourceClass: 'A_PRIMARY_UI',
    method: 'dom_read',
    listings: [
      {
        listingId: 'MLB123',
        title: 'Fone Bluetooth',
        visits: 1000,
        orders: 30,
        units: 32,
        gmv: 3200,
        organicImpressions: 8000,
        paidImpressions: 2000,
        adSpend: 200,
        adClicks: 400,
        adAttributedRevenue: 900,
        returnsCount: 1,
        returnsValue: 100,
        stockAvailable: 40,
        reviewRating: 4.5,
        reviewCount: 20,
      },
    ],
  };

  it('rejeita captura de conta inexistente', async () => {
    const r = await call('capture.ingest', payload);
    const res = r.result as { ok: boolean; errors: string[] };
    expect(res.ok).toBe(false);
    expect(res.errors.join(' ')).toContain('não cadastrada');
  });

  it('rejeita captura quando a conta pertence a outro marketplace', async () => {
    await call('account.upsert', {
      marketplace: 'shopee',
      accountId: 'sh:conta1',
      displayName: 'Loja Shopee',
      confidence: 1,
      verifiedByUser: true,
    });
    const r = await call('capture.ingest', { ...payload, accountId: 'sh:conta1' });
    const result = r.result as { ok: boolean; listingsIngested: number; errors: string[] };
    expect(result.ok).toBe(false);
    expect(result.listingsIngested).toBe(0);
    expect(result.errors.join(' ')).toMatch(/pertence ao marketplace shopee/);
    expect(db.rows<{ count: number }>('SELECT COUNT(*) AS count FROM listing_snapshots')[0]?.count).toBe(0);
  });

  it('grava snapshot com proveniência quando a conta existe', async () => {
    await call('account.upsert', {
      marketplace: 'mercado_livre',
      accountId: 'ml:conta1',
      displayName: 'Loja Teste',
      confidence: 0.9,
      verifiedByUser: true,
    });
    const r = await call('capture.ingest', payload);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const res = r.result as { ok: boolean; listingsIngested: number };
    expect(res.ok).toBe(true);
    expect(res.listingsIngested).toBe(1);

    const prov = db.rows<{ field: string; source_class: string }>('SELECT field, source_class FROM data_provenance');
    expect(prov.length).toBeGreaterThan(5);
    expect(prov.every((p) => p.source_class === 'A_PRIMARY_UI')).toBe(true);

    const kpi = (await call('kpi.listing', { listingId: db.rows<{ id: string }>('SELECT id FROM listings')[0]!.id })).result as {
      pillars: { conversion_cro: { cvr: number } };
    };
    expect((kpi.pillars.conversion_cro.cvr as unknown as { value: number }).value).toBeCloseTo(3, 5);

    const dashboard = (await call('kpi.dashboard')).result as {
      totals: { gmvCents: number; netRevenueCents: number | null; adSpendCents: number; orders: number; stockCoverageDays: number | null };
    };
    expect(dashboard.totals.gmvCents).toBe(320000);
    expect(dashboard.totals.netRevenueCents).toBeNull();
    expect(dashboard.totals.adSpendCents).toBe(20000);
    expect(dashboard.totals.orders).toBe(30);
    expect(dashboard.totals.stockCoverageDays).toBeCloseTo(37.5);
  });

  it('não interpreta receita de publicidade ausente como zero nas missões', async () => {
    await call('account.upsert', {
      marketplace: 'mercado_livre', accountId: 'ml:conta1', displayName: 'Loja Teste',
      confidence: 1, verifiedByUser: true,
    });
    const { adAttributedRevenue, ...listing } = payload.listings[0]!;
    expect(adAttributedRevenue).toBe(900);
    expect((await call('capture.ingest', { ...payload, listings: [listing] })).ok).toBe(true);
    const missions = await call('missions.today', { accountId: 'ml:conta1' });
    expect(missions.result).toMatchObject([{ missionClass: 'NORMAL' }]);
    expect((missions.result as Array<{ evidence: string[] }>)[0]?.evidence.join(' ')).not.toMatch(/receita Ads/);
  });

  it('não apresenta subtotal como total da conta quando há anúncio sem captura', async () => {
    await call('account.upsert', {
      marketplace: 'mercado_livre',
      accountId: 'ml:conta1',
      displayName: 'Loja Teste',
      confidence: 0.9,
      verifiedByUser: true,
    });
    await call('capture.ingest', payload);
    const now = new Date().toISOString();
    db.db.prepare(
      `INSERT INTO listings (id, account_id, marketplace, external_id, title, status, url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`,
    ).run('listing-without-snapshot', 'ml:conta1', 'mercado_livre', 'MLB999', 'Sem snapshot', payload.url, now, now);

    const dashboard = (await call('kpi.dashboard')).result as {
      coverage: { totalListings: number; capturedListings: number; uncapturedListings: number };
      totals: { gmvCents: number | null; orders: number | null; stockCoverageDays: number | null };
    };
    expect(dashboard.coverage).toEqual({ totalListings: 2, capturedListings: 1, uncapturedListings: 1, accountsWithSnapshots: 0 });
    expect(dashboard.totals.gmvCents).toBeNull();
    expect(dashboard.totals.orders).toBeNull();
    expect(dashboard.totals.stockCoverageDays).toBeNull();
  });

  it('não sobrescreve histórico ao capturar de novo', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:conta1', displayName: 'Loja', confidence: 1, verifiedByUser: true });
    await call('capture.ingest', payload);
    await call('capture.ingest', { ...payload, collectedAt: new Date(Date.now() + 1000).toISOString() });
    const snaps = db.rows<{ c: number }>('SELECT COUNT(*) AS c FROM listing_snapshots');
    expect(snaps[0]!.c).toBe(2);
  });

  it('recusa captura inválida com relatório de qualidade', async () => {
    const r = await call('capture.ingest', { marketplace: 'x' });
    const res = r.result as { ok: boolean; errors: string[] };
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('gera previsão linear somente com oito semanas distintas de histórico', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:forecast', displayName: 'Forecast', confidence: 1, verifiedByUser: true });
    const now = Date.now();
    const listingId = 'forecast-listing';
    db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
      .run(listingId, 'ml:forecast', 'mercado_livre', 'MLBFORECAST', 'Produto', new Date(now).toISOString(), new Date(now).toISOString());
    const stmt = db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class) VALUES (?,?,?,?,?,?,?)');
    for (let week = 0; week < 8; week += 1) {
      const at = new Date(now - (7 - week) * 7 * 86400000).toISOString();
      stmt.run(`forecast-${week}`, listingId, 'ml:forecast', at, at, JSON.stringify({ gmv: 100 + week * 10 }), 'A_PRIMARY_UI');
    }
    const forecast = await call('forecast.run', { accountId: 'ml:forecast', metric: 'gmv', horizonDays: 28 });
    const result = forecast.result as { ok: boolean; points: Array<{ value: number }>; observations: unknown[] };
    expect(result.ok).toBe(true);
    expect(result.observations).toHaveLength(8);
    expect(result.points).toHaveLength(4);
    expect(result.points[3]!.value).toBeGreaterThan(result.points[0]!.value);
  });
});

describe('tarefas e guard', () => {
  it('preenche rascunho somente no anúncio exato e registra conclusão', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:c', displayName: 'Loja', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
      .run('listing-c', 'ml:c', 'mercado_livre', 'MLB1', 'Título anterior', now, now);
    const created = (await call('task.create', {
      name: 'Atualizar título', kind: 'edit_title', mode: 'DRAFT',
      typing: { mode: 'set_value', charDelayMs: 45, settleDelayMs: 0, verifyAfterTyping: true },
      items: [{ listingId: 'MLB1', marketplace: 'mercado_livre', accountId: 'ml:c', copies: 1, title: 'Título novo' }],
    })).result as { taskId: string };
    expect(created.taskId).toBeTruthy();
    const typingSaved = db.row<{ typing_json: string }>('SELECT typing_json FROM tasks WHERE id=?', created.taskId);
    expect(JSON.parse(typingSaved!.typing_json).charDelayMs).toBe(45);

    const queued = await call('task.runNow', { taskId: created.taskId });
    expect((queued.result as { status: string }).status).toBe('WAITING_BROWSER');
    const claimed = await call('task.claimNext', { marketplace: 'mercado_livre', accountId: 'ml:c', externalListingId: 'MLB1' });
    const claim = claimed.result as { item: { id: string; title: string }; externalListingId: string; claimToken: string };
    expect(claim.item.title).toBe('Título novo');
    expect(claim.externalListingId).toBe('MLB1');
    expect((await call('task.claimNext', { marketplace: 'mercado_livre', accountId: 'ml:c', externalListingId: 'MLB1' })).result).toBeNull();
    expect(db.row<{ attempts: number }>('SELECT attempts FROM task_items WHERE id=?', claim.item.id)?.attempts).toBe(1);
    const wrong = await call('task.itemResult', { itemId: claim.item.id, claimToken: claim.claimToken, ok: false, accountId: 'outra-loja', externalListingId: 'MLB1' });
    expect(wrong.ok).toBe(false);
    expect(db.row<{ status: string }>('SELECT status FROM task_items WHERE id=?', claim.item.id)?.status).toBe('PROCESSING');
    expect((await call('task.recoverDraft', { itemId: claim.item.id, accountId: 'ml:c', closedOldTabs: true })).ok).toBe(false);
    db.db.prepare("UPDATE task_items SET draft_claimed_at=? WHERE id=?").run(new Date(Date.now()-180_000).toISOString(),claim.item.id);
    expect((await call('task.recoverDraft', { itemId: claim.item.id, accountId: 'outra-loja', closedOldTabs: true })).ok).toBe(false);
    expect((await call('task.recoverDraft', { itemId: claim.item.id, accountId: 'ml:c', closedOldTabs: false })).ok).toBe(false);
    expect((await call('task.recoverDraft', { itemId: claim.item.id, accountId: 'ml:c', closedOldTabs: true })).ok).toBe(true);
    const second = (await call('task.claimNext', { marketplace: 'mercado_livre', accountId: 'ml:c', externalListingId: 'MLB1' })).result as typeof claim;
    expect(second.claimToken).not.toBe(claim.claimToken);
    expect((await call('task.itemResult', { itemId: claim.item.id, claimToken: claim.claimToken, ok: false, accountId: 'ml:c', externalListingId: 'MLB1' })).ok).toBe(false);
    const completed = await call('task.itemResult', { itemId: claim.item.id, claimToken: second.claimToken, ok: true, accountId: 'ml:c', externalListingId: 'MLB1', message: 'rascunho preenchido e verificado', baseline: { title: 'Título anterior', description: 'Descrição anterior' }, sourceUrl: 'https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/MLB1' });
    expect((completed.result as { taskStatus: string }).taskStatus).toBe('COMPLETED');
    const list = (await call('task.list')).result as Array<{ status: string; listing_id: string }>;
    expect(list[0]?.status).toBe('COMPLETED');
    expect(list[0]?.listing_id).toBe('MLB1');
  });

  it('não conclui rascunho sem snapshot original vinculado à conta e ao anúncio', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:no-baseline', displayName: 'Loja', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
      .run('listing-no-baseline', 'ml:no-baseline', 'mercado_livre', 'MLBNOSNAPSHOT', 'Título atual', now, now);
    const created = (await call('task.create', { name: 'Sem snapshot', kind: 'edit_title', mode: 'DRAFT', typing: { mode: 'set_value', charDelayMs: 0, settleDelayMs: 0, verifyAfterTyping: true }, items: [{ listingId: 'MLBNOSNAPSHOT', marketplace: 'mercado_livre', accountId: 'ml:no-baseline', title: 'Título proposto' }] })).result as { taskId: string };
    await call('task.runNow', { taskId: created.taskId });
    const claimed = (await call('task.claimNext', { marketplace: 'mercado_livre', accountId: 'ml:no-baseline', externalListingId: 'MLBNOSNAPSHOT' })).result as { item: { id: string }; claimToken: string };
    const result = await call('task.itemResult', { itemId: claimed.item.id, claimToken: claimed.claimToken, ok: true, accountId: 'ml:no-baseline', externalListingId: 'MLBNOSNAPSHOT', message: 'sem evidência' });
    expect(result.ok).toBe(false);
  });

  it('publica somente após aprovação de super_admin, confirmação por anúncio e prova de sucesso; prepara rollback como rascunho', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:publish', displayName: 'Loja autorizada', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
      .run('listing-publish', 'ml:publish', 'mercado_livre', 'MLBPUBLISH1', 'Título original', now, now);
    const created = (await call('task.create', {
      name: 'Publicar título aprovado', kind: 'edit_title', mode: 'DRAFT',
      typing: { mode: 'set_value', charDelayMs: 0, settleDelayMs: 0, verifyAfterTyping: true },
      items: [{ listingId: 'MLBPUBLISH1', marketplace: 'mercado_livre', accountId: 'ml:publish', copies: 1, title: 'Título revisado' }],
    })).result as { taskId: string };
    await call('task.runNow', { taskId: created.taskId });
    const draft = await call('task.claimNext', { marketplace: 'mercado_livre', accountId: 'ml:publish', externalListingId: 'MLBPUBLISH1' });
    const draftClaim = draft.result as { item: { id: string }; claimToken: string };
    await call('task.itemResult', { itemId: draftClaim.item.id, claimToken: draftClaim.claimToken, ok: true, accountId: 'ml:publish', externalListingId: 'MLBPUBLISH1', message: 'rascunho preenchido', baseline: { title: 'Título original', description: 'Descrição original' }, sourceUrl: 'https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/MLBPUBLISH1' });

    const refused = await call('task.approvePublish', { taskId: created.taskId, confirmation: 'SIM', reason: 'revisão concluída' });
    expect(refused.ok).toBe(false);
    const approved = await call('task.approvePublish', { taskId: created.taskId, confirmation: 'PUBLICAR 1', reason: 'título revisado e aprovado por responsável' });
    expect(approved.ok).toBe(true);
    const approval = approved.result as { approvalIds: string[]; requiresPerListingBrowserConfirmation: boolean };
    expect(approval.requiresPerListingBrowserConfirmation).toBe(true);
    db.db.prepare("INSERT INTO listing_browser_executions(id,proposal_kind,proposal_id,account_id,listing_id,external_listing_id,action,plan_json,context_json,token_hash,status,created_at,expires_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run('busy-browser','VARIATION','busy-proposal','ml:publish','listing-publish','MLBPUBLISH1','CREATE_VARIATION','{}','{}','hash','NEEDS_VERIFICATION',now,now,now);
    expect((await call('task.claimNextPublish',{preflightSupported:true,marketplace:'mercado_livre',accountId:'ml:publish',externalListingId:'MLBPUBLISH1'})).result).toBeNull();
    db.db.prepare("UPDATE listing_browser_executions SET status='CANCELLED' WHERE id=?").run('busy-browser');
    const claim = await call('task.claimNextPublish',{preflightSupported:true, marketplace: 'mercado_livre', accountId: 'ml:publish', externalListingId: 'MLBPUBLISH1' });
    const publish = claim.result as { approvalId: string; task: { mode: string }; item: { id: string; baselineTitle: string; baselineDescription: string } };
    expect(publish.task.mode).toBe('PUBLISH');
    expect(publish.item.baselineTitle).toBe('Título original');
    expect(publish.item.baselineDescription).toBe('Descrição original');
    expect(publish.approvalId).toBe(approval.approvalIds[0]);
    const replay = await call('task.claimNextPublish',{preflightSupported:true, marketplace: 'mercado_livre', accountId: 'ml:publish', externalListingId: 'MLBPUBLISH1' });
    expect(replay.result).toBeNull();

    expect((await call('control.browser.preflight',{kind:'PUBLISH',id:publish.approvalId})).ok).toBe(true);
    const result = await call('task.publishResult', {
      approvalId: publish.approvalId, externalListingId: 'MLBPUBLISH1', outcome: 'PUBLISHED',
      after: { title: 'Título revisado', description: 'Descrição original' },
      sourceUrl: 'https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/MLBPUBLISH1',
      successText: 'Alterações salvas com sucesso', saveButtonLabel: 'Salvar',
    });
    expect(result.ok).toBe(true);
    expect((result.result as any).status).toBe('PUBLISHED');
    const change = db.row<{ listing_id: string; before_text: string; after_text: string; verified_after_save: number }>(
      "SELECT listing_id,before_text,after_text,verified_after_save FROM change_sets WHERE task_id=? AND field='title'", created.taskId,
    );
    expect(change).toEqual({ listing_id: 'listing-publish', before_text: 'Título original', after_text: 'Título revisado', verified_after_save: 1 });
    const rollback = await call('task.rollbackPrepare', { approvalId: publish.approvalId });
    expect(rollback.ok).toBe(true);
    const rollbackTask = (rollback.result as { taskId: string }).taskId;
    const rollbackItem = db.row<{ title: string; status: string }>('SELECT title,status FROM task_items WHERE task_id=?', rollbackTask);
    expect(rollbackItem?.title).toBe('Título original');
    expect(rollbackItem?.status).toBe('PENDING');
    const original=db.row<{id:string;rolled_back_at:string|null}>('SELECT id,rolled_back_at FROM change_sets WHERE task_id=?',created.taskId)!;
    expect(original.rolled_back_at).toBeNull();
    expect((await call('task.rollbackPrepare',{approvalId:publish.approvalId})).ok).toBe(false);
    expect((await call('audit.rollback',{changeSetId:original.id,accountId:'wrong',confirmed:true})).ok).toBe(false);
    expect((await call('task.runNow',{taskId:rollbackTask})).ok).toBe(true);
    const restoredDraft=(await call('task.claimNext',{marketplace:'mercado_livre',accountId:'ml:publish',externalListingId:'MLBPUBLISH1'})).result as {item:{id:string};claimToken:string};
    expect(restoredDraft.item.id).toBeTruthy();
    expect((await call('task.itemResult',{itemId:restoredDraft.item.id,claimToken:restoredDraft.claimToken,ok:true,accountId:'ml:publish',externalListingId:'MLBPUBLISH1',baseline:{title:'Título revisado',description:'Descrição original'},sourceUrl:'https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/MLBPUBLISH1'})).ok).toBe(true);
    expect((await call('task.approvePublish',{taskId:rollbackTask,confirmation:'PUBLICAR 1',reason:'reverter alteração revisada'})).ok).toBe(true);
    const restoredClaim=(await call('task.claimNextPublish',{preflightSupported:true,marketplace:'mercado_livre',accountId:'ml:publish',externalListingId:'MLBPUBLISH1'})).result as {approvalId:string};
    expect(restoredClaim.approvalId).toBeTruthy();
    expect((await call('control.browser.preflight',{kind:'PUBLISH',id:restoredClaim.approvalId})).ok).toBe(true);
    expect(db.row('SELECT rolled_back_at FROM change_sets WHERE id=?',original.id)).toMatchObject({rolled_back_at:null});
    expect((await call('task.publishResult',{approvalId:restoredClaim.approvalId,externalListingId:'MLBPUBLISH1',outcome:'PUBLISHED',after:{title:'Título original',description:'Descrição original'},sourceUrl:'https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/MLBPUBLISH1',successText:'Alterações salvas com sucesso',saveButtonLabel:'Salvar'})).ok).toBe(true);
    expect(db.row('SELECT rolled_back_at FROM change_sets WHERE id=?',original.id)).toMatchObject({rolled_back_at:expect.any(String)});
    expect(db.row('SELECT verified_at FROM report_rollback_links WHERE change_set_id=?',original.id)).toMatchObject({verified_at:expect.any(String)});
  });

  it('não permite que operador reivindique publicação nem registre resultado administrativo', async () => {
    const created = await call('user.upsert', { email: 'operator-publish@local.test', displayName: 'Operador publicação', role: 'operador', password: 'senha-operador-pub-123' });
    expect(created.ok).toBe(true);
    const login = await service.handle({ id: 'operator-login-pub', protocolVersion: 1, method: 'auth.login', payload: { email: 'operator-publish@local.test', password: 'senha-operador-pub-123' } });
    const operatorToken = (login.result as { token: string }).token;
    const claim = await service.handle({ id: 'operator-publish-claim', protocolVersion: 1, method: 'task.claimNextPublish', payload: { marketplace: 'mercado_livre', accountId: 'ml:publish', externalListingId: 'MLBPUBLISH1' }, token: operatorToken });
    const result = await service.handle({ id: 'operator-publish-result', protocolVersion: 1, method: 'task.publishResult', payload: { approvalId: 'approval-forgery', externalListingId: 'MLBPUBLISH1', outcome: 'PUBLISHED' }, token: operatorToken });
    expect(claim.ok).toBe(false);
    expect(result.ok).toBe(false);
  });

  it('escopa a reivindicação de rascunho à conta exata, mesmo com IDs externos duplicados em lojas diferentes', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:account-a', displayName: 'A', confidence: 1, verifiedByUser: true });
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:account-b', displayName: 'B', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    for (const [id,account] of [['listing-a','ml:account-a'],['listing-b','ml:account-b']] as const) {
      db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
        .run(id,account,'mercado_livre','MLBDUPLICATED','Título',now,now);
    }
    const created = (await call('task.create', { name:'Conta A',kind:'edit_title',mode:'DRAFT',typing:{mode:'set_value',charDelayMs:0,settleDelayMs:0,verifyAfterTyping:true},items:[{listingId:'MLBDUPLICATED',marketplace:'mercado_livre',accountId:'ml:account-a',title:'A título'}]})).result as {taskId:string};
    await call('task.runNow',{taskId:created.taskId});
    const wrong = await call('task.claimNext',{marketplace:'mercado_livre',accountId:'ml:account-b',externalListingId:'MLBDUPLICATED'});
    expect(wrong.result).toBeNull();
    const right = await call('task.claimNext',{marketplace:'mercado_livre',accountId:'ml:account-a',externalListingId:'MLBDUPLICATED'});
    expect((right.result as any).item.title).toBe('A título');
  });

  it('fecha a tarefa corretamente quando o usuário pula o último item', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:skip', displayName: 'Loja', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
      .run('listing-skip', 'ml:skip', 'mercado_livre', 'MLBSKIP1', 'Título', now, now);
    const created = (await call('task.create', {
      name: 'Pular tarefa', kind: 'edit_title', mode: 'DRAFT',
      typing: { mode: 'set_value', charDelayMs: 0, settleDelayMs: 0, verifyAfterTyping: true },
      items: [{ listingId: 'MLBSKIP1', marketplace: 'mercado_livre', accountId: 'ml:skip', title: 'Novo título' }],
    })).result as { taskId: string };
    const skipped = await call('task.skipItem', { taskId: created.taskId });
    expect(skipped.ok).toBe(true);
    const listed = (await call('task.list', { accountId: 'ml:skip' })).result as Array<{ status: string }>;
    expect(listed[0]?.status).toBe('COMPLETED');
  });

  it('permite retentar manualmente itens esgotados de uma tarefa FAILED', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:retry', displayName: 'Loja', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
      .run('listing-retry', 'ml:retry', 'mercado_livre', 'MLBRETRY1', 'Título', now, now);
    const created = (await call('task.create', {
      name: 'Retentar tarefa', kind: 'edit_title', mode: 'DRAFT',
      typing: { mode: 'set_value', charDelayMs: 0, settleDelayMs: 0, verifyAfterTyping: true },
      items: [{ listingId: 'MLBRETRY1', marketplace: 'mercado_livre', accountId: 'ml:retry', title: 'Novo título' }],
    })).result as { taskId: string };
    db.db.prepare("UPDATE tasks SET status='FAILED' WHERE id=?").run(created.taskId);
    db.db.prepare("UPDATE task_items SET status='FAILED',attempts=3,last_error='falhou' WHERE task_id=?").run(created.taskId);
    const run = await call('task.runNow', { taskId: created.taskId });
    expect((run.result as { status: string }).status).toBe('WAITING_BROWSER');
    const item = db.row<{ status: string; attempts: number }>('SELECT status,attempts FROM task_items WHERE task_id=?', created.taskId);
    expect(item).toEqual({ status: 'PENDING', attempts: 0 });
  });

  it('impede que uma tarefa de título altere também a descrição', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:kind', displayName: 'Loja', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
      .run('listing-kind', 'ml:kind', 'mercado_livre', 'MLBKIND1', 'Título', now, now);
    const result = await call('task.create', {
      name: 'Tarefa isolada', kind: 'edit_title', mode: 'DRAFT',
      typing: { mode: 'set_value', charDelayMs: 0, settleDelayMs: 0, verifyAfterTyping: true },
      items: [{ listingId: 'MLBKIND1', marketplace: 'mercado_livre', accountId: 'ml:kind', title: 'Novo', descriptionAdditions: 'Mudança extra' }],
    });
    expect(result.ok).toBe(false);
  });

  it('cria rascunhos por filtro apenas para anúncios com métricas completas na conta selecionada', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:filtered', displayName: 'Loja filtrada', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    const listingInsert = db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`);
    listingInsert.run('filtered-match', 'ml:filtered', 'mercado_livre', 'MLBFILTER1', 'Título A', now, now);
    listingInsert.run('filtered-missing', 'ml:filtered', 'mercado_livre', 'MLBFILTER2', 'Título B', now, now);
    db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class) VALUES (?,?,?,?,?,?,?)')
      .run('filtered-snap-1', 'filtered-match', 'ml:filtered', now, now, JSON.stringify({ gmv: 500, orders: 10, visits: 100, stockAvailable: 2 }), 'A_PRIMARY_UI');
    db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class) VALUES (?,?,?,?,?,?,?)')
      .run('filtered-snap-2', 'filtered-missing', 'ml:filtered', now, now, JSON.stringify({ gmv: 900 }), 'A_PRIMARY_UI');
    const response = await call('task.createByFilter', {
      name: 'Baixa cobertura de estoque', accountId: 'ml:filtered', kind: 'edit_title', draftTitle: 'Revisado: {title}',
      filters: { minGmv: 400, minOrders: 5, maxStockAvailable: 3 },
    });
    expect(response.ok).toBe(true);
    const result = response.result as { created: boolean; matched: number; taskId: string };
    expect(result.created).toBe(true);
    expect(result.matched).toBe(1);
    const items = db.rows<{ listing_id: string; title: string }>('SELECT listing_id,title FROM task_items WHERE task_id=?', result.taskId);
    expect(items).toEqual([{ listing_id: 'filtered-match', title: 'Revisado: Título A' }]);
  });

  it('bloqueia publicação e tipo de tarefa sem executor', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:c', displayName: 'Loja', confidence: 1, verifiedByUser: true });
    const now = new Date().toISOString();
    db.db.prepare(`INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,'ACTIVE',?,?)`)
      .run('listing-c', 'ml:c', 'mercado_livre', 'MLB1', 'Título anterior', now, now);
    const base = { name: 'Teste', kind: 'edit_title', typing: { mode: 'set_value', charDelayMs: 0, settleDelayMs: 0, verifyAfterTyping: true }, items: [{ listingId: 'MLB1', marketplace: 'mercado_livre', accountId: 'ml:c', title: 'Novo' }] };
    const publish = await call('task.create', { ...base, mode: 'PUBLISH' });
    expect(publish.ok).toBe(false);
    const duplicate = await call('task.create', { ...base, kind: 'duplicate', mode: 'DRAFT' });
    expect(duplicate.ok).toBe(false);
    const unsupportedMarketplace = await call('task.create', { ...base, items: [{ ...base.items[0], marketplace: 'amazon' }] });
    expect(unsupportedMarketplace.ok).toBe(false);
  });

  const guardBase = {
    action: 'edit_description' as const,
    marketplace: { id: 'mercado_livre', enabled: true },
    account: { id: 'ml:conta1', marketplace: 'mercado_livre', sessionState: 'AUTHENTICATED', verified: true },
    listing: { id: 'L1', accountId: 'ml:conta1', externalId: 'MLB1', status: 'ACTIVE' },
    currentState: { title: 'Fone', description: 'Texto original longo do vendedor' },
    financialLimits: null,
    requiredData: { missing: [] as string[] },
    platformRules: { violations: [] as string[] },
    authorization: { approved: true, approvedBy: 'admin' },
    conflicts: [] as string[],
  };

  it('guard bloqueia quando a sessão está em CAPTCHA', () => {
    const d = evaluateGuard({
      ...guardBase,
      actorRole: 'super_admin',
      account: { ...guardBase.account, sessionState: 'CHALLENGE_REQUIRED' },
    });
    expect(d.allowed).toBe(false);
    expect(d.blockedReasons.join(' ')).toMatch(/sess/i);
  });

  it('guard registra as 10 verificações com detalhe legível por perfil', () => {
    const visualizador = evaluateGuard({ ...guardBase, actorRole: 'visualizador' });
    const admin = evaluateGuard({ ...guardBase, actorRole: 'super_admin' });
    expect(visualizador.allowed).toBe(false);
    expect(visualizador.blockedReasons.length).toBeGreaterThan(0);
    expect(admin.checks.length).toBe(GUARD_CHECKS.length);
    expect(admin.checks.every((c) => c.detail.length > 0)).toBe(true);
    expect(admin.checks.find((c) => c.check === 'user_permission')?.detail).toContain('super_admin');
  });

  it('guard bloqueia quando faltam dados obrigatórios', () => {
    const d = evaluateGuard({ ...guardBase, actorRole: 'super_admin', requiredData: { missing: ['price'] } });
    expect(d.allowed).toBe(false);
    expect(d.blockedReasons.join(' ')).toMatch(/dado/i);
  });

  it('guard bloqueia violação de regra da plataforma', () => {
    const d = evaluateGuard({ ...guardBase, actorRole: 'super_admin', platformRules: { violations: ['promessa de cura'] } });
    expect(d.allowed).toBe(false);
  });

  it('expõe as 10 verificações do guard', () => {
    expect(GUARD_CHECKS.length).toBe(10);
  });
});

describe('segredos e Gemini', () => {
  it('não substitui uma chave local existente mas inválida', () => {
    const keyDir = join(dir, 'invalid-key');
    mkdirSync(keyDir);
    const key = join(keyDir, 'master.key');
    writeFileSync(key, 'inválida');
    expect(() => loadMachineSecret(keyDir)).toThrow(/chave local inválida/);
    expect(readFileSync(key, 'utf8')).toBe('inválida');
  });

  it.skipIf(process.platform === 'win32')('protege permissões e recusa symlink para a chave', () => {
    const keyDir = join(dir, 'secure-key');
    const first = loadMachineSecret(keyDir);
    const key = join(keyDir, 'master.key');
    chmodSync(key, 0o644);
    expect(loadMachineSecret(keyDir).secret.equals(first.secret)).toBe(true);
    expect(statSync(key).mode & 0o777).toBe(0o600);
    const other = join(dir, 'symlink-key');
    mkdirSync(other);
    symlinkSync(key, join(other, 'master.key'));
    expect(() => loadMachineSecret(other)).toThrow(/arquivo regular/);
  });

  it.skipIf(process.platform === 'win32')('não cria chave portátil se já existe arquivo DPAPI', () => {
    const keyDir = join(dir, 'dpapi-key');
    mkdirSync(keyDir);
    writeFileSync(join(keyDir, 'master.key.dpapi'), 'chave existente');
    expect(() => loadMachineSecret(keyDir)).toThrow(/DPAPI existente/);
  });

  it('cifra e decifra segredo com roundtrip', () => {
    const store = new SecretStore(db, join(dir, 'sec2'));
    store.set('gemini.apiKey', 'chave-secreta-de-teste-123456');
    store.set('connector:conta-a:access_token', 'token-privado-a');
    store.set('connector:conta-a:refresh_token', 'refresh-privado-a');
    store.set('connector:conta-b:access_token', 'token-privado-b');
    expect(store.get('gemini.apiKey')).toBe('chave-secreta-de-teste-123456');
    expect(store.deletePrefix('connector:conta-a:')).toBe(2);
    expect(store.get('connector:conta-a:access_token')).toBeNull();
    expect(store.get('connector:conta-b:access_token')).toBe('token-privado-b');
    expect(store.get('inexistente')).toBeNull();
  });

  it('não devolve a chave do Gemini para a UI', async () => {
    const r = await call('gemini.setKey', { apiKey: 'AIzaSyTesteChaveComTamanhoSuficiente123' });
    expect((r.result as { ok: boolean }).ok).toBe(true);
    const hint = (r.result as { hint: string }).hint;
    expect(hint).not.toContain('AIzaSyTesteChaveComTamanhoSuficiente123');
    const budget = (await call('agent.budget')).result as { geminiConfigured: boolean };
    expect(budget.geminiConfigured).toBe(true);
  });

  it('bloqueia gravação de segredo via settings', async () => {
    const r = await call('settings.set', { key: 'gemini_apiKey', value: 'x' });
    expect(r.ok).toBe(false);
  });

  it('client sem chave retorna NO_KEY sem chamar rede', async () => {
    const c = new GeminiClient(db, new SecretStore(db, join(dir, 'sec3')), async () => ({ ok: false, status: 200, json: {} }));
    const res = await c.call({ agentKey: 'x', model: 'gemini-2.5-flash', systemPrompt: 's', userContent: 'u' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errorCode).toBe('NO_KEY');
  });

  it('client respeita orçamento diário', async () => {
    const c = new GeminiClient(db, new SecretStore(db, join(dir, 'sec4')), async () => ({
      ok: true,
      status: 200,
      json: { candidates: [{ content: { parts: [{ text: 'ok' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } },
    }));
    c.setKey('AIzaSyTesteChaveComTamanhoSuficiente123');
    const res = await c.call({
      agentKey: 'x',
      model: 'gemini-2.5-flash',
      systemPrompt: 's',
      userContent: 'u',
      budget: { dailyCostLimitUsd: 0 },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(['BUDGET_EXCEEDED', 'HTTP_ERROR']).toContain(res.errorCode);
  });
});

describe('adapters', () => {
  it('resolve adapter por URL e ignora domínio desconhecido', () => {
    expect(adapterForUrl('https://www.mercadolivre.com.br/vendas')?.id).toBe('mercado_livre');
    expect(adapterForUrl('https://seller.shopee.com.br/portal/product/list')?.id).toBe('shopee');
    expect(adapterForUrl('https://exemplo.com')).toBeNull();
  });

  it('detecta página de edição e de desafio', () => {
    expect(mercadoLivreAdapter.detectPage('https://www.mercadolivre.com.br/vendas/anuncios/editar/MLB1', [])?.kind).toBe('seller_listing_edit');
    expect(mercadoLivreAdapter.detectPage('https://www.mercadolivre.com.br/captcha', [])?.kind).toBe('challenge');
  });

  it('detecta sessão autenticada com conta', () => {
    const s = mercadoLivreAdapter.detectSession('https://www.mercadolivre.com.br/vendas', ['seller-nav', 'nickname:LOJATESTE']);
    expect(s.state).toBe('AUTHENTICATED');
    expect(s.account?.handle).toBe('LOJATESTE');
  });

  it('marca sessão como desafio quando há captcha', () => {
    expect(shopeeAdapter.detectSession('https://seller.shopee.com.br/', ['captcha']).state).toBe('CHALLENGE_REQUIRED');
  });

  it('diagnostica mudança de layout', () => {
    const d = mercadoLivreAdapter.diagnose({ listing_title_input: 1, listing_price_input: 0, listing_stock_input: 0 });
    expect(d.layoutChangedSuspected).toBe(true);
  });

  it('lista capacidades não suportadas honestamente', () => {
    expect(unsupportedCapabilities(mercadoLivreAdapter)).toContain('title_edit');
    expect(unsupportedCapabilities(mercadoLivreAdapter)).toContain('price_edit');
    expect(unsupportedCapabilities(shopeeAdapter)).toContain('image_upload');
  });
});

describe('voz do cliente e privacidade', () => {
  it('redige dados pessoais', () => {
    const out = redactPII('meu email joao@teste.com e telefone (11) 98888-7777 e cpf 123.456.789-09');
    expect(out).not.toContain('joao@teste.com');
    expect(out).not.toContain('98888');
    expect(out).not.toContain('123.456');
  });

  it('grava avaliação já redigida', async () => {
    await call('account.upsert', { marketplace: 'mercado_livre', accountId: 'ml:c', displayName: 'Loja', confidence: 1, verifiedByUser: true });
    const r = await call('voc.ingest', { accountId: 'ml:c', kind: 'REVIEW', text: 'Chegou antes do prazo, contato joao@teste.com', rating: 5 });
    expect((r.result as { ok: boolean }).ok).toBe(true);
    const row = db.rows<{ text_redacted: string }>('SELECT text_redacted FROM customer_voice_items');
    expect(row[0]!.text_redacted).not.toContain('joao@teste.com');
  });
});

describe('financeiro e missões', () => {
  it('simula cenário e devolve margem', async () => {
    const r = await call('finance.simulate', {
      priceCents: 10000,
      quantity: 10,
      commissionPct: 14,
      fixedFeeCents: 600,
      unitCostCents: 4000,
      taxPct: 8,
      minMarginPct: 20,
    });
    const res = r.result as { netRevenueCents: number; contributionMarginPct: number };
    expect(res.netRevenueCents).toBeGreaterThan(0);
    expect(res.contributionMarginPct).toBeGreaterThan(0);
  });

  it('versiona custos em vez de sobrescrever', async () => {
    db.db
      .prepare("INSERT INTO skus (id, sku_code, created_at) VALUES ('SKU1', 'SKU1', ?)")
      .run(new Date().toISOString());
    const ra = await call('finance.costs.upsert', { skuId: 'SKU1', unitCostCents: 1000 });
    if (!ra.ok) throw new Error(JSON.stringify(ra.error));
    const a = ra.result as { version: number };
    const rb = await call('finance.costs.upsert', { skuId: 'SKU1', unitCostCents: 1100 });
    if (!rb.ok) throw new Error(JSON.stringify(rb.error));
    const b = rb.result as { version: number };
    expect(a.version).toBe(1);
    expect(b.version).toBe(2);
    expect(db.rows<{ c: number }>('SELECT COUNT(*) AS c FROM sku_costs')[0]!.c).toBe(2);
  });
});

describe('agentes', () => {
  it('devolve síntese com recomendações, conflitos e notas', async () => {
    const r = await call('agent.run', {
      agents: ['seo_demand', 'finance'],
      context: {
        accountId: 'ml:conta1',
        marketplace: 'mercado_livre',
        listingId: 'MLB1',
        window: { start: new Date(Date.now() - 30 * 86400000).toISOString(), end: new Date().toISOString(), days: 30 },
        metrics: { keywordCoveragePct: 42, attributeCompletenessPct: 55, contributionMarginPct: -5 },
        missingData: ['posição média', 'ads'],
      },
    });
    expect(r.ok).toBe(true);
    const res = r.result as { recommendations: unknown[]; conflicts: Array<{ resolution: string }>; notes: string[] };
    expect(Array.isArray(res.recommendations)).toBe(true);
    expect(Array.isArray(res.conflicts)).toBe(true);
    expect(Array.isArray(res.notes)).toBe(true);
    // prevalência financeira: margem negativa impede recomendações de tráfego (§29.4)
    expect(res.notes.join(' ')).toMatch(/margem negativa/i);
    expect(res.conflicts.length).toBeGreaterThan(0);
  });
});

describe('backup', () => {
  it('cria backup pela API e audita', async () => {
    const r = await call('backup.create', { note: 'antes da migração' });
    expect((r.result as { ok: boolean }).ok).toBe(true);
    const audit = db.rows<{ action: string }>("SELECT action FROM audit_log WHERE action = 'BACKUP_CREATE'");
    expect(audit.length).toBe(1);
  });
});


describe('segurança de caminhos do auto-upgrade', () => {
  it.each(['../secrets.env', '../../outside.ts', '/etc/passwd', 'C:\\Windows\\win.ini', '\\\\server\\share\\file.ts'])(
    'recusa o caminho inseguro %s', (target) => {
      const diff = `diff --git a/safe.ts b/${target}\n--- a/safe.ts\n+++ b/${target}\n@@ -1 +1 @@\n-old\n+new\n`;
      expect(() => extractTargetPaths(diff)).toThrow(/caminho de patch/);
    },
  );

  it('não chama reader nem writer quando o diff contém traversal', () => {
    let reads = 0;
    let writes = 0;
    const diff = [
      'diff --git a/../../secret.txt b/../../secret.txt',
      '--- a/../../secret.txt',
      '+++ b/../../secret.txt',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      '',
    ].join('\n');
    const result = applyUnifiedDiff(diff, () => { reads += 1; return 'old'; }, () => { writes += 1; });
    expect(result.errors.join(' ')).toMatch(/caminho de patch/);
    expect(reads).toBe(0);
    expect(writes).toBe(0);
  });

  it('valida todos os hunks antes de gravar qualquer arquivo', () => {
    const diff = [
      'diff --git a/first.ts b/first.ts',
      '--- a/first.ts',
      '+++ b/first.ts',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      'diff --git a/second.ts b/second.ts',
      '--- a/second.ts',
      '+++ b/second.ts',
      '@@ -1 +1 @@',
      '-expected',
      '+new',
      '',
    ].join('\n');
    const writes: string[] = [];
    const result = applyUnifiedDiff(diff, (path) => path === 'first.ts' ? 'old' : 'actual', (path) => writes.push(path));
    expect(result.errors.join(' ')).toMatch(/contexto do hunk não corresponde/);
    expect(writes).toEqual([]);
    expect(result.appliedFiles).toEqual([]);
  });
});

describe('analytics, keyword intelligence and bundle simulation', () => {
  it('returns daily KPI history using the latest snapshot per listing/day and preserves null coverage', async () => {
    seedImportAccount('acct-history');
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('history-listing','acct-history','mercado_livre','ML-HISTORY','Capacete histórico','ACTIVE',now.toISOString(),now.toISOString());
    const insert = db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class) VALUES (?,?,?,?,?,?,?)');
    insert.run('h1','history-listing','acct-history',`${today}T09:00:00.000Z`,`${today}T09:00:00.000Z`,JSON.stringify({gmv:100,orders:2}),'A_PRIMARY_UI');
    insert.run('h2','history-listing','acct-history',`${today}T12:00:00.000Z`,`${today}T12:00:00.000Z`,JSON.stringify({gmv:150,orders:3}),'A_PRIMARY_UI');
    insert.run('h3','history-listing','acct-history',`${yesterday}T12:00:00.000Z`,`${yesterday}T12:00:00.000Z`,JSON.stringify({visits:30}),'A_PRIMARY_UI');
    const response = await call('kpi.history',{accountId:'acct-history',days:30});
    expect(response.ok).toBe(true);
    const result = response.result as {points:Array<Record<string,unknown>>;missingValues:string};
    expect(result.points).toHaveLength(2);
    const current = result.points.find((point)=>point.date===today)!;
    expect(current.gmv).toBe(150);
    expect(current.orders).toBe(3);
    expect(current.visits).toBeNull();
    expect(result.missingValues).toBe('null_not_zero');
  });

  it('aggregates daily history by account before combining stores, without cross-account overrides', async () => {
    const a='history-multi-a',b='history-multi-b';
    const day=new Date(Date.now()-20*86400000).toISOString().slice(0,10);
    const at=day+'T12:00:00.000Z';
    const account=db.db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
    account.run(a,'amazon',a,a,a,1,1,1,at,at);
    account.run(b,'amazon',b,b,b,1,1,1,at,at);
    for(const id of [a,b]){
      db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(id+'-listing',id,'amazon',id+'-external',id,'ACTIVE',at,at);
      db.db.prepare('INSERT INTO listing_snapshots (id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class) VALUES (?,?,?,?,?,?,?)').run(id+'-snapshot',id+'-listing',id,at,at,JSON.stringify(id===a?{gmv:10,orders:1}:{gmv:20,orders:2}),'A_PRIMARY_UI');
    }
    const observed=await call('capture.ingest',{marketplace:'amazon',accountId:a,pageKind:'seller_dashboard',url:'https://sellercentral.amazon.com.br/home',sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',accountMetrics:{gmv:100,visits:90}});
    expect(observed.ok).toBe(true);
    const result=await call('kpi.history',{marketplace:'amazon',days:30});
    expect(result.ok).toBe(true);
    const point=(result.result as {points:Array<Record<string,unknown>>}).points.find(p=>p.date===day);
    expect(point).toMatchObject({gmv:120,orders:3,visits:null,accountsCaptured:2,gmvCoverage:2,visitsCoverage:1});
    const scope={marketplace:'amazon',accountId:a,listingId:a+'-listing',days:30};
    const dashboard=await call('kpi.dashboard',scope);
    expect(dashboard.result).toMatchObject({totals:{gmvCents:1000},window:{entityScoped:true,days:30},coverage:{totalListings:1,accountsWithSnapshots:0}});
    const scopedHistory=await call('kpi.history',scope);
    expect(scopedHistory.result).toMatchObject({points:[{gmv:10,orders:1,accountsCaptured:1,aovCents:1000,cvr:null}]});
    const recent=await call('kpi.dashboard',{...scope,days:7});
    expect(recent.result).toMatchObject({totals:{gmvCents:null},coverage:{capturedListings:0}});
    expect((await call('kpi.history',{...scope,days:7})).result).toMatchObject({points:[]});

  });

  it('suggests local title phrases without claiming search volume', async () => {
    const now = new Date().toISOString();
    seedImportAccount('acct-keywords');
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('kwl1','acct-keywords','mercado_livre','ML-KW1','Capacete Norisk FF302 Fechado Preto','ACTIVE',now,now);
    db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('kwl2','acct-keywords','mercado_livre','ML-KW2','Capacete Norisk FF302 Fosco','ACTIVE',now,now);
    const response=await call('keyword.suggest',{accountId:'acct-keywords',limit:50});
    expect(response.ok).toBe(true);
    const rows=response.result as Array<{term:string;source:string;note:string}>;
    expect(rows.some((row)=>row.term==='capacete norisk')).toBe(true);
    expect(rows[0]?.source).toBe('LOCAL_CATALOG_TITLES');
    expect(rows[0]?.note).toContain('não representa volume de busca');
  });

  it('clusters similar keyword phrases and detects cannibalized listings', async () => {
    const now=new Date().toISOString();
    seedImportAccount('acct-cluster');
    for (const [id,external,title] of [['cl1','ML-CL1','Capacete Norisk FF302'],['cl2','ML-CL2','Norisk FF302 Fechado']] as const) {
      db.db.prepare('INSERT INTO listings (id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(id,'acct-cluster','mercado_livre',external,title,'ACTIVE',now,now);
    }
    db.db.prepare('INSERT INTO keywords (id,term,normalized,intent,marketplace,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('kwc1','capacete norisk ff302','capacete norisk ff302','PRODUTO_DIRETO','mercado_livre',now,now);
    db.db.prepare('INSERT INTO keywords (id,term,normalized,intent,marketplace,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('kwc2','norisk ff302 fechado','norisk ff302 fechado','PRODUTO_DIRETO','mercado_livre',now,now);
    const clustered=await call('keyword.cluster',{marketplace:'mercado_livre',threshold:0.25});
    expect(clustered.ok).toBe(true);
    expect((clustered.result as {clustersCreated:number}).clustersCreated).toBeGreaterThan(0);
    db.db.prepare('INSERT INTO rank_observations (listing_id,keyword_id,position,is_sponsored,observed_at,context_json) VALUES (?,?,?,?,?,?)').run('cl1','kwc1',4,0,now,'{}');
    db.db.prepare('INSERT INTO rank_observations (listing_id,keyword_id,position,is_sponsored,observed_at,context_json) VALUES (?,?,?,?,?,?)').run('cl2','kwc1',9,0,now,'{}');
    const cannibal=await call('keyword.cannibalization',{accountId:'acct-cluster',days:90});
    expect(cannibal.ok).toBe(true);
    expect((cannibal.result as Array<{keywordId:string}>).some((row)=>row.keywordId==='kwc1')).toBe(true);
  });

  it('calculates observed SERP visibility only from captured results', async () => {
    const now=new Date().toISOString();
    seedImportAccount('acct-vis');
    db.db.prepare('INSERT INTO search_snapshots (id,marketplace,account_id,term,captured_at,results_count) VALUES (?,?,?,?,?,?)').run('serp1','mercado_livre','acct-vis','capacete norisk',now,3);
    const result=db.db.prepare('INSERT INTO search_results (snapshot_id,position,external_id,title,is_sponsored,is_own) VALUES (?,?,?,?,?,?)');
    result.run('serp1',1,'ML-OWN','Meu anúncio',0,1);
    result.run('serp1',2,'ML-C1','Concorrente 1',0,0);
    result.run('serp1',3,'ML-C2','Concorrente 2',0,0);
    const snapshot=db.db.prepare('INSERT INTO search_snapshots (id,marketplace,account_id,term,captured_at,results_count) VALUES (?,?,?,?,?,?)');
    snapshot.run('serp-empty','mercado_livre','acct-vis','capacete norisk',now,0);
    snapshot.run('serp-ambiguous','mercado_livre','acct-vis','capacete norisk',now,2);
    result.run('serp-ambiguous',1,'ML-C3','Concorrente 3',0,0);
    result.run('serp-ambiguous',1,'ML-C4','Concorrente 4',0,0);
    const response=await call('keyword.visibility',{accountId:'acct-vis',days:30});
    expect(response.ok).toBe(true);
    const terms=(response.result as {terms:Array<{term:string;top3PresencePct:number;ownVisibilitySharePct:number}>}).terms;
    expect(response.result).toMatchObject({snapshots:3,excludedSnapshots:2,terms:[{sampleSize:1}]});
    expect(terms[0]?.top3PresencePct).toBe(100);
    expect(terms[0]?.ownVisibilitySharePct).toBeCloseTo(100/(1+1/Math.log2(3)+1/Math.log2(4)),10);
    expect((response.result as {note:string}).note).toContain('não é market share');
  });

  it('simulates a multi-component bundle with aggregated costs and margin', async () => {
    const response=await call('finance.bundle.simulate',{
      bundleDiscountPct:5,adSpendCents:1000,
      components:[{name:'Produto A',priceCents:10000,quantity:1,unitCostCents:4000,commissionPct:10,fixedFeeCents:100,taxPct:5}],
    });
    expect(response.ok).toBe(true);
    const result=response.result as {total:Record<string,number> & {contributionCents:number};components:Array<Record<string,unknown>>};
    expect(result.components).toHaveLength(1);
    expect(result.total.componentCount).toBe(1);
    expect(result.total.adSpendCents).toBe(1000);
    expect(result.total.operatingProfitCents).toBe(result.total.contributionCents-1000);
  });
});


describe('feedback de agentes com evidência de resultado', () => {
  it('classifica observações por loja e fonte, usa somente último feedback e respeita opt-in',async()=>{
    const accountId='learning-a',other='learning-b',now=new Date().toISOString();
    seedImportAccount(accountId);seedImportAccount(other);
    const policy={enabled:true,days:90,minObservations:3,minSampleSize:10,warnBelowPct:40,positiveAtPct:75,sources:['A_PRIMARY_UI','B_PLATFORM_EXPORT']};
    expect((await call('control.learning.report',{accountId})).result).toMatchObject({status:'DISABLED',groups:[]});
    const set=await call('control.learning.set',{accountId,expectedRevision:null,policy,confirmed:true});
    expect(set.ok).toBe(true);
    expect((await call('control.learning.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(false);
    async function record(id:string,account:string,success:boolean,source:string,sampleSize=100){
      const runId='learn-run-'+id,recId='learn-rec-'+id;
      db.db.prepare('INSERT INTO agent_runs (id,agent_key,account_id,started_at,finished_at,status,trigger) VALUES (?,?,?,?,?,?,?)').run(runId,'seo_demand',account,now,now,'OK','TEST');
      db.db.prepare(`INSERT INTO agent_recommendations (id,agent_run_id,account_id,diagnosis,evidence_json,window,facts_json,hypotheses_json,confidence,missing_data_json,risk,guardrail_metric,action_proposed,alternative,requires_approval,required_permission,verification_criteria,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(recId,runId,account,'Diagnóstico','[]','30d','[]','[]',0.7,'[]','risco','margem','Ajustar título','Alternativa',1,'edit_listing','comparar pedidos','PROPOSTA',now);
      expect((await call('agent.feedback',{recommendationId:recId,decision:success?'IMPLEMENTADO':'FALHOU',outcome:{success,measuredAt:now,baseline:{orders:10},after:{orders:success?12:8},sampleSize,source}})).ok).toBe(true);
    }
    await record('one',accountId,true,'A_PRIMARY_UI');
    await record('two',accountId,false,'B_PLATFORM_EXPORT');
    await record('three',accountId,false,'A_PRIMARY_UI');
    await record('manual',accountId,true,'F_USER_INPUT');
    await record('small',accountId,true,'A_PRIMARY_UI',2);
    await record('other',other,true,'A_PRIMARY_UI');
    expect((await call('control.learning.report',{accountId})).result).toMatchObject({status:'AVAILABLE',causalProof:false,excluded:2,totalGroups:1,groups:[{observations:3,successes:1,failures:2,status:'CAUTION'}]});
    expect((await call('control.learning.report',{accountId:other})).result).toMatchObject({status:'DISABLED',groups:[]});
    expect((await call('agent.feedback',{recommendationId:'learn-rec-two',decision:'IMPLEMENTADO',outcome:{success:true,measuredAt:now,baseline:{orders:10},after:{orders:12},sampleSize:100,source:'B_PLATFORM_EXPORT'}})).ok).toBe(true);
    expect((await call('control.learning.report',{accountId})).result).toMatchObject({groups:[{observations:3,successes:2,failures:1,status:'MIXED'}]});
    expect((await call('control.learning.set',{accountId,expectedRevision:(set.result as {revision:string}).revision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
    expect((await call('control.learning.report',{accountId})).result).toMatchObject({status:'DISABLED',groups:[]});
  });

  it('exige métricas observadas ao marcar uma recomendação como implementada', async () => {
    const now=new Date().toISOString();
    seedImportAccount('acct-feedback');
    db.db.prepare('INSERT INTO agent_runs (id,agent_key,account_id,started_at,finished_at,status,trigger) VALUES (?,?,?,?,?,?,?)')
      .run('run-feedback','seo_demand','acct-feedback',now,now,'OK','TEST');
    db.db.prepare(`INSERT INTO agent_recommendations (id,agent_run_id,account_id,diagnosis,evidence_json,window,facts_json,hypotheses_json,confidence,missing_data_json,risk,guardrail_metric,action_proposed,alternative,requires_approval,required_permission,verification_criteria,status,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('rec-feedback','run-feedback','acct-feedback','CVR baixa','[]','30d','[]','[]',0.7,'[]','risco','margem','Ajustar título e monitorar','Completar atributos',1,'edit_listing','comparar CVR em 7 dias','PROPOSTA',now);
    const response=await call('agent.feedback',{recommendationId:'rec-feedback',decision:'IMPLEMENTADO'});
    expect(response.ok).toBe(false);
    expect(String(response.error?.message || '')).toContain('métricas de antes/depois');
  });

  it('cria playbook somente após três resultados positivos medidos', async () => {
    const now=new Date().toISOString();
    seedImportAccount('acct-feedback-many');
    for(let index=1;index<=3;index++){
      const runId=`run-feedback-${index}`,recId=`rec-feedback-${index}`;
      db.db.prepare('INSERT INTO agent_runs (id,agent_key,account_id,started_at,finished_at,status,trigger) VALUES (?,?,?,?,?,?,?)')
        .run(runId,'seo_demand','acct-feedback-many',now,now,'OK','TEST');
      db.db.prepare(`INSERT INTO agent_recommendations (id,agent_run_id,account_id,diagnosis,evidence_json,window,facts_json,hypotheses_json,confidence,missing_data_json,risk,guardrail_metric,action_proposed,alternative,requires_approval,required_permission,verification_criteria,status,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(recId,runId,'acct-feedback-many','CVR baixa','[]','30d','[]','[]',0.7,'[]','risco','margem','Ajustar título e monitorar','Completar atributos',1,'edit_listing','comparar CVR em 7 dias','PROPOSTA',now);
      const response=await call('agent.feedback',{recommendationId:recId,decision:'IMPLEMENTADO',outcome:{success:true,measuredAt:now,baseline:{orders:10},after:{orders:12},sampleSize:100,source:'A_PRIMARY_UI'}});
      expect(response.ok).toBe(true);
      if(index<3) expect((response.result as {playbook:null}).playbook).toBeNull();
      else expect((response.result as {playbook:{successes:number}}).playbook.successes).toBe(3);
    }
    expect(db.row<{count:number}>('SELECT COUNT(*) AS count FROM validated_playbooks')?.count).toBe(1);
    const replay=await call('agent.feedback',{recommendationId:'rec-feedback-3',decision:'IMPLEMENTADO',outcome:{success:true,measuredAt:now,baseline:{orders:10},after:{orders:12},sampleSize:100,source:'A_PRIMARY_UI'}});
    expect(replay.result).toMatchObject({playbook:{successes:3,attempts:3}});
    expect(db.row<{count:number}>('SELECT COUNT(*) AS count FROM human_feedback')?.count).toBe(3);
    await call('agent.feedback',{recommendationId:'rec-feedback-3',decision:'FALHOU',outcome:{success:false,measuredAt:now,baseline:{orders:10},after:{orders:8},sampleSize:100,source:'A_PRIMARY_UI'}});
    expect(db.row('SELECT observation_status,uses FROM validated_playbooks')).toMatchObject({observation_status:'INSUFFICIENT_OBSERVATIONS',uses:3});
  });
});


describe('dashboard consolida snapshots agregados da conta sem duplicar anúncios', () => {
  it('usa métricas agregadas de dashboard e Ads no resumo da conta e no consolidado', async () => {
    seedImportAccount('acct-dashboard-a');
    seedImportAccount('acct-dashboard-b');
    const at = new Date().toISOString();
    const ingest = async (accountId: string, pageKind: 'seller_dashboard'|'seller_ads', urlPath: string, metrics: Record<string,number>) => {
      const result = await call('capture.ingest', {
        marketplace: 'mercado_livre', accountId, pageKind,
        url: `https://www.mercadolivre.com.br/${urlPath}`, sourceClass: 'A_PRIMARY_UI',
        referenceAt: at, collectedAt: at, method: 'content_script_dom', listings: [], accountMetrics: metrics,
      });
      expect(result.ok).toBe(true);
    };
    await ingest('acct-dashboard-a','seller_dashboard','vendas/metricas',{gmv:1200,netRevenue:1080,visits:600,orders:30,units:35});
    await ingest('acct-dashboard-a','seller_ads','anuncios/publicidade',{adSpend:100,adAttributedRevenue:450});
    await ingest('acct-dashboard-b','seller_dashboard','vendas/metricas',{gmv:800,netRevenue:720,visits:400,orders:20,units:22});
    await ingest('acct-dashboard-b','seller_ads','anuncios/publicidade',{adSpend:80,adAttributedRevenue:320});
    const response = await call('kpi.dashboard');
    expect(response.ok).toBe(true);
    const result = response.result as { totals:Record<string,unknown>; byAccount:Array<{id:string;totals:Record<string,unknown>;coverage:{accountSnapshotMetricCount:number}}> };
    expect(result.byAccount).toHaveLength(2);
    expect(result.byAccount.find((row)=>row.id==='acct-dashboard-a')?.totals.gmvCents).toBe(120000);
    expect(result.byAccount.find((row)=>row.id==='acct-dashboard-a')?.totals.adSpendCents).toBe(10000);
    expect(result.totals.gmvCents).toBe(200000);
    expect(result.totals.adSpendCents).toBe(18000);
    expect(result.totals.orders).toBe(50);
  });
});


describe('relatórios e conectores com estado honesto', () => {
  it.each([
    ['google_analytics4', 'GOOGLE_ANALYTICS4', { propertyId: '12345' }, 'https://analyticsdata.googleapis.com/v1beta/properties/12345/metadata', { name: 'properties/12345/metadata' }],
    ['google_search_console', 'GOOGLE_SEARCH_CONSOLE', { siteUrl: 'sc-domain:fixture.test' }, 'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Afixture.test', { siteUrl: 'sc-domain:fixture.test' }],
  ] as const)('verifica $0 com leitura oficial e desabilita ao perder acesso', async (connectorId, provider, publicConfig, url, body) => {
    const accessToken = 'token-fixture-google';
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(body))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      expect((await call('connector.configure', { connectorId, provider, publicConfig, secrets: { accessToken } })).ok).toBe(true);
      expect((await call('connector.setEnabled', { connectorId, enabled: true })).ok).toBe(false);
      expect((await call('connector.test', { connectorId })).result).toMatchObject({ ok: true, status: 'CONECTADO' });
      expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ headers: expect.objectContaining({ authorization: `Bearer ${accessToken}` }), redirect: 'error' }));
      expect((await call('connector.setEnabled', { connectorId, enabled: true })).ok).toBe(true);
      expect((await call('connector.test', { connectorId })).result).toMatchObject({ ok: false, status: 'HTTP_401' });
      expect(db.row('SELECT enabled FROM connector_states WHERE connector_id=?', connectorId)).toMatchObject({ enabled: 0 });
      expect(JSON.stringify((await call('connector.registry')).result)).not.toContain(accessToken);
      expect((await call('connector.disconnect', { connectorId })).ok).toBe(true);
      expect(db.row('SELECT connector_id FROM connector_runtime_config WHERE connector_id=?', connectorId)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('inclui snapshots agregados e por anúncio no relatório de KPIs sem misturar as entidades', async () => {
    seedImportAccount('acct-report-kpi');
    const at = new Date().toISOString();
    const ingest = await call('capture.ingest', {
      marketplace:'mercado_livre', accountId:'acct-report-kpi', pageKind:'seller_ads',
      url:'https://www.mercadolivre.com.br/anuncios/publicidade', sourceClass:'A_PRIMARY_UI',
      referenceAt:at, collectedAt:at, method:'content_script_dom', listings:[], accountMetrics:{adSpend:12.5},
      evidence:{adSpend:'Investimento em publicidade',filtersAndPeriod:'["Período=Últimos 7 dias"]'},
    });
    expect(ingest.ok).toBe(true);
    const listingIngest = await call('capture.ingest', {
      marketplace:'mercado_livre', accountId:'acct-report-kpi', pageKind:'product_detail',
      url:'https://www.mercadolivre.com.br/anuncio/ML-REPORT-1', sourceClass:'A_PRIMARY_UI',
      referenceAt:at, collectedAt:new Date(Date.parse(at)+1000).toISOString(), method:'content_script_dom',
      listings:[{listingId:'ML-REPORT-1',title:'Produto relatório',gmv:100,netRevenue:90}],
      evidence:{gmv:'Faturamento bruto',netRevenue:'Receita líquida',filtersAndPeriod:'["Período=Últimos 7 dias"]'},
    });
    expect(listingIngest.ok).toBe(true);
    const report = await call('report.export',{type:'KPIS',format:'json',accountId:'acct-report-kpi'});
    expect(report.ok).toBe(true);
    const rows = (report.result as {rows:Array<Record<string,unknown>>}).rows;
    expect(rows).toHaveLength(2);
    const accountRow = rows.find((row) => row.entityType === 'account')!;
    const listingRow = rows.find((row) => row.entityType === 'listing')!;
    expect((accountRow.metrics as Record<string,unknown>).adSpend).toBe(12.5);
    expect((accountRow.evidence as Record<string,unknown>).adSpend).toBe('Investimento em publicidade');
    expect((listingRow.metrics as Record<string,unknown>).netRevenue).toBe(90);
    expect((listingRow.evidence as Record<string,unknown>).netRevenue).toBe('Receita líquida');
    expect((listingRow.evidence as Record<string,unknown>).filtersAndPeriod).toBe('["Período=Últimos 7 dias"]');
  });

  it('não deixa ativar conector que exige credenciais sem conexão verificada', async () => {
    db.db.prepare(`INSERT INTO connector_registry (id,label,category,status,requires_credentials) VALUES (?,?,?,?,?)`)
      .run('connector-test-oauth','Conector OAuth de teste','analytics','NAO_CONECTADO',1);
    const result = await call('connector.setEnabled',{connectorId:'connector-test-oauth',enabled:true});
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain('credenciais e teste de conexão');
    const state = db.row<{enabled:number}>('SELECT enabled FROM connector_states WHERE connector_id=?','connector-test-oauth');
    expect(state).toBeNull();
  });

  it('desconecta o conector, remove somente seus segredos e registra a operação', async () => {
    db.db.prepare(`INSERT INTO connector_registry (id,label,category,status,requires_credentials) VALUES (?,?,?,?,?)`)
      .run('connector-disconnect-test','Conector conectado','analytics','CONECTADO',1);
    db.db.prepare(`INSERT INTO connector_states (connector_id,enabled,updated_at,updated_by) VALUES (?,?,?,?)`)
      .run('connector-disconnect-test',1,new Date().toISOString(),'admin');
    db.db.prepare(`INSERT INTO connector_credentials_metadata (id,connector_id,label,masked_hint,stored_in,created_at) VALUES (?,?,?,?,?,?)`)
      .run('credential-meta-1','connector-disconnect-test','Token OAuth','abcd…yz','secrets',new Date().toISOString());
    const store = new SecretStore(db, join(dir, 'secrets'));
    store.set('connector:connector-disconnect-test:access_token','token-que-nao-pode-vazar');
    store.set('connector:connector-disconnect-test:refresh_token','refresh-que-nao-pode-vazar');
    store.set('connector:outro:access_token','token-de-outro-conector');

    const response = await call('connector.disconnect',{connectorId:'connector-disconnect-test'});
    expect(response.ok).toBe(true);
    const result = response.result as {status:string;enabled:boolean;secretsRemoved:number;credentialMetadataRemoved:number};
    expect(result.status).toBe('NAO_CONECTADO');
    expect(result.enabled).toBe(false);
    expect(result.secretsRemoved).toBe(2);
    expect(result.credentialMetadataRemoved).toBe(1);
    expect(store.get('connector:connector-disconnect-test:access_token')).toBeNull();
    expect(store.get('connector:connector-disconnect-test:refresh_token')).toBeNull();
    expect(store.get('connector:outro:access_token')).toBe('token-de-outro-conector');
    expect(db.row<{status:string}>('SELECT status FROM connector_registry WHERE id=?','connector-disconnect-test')?.status).toBe('NAO_CONECTADO');
    expect(db.row<{enabled:number}>('SELECT enabled FROM connector_states WHERE connector_id=?','connector-disconnect-test')?.enabled).toBe(0);
    expect(db.row<{count:number}>('SELECT COUNT(*) AS count FROM connector_credentials_metadata WHERE connector_id=?','connector-disconnect-test')?.count).toBe(0);
    const audit = db.row<{reason:string}>('SELECT reason FROM audit_log WHERE entity=? AND entity_id=? ORDER BY id DESC LIMIT 1','connector','connector-disconnect-test');
    expect(audit?.reason).not.toContain('token-que-nao-pode-vazar');
  });
});


describe('workspace com evidências',()=>{
  it('exige confirmação, registra indisponibilidade e isola histórico e memória',async()=>{
    seedImportAccount('workspace-a');seedImportAccount('workspace-b');
    const denied=await call('agent.workspace.ask',{accountId:'workspace-a',topic:'Avaliar loja',confirmedExternal:false});expect(denied.ok).toBe(false);
    const missing=await call('agent.workspace.ask',{accountId:'workspace-a',topic:'Avaliar loja',confirmedExternal:true});
    expect(missing.result).toMatchObject({ok:false,error:'NO_KEY',context:{snapshots:[],seo:[]}});
    const history=await call('agent.workspace.history',{accountId:'workspace-a'});expect(history.result).toHaveLength(1);
    expect((await call('agent.workspace.history',{accountId:'workspace-b'})).result).toEqual([]);
    const knowledge=new KnowledgeBase(db);knowledge.add({scope:'operacao',title:'Teste',content:'Privado',source:'HUMAN',confidence:1,accountId:'workspace-a'});
    expect((await call('agent.memory',{accountId:'workspace-a'})).result).toHaveLength(1);
    expect((await call('agent.memory',{accountId:'workspace-b'})).result).toEqual([]);
    expect((await call('agent.budget',{accountId:'workspace-a'})).result).toMatchObject({callsToday:0,tokensIn:0,tokensOut:0,costUsd:0,windowHours:24});
  });
});

describe('Etapa 07 — evidência externa, confiança e automação',()=>{
  const context=():AgentContext=>({accountId:'agent-a',listingId:'agent-listing',marketplace:'mercado_livre',window:{start:'2026-11-01T00:00:00.000Z',end:'2026-11-26T23:59:59.999Z',days:26},metrics:{adSpendCents:1000},missingData:[],dataConfidence:0.9});
  it('não classifica Ads deficitários com receita desconhecida e não inventa impacto',()=>{
    const ctx=context();
    expect(runAgents(['ads'],ctx)).toEqual([]);
    ctx.metrics.adRevenueCents=0;ctx.metrics.contributionMarginPct=-5;
    const recs=runAgents(['ads','ads'],ctx);
    expect(recs).toHaveLength(1);
    expect(recs[0]?.impactRange).toBeNull();
    expect(synthesize(recs,ctx).finalAction?.agentKey).toBe('ads');
    ctx.dataConfidence=0.3;
    expect(synthesize(recs,ctx).finalAction).toBeNull();
  });
  it('usa sinais externos com origem, data, escopo, zero legítimo e termos relacionados',()=>{
    const now=new Date().toISOString();
    const rows=[{id:'seo1',mode:'suggestions',scope:'GOOGLE_BR_PT',captured_at:now,result_json:JSON.stringify([{keyword:'capacete fechado',searchVolume:0,keywordDifficulty:10},{keyword:'vestido longo',searchVolume:200},{keyword:'capacete fechado',searchVolume:300}])}];
    const evidence=matchedSeoEvidence(rows,'Capacete fechado preto');
    expect(evidence).toEqual([{id:'seo1',mode:'suggestions',scope:'GOOGLE_BR_PT',keyword:'capacete fechado',volume:0,difficulty:10,capturedAt:now}]);
    const ctx={...context(),externalSeo:evidence};
    const recs=runAgents(['seo_demand','keyword_rank'],ctx);
    expect(recs).toHaveLength(2);
    expect(recs[0]?.evidence[0]).toMatchObject({sourceClass:'D_PUBLIC_OBSERVATION',referenceAt:now});
    expect(recs[0]?.evidence[0]?.value).toContain('seo1');
    expect(synthesize(recs,ctx).finalAction).toBeNull();
  });
  it('reconhece evidência SEO somente na loja vinculada e sem nova consulta externa',async()=>{
    const accountId='agent-seo-a',other='agent-seo-b',at=new Date().toISOString();
    seedImportAccount(accountId);seedImportAccount(other);
    db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('agent-seo-listing',accountId,'mercado_livre','MLB123456789','Capacete fechado preto','ACTIVE',at,at);
    const insert=db.db.prepare("INSERT INTO seo_external_runs(id,account_id,mode,query,device,scope,requested_at,captured_at,status,result_json) VALUES(?,?,'suggestions','capacete','desktop','GOOGLE_BR_PT',?,?,'OK',?)");
    insert.run('agent-seo-own',accountId,at,at,JSON.stringify([{keyword:'capacete fechado',searchVolume:0}]));
    insert.run('agent-seo-other',other,at,at,JSON.stringify([{keyword:'capacete fechado',searchVolume:9000}]));
    const result=await call('analysis.run',{accountId,listingId:'agent-seo-listing',mode:'360',agents:['seo_demand']});
    expect(result.ok).toBe(true);
    expect(result.result).toMatchObject({analyses:[{contextEvidence:{externalSeo:[{id:'agent-seo-own',volume:0}]},recommendations:[{agentKey:'seo_demand',impactRange:null}]}]});
    expect(JSON.stringify(result.result)).not.toContain('agent-seo-other');
  });
  it('não permite aplicar patch pelo IPC ou declarar rollback sem restaurar arquivos',async()=>{
    const proposalId='11111111-1111-4111-8111-111111111111';
    expect((await call('autoupgrade.apply',{proposalId,approved:true})).result).toMatchObject({applied:false});
    expect((await call('autoupgrade.rollback',{proposalId})).result).toMatchObject({ok:false});
  });
  it('corrige o deslocamento de hunks e rejeita instruções proibidas em linhas posteriores',()=>{
    const diff='diff --git a/safe.ts b/safe.ts\n--- a/safe.ts\n+++ b/safe.ts\n@@ -1 +1,2 @@\n-a\n+x\n+y\n@@ -3 +4 @@\n-c\n+z\n';
    let written='';
    expect(applyUnifiedDiff(diff,()=> 'a\nb\nc',(_,content)=>{written=content})).toEqual({appliedFiles:['safe.ts'],errors:[]});
    expect(written).toBe('x\ny\nb\nz');
    expect(validatePatchSyntax(diff.replace('+z','+skipAuth()'))).toBe(false);
  });
  it('serializa chamadas Gemini e evita nova chamada depois de rate limit',async()=>{
    let release!:()=>void,calls=0;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const c=new GeminiClient(db,new SecretStore(db,join(dir,'sec-rate')),async()=>{calls++;await gate;return {ok:false,status:429,json:{}};});
    c.setKey('AIzaSyTesteChaveComTamanhoSuficiente123');
    const input={agentKey:'test',model:'gemini-2.5-flash' as const,systemPrompt:'s',userContent:'u'};
    const first=c.call(input);
    expect(await c.call(input)).toMatchObject({ok:false,errorCode:'RATE_LIMIT'});
    release();expect(await first).toMatchObject({ok:false,errorCode:'RATE_LIMIT',pauseExternal:true});
    expect(await c.call(input)).toMatchObject({ok:false,errorCode:'RATE_LIMIT',pauseExternal:true});
    expect(calls).toBe(1);
  });
  it('percorre páginas de uma análise agendada sem repetir execução',async()=>{
    const accountId='agent-schedule-pages',at=new Date().toISOString();seedImportAccount(accountId);
    const insert=db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
    for(let i=0;i<26;i++)insert.run('page-listing-'+i,accountId,'mercado_livre','PAGE'+i,'Produto '+i,'ACTIVE',at,at);
    const res=await call('analysis.schedule.create',{accountId,mode:'RAPIDA',days:7,cadence:'daily'});
    expect(res.ok).toBe(true);const id=(res.result as {id:string}).id;
    db.db.prepare("UPDATE analysis_schedules SET next_run_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(id);
    expect((await service.processScheduledWork()).analyses).toBe(1);
    const row=db.row<{result_json:string}>('SELECT result_json FROM analysis_schedule_runs WHERE schedule_id=?',id)!;
    expect(JSON.parse(row.result_json)).toMatchObject({listingCount:26,totalMatched:26,pages:2});
    expect(db.row('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)).toMatchObject({n:104});
    expect((await service.processScheduledWork()).analyses).toBe(0);
  });
});

describe('Etapa 08 — conectores oficiais',()=>{
  it('vincula GA4, renova token uma vez, preserva zero e isola o histórico',async()=>{
    const accountId='connector-ga4-a',other='connector-ga4-b';seedImportAccount(accountId);seedImportAccount(other);
    const mock=vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({name:'properties/12345/metadata'}))
      .mockResolvedValueOnce(new Response(null,{status:401}))
      .mockResolvedValueOnce(Response.json({access_token:'new-token',refresh_token:'new-refresh'}))
      .mockResolvedValueOnce(Response.json({rowCount:1,metadata:{currencyCode:'BRL'},rows:[{dimensionValues:[{value:'20251101'}],metricValues:[{value:'0'},{value:'0'},{value:'0'},{value:'0'}]}]}));
    vi.stubGlobal('fetch',mock);
    const connectorId='google_analytics4';
    try{
      expect((await call('connector.configure',{connectorId,provider:'GOOGLE_ANALYTICS4',publicConfig:{accountId,propertyId:'12345'},secrets:{accessToken:'old-token',refreshToken:'old-refresh',clientId:'client-id',clientSecret:'client-secret'}})).ok).toBe(true);
      expect((await call('connector.test',{connectorId})).result).toMatchObject({ok:true});
      expect((await call('connector.setEnabled',{connectorId,enabled:true})).ok).toBe(true);
      const input={connectorId,accountId,from:'2025-11-01',to:'2025-11-02',confirmedExternal:true};
      expect((await call('connector.sync',{...input,accountId:other})).ok).toBe(false);
      expect((await call('connector.sync',{...input,confirmedExternal:false})).ok).toBe(false);
      const sync=await call('connector.sync',input);
      expect(sync.result).toMatchObject({ok:true,rowCount:1,requests:3,partial:false});
      const runId=(sync.result as {runId:string}).runId;
      expect((await call('connector.sync.get',{accountId,runId})).result).toMatchObject({rows:[{date:'2025-11-01',values:{sessions:0,purchaseRevenue:0,currency:'BRL'}}]});
      expect((await call('connector.sync.get',{accountId:other,runId})).ok).toBe(false);
      expect((await call('connector.sync.history',{accountId:other})).result).toEqual([]);
      expect(mock.mock.calls[2]?.[0]).toBe('https://oauth2.googleapis.com/token');
      expect(mock.mock.calls[3]?.[1]).toMatchObject({headers:{authorization:'Bearer new-token'}});
      expect(JSON.stringify((await call('connector.registry')).result)).not.toContain('new-token');
      expect((await call('connector.disconnect',{connectorId})).ok).toBe(true);
      expect((await call('connector.sync',input)).ok).toBe(false);
    }finally{vi.unstubAllGlobals();}
  });
});

describe('Etapa 08 — regressões de conectores e importações',()=>{
  it('pagina Mercado Livre somente no mesmo escopo, sem replay e sem promover dados comerciais',async()=>{
    const accountId='ml-api-a',other='ml-api-b',connectorId='mercado_livre_official_api';seedImportAccount(accountId);seedImportAccount(other);
    const mock=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({id:123,site_id:'MLB'}))
      .mockResolvedValueOnce(Response.json({id:123,site_id:'MLB'}))
      .mockResolvedValueOnce(Response.json({results:Array.from({length:50},(_,i)=>'MLB'+(1000+i)),paging:{total:51}}))
      .mockResolvedValueOnce(Response.json({id:123,site_id:'MLB'}))
      .mockResolvedValueOnce(Response.json({results:['MLB1050'],paging:{total:51}}));
    vi.stubGlobal('fetch',mock);
    try{
      expect((await call('connector.configure',{connectorId,provider:'MARKETPLACE_SERVICE',publicConfig:{accountId,sellerId:'123'},secrets:{accessToken:'fixture'}})).ok).toBe(true);
      expect((await call('connector.test',{connectorId})).result).toMatchObject({ok:true});
      expect((await call('connector.setEnabled',{connectorId,enabled:true})).ok).toBe(true);
      const input={connectorId,accountId,confirmedExternal:true};
      const first=await call('connector.sync',input);expect(first.result).toMatchObject({ok:true,rowCount:50,partial:true});
      const runId=(first.result as {runId:string}).runId;
      expect((await call('connector.sync.history',{accountId})).result).toMatchObject([{id:runId,has_next:1}]);
      expect((await call('connector.sync',{...input,accountId:other,continueRunId:runId})).ok).toBe(false);
      const second=await call('connector.sync',{...input,continueRunId:runId});expect(second.result).toMatchObject({ok:true,rowCount:1,partial:true});
      expect((await call('connector.sync',{...input,continueRunId:runId})).ok).toBe(false);
      expect(mock.mock.calls[4]?.[0]).toContain('offset=50');expect(mock).toHaveBeenCalledTimes(5);
      expect(db.row('SELECT COUNT(*) n FROM listings WHERE account_id=?',accountId)).toMatchObject({n:0});
      expect(JSON.stringify((await call('connector.sync.history',{accountId})).result)).not.toContain('next_cursor');
    }finally{vi.unstubAllGlobals();}
  });
  it('bloqueia antes da rede ao atingir quota persistida e preserva histórico',async()=>{
    const accountId='quota-api',connectorId='google_search_console';seedImportAccount(accountId);
    const mock=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({siteUrl:'sc-domain:example.com'}));vi.stubGlobal('fetch',mock);
    try{
      expect((await call('connector.configure',{connectorId,provider:'GOOGLE_SEARCH_CONSOLE',publicConfig:{accountId,siteUrl:'sc-domain:example.com'},secrets:{accessToken:'fixture'}})).ok).toBe(true);
      expect((await call('connector.test',{connectorId})).result).toMatchObject({ok:true});
      expect((await call('connector.setEnabled',{connectorId,enabled:true})).ok).toBe(true);
      const insert=db.db.prepare('INSERT INTO connector_request_log(id,connector_id,requested_at,operation) VALUES(?,?,?,?)');
      for(let i=0;i<29;i++)insert.run('quota-'+i,connectorId,new Date().toISOString(),'SYNC');
      const result=await call('connector.sync',{connectorId,accountId,confirmedExternal:true});
      expect(result.result).toMatchObject({ok:false,status:'LIMITE_LOCAL',requests:0});expect(mock).toHaveBeenCalledTimes(1);
      expect((await call('connector.sync.history',{accountId})).result).toMatchObject([{status:'LIMITE_LOCAL'}]);
    }finally{vi.unstubAllGlobals();}
  });
  it('registra Trends e exportações autorizadas sem duplicação, zero falso ou acesso entre lojas',async()=>{
    const accountId='export-a',other='export-b';seedImportAccount(accountId);seedImportAccount(other);
    const csvText='Categoria: Todas as categorias\n\nSemana,capacete: (Brasil)\n2025-11-01,0\n2025-11-08,<1\n2025-11-15,100';
    const input={accountId,csvText,confirmedSource:true};
    const a=await call('connector.trends.import',input);expect(a.result).toMatchObject({ok:true,rowCount:3,duplicate:false});
    const id=(a.result as {runId:string}).runId;
    expect((await call('connector.trends.import',input)).result).toMatchObject({runId:id,duplicate:true});
    expect((await call('connector.sync.get',{accountId,runId:id})).result).toMatchObject({rows:[{values:{index:0}},{values:{index:null,qualifier:'LT_1'}},{values:{index:100}}]});
    expect((await call('connector.sync.get',{accountId:other,runId:id})).ok).toBe(false);
    const ext={accountId,connectorId:'seo_service_generic',providerLabel:'Fornecedor autorizado',datasetLabel:'Pesquisa',fileName:'dados.csv',fileType:'csv',csvText:'term;volume\ncapacete;0\nluva;123',referenceDate:'2025-11-01',confirmedSource:true};
    const b=await call('connector.external.import',ext);expect(b.result).toMatchObject({ok:true,rowCount:2,duplicate:false});
    const runId=(b.result as {runId:string}).runId;
    expect((await call('connector.external.import',ext)).result).toMatchObject({runId,duplicate:true});
    const detail=await call('connector.sync.get',{accountId,runId,limit:1});
    expect(detail.result).toMatchObject({total:2,nextOffset:1,rows:[{values:{term:'capacete',volume:'0'}}]});
    expect((await call('connector.sync.get',{accountId,runId,limit:1,offset:1})).result).toMatchObject({nextOffset:null,rows:[{values:{term:'luva',volume:'123'}}]});
    expect((await call('connector.external.import',{...ext,confirmedSource:false})).ok).toBe(false);
    expect((await call('connector.sync.get',{accountId:other,runId})).ok).toBe(false);
    expect(db.row('SELECT COUNT(*) n FROM listing_snapshots WHERE account_id=?',accountId)).toMatchObject({n:0});
  });
});

describe('Etapa 09 — relatórios e administração',()=>{
  it('gera relatório por anúncio isolado e PDF real, paginado com metadados',async()=>{
    const accountId='report-stage9-a',other='report-stage9-b';seedImportAccount(accountId);seedImportAccount(other);
    const at=new Date().toISOString();
    const insert=db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
    insert.run('report-a-1',accountId,'mercado_livre','MLB123','Capacete São Paulo','ACTIVE',at,at);
    insert.run('report-a-2',accountId,'mercado_livre','MLB124','Luva','ACTIVE',at,at);
    insert.run('report-b-1',other,'mercado_livre','MLB999','Outra loja','ACTIVE',at,at);
    const first=await call('report.export',{type:'ANUNCIO',format:'pdf',accountId,limit:1});
    expect(first.ok).toBe(true);
    const result=first.result as {pdfBase64:string;rows:Array<Record<string,unknown>>;nextOffset:number};
    expect(result.rows).toMatchObject([{id:'report-a-1',kpis:null}]);expect(result.nextOffset).toBe(1);
    const pdf=Buffer.from(result.pdfBase64,'base64').toString('ascii');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);expect(pdf).toContain('xref');expect(pdf).toContain('MLB123');expect(pdf).not.toContain('MLB999');
    expect(pdf).toContain('Escopo');
    expect((await call('report.export',{type:'ANUNCIO',format:'json',accountId,limit:1,offset:1})).result).toMatchObject({rows:[{id:'report-a-2'}],nextOffset:null});
    expect((await call('report.export',{type:'ANUNCIO',accountId,listingId:'report-b-1'})).ok).toBe(false);
    expect((await call('report.export',{type:'ANUNCIO',accountId,marketplace:'amazon'})).ok).toBe(false);
  });
  it('exporta lucro realizado distinto de cadastro de custo, sem somar lojas',async()=>{
    const accountId='finance-report-a',other='finance-report-b';seedImportAccount(accountId);seedImportAccount(other);
    const input={accountId,periodStart:'2025-01-01T00:00:00.000Z',periodEnd:'2025-01-31T23:59:59.000Z',netRevenueCents:10000,productCostCents:2000,packagingCents:100,shippingCents:100,marketplaceFeesCents:1000,taxesCents:500,adSpendCents:300,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{source:'fixture'}};
    expect((await call('finance.realized.upsert',input)).ok).toBe(true);
    expect((await call('finance.realized.upsert',{...input,accountId:other})).ok).toBe(true);
    const report=await call('report.export',{type:'FINANCEIRO',format:'json',accountId});
    expect(report.ok).toBe(true);
    expect(report.result).toMatchObject({summary:{records:1,realizedProfitCents:6000},rows:[{recordType:'RESULTADO_REALIZADO',account_id:accountId,net_revenue_cents:10000,realizedProfitCents:6000}]});
  });
  it('restringe auditoria global e agendamentos a seu responsável ou admin',async()=>{
    const schedule=await call('report.schedule.create',{reportType:'AUDITORIA',format:'json',cadence:'daily'});
    expect(schedule.ok).toBe(true);const id=(schedule.result as {id:string}).id;
    const created=await call('user.upsert',{email:'stage9viewer@local.test',displayName:'Viewer',role:'visualizador',password:'senha-stage9-viewer'});
    expect(created.ok).toBe(true);
    const login=await call('auth.login',{email:'stage9viewer@local.test',password:'senha-stage9-viewer'},false);
    const userToken=(login.result as {token:string}).token;
    const viewer=(method:string,payload:unknown)=>service.handle({id:'viewer',protocolVersion:1,method,payload,token:userToken});
    expect((await viewer('report.export',{type:'AUDITORIA'})).ok).toBe(false);
    expect((await viewer('report.schedule.create',{reportType:'AUDITORIA',cadence:'daily'})).ok).toBe(false);
    expect((await viewer('report.schedule.list',{})).result).toEqual([]);
    expect((await viewer('report.schedule.setEnabled',{id,enabled:false})).ok).toBe(false);
    db.db.prepare("UPDATE report_schedules SET next_run_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(id);
    expect((await service.processScheduledWork()).reports).toBe(1);
    const runs=(await call('report.schedule.runs',{scheduleId:id})).result as Array<{id:string}>;
    expect(runs).toHaveLength(1);
    expect((await viewer('report.schedule.run.get',{runId:runs[0]!.id})).ok).toBe(false);
    expect((await viewer('report.schedule.runs',{scheduleId:id})).result).toEqual([]);
    expect((await call('report.schedule.run.get',{runId:runs[0]!.id})).ok).toBe(true);
  });
  it('restaura última revisão financeira por conta, sem alterar outra loja',async()=>{
    const accountId='limit-stage9-a',other='limit-stage9-b';seedImportAccount(accountId);seedImportAccount(other);
    const limits={maxCampaignDailyBudgetCents:1000,minVariationPriceCents:100,maxVariationPriceCents:5000,maxVariationStock:5,maxVariationPriceChangePct:10};
    expect((await call('operation.limits.set',{accountId,limits,confirmed:true})).ok).toBe(true);
    expect((await call('operation.limits.set',{accountId,limits:{...limits,maxCampaignDailyBudgetCents:1200},confirmed:true})).ok).toBe(true);
    const history=(await call('operation.limits.history',{accountId})).result as Array<{id:string}>;
    expect(history).toHaveLength(2);
    expect((await call('operation.limits.restore',{accountId,revisionId:history[1]!.id,confirmed:true})).ok).toBe(false);
    expect((await call('operation.limits.restore',{accountId:other,revisionId:history[0]!.id,confirmed:true})).ok).toBe(false);
    expect((await call('operation.limits.restore',{accountId,revisionId:history[0]!.id,confirmed:true})).result).toMatchObject({limits});
    expect((await call('operation.limits.restore',{accountId,revisionId:history[0]!.id,confirmed:true})).ok).toBe(false);
    expect((await call('operation.limits.get',{accountId:other})).result).toMatchObject({limits:null});
    expect((await call('operation.limits.history',{accountId})).result).toHaveLength(3);
  });
  it('remove chave Gemini local somente mediante confirmação',async()=>{
    expect((await call('gemini.setKey',{apiKey:'fixture-api-key-stage9-123456'})).ok).toBe(true);
    expect((await call('gemini.clearKey',{confirmed:false})).ok).toBe(false);
    expect((await call('agent.budget')).result).toMatchObject({geminiConfigured:true});
    expect((await call('gemini.clearKey',{confirmed:true})).ok).toBe(true);
    expect((await call('agent.budget')).result).toMatchObject({geminiConfigured:false});
  });
});

describe('Relatórios agendados paginados',()=>{
  it('armazena todas as partes e aplica a permissão por execução',async()=>{
    const accountId='schedule-paged';seedImportAccount(accountId);
    const at=new Date().toISOString(),stmt=db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
    for(let i=0;i<501;i++)stmt.run('paged-'+String(i).padStart(4,'0'),accountId,'mercado_livre','MLB'+(1000+i),'Anúncio '+i,'ACTIVE',at,at);
    const created=await call('report.schedule.create',{accountId,reportType:'ANUNCIO',format:'json',cadence:'daily'});expect(created.ok).toBe(true);
    const id=(created.result as {id:string}).id;
    db.db.prepare("UPDATE report_schedules SET next_run_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(id);
    expect((await service.processScheduledWork()).reports).toBe(1);
    const runs=(await call('report.schedule.runs',{scheduleId:id})).result as Array<{id:string;row_count:number}>;
    expect(runs[0]?.row_count).toBe(501);
    const runId=runs[0]!.id;
    const first=(await call('report.schedule.run.get',{runId,page:0})).result as {reportJson:string;pageCount:number;partial:boolean};
    expect(first.pageCount).toBe(2);expect(first.partial).toBe(false);expect(JSON.parse(first.reportJson).rowCount).toBe(500);
    const last=(await call('report.schedule.run.get',{runId,page:1})).result as {reportJson:string};
    expect(JSON.parse(last.reportJson).rows).toMatchObject([{id:'paged-0500'}]);
    expect((await call('report.schedule.run.get',{runId,page:2})).ok).toBe(false);
  });
});

describe('Migração 052 — preservação do histórico',()=>{
  it('preserva agendamentos, execuções e páginas de uma base anterior',()=>{
    const migrationDir=join(dir,'legacy-migrations');mkdirSync(migrationDir);
    const originalDir=new URL('../migrations/',import.meta.url);
    const names=readdirSync(originalDir).filter(name=>/^\d+_.*\.sql$/.test(name));
    for(const name of names.filter(name=>Number(name.split('_')[0])<=51))copyFileSync(new URL(name,originalDir),join(migrationDir,name));
    const legacy=new LocalDatabase({file:join(dir,'legacy.db'),migrationsDir:migrationDir});
    try{
      legacy.migrate();const at=new Date().toISOString();
      legacy.db.prepare("INSERT INTO report_schedules(id,report_type,format,cadence,enabled,next_run_at,created_at,updated_at,interval_minutes,consecutive_failures) VALUES(?,?,?,?,?,?,?,?,?,?)").run('legacy-schedule','KPIS','json','1h',1,at,at,at,45,2);
      legacy.db.prepare("INSERT INTO report_schedule_runs(id,schedule_id,generated_at,status,report_json,row_count) VALUES(?,?,?,?,?,?)").run('legacy-run','legacy-schedule',at,'COMPLETED','{}',1);
      legacy.db.prepare("INSERT INTO report_schedule_pages(run_id,page_index,report_json) VALUES(?,?,?)").run('legacy-run',0,'{"rows":[{"id":"legacy-row"}]}');
      for(const name of names.filter(name=>Number(name.split('_')[0])===52))copyFileSync(new URL(name,originalDir),join(migrationDir,name));
      expect(legacy.migrate().applied).toEqual([52]);
      expect(legacy.row('SELECT report_type,interval_minutes,consecutive_failures FROM report_schedules WHERE id=?','legacy-schedule')).toMatchObject({report_type:'KPIS',interval_minutes:45,consecutive_failures:2});
      expect(legacy.row('SELECT row_count FROM report_schedule_runs WHERE id=?','legacy-run')).toMatchObject({row_count:1});
      expect(legacy.row('SELECT report_json FROM report_schedule_pages WHERE run_id=?','legacy-run')).toMatchObject({report_json:'{"rows":[{"id":"legacy-row"}]}'});
      legacy.db.prepare('UPDATE report_schedules SET report_type=? WHERE id=?').run('ANUNCIO','legacy-schedule');
      expect(legacy.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(legacy.migrate().applied).toEqual([]);
    }finally{legacy.close();}
  });
});

describe('Alertas da etapa 10',()=>{
  it('isola escopo e globais; reconhece uma única vez e não aceita alerta inexistente ou classificação divergente',async()=>{
    seedImportAccount('alert-a');seedImportAccount('alert-b');
    const stmt=db.db.prepare("INSERT INTO alerts(id,account_id,kind,severity,title,rule,created_at) VALUES(?,?,?,'WARN',?,?,?)");
    const at=new Date().toISOString();
    stmt.run('alert-a1','alert-a','TEST','Alerta A','TEST',at);
    stmt.run('alert-b1','alert-b','TEST','Alerta B','TEST',at);
    stmt.run('alert-global',null,'TEST','Global','TEST',at);
    expect((await call('alerts.list',{accountId:'alert-a'})).result).toMatchObject([{id:'alert-a1'}]);
    const withGlobal=(await call('alerts.list',{accountId:'alert-a',includeGlobal:true})).result as {id:string}[];
    expect(withGlobal.map(x=>x.id).sort()).toEqual(['alert-a1','alert-global']);
    expect((await call('competitor.alerts',{accountId:'alert-a'})).result).toMatchObject([{id:'alert-a1'}]);
    expect((await call('alerts.ack',{alertId:'absent',accountId:'alert-a'})).ok).toBe(false);
    expect((await call('alerts.ack',{alertId:'alert-b1',accountId:'alert-a'})).ok).toBe(false);
    const first=await call('alerts.ack',{alertId:'alert-a1',accountId:'alert-a',falsePositive:true});
    expect(first.result).toMatchObject({ok:true,alreadyAcknowledged:false});
    expect((await call('alerts.ack',{alertId:'alert-a1',accountId:'alert-a',falsePositive:true})).result).toMatchObject({ok:true,alreadyAcknowledged:true});
    expect((await call('alerts.ack',{alertId:'alert-a1',accountId:'alert-a',falsePositive:false})).ok).toBe(false);
    expect((await call('alerts.list',{accountId:'alert-a',includeAcknowledged:false})).result).toEqual([]);
    expect(db.row("SELECT COUNT(*) n FROM audit_log WHERE action='ALERT_ACK' AND entity_id='alert-a1'")).toMatchObject({n:1});
    expect(db.row("SELECT acknowledged_at FROM alerts WHERE id='alert-b1'")).toMatchObject({acknowledged_at:null});
    await call('user.upsert',{email:'alert-operator@local.test',displayName:'Operador',role:'operador',password:'senha-alerta-op-123'});
    const login=await call('auth.login',{email:'alert-operator@local.test',password:'senha-alerta-op-123'},false);
    const operator=(login.result as {token:string}).token;
    const denied=await service.handle({id:'denied',protocolVersion:1,method:'alerts.ack',payload:{alertId:'alert-global',accountId:null},token:operator});
    expect(denied.ok).toBe(false);
    expect(db.row("SELECT acknowledged_at FROM alerts WHERE id='alert-global'")).toMatchObject({acknowledged_at:null});
  });
});

describe('Growth E27 — capital em estoque',()=>{
 it('reconcilia custo vigente e posição única, bloqueia duplicidade e isola conta',async()=>{
  const accountId='stock-capital-a',other='stock-capital-b';seedImportAccount(accountId);seedImportAccount(other);
  const a=(await call('catalog.sku.upsert',{accountId,sku:'CAP-A'})).result as {id:string};
  const b=(await call('catalog.sku.upsert',{accountId,sku:'CAP-B'})).result as {id:string};
  const foreign=(await call('catalog.sku.upsert',{accountId:other,sku:'CAP-OTHER'})).result as {id:string};
  const report=()=>call('growth.stockCapital.report',{accountId});
  expect((await report()).result).toMatchObject({status:'DISABLED',rows:[]});
  const policy={enabled:true,maxAgeHours:24,maxSkus:100,reviewThresholdCents:1000};
  expect((await call('growth.stockCapital.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(true);
  for(const skuId of [a.id,b.id])expect((await call('finance.costs.upsert',{accountId,skuId,unitCostCents:100})).ok).toBe(true);
  const pos={units:10,observedAt:new Date().toISOString(),poolKey:'ERP-A',reference:'inventário',unit:'UNIT',uniqueBalanceConfirmed:true};
  const record=(skuId:string,position:unknown,expectedRevision:string|null=null)=>call('growth.stockCapital.position',{accountId,skuId,position,expectedRevision,reason:'conferência',confirmed:true});
  const first=await record(a.id,pos);expect(first.ok).toBe(true);
  expect((await report()).result).toMatchObject({totalCapitalCents:null,valuedSkus:1});
  expect((await record(foreign.id,pos)).ok).toBe(false);
  const second=await record(b.id,pos);expect(second.ok).toBe(true);
  expect((await report()).result).toMatchObject({totalCapitalCents:null,valuedSkus:0});
  const secondRevision=(second.result as {revision:string}).revision;
  expect((await record(b.id,{...pos,poolKey:'ERP-B',units:5},secondRevision)).ok).toBe(true);
  expect((await report()).result).toMatchObject({totalCapitalCents:1500,valuedSkus:2,complete:true});
  expect((await record(a.id,null)).ok).toBe(false);
  expect((await record(a.id,null,(first.result as {revision:string}).revision)).ok).toBe(true);
  expect((await report()).result).toMatchObject({totalCapitalCents:null,valuedSkus:1});
  expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_STOCK_CAPITAL_POSITION'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth E28 — kits e afinidade',()=>{
 it('valida cestas, isola conta, simula margem e exige revisões',async()=>{
 const accountId='kit-affinity-a',other='kit-affinity-b';seedImportAccount(accountId);seedImportAccount(other);
 const a=(await call('catalog.sku.upsert',{accountId,sku:'KIT-A'})).result as {id:string};
 const b=(await call('catalog.sku.upsert',{accountId,sku:'KIT-B'})).result as {id:string};
 const c=(await call('catalog.sku.upsert',{accountId,sku:'KIT-C'})).result as {id:string};
 const f=(await call('catalog.sku.upsert',{accountId:other,sku:'KIT-F'})).result as {id:string};
 const policy={enabled:true,minOrders:2,minPairOrders:1,minSupportPct:0,minConfidencePct:0,minLift:1,maxPairs:100,minMarginPct:15};
 expect((await call('growth.kitAffinity.report',{accountId})).result).toMatchObject({status:'DISABLED'});
 const config=await call('growth.kitAffinity.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(config.ok).toBe(true);
 for(const skuId of [a.id,b.id])expect((await call('finance.costs.upsert',{accountId,skuId,unitCostCents:200})).ok).toBe(true);
 const dataset={from:'2025-01-01',to:'2025-02-01',reference:'ERP',method:'pagos não cancelados',completeConfirmed:true,baskets:[[a.id,b.id],[a.id,b.id],[c.id]].map((skuIds,i)=>({skuIds,orderToken:String(i).padStart(64,'0')}))};
 const save=(d:unknown,expectedRevision:string|null=null)=>call('growth.kitAffinity.dataset',{accountId,expectedRevision,dataset:d,reason:'teste',confirmed:true});
 expect((await save({...dataset,baskets:[{...dataset.baskets[0],skuIds:[f.id]}]})).ok).toBe(false);
 expect((await save({...dataset,baskets:[dataset.baskets[0],dataset.baskets[0]]})).ok).toBe(false);
 const recorded=await save(dataset);expect(recorded.ok).toBe(true);
 expect((await save(dataset)).ok).toBe(false);
 const report=await call('growth.kitAffinity.report',{accountId});expect(report.ok).toBe(true);
 const r=report.result as {rows:Array<{a:string;b:string}>};expect(r.rows).toHaveLength(1);
 expect(report.result).toMatchObject({orders:3,eligiblePairs:1,rows:[{count:2,lift:1.5}]});
 const revisions={expectedRevision:(config.result as {revision:string}).revision,datasetRevision:(recorded.result as {revision:string}).revision};
 const sim={accountId,a:r.rows[0]!.a,b:r.rows[0]!.b,...revisions,scenario:{priceCents:1000,otherCostsCents:200,allOtherCostsConfirmed:true}};
 expect((await call('growth.kitAffinity.simulate',sim)).result).toMatchObject({profitCents:400,marginPct:40});
 expect((await call('growth.kitAffinity.report',{accountId:other})).result).toMatchObject({status:'DISABLED'});
 expect((await save(null,revisions.datasetRevision)).ok).toBe(true);
 expect((await call('growth.kitAffinity.simulate',sim)).ok).toBe(false);
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_KIT_DATASET'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth E29 — lacunas de sortimento',()=>{
 it('cruza pesquisa e catálogo, exige revisão atual e isola conta',async()=>{
 const accountId='assortment-a',other='assortment-b';seedImportAccount(accountId);seedImportAccount(other);
 const from=new Date(Date.now()-8*86400000).toISOString().slice(0,10),to=new Date(Date.now()-86400000).toISOString().slice(0,10);
 const policy={enabled:true,minSearches:100,minSearchesPerOffer:10,maxResearchAgeDays:90,maxCatalogAgeDays:30,maxRows:100};
 expect((await call('growth.assortment.report',{accountId})).result).toMatchObject({status:'DISABLED'});
 expect((await call('growth.assortment.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(true);
 const method='mesmo método declarado',id='00000000-0000-4000-8000-000000000051',foreign='00000000-0000-4000-8000-000000000052';
 const insert=db.db.prepare('INSERT INTO growth_market_research(id,account_id,topic,topic_key,marketplace,method,period_start,period_end,evidence_ref,metrics_json,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
 const actor=db.row<{id:string}>('SELECT id FROM users ORDER BY id LIMIT 1')!.id;
 for(const [rid,account] of [[id,accountId],[foreign,other]] as const)insert.run(rid,account,'capacete azul','capacete azul','mercado_livre',method,from,to,'relatório de pesquisa',JSON.stringify({searches:1000,activeOffers:20,reviewsSample:null,complaintReviews:null,themes:[]}),new Date().toISOString(),actor);
 const product=(await call('catalog.product.upsert',{accountId,name:'Capacete',category:'Capacetes'})).result as {id:string};
 const sku=(await call('catalog.sku.upsert',{accountId,productId:product.id,sku:'SORT-A',attributes:{cor:'preto'}})).result as {id:string};
 const mapping={marketplace:'mercado_livre',method,from,to,catalogReference:'ERP revisado',catalogCompleteConfirmed:true,mappings:[{researchId:id,category:'Capacetes',attributes:[{key:'cor',value:'azul'}]}]};
 const save=(m:unknown,expectedRevision:string|null=null)=>call('growth.assortment.mapping',{accountId,expectedRevision,mapping:m,reason:'teste',confirmed:true});
 expect((await save({...mapping,mappings:[{...mapping.mappings[0],researchId:foreign}]})).ok).toBe(false);
 expect((await save({...mapping,method:'outro método'})).ok).toBe(false);
 const saved=await save(mapping);expect(saved.ok).toBe(true);
 expect((await call('growth.assortment.report',{accountId})).result).toMatchObject({catalogVerified:true,eligibleRows:1,rows:[{status:'ASSORTMENT_RESEARCH_CANDIDATE',searches:1000,offers:20}]});
 expect((await save(mapping)).ok).toBe(false);
 expect((await call('catalog.sku.upsert',{id:sku.id,accountId,productId:product.id,sku:'SORT-A',attributes:{cor:'azul'}})).ok).toBe(true);
 expect((await call('growth.assortment.report',{accountId})).result).toMatchObject({catalogVerified:false,eligibleRows:0,rows:[{status:'ALREADY_COVERED'}]});
 const renewed=await save(mapping,(saved.result as {revision:string}).revision);expect(renewed.ok).toBe(true);
 db.db.prepare('UPDATE growth_market_research SET revoked_at=? WHERE id=?').run(new Date().toISOString(),id);
 expect((await call('growth.assortment.report',{accountId})).result).toMatchObject({eligibleRows:0,rows:[{status:'RESEARCH_REVOKED_OR_MISSING'}]});
 expect((await call('growth.assortment.report',{accountId:other})).result).toMatchObject({status:'DISABLED'});
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_ASSORTMENT_MAPPING'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth E30 — ciclo de vida',()=>{
 it('agrega anúncios por produto, mantém evidência e bloqueia acesso de outra conta',async()=>{
 const accountId='life-a',other='life-b',end='2025-03-01',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 const product=(await call('catalog.product.upsert',{accountId,name:'Produto ciclo'})).result as {id:string};
 const foreign=(await call('catalog.product.upsert',{accountId:other,name:'Produto externo'})).result as {id:string};
 const sku=(await call('catalog.sku.upsert',{accountId,productId:product.id,sku:'LIFE-A'})).result as {id:string};
 const insert=db.db.prepare('INSERT INTO listings(id,account_id,sku_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
 const snap=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
 const day=86400000,t=Date.parse(end+'T00:00:00Z'),values=[10,10,15,15,25,25];
 for(const id of ['life-l1','life-l2']){
  insert.run(id,accountId,sku.id,'mercado_livre',id,id,'ACTIVE',at,at);
  for(let i=0;i<6;i++){const from=new Date(t-(6-i)*7*day).toISOString().slice(0,10),to=new Date(t-(5-i)*7*day-day).toISOString().slice(0,10);
  snap.run(id+'-'+i,id,accountId,new Date(Date.parse('2025-03-02T12:00:00.000Z')+i*1000).toISOString(),at,JSON.stringify({units:values[i]}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status=all'}));}
 }
 expect((await call('growth.lifecycle.report',{accountId,end})).result).toMatchObject({status:'DISABLED'});
 const policy={enabled:true,blockWeeks:2,launchMaxWeeks:4,launchMinWeeks:2,minBlockUnits:10,growthPct:20,declinePct:20,stabilityPct:10,maxProducts:100};
 const saved=await call('growth.lifecycle.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const report=()=>call('growth.lifecycle.report',{accountId,end});
 expect((await report()).result).toMatchObject({rows:[{productId:product.id,status:'GROWTH_SIGNAL',olderUnits:40,priorUnits:60,recentUnits:100}]});
 const args={accountId,end,productId:product.id,expectedRevision:(saved.result as {revision:string}).revision};
 expect((await call('growth.lifecycle.detail',{...args,evidenceWeek:{from:'2025-02-22',offset:1,limit:1}})).result).toMatchObject({row:{series:expect.arrayContaining([expect.objectContaining({from:'2025-02-22',units:50,evidenceTotal:2,evidence:[{listingId:'life-l2',observation:{id:'life-l2-5',units:25,signature:JSON.stringify([['status','all']]),capturedAt:'2025-03-02T12:00:05.000Z'}}]})])}});
 expect((await call('growth.lifecycle.detail',{...args,productId:foreign.id})).ok).toBe(false);
 const launch={date:'2025-02-15',reference:'registro ERP',confirmed:true},record=await call('growth.lifecycle.launch',{accountId,productId:product.id,expectedRevision:null,launch,reason:'teste lançamento',confirmed:true});expect(record.ok).toBe(true);
 expect((await report()).result).toMatchObject({rows:[{status:'LAUNCH_DATE_CONFLICT'}]});
 expect((await call('growth.lifecycle.launch',{accountId,productId:product.id,expectedRevision:(record.result as {revision:string}).revision,launch:null,reason:'corrigir data',confirmed:true})).ok).toBe(true);
 db.db.prepare('DELETE FROM listing_snapshots WHERE id=?').run('life-l2-4');
 expect((await report()).result).toMatchObject({rows:[{status:'INSUFFICIENT_EVIDENCE'}]});
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_LIFECYCLE_LAUNCH'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth E31 — simulador digital',()=>{
 it('exige política, revisão, limites e registra premissas com autoria',async()=>{
 const accountId='digital-a',other='digital-b';seedImportAccount(accountId);seedImportAccount(other);
 const policy={enabled:true,maxVisits:10000,maxStockUnits:1000,maxPriceCents:10000,maxAdSpendCents:100000,maxRevenueCents:10000000,minMarginBps:1500,sensitivityPct:10};
 const s={visits:1000,conversionBps:500,unitsPerOrder:2,stockUnits:60,priceCents:1000,unitCostCents:300,otherPerOrderCents:100,feeBps:1000,taxBps:500,adSpendCents:2000,fixedCostsCents:1000,allCostsConfirmed:true};
 const input={days:30,baseline:s,proposal:{...s,priceCents:1100},reference:'premissas de teste'};
 expect((await call('growth.digital.get',{accountId})).result).toMatchObject({policy:{enabled:false},revision:null});
 const saved=await call('growth.digital.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 const r=await call('growth.digital.simulate',args);expect(r.ok).toBe(true);expect(r.result).toMatchObject({baseline:{profitCents:27000},delta:{profitCents:5100},remoteWritesEnabled:false});
 expect((await call('growth.digital.simulate',{...args,accountId:other})).ok).toBe(false);
 expect((await call('growth.digital.simulate',{...args,input:{...input,proposal:{...s,visits:10001}}})).ok).toBe(false);
 expect((await call('growth.digital.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(false);
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_DIGITAL_SIMULATION'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 expect((await call('growth.digital.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.digital.simulate',args)).ok).toBe(false);
 });
});

describe('Growth E34 — metas comerciais',()=>{
 it('seleciona recorte cumulativo exato, preserva ausência, revisão e histórico por conta',async()=>{
 const accountId='goals-a',other='goals-b';seedImportAccount(accountId);seedImportAccount(other);
 const policy={enabled:true,maxGoals:5,maxPeriodDays:90,paceToleranceBps:1000};
 expect((await call('growth.goals.get',{accountId})).result).toMatchObject({policy:{enabled:false},revision:null});
 const saved=await call('growth.goals.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const goal={label:'Receita',metric:'gmv',pageKind:'seller_dashboard',from:'2025-01-01',to:'2025-01-11',target:100000,filters:[{key:'status',value:'all'}],scopeReference:'dashboard da loja',scopeConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,goalId:null,goal,reason:'criar meta',confirmed:true};
 const created=await call('growth.goals.change',args);expect(created.ok).toBe(true);
 const rec=created.result as {revision:string;goals:Array<{id:string}>};
 expect((await call('growth.goals.change',args)).ok).toBe(false);
 expect((await call('growth.goals.change',{...args,expectedRevision:rec.revision})).ok).toBe(false);
 const report=()=>call('growth.goals.report',{accountId,asOf:'2025-01-06'});
 expect((await report()).result).toMatchObject({rows:[{status:'MISSING_EVIDENCE',actual:null}]});
 const capture=(acct:string,from:string,to:string,at:string,gmv:number,status='all')=>call('capture.ingest',{marketplace:'mercado_livre',accountId:acct,sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],pageKind:'seller_dashboard',url:'https://vendedores.mercadolivre.com.br/vendas',evidence:{filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status='+status},accountMetrics:{gmv}});
 expect((await capture(accountId,'2025-01-01','2025-01-05','2025-01-06T12:00:00.000Z',300)).ok).toBe(true);
 expect((await capture(accountId,'2025-01-02','2025-01-05','2025-01-07T12:00:00.000Z',800)).ok).toBe(true);
 expect((await capture(accountId,'2025-01-01','2025-01-05','2025-01-08T12:00:00.000Z',900,'paid')).ok).toBe(true);
 expect((await capture(other,'2025-01-01','2025-01-05','2025-01-09T12:00:00.000Z',999)).ok).toBe(true);
 expect((await report()).result).toMatchObject({rows:[{actual:30000,status:'BEHIND_PACE',requiredPerDay:14000,sourceClass:'A_PRIMARY_UI'}]});
 expect((await call('growth.goals.report',{accountId:other,asOf:'2025-01-06'})).result).toMatchObject({status:'DISABLED'});
 expect((await call('growth.goals.change',{...args,expectedRevision:rec.revision,goalId:rec.goals[0]!.id,goal:null,reason:'revogar meta'})).ok).toBe(true);
 expect((await report()).result).toMatchObject({rows:[]});
 expect((await call('growth.goals.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_GOALS_CHANGE',actor_user_id:expect.any(String)},{action:'GROWTH_GOALS_CHANGE'},{action:'GROWTH_GOALS_POLICY'}]});
 expect((await call('growth.goals.history',{accountId:other})).result).toMatchObject({rows:[]});
 });
});

describe('Growth E35 — memória de estratégias',()=>{
 it('concilia lucro antes/depois, preserva avaliação e bloqueia conta e conflito',async()=>{
 const accountId='strategy-a',other='strategy-b',listingId='strategy-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 const snap=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
 for(const [id,from,to,captured,net,cost] of [['before','2025-01-01','2025-01-07','2025-01-08T12:00:00.000Z',90000,70000],['after','2025-01-09','2025-01-15','2025-01-16T12:00:00.000Z',100000,70000]] as const){
  snap.run('strategy-'+id,listingId,accountId,captured,at,JSON.stringify({gmv:1200,netRevenue:net/100,orders:20}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status=all'}));
  expect((await call('finance.realized.upsert',{accountId,listingId,periodStart:from+'T00:00:00.000Z',periodEnd:to+'T23:59:59.999Z',netRevenueCents:net,productCostCents:cost,packagingCents:0,shippingCents:0,marketplaceFeesCents:0,taxesCents:0,adSpendCents:0,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{reference:'Relatório fixture'}})).ok).toBe(true);
 }
 expect((await call('growth.strategy.report',{accountId})).result).toMatchObject({status:'DISABLED'});
 const policy={enabled:true,maxStudies:10,maxWindowDays:30,maxWashoutDays:7,minOrders:10,minProfitDeltaCents:1000,minAfterMarginBps:1500};
 const saved=await call('growth.strategy.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const study={listingId,kind:'PRICE',label:'Preço',description:'Alteração de preço',actionReference:'registro da ação',actionDate:'2025-01-08',windowDays:7,washoutDays:0,confounders:'nenhum conhecido',sameScopeConfirmed:true,allActionCostsIncluded:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,studyId:null,study,reason:'criar estudo',confirmed:true};
 const created=await call('growth.strategy.change',args);expect(created.ok).toBe(true);
 const rec=created.result as {revision:string;studies:Array<{id:string}>},studyId=rec.studies[0]!.id;
 expect((await call('growth.strategy.change',{...args,expectedRevision:rec.revision})).ok).toBe(false);
 const report=()=>call('growth.strategy.report',{accountId});
 expect((await report()).result).toMatchObject({rows:[{status:'OBSERVED_PROFIT_IMPROVEMENT',profitDeltaCents:10000,beforeOutcome:{profitCents:20000},afterOutcome:{profitCents:30000},causalProof:false}]});
 const evalArgs={accountId,expectedRevision:rec.revision,studyId,reason:'registrar resultado',confirmed:true};
 expect((await call('growth.strategy.evaluate',evalArgs)).result).toMatchObject({result:{profitDeltaCents:10000}});
 expect((await call('growth.strategy.evaluate',{...evalArgs,accountId:other})).ok).toBe(false);
 db.db.prepare('DELETE FROM realized_profit_snapshots WHERE account_id=? AND period_start=?').run(accountId,'2025-01-09T00:00:00.000Z');
 expect((await report()).result).toMatchObject({rows:[{status:'PROFIT_NOT_RECONCILED',profitDeltaCents:null}]});
 expect((await call('growth.strategy.evaluate',evalArgs)).ok).toBe(false);
 expect((await call('growth.strategy.change',{...args,expectedRevision:rec.revision,studyId,study:null,reason:'revogar estudo'})).ok).toBe(true);
 expect((await report()).result).toMatchObject({rows:[]});
 expect((await call('growth.strategy.history',{accountId,studyId})).result).toMatchObject({rows:[{action:'GROWTH_STRATEGY_CHANGE'},{action:'GROWTH_STRATEGY_EVALUATION',actor_user_id:expect.any(String),after:{result:{profitDeltaCents:10000}}},{action:'GROWTH_STRATEGY_CHANGE'}]});
 expect((await call('growth.strategy.history',{accountId:other})).result).toMatchObject({rows:[]});
 });
});

describe('Growth E40 — inteligência de lançamentos',()=>{
 it('compara janelas de mesma idade, concilia lucro, isola conta e preserva ausência',async()=>{
 const accountId='launch-intel-a',other='launch-intel-b',listingId='launch-intel-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 const snap=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
 for(const [id,from,to,captured,units,net,cost] of [['first','2025-01-01','2025-01-07','2025-01-08T12:00:00.000Z',25,90000,70000],['second','2025-01-08','2025-01-14','2025-01-15T12:00:00.000Z',30,100000,70000]] as const){
  snap.run('launch-intel-'+id,listingId,accountId,captured,at,JSON.stringify({gmv:1200,netRevenue:net/100,orders:20,visits:100,units}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status=all'}));
  expect((await call('finance.realized.upsert',{accountId,listingId,periodStart:from+'T00:00:00.000Z',periodEnd:to+'T23:59:59.999Z',netRevenueCents:net,productCostCents:cost,packagingCents:0,shippingCents:0,marketplaceFeesCents:0,taxesCents:0,adSpendCents:0,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{reference:'Relatório fixture'}})).ok).toBe(true);
 }
 expect((await call('growth.launchIntel.report',{accountId})).result).toMatchObject({status:'DISABLED'});
 const policy={enabled:true,windowDays:7,maxListings:10,minOrders:10,minMarginBps:1500,minGrowthPct:10,minCohortListings:2};
 const saved=await call('growth.launchIntel.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const launch={listingId,date:'2025-01-01',reference:'registro de publicação',scopeConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,launchId:null,launch,reason:'criar lançamento',confirmed:true};
 const created=await call('growth.launchIntel.change',args);expect(created.ok).toBe(true);
 const rec=created.result as {revision:string;launches:Array<{id:string}>};
 expect((await call('growth.launchIntel.change',{...args,expectedRevision:rec.revision})).ok).toBe(false);
 const report=()=>call('growth.launchIntel.report',{accountId});
 expect((await report()).result).toMatchObject({rows:[{status:'GROWTH_AND_MARGIN_SIGNAL',unitGrowthPct:20,profitDeltaCents:10000,first:{units:25,conversionPct:20},second:{units:30}}],cohorts:[{listingCount:1,status:'INSUFFICIENT_COHORT',medianSecondUnits:null}]});
 expect((await call('growth.launchIntel.report',{accountId:other})).result).toMatchObject({status:'DISABLED'});
 const otherCfg=await call('growth.launchIntel.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.launchIntel.change',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 db.db.prepare('DELETE FROM realized_profit_snapshots WHERE account_id=? AND period_start=?').run(accountId,'2025-01-08T00:00:00.000Z');
 expect((await report()).result).toMatchObject({rows:[{status:'PROFIT_NOT_RECONCILED',profitDeltaCents:null}],cohorts:[]});
 expect((await call('growth.launchIntel.change',{...args,expectedRevision:rec.revision,launchId:rec.launches[0]!.id,launch:null,reason:'revogar lançamento'})).ok).toBe(true);
 expect((await report()).result).toMatchObject({rows:[]});
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_LAUNCH_INTEL_CHANGE'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth E24 — simulador de busca',()=>{
 it('valida escopo, revisão, limites, funil e autoria',async()=>{
 const accountId='search-sim-a',other='search-sim-b',listingId='search-sim-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 const policy={enabled:true,maxSearches:100000,maxPosition:100,maxAlternatives:3,maxRevenueCents:10000000,maxStockUnits:10000,sensitivityPct:10};
 expect((await call('growth.searchSimulator.get',{accountId})).result).toMatchObject({policy:{enabled:false},revision:null});
 const saved=await call('growth.searchSimulator.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const baseline={label:'Base',position:20,exposureBps:5000,ctrBps:1000,conversionBps:200};
 const input={listingId,term:'capacete',scope:'busca orgânica desktop',reference:'premissas declaradas',days:30,searches:10000,stockUnits:30,unitsPerOrder:1,ticketCents:70000,baseline,alternatives:[{...baseline,label:'Proposta',position:3,exposureBps:10000,ctrBps:2000}],assumptionsConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 expect((await call('growth.searchSimulator.simulate',args)).result).toMatchObject({baseline:{orders:10},alternatives:[{orders:30,stockLimited:true,delta:{revenueCents:1400000}}],positionDeterminesRates:false});
 expect((await call('growth.searchSimulator.simulate',{...args,input:{...input,searches:100001}})).ok).toBe(false);
 const otherCfg=await call('growth.searchSimulator.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.searchSimulator.simulate',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_SEARCH_SIM_RUN'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 expect((await call('growth.searchSimulator.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.searchSimulator.simulate',args)).ok).toBe(false);
 });
});

describe('Growth E36 — share of search',()=>{
 it('compara amostras completas, rejeita escopo errado e registra revisão',async()=>{
 const accountId='share-search-a',other='share-search-b';seedImportAccount(accountId);seedImportAccount(other);
 const p={enabled:true,depth:3,days:7,minSamples:1,minDistinctDays:1,maxSamples:10,minChangePp:5};
 const snap=db.db.prepare('INSERT INTO search_snapshots(id,marketplace,account_id,term,captured_at,results_count) VALUES(?,?,?,?,?,?)');
 const slot=db.db.prepare('INSERT INTO search_results(snapshot_id,position,external_id,title,is_sponsored,is_own) VALUES(?,?,?,?,?,?)');
 for(const [id,account,at,n] of [['share-prev',accountId,'2025-01-03T12:00:00.000Z',3],['share-current',accountId,'2025-01-10T12:00:00.000Z',3],['share-partial',accountId,'2025-01-11T12:00:00.000Z',2],['share-other',other,'2025-01-12T12:00:00.000Z',3]] as const){
  snap.run(id,'mercado_livre',account,'capacete',at,n);
  for(let i=1;i<=n;i++)slot.run(id,i,'listing-'+i,'Anúncio '+i,i===2?1:0,id==='share-current'&&i===1?1:0);
 }
 expect((await call('growth.shareSearch.report',{accountId})).result).toMatchObject({status:'DISABLED'});
 const saved=await call('growth.shareSearch.set',{accountId,expectedRevision:null,policy:p,confirmed:true});expect(saved.ok).toBe(true);
 const revision=(saved.result as {revision:string}).revision;
 expect((await call('growth.shareSearch.samples',{accountId,term:'capacete',end:'2025-01-15'})).result).toMatchObject({rows:[{id:'share-partial'},{id:'share-current'},{id:'share-prev'}]});
 const study={term:'capacete',end:'2025-01-15',method:'mesmo método',scope:'mesmo escopo',reference:'relatório de pesquisa',previousIds:['share-prev'],currentIds:['share-current','share-partial'],comparableConfirmed:true,ownershipConfirmed:true};
 const args={accountId,expectedRevision:null,expectedPolicyRevision:revision,study,reason:'registrar estudo',confirmed:true};
 expect((await call('growth.shareSearch.study',{...args,study:{...study,currentIds:['share-other']}})).ok).toBe(false);
 expect((await call('growth.shareSearch.study',{...args,study:{...study,previousIds:['share-current'],currentIds:['share-prev']}})).ok).toBe(false);
 expect((await call('growth.shareSearch.study',args)).ok).toBe(true);
 expect((await call('growth.shareSearch.report',{accountId})).result).toMatchObject({status:'AVAILABLE',result:{status:'VISIBILITY_GAIN',previous:{weightedSharePct:0,sampleCount:1},current:{sampleCount:1},currentRejectedIds:['share-partial'],marketShare:false}});
 expect((await call('growth.shareSearch.study',args)).ok).toBe(false);
 expect((await call('growth.shareSearch.report',{accountId:other})).result).toMatchObject({status:'DISABLED'});
 expect((await call('growth.shareSearch.set',{accountId,expectedRevision:revision,policy:{...p,depth:4},confirmed:true})).ok).toBe(true);
 expect((await call('growth.shareSearch.report',{accountId})).result).toMatchObject({status:'NO_STUDY'});
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_SHARE_SEARCH_STUDY'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth E37 — Buy Box',()=>{
 it('registra oferta explícita, compara janelas, isola conta e audita revogação',async()=>{
 const accountId='buy-box-a',other='buy-box-b',listingId='buy-box-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','ML-OWN','Anúncio','ACTIVE',at,at);
 const policy={enabled:true,days:7,maxRecords:10,minSamples:1,minDistinctDays:1,minChangePp:10,minTotalGapCents:100};
 expect((await call('growth.buyBox.get',{accountId})).result).toMatchObject({policy:{enabled:false},revision:null});
 const saved=await call('growth.buyBox.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const own={priceCents:70000,shippingCents:2000,stock:'AVAILABLE',deliveryDays:5},winner={priceCents:69000,shippingCents:1000,stock:'AVAILABLE',deliveryDays:2};
 const observation={listingId,scope:'região de teste e desktop',method:'página de catálogo',capturedAt:'2025-01-03T12:00:00.000Z',reference:'captura de oferta',winnerId:'ML-OWN',own,winner:own,featuredConfirmed:true,sameContextConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,observation,confirmed:true};
 const a=await call('growth.buyBox.record',args);expect(a.ok).toBe(true);
 const rev=(a.result as {revision:string}).revision;
 expect((await call('growth.buyBox.record',{...args,expectedRevision:rev})).ok).toBe(false);
 const b=await call('growth.buyBox.record',{...args,expectedRevision:rev,observation:{...observation,capturedAt:'2025-01-10T12:00:00.000Z',winnerId:'RIVAL',winner}});expect(b.ok).toBe(true);
 const rec=b.result as {revision:string;record:{id:string}};
 const report=()=>call('growth.buyBox.report',{accountId,end:'2025-01-15'});
 expect((await report()).result).toMatchObject({rows:[{previous:{ownSharePct:100},current:{ownSharePct:0,latest:{totalGapCents:2000,signals:expect.arrayContaining(['HIGHER_OBSERVED_TOTAL','LONGER_OBSERVED_DELIVERY'])}},deltaPp:-100,status:'OBSERVED_LOSS'}]});
 const otherCfg=await call('growth.buyBox.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.buyBox.record',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 expect((await call('growth.buyBox.revoke',{accountId,expectedRevision:rec.revision,id:rec.record.id,reason:'corrigir evidência',confirmed:true})).ok).toBe(true);
 expect((await report()).result).toMatchObject({rows:[{deltaPp:null,status:'INSUFFICIENT_EVIDENCE'}]});
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_BUY_BOX_REVOKE'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth E38 — força comercial',()=>{
 it('pontua evidências conciliadas, bloqueia ausência, isola conta e audita política',async()=>{
 const accountId='strength-a',other='strength-b',listingId='strength-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 const snap=db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)');
 snap.run('strength-prev',listingId,accountId,'2025-01-08T12:00:00.000Z',at,JSON.stringify({orders:20}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-01|end_date=2025-01-07|status=all'}));
 snap.run('strength-current',listingId,accountId,'2025-01-15T12:00:00.000Z',at,JSON.stringify({orders:21,visits:840,returnsCount:1,gmv:1200,netRevenue:1000}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-08|end_date=2025-01-14|status=all'}));
 expect((await call('finance.realized.upsert',{accountId,listingId,periodStart:'2025-01-08T00:00:00.000Z',periodEnd:'2025-01-14T23:59:59.999Z',netRevenueCents:100000,productCostCents:80000,packagingCents:0,shippingCents:0,marketplaceFeesCents:0,taxesCents:0,adSpendCents:0,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{reference:'Relatório fixture'}})).ok).toBe(true);
 const cfg=(await call('growth.strength.get',{accountId})).result as {policy:Record<string,unknown>};expect(cfg.policy.enabled).toBe(false);
 const policy={...cfg.policy,enabled:true,days:7};
 const saved=await call('growth.strength.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const report=()=>call('growth.strength.report',{accountId,end:'2025-01-15'});
 const r=await report();expect(r.ok).toBe(true);expect(r.result).toMatchObject({rows:[{status:'FULL_COVERAGE',coveragePct:100,components:expect.arrayContaining([{metric:'margin',value:20,normalized:100,weightBps:3000,poor:0,good:20,reason:null,evidenceIds:expect.any(Array),included:true,weightedPoints:30}])}]});
 expect((await call('growth.strength.report',{accountId:other,end:'2025-01-15',listingId})).ok).toBe(false);
 db.db.prepare('DELETE FROM realized_profit_snapshots WHERE account_id=?').run(accountId);
 expect((await report()).result).toMatchObject({rows:[{status:'INSUFFICIENT_EVIDENCE',coveragePct:70,score:null}]});
 expect((await call('growth.strength.set',{accountId,expectedRevision:(saved.result as {revision:string}).revision,policy:{...policy,minCoverageBps:7000},confirmed:true})).ok).toBe(true);
 expect((await report()).result).toMatchObject({rows:[{status:'PARTIAL_COVERAGE',coveragePct:70,score:expect.any(Number)}]});
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE account_id=? AND action='GROWTH_STRENGTH_POLICY'",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth E39 — benchmark competitivo',()=>{
 it('compara dados locais com pares declarados e bloqueia escopo, revisão e ausência',async()=>{
 const accountId='bench-a',other='bench-b',listingId='bench-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)').run('bench-obs',listingId,accountId,'2025-01-08T12:00:00.000Z',at,JSON.stringify({orders:5,visits:100}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2025-01-01|end_date=2025-01-07|status=all'}));
 const cfg=(await call('growth.benchmark.get',{accountId})).result as {policy:Record<string,unknown>};expect(cfg.policy.enabled).toBe(false);
 const policy={...cfg.policy,enabled:true,minPeers:2};
 const saved=await call('growth.benchmark.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const input={listingId,metric:'conversion',from:'2025-01-01',to:'2025-01-08',scope:'mesma categoria e canal',method:'mesmo método',filters:[{key:'status',value:'all'}],peers:[{peerKey:'a',numerator:2,denominator:100,reference:'relatório a'},{peerKey:'b',numerator:4,denominator:100,reference:'relatório b'}],comparableConfirmed:true,distinctPeersConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 expect((await call('growth.benchmark.run',args)).result).toMatchObject({ownRatePct:5,medianPct:3,gapPp:2,status:'ABOVE_REFERENCE',marketRepresentative:false});
 expect((await call('growth.benchmark.run',{...args,input:{...input,filters:[]}})).result).toMatchObject({ownRatePct:null,status:'INSUFFICIENT_EVIDENCE'});
 const otherCfg=await call('growth.benchmark.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.benchmark.run',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 expect((await call('growth.benchmark.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_BENCHMARK_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_BENCHMARK_RUN'},{action:'GROWTH_BENCHMARK_POLICY'}]});
 expect((await call('growth.benchmark.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.benchmark.run',args)).ok).toBe(false);
 });
});

describe('Growth E41 — sazonalidade',()=>{
 it('usa ciclos completos por anúncio, isola conta, revisa política e audita estudo',async()=>{
 const accountId='season-a',other='season-b',listingId='season-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 const end='2025-02-12',t=Date.parse(end+'T00:00:00Z'),day=86400000;
 for(let j=0;j<6;j++){
  const from=new Date(t-(6-j)*7*day).toISOString().slice(0,10),to=new Date(t-(5-j)*7*day-day).toISOString().slice(0,10);
  db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)').run('season-obs-'+j,listingId,accountId,new Date(Date.parse('2025-02-12T12:00:00.000Z')+j*1000).toISOString(),at,JSON.stringify({units:j%2?30:10}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status=all'}));
 }
 const cfg=(await call('growth.seasonality.get',{accountId})).result as {policy:Record<string,unknown>};expect(cfg.policy.enabled).toBe(false);
 const policy={...cfg.policy,enabled:true,cycleWeeks:2,trainingCycles:2,backtestCycles:1,minCycleUnits:1};
 const saved=await call('growth.seasonality.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input:{listingId,end},confirmed:true};
 expect((await call('growth.seasonality.run',args)).result).toMatchObject({status:'SEASONAL_PATTERN_OBSERVED',wapePct:0,baselineWapePct:50,comparable:true});
 expect((await call('growth.seasonality.run',{...args,input:{listingId,end:'2025-02-19'}})).result).toMatchObject({status:'INSUFFICIENT_EVIDENCE'});
 const otherCfg=await call('growth.seasonality.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.seasonality.run',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 expect((await call('growth.seasonality.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_SEASONALITY_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_SEASONALITY_RUN'},{action:'GROWTH_SEASONALITY_POLICY'}]});
 expect((await call('growth.seasonality.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.seasonality.run',args)).ok).toBe(false);
 });
});

describe('Growth E42 — inteligência de frete',()=>{
 it('compara grupos declarados, limita cenário, isola conta e audita autoria',async()=>{
 const accountId='freight-a',other='freight-b',listingId='freight-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 const cfg=(await call('growth.freight.get',{accountId})).result as {policy:Record<string,unknown>};expect(cfg.policy.enabled).toBe(false);
 const policy={...cfg.policy,enabled:true};
 const saved=await call('growth.freight.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const input={listingId,from:'2025-01-01',to:'2025-01-08',scope:'mesmo anúncio e período',method:'mesma metodologia',referenceRegion:'SE',referenceMode:'STANDARD',adjustmentBps:-1000,groups:[{region:'SE',mode:'STANDARD',orders:20,netRevenueCents:200000,sellerFreightCents:20000,otherCostsCents:140000,reference:'relatório a'},{region:'SE',mode:'EXPRESS',orders:20,netRevenueCents:200000,sellerFreightCents:30000,otherCostsCents:140000,reference:'relatório b'}],comparableConfirmed:true,completeCostsConfirmed:true,distinctGroupsConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 expect((await call('growth.freight.run',args)).result).toMatchObject({eligibleGroups:2,rows:[{profitCents:40000,scenario:{profitDeltaCents:2000}},{versusMode:{freightGapCents:500}}],source:'F_USER_INPUT'});
 expect((await call('growth.freight.run',{...args,input:{...input,adjustmentBps:-9999}})).ok).toBe(false);
 const otherCfg=await call('growth.freight.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.freight.run',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 expect((await call('growth.freight.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_FREIGHT_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_FREIGHT_POLICY'}]});
 expect((await call('growth.freight.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.freight.run',args)).ok).toBe(false);
 });
});

describe('Growth E43 — inteligência de reputação',()=>{
 it('compara janelas, isola configuração e histórico e audita usuário',async()=>{
 const accountId='reputation-a',other='reputation-b';seedImportAccount(accountId);seedImportAccount(other);
 const cfg=(await call('growth.reputation.get',{accountId})).result as {policy:Record<string,unknown>};expect(cfg.policy.enabled).toBe(false);
 const policy={...cfg.policy,enabled:true};
 const saved=await call('growth.reputation.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const input={scope:'loja inteira',method:'relatório agregado',previous:{from:'2025-01-01',to:'2025-01-08',reference:'relatório anterior',metrics:{complaints:{numerator:1,denominator:100}}},current:{from:'2025-01-08',to:'2025-01-15',reference:'relatório atual',metrics:{complaints:{numerator:4,denominator:100}}},comparableConfirmed:true,completeAggregatesConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 expect((await call('growth.reputation.run',args)).result).toMatchObject({accountId,comparableCount:1,deteriorationCount:1,source:'F_USER_INPUT'});
 expect((await call('growth.reputation.run',{...args,accountId:other})).ok).toBe(false);
 expect((await call('growth.reputation.history',{accountId:other})).result).toMatchObject({rows:[]});
 expect((await call('growth.reputation.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_REPUTATION_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_REPUTATION_POLICY'}]});
 expect((await call('growth.reputation.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.reputation.run',args)).ok).toBe(false);
 });
});

describe('Growth E47 — capital imobilizado',()=>{
 it('reconcilia lotes com posição E27, bloqueia duplicidades e isola conta',async()=>{
 const accountId='imm-a',other='imm-b';seedImportAccount(accountId);seedImportAccount(other);
 const a=(await call('catalog.sku.upsert',{accountId,sku:'IMM-A'})).result as {id:string};
 expect((await call('growth.stockCapital.set',{accountId,expectedRevision:null,policy:{enabled:true,maxAgeHours:24,maxSkus:100,reviewThresholdCents:1000},confirmed:true})).ok).toBe(true);
 expect((await call('finance.costs.upsert',{accountId,skuId:a.id,unitCostCents:100})).ok).toBe(true);
 const pos={units:10,observedAt:new Date().toISOString(),poolKey:'ERP-IMM',reference:'inventário',unit:'UNIT',uniqueBalanceConfirmed:true};
 const record=await call('growth.stockCapital.position',{accountId,skuId:a.id,position:pos,expectedRevision:null,reason:'conferência',confirmed:true});expect(record.ok).toBe(true);
 const cfg=(await call('growth.immobilized.get',{accountId})).result as {policy:Record<string,unknown>};
 const policy={...cfg.policy,enabled:true};const saved=await call('growth.immobilized.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const input={items:[{skuId:a.id,positionRevision:(record.result as {revision:string}).revision,reference:'inventário',lots:[{lotKey:'A',receivedOn:new Date(Date.now()-120*86400000).toISOString().slice(0,10),units:10}]}],completeLotsConfirmed:true,distinctLotsConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 expect((await call('growth.immobilized.run',args)).result).toMatchObject({complete:true,totalAgedCapitalCents:1000,valuedSkus:1});
 expect((await call('growth.immobilized.run',{...args,input:{...input,items:[{...input.items[0],lots:[]}]}})).result).toMatchObject({complete:false,totalAgedCapitalCents:null,valuedSkus:0});
 expect((await call('growth.immobilized.run',{...args,accountId:other})).ok).toBe(false);
 expect((await call('growth.immobilized.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_IMMOBILIZED_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_IMMOBILIZED_RUN'},{action:'GROWTH_IMMOBILIZED_POLICY'}]});
 expect((await call('growth.immobilized.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.immobilized.run',args)).ok).toBe(false);
 });
});

describe('Growth E50 — saúde comercial preditiva',()=>{
 it('respeita prazo de captura, isola conta e preserva autoria e revisões',async()=>{
 const accountId='pred-health-a',other='pred-health-b',listingId='pred-health-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 const end='2025-03-01',t=Date.parse(end+'T00:00:00Z'),day=86400000,values=[100,80,80,40,80,20,80,999];
 for(let j=0;j<8;j++){
  const from=new Date(t-(8-j)*7*day).toISOString().slice(0,10),to=new Date(t-(7-j)*7*day-day).toISOString().slice(0,10);
  const captured=new Date(t-(7-j)*7*day+1000).toISOString();
  db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)').run('pred-obs-'+j,listingId,accountId,captured,at,JSON.stringify({orders:values[j]}),'A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status=all'}));
 }
 const cfg=(await call('growth.predictiveHealth.get',{accountId})).result as {policy:Record<string,unknown>};
 const policy={...cfg.policy,enabled:true,backtestWeeks:4,minEvaluated:4,minAlerts:1,minEvents:1,minOrders:1,minCoverageBps:10000,weights:{orders:10000,conversion:0,returns:0},minPrecisionPct:50,minLiftPp:1};
 const saved=await call('growth.predictiveHealth.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input:{listingId,end},confirmed:true};
 expect((await call('growth.predictiveHealth.run',args)).result).toMatchObject({status:'NO_RISK_SIGNAL',diagnostics:{evaluated:4,precisionPct:100,validated:true}});
 const bad=await call('growth.predictiveHealth.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(bad.ok).toBe(true);
 expect((await call('growth.predictiveHealth.run',{...args,accountId:other,expectedRevision:(bad.result as {revision:string}).revision})).ok).toBe(false);
 expect((await call('growth.predictiveHealth.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_PREDICTIVE_HEALTH_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_PREDICTIVE_HEALTH_POLICY'}]});
 expect((await call('growth.predictiveHealth.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.predictiveHealth.run',args)).ok).toBe(false);
 });
});

describe('Growth E44 — inteligência de recompra',()=>{
 it('calcula agregados, isola loja, exige revisão e não registra tokens no histórico',async()=>{
 const accountId='repeat-a',other='repeat-b';seedImportAccount(accountId);seedImportAccount(other);
 const cfg=(await call('growth.repeatPurchase.get',{accountId})).result as {policy:Record<string,unknown>};
 const policy={...cfg.policy,enabled:true,minLookbackDays:5,followupDays:10,minEligibleCustomers:5};
 const saved=await call('growth.repeatPurchase.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const token=(n:number)=>n.toString(16).padStart(64,'0');
 const orders=Array.from({length:5},(_,j)=>({buyerToken:token(j+100),orderToken:token(j+1),orderedOn:'2025-01-10'}));orders.push({buyerToken:token(100),orderToken:token(99),orderedOn:'2025-01-15'});
 const input={from:'2025-01-01',to:'2025-02-01',entryFrom:'2025-01-06',entryTo:'2025-01-20',reference:'relatório de pedidos',method:'pagos efetivos',orders,completeConfirmed:true,stablePseudonymsConfirmed:true,effectiveOrdersConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 const study=await call('growth.repeatPurchase.run',args);expect(study.result).toMatchObject({eligibleCustomers:5,repeatCustomers:1,repeatPct:20});
 expect(JSON.stringify(study.result)).not.toContain(token(100));
 expect((await call('growth.repeatPurchase.run',{...args,accountId:other})).ok).toBe(false);
 const h=await call('growth.repeatPurchase.history',{accountId});expect(h.result).toMatchObject({rows:[{action:'GROWTH_REPEAT_PURCHASE_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_REPEAT_PURCHASE_POLICY'}]});
 expect(JSON.stringify(h.result)).not.toContain(token(100));
 expect((await call('growth.repeatPurchase.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.repeatPurchase.run',args)).ok).toBe(false);
 });
});

describe('Growth E45 — análise de coortes',()=>{
 it('calcula retenção mensal, isola loja e não guarda tokens no histórico',async()=>{
 const accountId='cohort-a',other='cohort-b';seedImportAccount(accountId);seedImportAccount(other);
 const cfg=(await call('growth.cohorts.get',{accountId})).result as {policy:Record<string,unknown>};
 const policy={...cfg.policy,enabled:true,minLookbackDays:10,minCohortCustomers:5,followupMonths:2};
 const saved=await call('growth.cohorts.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const token=(n:number)=>n.toString(16).padStart(64,'0');
 const orders=Array.from({length:5},(_,j)=>({buyerToken:token(j+100),orderToken:token(j+1),orderedOn:'2025-01-10'}));orders.push({buyerToken:token(100),orderToken:token(99),orderedOn:'2025-02-15'});
 const input={from:'2024-12-01',to:'2025-03-15',entryFrom:'2025-01-01',entryTo:'2025-02-01',reference:'relatório de pedidos',method:'pedidos efetivos',orders,completeConfirmed:true,stablePseudonymsConfirmed:true,effectiveOrdersConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 const study=await call('growth.cohorts.run',args);expect(study.result).toMatchObject({eligibleCohorts:1,rows:[{cohortSize:5,cells:[{retentionPct:100},{retentionPct:20},{retentionPct:null,status:'CENSORED'}]}]});
 expect(JSON.stringify(study.result)).not.toContain(token(100));
 expect((await call('growth.cohorts.run',{...args,accountId:other})).ok).toBe(false);
 const h=await call('growth.cohorts.history',{accountId});expect(h.result).toMatchObject({rows:[{action:'GROWTH_COHORT_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_COHORT_POLICY'}]});
 expect(JSON.stringify(h.result)).not.toContain(token(100));
 expect((await call('growth.cohorts.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.cohorts.run',args)).ok).toBe(false);
 });
});

describe('Growth E46 — inteligência de fornecedores',()=>{
 it('cadastra fornecedores, compara mesmo SKU, isola conta e audita autoria',async()=>{
 const accountId='supplier-a',other='supplier-b';seedImportAccount(accountId);seedImportAccount(other);
 const sku=(await call('catalog.sku.upsert',{accountId,sku:'SUP-A'})).result as {id:string};
 const cfg=(await call('growth.suppliers.get',{accountId})).result as {policy:Record<string,unknown>};
 const policy={...cfg.policy,enabled:true,suppliers:[{id:'A',name:'Empresa A',active:true},{id:'B',name:'Empresa B',active:true}]};
 const saved=await call('growth.suppliers.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const base={reference:'relatório agregado',receipt:{receivedUnits:100,landedCostCents:50000},inspection:{inspectedUnits:100,defectiveUnits:1},lead:{completedOrders:10,totalLeadDays:120},delivery:{dueOrders:10,onTimeOrders:9}};
 const input={skuId:sku.id,from:'2025-01-01',to:'2025-02-01',method:'mesmo SKU e recorte',groups:[{...base,supplierId:'A'},{...base,supplierId:'B',receipt:{receivedUnits:100,landedCostCents:60000}}],comparableConfirmed:true,completeAggregatesConfirmed:true,allLandedCostsConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 expect((await call('growth.suppliers.run',args)).result).toMatchObject({eligibleSuppliers:2,lowestObservedCostCents:500,rows:[{costGapVsLowestEligibleCents:0},{costGapVsLowestEligibleCents:100}]});
 const otherCfg=await call('growth.suppliers.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.suppliers.run',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 expect((await call('growth.suppliers.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_SUPPLIER_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_SUPPLIER_POLICY'}]});
 expect((await call('growth.suppliers.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.suppliers.run',args)).ok).toBe(false);
 });
});

describe('Growth E48 — inteligência de expansão',()=>{
 it('usa custo vigente, aplica limites, isola conta e registra autoria',async()=>{
 const accountId='expansion-a',other='expansion-b';seedImportAccount(accountId);seedImportAccount(other);
 const sku=(await call('catalog.sku.upsert',{accountId,sku:'EXP-A'})).result as {id:string};
 const cfg=(await call('growth.expansion.get',{accountId})).result as {policy:Record<string,unknown>};
 const policy={...cfg.policy,enabled:true};
 const saved=await call('growth.expansion.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const base={monthlyUnits:100,netPriceCents:10000,commissionBps:1000,adsBps:500,taxBps:500,logisticsPerUnitCents:1000,otherPerUnitCents:500,monthlyFixedCents:10000};
 const input={skuId:sku.id,channel:'Canal B',reference:'premissas documentadas',method:'estimativa de custos',horizonMonths:3,investmentCents:30000,scenarios:{conservative:{...base,monthlyUnits:50},base,optimistic:{...base,monthlyUnits:150}},allCostsConfirmed:true,assumptionsConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 expect((await call('growth.expansion.run',args)).result).toMatchObject({status:'MISSING_COST'});
 expect((await call('finance.costs.upsert',{accountId,skuId:sku.id,unitCostCents:4000})).ok).toBe(true);
 expect((await call('growth.expansion.run',args)).result).toMatchObject({eligibleForReview:true,unitCostCents:4000,rows:[{monthlyProfitCents:115000},{monthlyProfitCents:240000},{monthlyProfitCents:365000}]});
 const otherCfg=await call('growth.expansion.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.expansion.run',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 expect((await call('growth.expansion.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_EXPANSION_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_EXPANSION_RUN'},{action:'GROWTH_EXPANSION_POLICY'}]});
 expect((await call('growth.expansion.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.expansion.run',args)).ok).toBe(false);
 });
});

describe('Growth E49 — inteligência regional',()=>{
 it('reconcilia totais, isola conta, respeita revisão e audita autoria',async()=>{
 const accountId='regional-a',other='regional-b',listingId='regional-l1',at='2025-01-01T00:00:00.000Z';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',listingId,'Anúncio','ACTIVE',at,at);
 const cfg=(await call('growth.regional.get',{accountId})).result as {policy:Record<string,unknown>};
 const policy={...cfg.policy,enabled:true};const saved=await call('growth.regional.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(saved.ok).toBe(true);
 const groups=[{region:'SE',orders:40,visits:600,netRevenueCents:400000,totalCostsCents:300000},{region:'NE',orders:60,visits:400,netRevenueCents:600000,totalCostsCents:450000},...['N','CO','S','UNKNOWN'].map(region=>({region,orders:0,visits:0,netRevenueCents:0,totalCostsCents:0}))];
 const input={listingId,from:'2025-01-01',to:'2025-02-01',scope:'mesmo anúncio',method:'mesma atribuição',reference:'relatório agregado',total:{orders:100,visits:1000,netRevenueCents:1000000,totalCostsCents:750000},groups,comparableConfirmed:true,completeCostsConfirmed:true,distinctRegionsConfirmed:true,attributableVisitsConfirmed:true};
 const args={accountId,expectedRevision:(saved.result as {revision:string}).revision,input,confirmed:true};
 expect((await call('growth.regional.run',args)).result).toMatchObject({comparable:true,reviewCandidates:1});
 const otherCfg=await call('growth.regional.set',{accountId:other,expectedRevision:null,policy,confirmed:true});expect(otherCfg.ok).toBe(true);
 expect((await call('growth.regional.run',{...args,accountId:other,expectedRevision:(otherCfg.result as {revision:string}).revision})).ok).toBe(false);
 expect((await call('growth.regional.history',{accountId})).result).toMatchObject({rows:[{action:'GROWTH_REGIONAL_RUN',actor_user_id:expect.any(String)},{action:'GROWTH_REGIONAL_POLICY'}]});
 expect((await call('growth.regional.set',{accountId,expectedRevision:args.expectedRevision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
 expect((await call('growth.regional.run',args)).ok).toBe(false);
 });
});

describe('Growth E/F — auditoria transversal de políticas IPC',()=>{
 it('verifica leitura autenticada das 29 políticas, conta inexistente/inativa e opt-in padrão',async()=>{
  const accountId='growth-audit-active',inactive='growth-audit-inactive';seedImportAccount(accountId);seedImportAccount(inactive);
  db.db.prepare('UPDATE accounts SET is_active=0 WHERE id=?').run(inactive);
  const methods=[
   'growth.regional.get','growth.expansion.get','growth.suppliers.get','growth.cohorts.get','growth.repeatPurchase.get',
   'growth.predictiveHealth.get','growth.immobilized.get','growth.reputation.get','growth.freight.get','growth.seasonality.get',
   'growth.benchmark.get','growth.strength.get','growth.buyBox.get','growth.shareSearch.get','growth.searchSimulator.get',
   'growth.launchIntel.get','growth.strategy.get','growth.goals.get','growth.digital.get','growth.lifecycle.get',
   'growth.assortment.get','growth.kitAffinity.get','growth.stockCapital.get','growth.skuForecast.get','growth.portfolio.get',
   'growth.content.get','growth.ads.get','growth.pricing.get','growth.market.get'
  ];
  for(const method of methods){
   const good=await call(method,{accountId});expect(good.ok,method).toBe(true);
   const shape=good.result as {config?:unknown};
   expect(shape.config??good.result,method).toMatchObject({revision:null,policy:{enabled:false}});
   expect((await call(method,{accountId},false)).ok,method+' sem token').toBe(false);
   expect((await call(method,{accountId:inactive})).ok,method+' conta inativa').toBe(false);
   expect((await call(method,{accountId:'absent-growth-account'})).ok,method+' conta ausente').toBe(false);
   expect((await call(method,{accountId,unexpected:true})).ok,method+' campo não permitido').toBe(false);
  }
 });
 it('verifica os métodos legados de iniciativas e árvore de métricas',async()=>{
  const accountId='initiative-audit';seedImportAccount(accountId);
  const c=await call('growth.initiative.upsert',{accountId,title:'Teste de iniciativa',hypothesis:'Hipótese verificável',reach:10,impact:2,confidence:0.5,effort:2});
  expect(c.ok).toBe(true);const id=(c.result as {id:string}).id;
  expect((await call('growth.initiative.setStatus',{id,status:'DONE',learning:'Teste concluído'})).ok).toBe(true);
  expect((await call('growth.initiatives',{accountId})).result).toMatchObject([{id,status:'DONE',rice_score:5}]);
  expect((await call('growth.metricTree',{})).ok).toBe(true);
  expect(Array.isArray((await call('growth.metricTree',{})).result)).toBe(true);
  expect((await call('growth.metricTree',{},false)).ok).toBe(false);
  expect(db.row("SELECT actor_user_id FROM audit_log WHERE action='GROWTH_INITIATIVE_STATUS' AND entity_id=?",id)).toMatchObject({actor_user_id:expect.any(String)});
 });
});

describe('Growth — importação de pedidos',()=>{
 it('valida revisão, conta, opt-in, prévia e auditoria sem tokens',async()=>{
 const accountId='order-import-a',other='order-import-b';seedImportAccount(accountId);seedImportAccount(other);
 const a='a'.repeat(64),b='b'.repeat(64),csv='orderToken;buyerToken;orderedOn\\n'+a+';'+b+';2025-01-02';
 const input={accountId,module:'repeatPurchase',expectedRevision:'00000000-0000-4000-8000-000000000001',from:'2025-01-01',to:'2025-02-01',file:{type:'csv',text:csv.replace('\\n','\n')}};
 expect((await call('growth.orderImport.preview',input)).ok).toBe(false);
 const cfg=(await call('growth.repeatPurchase.get',{accountId})).result as {policy:Record<string,unknown>};
 const saved=await call('growth.repeatPurchase.set',{accountId,expectedRevision:null,policy:{...cfg.policy,enabled:true},confirmed:true});expect(saved.ok).toBe(true);
 const args={...input,expectedRevision:(saved.result as {revision:string}).revision};
 expect((await call('growth.orderImport.preview',args)).result).toMatchObject({status:'READY',rowCount:1,orders:[{orderToken:a,buyerToken:b,orderedOn:'2025-01-02'}]});
 expect((await call('growth.orderImport.preview',{...args,accountId:other})).ok).toBe(false);
 expect((await call('growth.orderImport.preview',{...args,module:'cohorts'})).ok).toBe(false);
 expect((await call('growth.orderImport.preview',args,false)).ok).toBe(false);
 const logs=db.rows("SELECT * FROM audit_log WHERE action='GROWTH_ORDER_IMPORT_PREVIEW'");
 expect(logs).toHaveLength(1);expect(logs[0]).toMatchObject({account_id:accountId,actor_user_id:expect.any(String)});
 expect(JSON.stringify(logs)).not.toContain(a);expect(JSON.stringify(logs)).not.toContain(b);
 });
});

describe('Qwen pilot — authenticated provisioning and per-store policy',()=>{
 it('accepts an authorized confirmed provisioning request and audits its outcome with isolated mocked transport',async()=>{
  service=build('ok',dir);
  const supported=vi.spyOn(localQwen,'qwenSupported').mockReturnValue(true);
  const provision=vi.spyOn(localQwen,'downloadQwenModels').mockImplementation(async(path,allowed)=>{
   expect(path).toBe(dir);expect(allowed()).toBe(true);
   return {state:'READY',bytes:42};
  });
  try{
   expect((await call('qwen.model.download',{confirmed:false})).ok).toBe(false);
   expect((await call('qwen.model.download',{confirmed:true},false)).ok).toBe(false);
   expect(provision).not.toHaveBeenCalled();
   const accepted=await call('qwen.model.download',{confirmed:true});
   expect(accepted.ok,JSON.stringify(accepted.error)).toBe(true);
   expect(accepted.result).toMatchObject({ok:true,state:'DOWNLOADING'});
   expect(provision).toHaveBeenCalledTimes(1);
   await vi.waitFor(()=>expect(db.row("SELECT result,actor_user_id FROM audit_log WHERE action='QWEN_MODEL_DOWNLOAD' AND result='OK'")).toMatchObject({result:'OK',actor_user_id:expect.any(String)}));
  }finally{supported.mockRestore();provision.mockRestore();}
 });

 it('requires confirmation and authentication; does not download without a packaged runtime',async()=>{
  expect((await call('qwen.model.status',{},false)).ok).toBe(false);
  expect((await call('qwen.model.status',{})).result).toMatchObject({state:'IDLE',bytes:0});
  expect((await call('qwen.model.download',{confirmed:false})).ok).toBe(false);
  expect((await call('qwen.model.download',{confirmed:true},false)).ok).toBe(false);
  expect((await call('qwen.model.download',{confirmed:true})).result).toMatchObject({ok:false,state:'UNSUPPORTED'});
 });
 it('is off by default, isolated per account, and leaves Gemini consent unchanged',async()=>{
  const accountId='qwen-policy-a',other='qwen-policy-b',origin='https://vendedores.mercadolivre.com.br';seedImportAccount(accountId);seedImportAccount(other);
  const scope={accountId,origin},before=await call('capture.vision.get',scope);
  expect(before.result).toMatchObject({enabled:false,automatic:false,apiFallback:false});
  expect((before.result as {localQwen?:boolean}).localQwen).toBeUndefined();
  const set=await call('capture.vision.set',{...scope,expectedRevision:null,enabled:true,localQwen:true,confirmed:true});
  expect(set.result).toMatchObject({localQwen:true,automatic:false,apiFallback:false,screenshotAutomatic:false});
  expect((await call('capture.vision.get',{accountId:other,origin})).result).toMatchObject({enabled:false});
  expect((await call('capture.vision.set',{...scope,expectedRevision:null,enabled:true,localQwen:false,confirmed:true})).ok).toBe(false);
  const off=await call('capture.vision.set',{...scope,expectedRevision:(set.result as {revision:string}).revision,enabled:true,localQwen:false,confirmed:true});
  expect(off.ok).toBe(true);expect((off.result as {localQwen?:boolean}).localQwen).toBeUndefined();
 });
});

describe('Capture vision — memória de diagnóstico',()=>{
 it('exige conta confirmada, opt-in, autenticação e isola padrões por conta',async()=>{
 const accountId='vision-test-a',other='vision-test-b',origin='https://www.mercadolivre.com.br';seedImportAccount(accountId);seedImportAccount(other);
 db.db.prepare('UPDATE accounts SET verified_by_user=1 WHERE id IN (?,?)').run(accountId,other);
 const ctx={accountId,origin,layoutHash:'a'.repeat(64),pageKind:'seller_listings'};
 expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({enabled:false,diagnosis:null});
 const set=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true});expect(set.ok).toBe(true);
 expect((await call('capture.vision.remember',{...ctx,diagnosis:'TABLE_LAYOUT_CHANGED',confirmed:true})).ok).toBe(true);
 expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({enabled:true,diagnosis:'TABLE_LAYOUT_CHANGED'});
 expect((await call('capture.vision.lookup',{...ctx,accountId:other})).result).toMatchObject({enabled:false,diagnosis:null});
 expect((await call('capture.vision.remember',{...ctx,diagnosis:'ARBITRARY_CODE',confirmed:true})).ok).toBe(false);
 expect((await call('capture.vision.lookup',ctx,false)).ok).toBe(false);
 expect((await call('capture.vision.lookup',{...ctx,origin:'https://example.com'})).ok).toBe(false);
 expect(db.row("SELECT actor_user_id FROM audit_log WHERE action='CAPTURE_VISION_REMEMBER' AND account_id=?",accountId)).toMatchObject({actor_user_id:expect.any(String)});
 });
});


describe('Gemini Web automático — consentimento',()=>{
 it('separa consentimento assistido e automático e registra a origem da classificação',async()=>{
 const accountId='vision-web-auto',origin='https://www.mercadolivre.com.br';seedImportAccount(accountId);
 db.db.prepare('UPDATE accounts SET verified_by_user=1 WHERE id=?').run(accountId);
 const ctx={accountId,origin,layoutHash:'b'.repeat(64),pageKind:'seller_listings'};
 const auto={...ctx,diagnosis:'CHART_ONLY',source:'GEMINI_WEB',confirmed:false};
 expect((await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true})).ok).toBe(true);
 expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({enabled:true,automatic:false});
 expect((await call('capture.vision.remember',auto)).ok).toBe(false);
 const cfg=await call('capture.vision.get',{accountId,origin});
 const revision=(cfg.result as {revision:string}).revision;
 expect((await call('capture.vision.set',{accountId,origin,expectedRevision:revision,enabled:true,automatic:true,confirmed:true})).ok).toBe(true);
 expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({enabled:true,automatic:true});
 expect((await call('capture.vision.remember',{...auto,confirmed:true})).ok).toBe(false);
 expect((await call('capture.vision.remember',auto)).ok).toBe(true);
 expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({diagnosis:'CHART_ONLY'});
 });
});


it('guarda ID de vendedor observado sem alterar o ID interno e recusa conflito',async()=>{
 const a='mercado_livre:ui:abcd1234',b='mercado_livre:ui:abcd5678';seedImportAccount(a);seedImportAccount(b);
 const input={accountId:a,marketplace:'mercado_livre',officialSellerId:'123456',origin:'https://vendedores.mercadolivre.com.br'};
 expect((await call('account.observeSellerId',input)).ok).toBe(true);
 expect((await call('account.observeSellerId',{...input,officialSellerId:'654321'})).ok).toBe(false);
 expect((await call('account.observeSellerId',{...input,accountId:b})).ok).toBe(false);
 expect((await call('account.observeSellerId',{...input,origin:'https://example.com'})).ok).toBe(false);
 expect((await call('account.list',{})).result).toEqual(expect.arrayContaining([expect.objectContaining({id:a,official_seller_id:'123456'})]));
});


it('renderiza PNG estrutural determinístico e rejeita textos ou coordenadas inválidas',()=>{
 const geometry=[{kind:'TABLE',x:0,y:0,w:100,h:100}];
 const png=renderVisionImage(geometry);expect(renderVisionImage(geometry)).toBe(png);
 const bytes=Buffer.from(png,'base64');expect(bytes.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');expect(bytes.readUInt32BE(16)).toBe(640);expect(bytes.readUInt32BE(20)).toBe(360);
 expect(()=>renderVisionImage([{...geometry[0],text:'private'}])).toThrow();expect(()=>renderVisionImage([{...geometry[0],x:1}])).toThrow();
});
it('envia PNG multimodal pela API usando orçamento e transporte existentes',async()=>{
 const secrets=new SecretStore(db,join(dir,'vision-api-secrets'));let body:unknown;
 const client=new GeminiClient(db,secrets,async req=>{body=req.body;return {ok:true,status:200,json:{candidates:[{content:{parts:[{text:'TABLE_LAYOUT_CHANGED'}]}}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:5}}};});
 client.setKey('AIzaSyTesteChaveComTamanhoSuficiente123');
 const png=renderVisionImage([]),input={agentKey:'capture.vision',model:'gemini-2.5-flash-lite' as const,systemPrompt:'classifique',userContent:'mapa',visionPng:png};
 expect(await client.call({...input,budget:{maxInputTokens:32}})).toMatchObject({ok:false,errorCode:'BUDGET_EXCEEDED'});
 expect(await client.call(input)).toMatchObject({ok:true,text:'TABLE_LAYOUT_CHANGED'});
 expect(body).toMatchObject({contents:[{parts:[{text:'mapa'},{inlineData:{mimeType:'image/png',data:png}}]}]});
});
it('fallback visual API exige opt-in, memoriza categoria e reaproveita cache',async()=>{
 const accountId='vision-api-test',origin='https://vendedores.mercadolivre.com.br';seedImportAccount(accountId);
 const ctx={accountId,origin,layoutHash:'c'.repeat(64),pageKind:'seller_listings'},layout=[{kind:'TABLE',x:0,y:0,w:100,h:100}];
 expect((await call('capture.vision.api',{...ctx,layout})).ok).toBe(false);
 expect((await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,apiFallback:true,confirmed:true})).ok).toBe(true);
 expect((await call('gemini.setKey',{apiKey:'AIzaSyTesteChaveComTamanhoSuficiente123'})).ok).toBe(true);
 const spy=vi.spyOn(GeminiClient.prototype,'call').mockResolvedValueOnce({ok:true,text:'TABLE_LAYOUT_CHANGED',tokensIn:100,tokensOut:5,costUsd:0.001,model:'gemini-2.5-flash-lite',latencyMs:1});
 try{
 expect((await call('capture.vision.api',{...ctx,layout})).result).toMatchObject({ok:true,diagnosis:'TABLE_LAYOUT_CHANGED'});
 expect((await call('capture.vision.api',{...ctx,layout})).result).toMatchObject({ok:true,cached:true});expect(spy).toHaveBeenCalledTimes(1);
 expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({diagnosis:'TABLE_LAYOUT_CHANGED',apiFallback:true});
 }finally{spy.mockRestore();}
});
it('aprende estratégia apenas com recibo persistido da conta e do layout',async()=>{
 const accountId='vision-rule-test',origin='https://vendedores.mercadolivre.com.br';seedImportAccount(accountId);
 const layoutHash='d'.repeat(64),ctx={accountId,origin,layoutHash,pageKind:'seller_listings'},rule='EXPLICIT_LISTING_TABLE';
 expect((await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true})).ok).toBe(true);
 expect((await call('capture.vision.remember',{...ctx,diagnosis:'TABLE_LAYOUT_CHANGED',confirmed:true})).ok).toBe(true);
 expect((await call('capture.vision.learn',{...ctx,rule,captureId:'inventado'})).ok).toBe(false);
 const now=new Date().toISOString();const receipt=await call('capture.ingest',{accountId,marketplace:'mercado_livre',pageKind:'seller_listings',url:origin+'/anuncios',sourceClass:'A_PRIMARY_UI',referenceAt:now,collectedAt:now,method:'vision:'+rule+':'+layoutHash,listings:[{listingId:'MLB123456',price:42}]});
 expect(receipt.ok).toBe(true);const runId=(receipt.result as {runId:string}).runId;
 expect((await call('capture.vision.learn',{...ctx,rule,captureId:runId})).ok).toBe(true);
 expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({rule});
 expect((await call('capture.vision.learn',{...ctx,rule:'RETRY_DOM',captureId:runId})).ok).toBe(false);
});


it('aprende perfil semântico com registro real e impede reutilização de recibo em outro perfil',async()=>{
 const accountId='vision-semantic-test',origin='https://vendedores.mercadolivre.com.br';seedImportAccount(accountId);
 const layoutHash='e'.repeat(64),ctx={accountId,origin,layoutHash,pageKind:'seller_listings'},rule='SEMANTIC_GRID';
 expect((await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true})).ok).toBe(true);
 expect((await call('capture.vision.remember',{...ctx,diagnosis:'TABLE_LAYOUT_CHANGED',confirmed:true})).ok).toBe(true);
 const now=new Date().toISOString();const receipt=await call('capture.ingest',{accountId,marketplace:'mercado_livre',pageKind:'seller_listings',url:origin+'/anuncios',sourceClass:'A_PRIMARY_UI',referenceAt:now,collectedAt:now,method:'vision:'+rule+':'+layoutHash,listings:[{listingId:'MLB123456',price:42,stockAvailable:3}]});
 expect(receipt.ok).toBe(true);const captureId=(receipt.result as {runId:string}).runId;
 expect((await call('capture.vision.learn',{...ctx,rule,captureId})).ok).toBe(true);
 expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({rule});
 expect((await call('capture.vision.learn',{...ctx,rule:'SEMANTIC_TABLE',captureId})).ok).toBe(false);
 expect((await call('capture.vision.learn',{...ctx,layoutHash:'f'.repeat(64),rule,captureId})).ok).toBe(false);
});


const poolInput=(apiKey:string,quotaGroup='default')=>({provider:'gemini',label:'Projeto Gemini',apiKey,quotaGroup,priority:100,text:true,vision:true,inputPrice:0.1,outputPrice:0.4});
it('rotates independent Gemini projects, pauses shared quota and retains cooldown after restart',async()=>{
 const secrets=new SecretStore(db,join(dir,'pool-secrets')),calls:string[]=[];
 const transport=async(req:{apiKey:string})=>{calls.push(req.apiKey);return req.apiKey==='legacy-fixture-key-123456'?{ok:false,status:429,json:{},retryAfterMs:3600000}:{ok:true,status:200,json:{candidates:[{content:{parts:[{text:'ok'}]}}]}};};
 const c=new GeminiClient(db,secrets,transport);c.setKey('legacy-fixture-key-123456');
 c.providers.add(poolInput('same-quota-fixture-key-1234'));
 c.providers.add(poolInput('independent-fixture-key-1234','project-b'));
 const input={agentKey:'test',model:'gemini-2.5-flash' as const,systemPrompt:'s',userContent:'u'};
 expect(await c.call(input)).toMatchObject({ok:true});expect(calls).toEqual(['legacy-fixture-key-123456','independent-fixture-key-1234']);
 expect(await new GeminiClient(db,secrets,transport).call(input)).toMatchObject({ok:true});expect(calls.at(-1)).toBe('independent-fixture-key-1234');
 expect(c.providers.publicList().find(x=>x.quotaGroup==='default')?.pausedUntil).toBeGreaterThan(Date.now());
});
it('no fallback after ambiguous network error or local budget rejection',async()=>{
 const secrets=new SecretStore(db,join(dir,'pool-no-replay'));let calls=0;
 const c=new GeminiClient(db,secrets,async()=>{calls++;throw Error('network');});c.setKey('network-fixture-key-12345');c.providers.add(poolInput('second-fixture-key-123456','b'));
 const i={agentKey:'test',model:'gemini-2.5-flash' as const,systemPrompt:'s',userContent:'u'};
 expect(await c.call(i)).toMatchObject({ok:false,errorCode:'NETWORK'});expect(calls).toBe(1);
 expect(await c.call({...i,budget:{maxInputTokens:1},userContent:'long prompt'})).toMatchObject({ok:false,errorCode:'BUDGET_EXCEEDED'});expect(calls).toBe(1);
});
it('provider management keeps secrets encrypted and rejects duplicate keys',async()=>{
 const key='provider-fixture-key-123456789';const input=poolInput(key);
 const created=await call('ai.providers.add',input);expect(created.ok).toBe(true);const id=(created.result as {id:string}).id;
 expect((await call('ai.providers.add',input)).ok).toBe(false);
 const list=await call('ai.providers.list',{});expect(list.ok).toBe(true);expect(JSON.stringify(list)).not.toContain(key);
 expect(JSON.stringify(db.rows('SELECT * FROM secrets'))).not.toContain(key);expect(JSON.stringify(db.rows('SELECT * FROM audit_log'))).not.toContain(key);
 expect((await call('ai.providers.toggle',{id,enabled:false,confirmed:true})).ok).toBe(true);expect((await call('ai.providers.remove',{id,confirmed:true})).ok).toBe(true);
 expect((await call('ai.providers.list',{})).result).toEqual([]);
});
it('multimodal transports route fixed endpoints and normalize responses without exposing keys',async()=>{
 const providers=[['openrouter','https://openrouter.ai/api/v1/chat/completions'],['mistral','https://api.mistral.ai/v1/chat/completions'],['huggingface','https://router.huggingface.co/v1/chat/completions'],['cloudflare','https://api.cloudflare.com/client/v4/accounts/'+'a'.repeat(32)+'/ai/v1/chat/completions']] as const;
 for(const [provider,url] of providers){
 const entry:Credential={...poolInput('test-fixture-key-123456'),dailyTokens:100000000,dailyRequests:1000000,dailyUsd:3,provider,model:provider==='cloudflare'?'@cf/meta/llama-3.2-11b-vision-instruct':'model:free',enabled:true,id:'id',cloudAccount:'a'.repeat(32)};
 const fetcher=vi.fn(async()=>new Response(JSON.stringify({choices:[{message:{content:'ok'}}],usage:{prompt_tokens:10,completion_tokens:2}}),{status:200}));
 const body={systemInstruction:{parts:[{text:'s'}]},contents:[{parts:[{text:'u'},{inlineData:{mimeType:'image/png',data:'abc'}}]}],generationConfig:{temperature:0,maxOutputTokens:16}};
 const response=await chatProviderTransport(entry,{model:entry.model,apiKey:entry.apiKey,body},fetcher as unknown as typeof fetch);expect(response).toMatchObject({ok:true,json:{candidates:[{content:{parts:[{text:'ok'}]}}]}});
 expect(fetcher).toHaveBeenCalledWith(url,expect.objectContaining({redirect:'error',body:expect.stringContaining('data:image/png;base64,abc')}));
 }
});
it('text-only credential cannot receive vision; API fallback reaches compatible provider',async()=>{
 const secrets=new SecretStore(db,join(dir,'pool-vision'));let sent=0;
 const c=new GeminiClient(db,secrets,async()=>({ok:false,status:429,json:{}}),async(entry,req)=>{sent++;expect(entry.provider).toBe('openrouter');expect(JSON.stringify(req.body)).toContain('inlineData');return {ok:true,status:200,json:{candidates:[{content:{parts:[{text:'TABLE_LAYOUT_CHANGED'}]}}]}};});
 c.providers.add({...poolInput('only-text-fixture-key-1234'),vision:false});
 c.providers.add({...poolInput('openrouter-fixture-key-1234'),provider:'openrouter',model:'test/model:free',inputPrice:0,outputPrice:0,text:false});
 expect(await c.call({agentKey:'capture.vision',model:'gemini-2.5-flash-lite',systemPrompt:'s',userContent:'u',visionPng:renderVisionImage([])})).toMatchObject({ok:true,model:'openrouter:test/model:free'});expect(sent).toBe(1);
});


it('legacy key test does not succeed through another credential and uncertain calls reserve budget',async()=>{
 const secrets=new SecretStore(db,join(dir,'pool-test-isolation'));const calls:string[]=[];
 const c=new GeminiClient(db,secrets,async(req)=>{calls.push(req.apiKey);if(req.apiKey==='legacy-isolation-fixture-key')throw Error('timeout');return {ok:true,status:200,json:{candidates:[{content:{parts:[{text:'OK'}]}}]}};});
 c.providers.add(poolInput('alternate-isolation-fixture-key','b'));
 expect(await c.testKey()).toMatchObject({ok:false,errorCode:'NO_KEY'});expect(calls).toEqual([]);
 c.setKey('legacy-isolation-fixture-key');expect(await c.testKey()).toMatchObject({ok:false,errorCode:'NETWORK'});expect(calls).toEqual(['legacy-isolation-fixture-key']);
 expect(db.rows('SELECT status,error,tokens_out FROM gemini_usage')).toContainEqual({status:'ERROR',error:'NETWORK_COST_UNCERTAIN',tokens_out:8});
});
it('Retry-After supports seconds and HTTP-date without infinite cooldown',()=>{
 const now=Date.parse('2026-12-01T12:00:00Z');expect(retryAfterDelay('120',now)).toBe(120000);expect(retryAfterDelay('Tue, 01 Dec 2026 12:30:00 GMT',now)).toBe(1800000);expect(retryAfterDelay('invalid',now)).toBeUndefined();
});


it('per-key quota skips exhausted credentials and logs every actual attempt without leaking keys',async()=>{
 const secrets=new SecretStore(db,join(dir,'pool-quota-402'));const calls:string[]=[];
 const c=new GeminiClient(db,secrets,async({apiKey})=>{calls.push(apiKey);return {ok:true,status:200,json:{candidates:[{content:{parts:[{text:'OK'}]}}],usageMetadata:{promptTokenCount:10,candidatesTokenCount:2}}};});
 const a=c.providers.add({...poolInput('quota-key-fixture-123456','a'),priority:1,dailyRequests:1});
 const b=c.providers.add({...poolInput('quota-key-fixture-654321','b'),priority:2});
 const i={agentKey:'task-402',model:'gemini-2.5-flash' as const,systemPrompt:'s',userContent:'u',budget:{maxOutputTokens:8}};
 expect(await c.call(i)).toMatchObject({ok:true});expect(await c.call(i)).toMatchObject({ok:true});
 expect(calls).toEqual(['quota-key-fixture-123456','quota-key-fixture-654321']);
 expect(c.providers.usage(a)).toMatchObject({requests:1,tokensIn:10,tokensOut:2,successes:1,estimatedRequests:0});
 expect(c.providers.usage(b)).toMatchObject({requests:1});expect(c.providers.history(20)).toContainEqual(expect.objectContaining({credential_id:a,reason:'SKIP_LOCAL_QUOTA'}));
 expect(c.providers.overview().find(x=>x.id===a)?.availability).toBe('LOCAL_QUOTA');
 expect(JSON.stringify(c.providers.overview())).not.toContain('quota-key-fixture');
});
it('reservation exists before transport and uncertain outcome remains counted once',async()=>{
 const secrets=new SecretStore(db,join(dir,'pool-reserve-402'));let id='';
 const c=new GeminiClient(db,secrets,async()=>{expect(c.providers.usage(id)).toMatchObject({requests:1,tokensOut:8,estimatedRequests:1});expect(db.row('SELECT status FROM ai_provider_attempts')).toMatchObject({status:'PENDING'});throw Error('uncertain');});
 id=c.providers.add({...poolInput('reserve-fixture-key-1234'),dailyRequests:1});
 const i={agentKey:'reserve-task',model:'gemini-2.5-flash' as const,systemPrompt:'s',userContent:'u',budget:{maxOutputTokens:8}};
 expect(await c.call(i)).toMatchObject({ok:false,errorCode:'NETWORK'});expect(c.providers.usage(id)).toMatchObject({requests:1,tokensOut:8,estimatedRequests:1});expect(db.row('SELECT COUNT(*) n FROM gemini_usage')).toMatchObject({n:1});
 expect(await c.call(i)).toMatchObject({ok:false,errorCode:'BUDGET_EXCEEDED'});
});
it('learned routing respects priority, modality, revision, model and task',async()=>{
 const c=new GeminiClient(db,new SecretStore(db,join(dir,'pool-learning-402')),async()=>({ok:true,status:200,json:{candidates:[{content:{parts:[{text:'OK'}]}}]}}));
 const a=c.providers.add({...poolInput('learn-a-fixture-key-1234','a'),priority:100});
 const b=c.providers.add({...poolInput('learn-b-fixture-key-1234','b'),priority:100});
 const entries=c.providers.entries(),model='gemini-2.5-flash';
 for(let n=0;n<3;n++){await c.call({credentialId:b,agentKey:'learn-task',model,systemPrompt:'s',userContent:'u'});}
 c.providers.setPolicy({adaptive:true,minimumSamples:3});
 expect(c.providers.rank(entries,'learn-task','TEXT',model)[0]?.id).toBe(b);
 expect(c.providers.rank(entries,'different','TEXT',model)).toEqual(entries);
 expect(c.providers.rank(entries,'learn-task','VISION',model)).toEqual(entries);
 c.providers.update(b,{apiKey:'learn-b-new-fixture-key-1234'});
 expect(c.providers.learn(c.providers.entries().find(x=>x.id===b)!,'learn-task','TEXT',model).samples).toBe(0);
 c.providers.update(a,{priority:1});
 expect(c.providers.rank(c.providers.entries(),'learn-task','TEXT',model)[0]?.id).toBe(a);
});
it('credential editing keeps the original key if omitted and rejects unsafe identity changes',async()=>{
 const key='edit-fixture-key-123456';const created=await call('ai.providers.add',poolInput(key));const id=(created.result as {id:string}).id;
 expect((await call('ai.providers.update',{id,patch:{dailyRequests:10,priority:7,label:'Novo nome'},confirmed:true})).ok).toBe(true);
 const overview=await call('ai.providers.overview',{limit:10});expect(overview.ok).toBe(true);
 expect(overview.result).toMatchObject({credentials:[{id,label:'Novo nome',dailyRequests:10,priority:7,availability:'UNTESTED'}]});expect(JSON.stringify(overview)).not.toContain(key);
 expect((await call('ai.providers.update',{id,patch:{quotaGroup:'changed'},confirmed:true})).ok).toBe(false);
 expect((await call('ai.providers.routing.set',{adaptive:true,minimumSamples:5,confirmed:true})).ok).toBe(true);
 expect((await call('ai.providers.overview',{})).result).toMatchObject({policy:{adaptive:true,minimumSamples:5}});
});


it('catalog discovery identifies only explicit zero price multimodal models and rejects unknown billing',async()=>{
 const payload={data:[
 {id:'vendor/free:free',architecture:{input_modalities:['text','image'],output_modalities:['text']},pricing:{prompt:'0',completion:'0',image:'0'}},
 {id:'vendor/paid:free',architecture:{input_modalities:['text','image'],output_modalities:['text']},pricing:{prompt:'0',completion:'0',image:'0.01'}},
 {id:'vendor/unknown:free',architecture:{input_modalities:['text'],output_modalities:['text']},pricing:{prompt:'0'}},
 {id:'vendor/image:free',architecture:{input_modalities:['text'],output_modalities:['image']},pricing:{prompt:'0',completion:'0'}}
 ]};
 const models=parseModelCatalog('openrouter',payload);expect(models.filter(m=>m.priceClass==='FREE_MODEL')).toEqual([{id:'vendor/free:free',text:true,vision:true,priceClass:'FREE_MODEL'}]);
 expect(parseModelCatalog('gemini',{models:[{name:'models/gemini-test',supportedGenerationMethods:['generateContent']}]})).toEqual([{id:'gemini-test',text:true,vision:null,priceClass:'ACCOUNT_DEPENDENT'}]);
 const c=new GeminiClient(db,new SecretStore(db,join(dir,'catalog-403')));
 const id=c.providers.add({...poolInput('catalog-test-key-123456','catalog'),provider:'openrouter',model:'vendor/old:free',inputPrice:0,outputPrice:0});
 const fetcher=vi.fn(async()=>new Response(JSON.stringify(payload),{status:200}));
 const e=c.providers.entries().find(x=>x.id===id)!;
 expect(await discoverModels(e,fetcher as unknown as typeof fetch)).toMatchObject({status:'OK'});
 expect(fetcher).toHaveBeenCalledWith('https://openrouter.ai/api/v1/models',expect.objectContaining({method:'GET',redirect:'error'}));
 expect(await c.providers.refreshCatalog(id,fetcher as unknown as typeof fetch)).toMatchObject({status:'OK',stale:false});
 await expect(c.providers.refreshCatalog(id,fetcher as unknown as typeof fetch)).rejects.toThrow('recentemente');
 expect(()=>c.providers.useFreeModel(id,'vendor/paid:free')).toThrow();
 c.providers.useFreeModel(id,'vendor/free:free');expect(c.providers.entries().find(x=>x.id===id)?.model).toBe('vendor/free:free');
 expect(c.providers.overview().find(x=>x.id===id)?.catalog.status).toBe('UNTESTED');
});
it('vision cache is exact, scoped and counts avoided usage without new provider attempts',async()=>{
 let calls=0;
 const c=new GeminiClient(db,new SecretStore(db,join(dir,'cache-403')),async({body})=>{calls++;expect(body).toMatchObject({generationConfig:{maxOutputTokens:64}});return {ok:true,status:200,json:{candidates:[{content:{parts:[{text:'TABLE_LAYOUT_CHANGED'}]}}],usageMetadata:{promptTokenCount:50,candidatesTokenCount:5}}};});
 c.providers.add(poolInput('vision-cache-fixture-key-1234'));
 const input={agentKey:'capture.vision',accountId:'cache-a',model:'gemini-2.5-flash-lite' as const,systemPrompt:'s',userContent:'u',visionPng:renderVisionImage([]),temperature:0,visionCacheScope:'scope-a'};
 seedImportAccount('cache-a');seedImportAccount('cache-b');
 expect(await c.call(input)).toMatchObject({ok:true,text:'TABLE_LAYOUT_CHANGED'});
 expect(await c.call(input)).toMatchObject({ok:true,cached:true,tokensIn:0,tokensOut:0,costUsd:0});expect(calls).toBe(1);
 expect(c.savings()).toContainEqual(expect.objectContaining({kind:'EXACT_VISION',hits:1,knownTokensAvoided:55,quantifiedHits:1}));
 expect(await c.call({...input,accountId:'cache-b'})).toMatchObject({ok:true});expect(calls).toBe(2);
 expect(await c.call({...input,visionCacheScope:'scope-b'})).toMatchObject({ok:true});expect(calls).toBe(3);
 expect(db.row('SELECT COUNT(*) n FROM ai_provider_attempts')).toMatchObject({n:3});
});
it('invalid visual answers are recorded and never cached or repeated automatically',async()=>{
 let calls=0;
 const c=new GeminiClient(db,new SecretStore(db,join(dir,'quality-403')),async()=>{calls++;return {ok:true,status:200,json:{candidates:[{content:{parts:[{text:'Unrecognized advice'}]}}]}};});
 c.providers.add(poolInput('invalid-vision-fixture-key-1234'));
 seedImportAccount('invalid-a');
 const input={agentKey:'capture.vision',accountId:'invalid-a',model:'gemini-2.5-flash-lite' as const,systemPrompt:'s',userContent:'u',visionPng:renderVisionImage([]),temperature:0,visionCacheScope:'scope'};
 expect(await c.call(input)).toMatchObject({ok:false,errorCode:'EMPTY_RESPONSE'});expect(calls).toBe(1);
 expect(db.row('SELECT quality,status FROM ai_provider_attempts')).toMatchObject({quality:'INVALID',status:'EMPTY_RESPONSE'});
 expect(db.row('SELECT COUNT(*) n FROM ai_vision_response_cache')).toMatchObject({n:0});
});
it('network cooldown only affects subsequent calls and permits recovery after expiry',async()=>{
 let calls=0,healthy=false;
 const c=new GeminiClient(db,new SecretStore(db,join(dir,'recover-403')),async()=>{calls++;if(!healthy)throw Error('network');return {ok:true,status:200,json:{candidates:[{content:{parts:[{text:'OK'}]}}]}};});
 const id=c.providers.add(poolInput('network-recover-fixture-key-1234'));
 const input={agentKey:'network-recovery',model:'gemini-2.5-flash' as const,systemPrompt:'s',userContent:'u'};
 expect(await c.call(input)).toMatchObject({ok:false,errorCode:'NETWORK'});
 expect(await c.call(input)).toMatchObject({ok:false,errorCode:'NETWORK'});expect(calls).toBe(2);
 expect(c.providers.overview().find(x=>x.id===id)?.availability).toBe('COOLDOWN');
 expect(await c.call(input)).toMatchObject({ok:false,errorCode:'RATE_LIMIT'});expect(calls).toBe(2);
 db.db.prepare("UPDATE settings SET value_json='0' WHERE key LIKE 'lord_control:ai_quota:%'").run();healthy=true;
 expect(await c.call(input)).toMatchObject({ok:true});expect(calls).toBe(3);
});

it('4.0.4 catalog monitoring is opt-in, bounded and revision-aware',async()=>{
 const c=new GeminiClient(db,new SecretStore(db,join(dir,'monitor-404')));
 expect(c.providers.monitorPolicy()).toMatchObject({enabled:false,intervalMinutes:60});
 const id=c.providers.add({...poolInput('monitor-fixture-key-123456','monitor'),provider:'openrouter',model:'vendor/old:free',inputPrice:0,outputPrice:0});
 expect(()=>c.providers.setMonitorPolicy({enabled:true,intervalMinutes:1,ownerId:'owner'})).toThrow();
 c.providers.setMonitorPolicy({enabled:true,intervalMinutes:5,ownerId:'owner'});
 expect(c.providers.dueCatalog(5)?.id).toBe(id);
 const fetcher=vi.fn(async()=>new Response(JSON.stringify({data:[]}),{status:200}));
 expect(await c.providers.refreshCatalog(id,fetcher as unknown as typeof fetch)).toMatchObject({status:'OK'});
 expect(c.providers.dueCatalog(5)).toBeUndefined();
 expect(c.providers.catalogHistory(5)).toMatchObject([{credential_id:id,status:'OK',model_count:0,free_count:0}]);
 expect(c.providers.monitorSummary()).toMatchObject([{credential_id:id,checks:1,successes:1}]);
 db.db.prepare("UPDATE ai_model_catalogs SET checked_at=? WHERE credential_id=?").run(new Date(Date.now()-6*60000).toISOString(),id);
 expect(c.providers.dueCatalog(5)?.id).toBe(id);
 c.providers.toggle(id,false);
 expect(c.providers.dueCatalog(5)).toBeUndefined();
 expect(JSON.stringify(c.providers.catalogHistory(5))).not.toContain('monitor-fixture-key');
});

it('4.0.5 stores deterministic quality and scores only the matching task and revision',async()=>{
 const c=new GeminiClient(db,new SecretStore(db,join(dir,'reliability-405')),async()=>({ok:true,status:200,json:{candidates:[{content:{parts:[{text:'42'}]}}],usageMetadata:{promptTokenCount:5,candidatesTokenCount:2}}}));
 const id=c.providers.add(poolInput('reliability-fixture-key-12345'));
 const entry=c.providers.entries().find(x=>x.id===id)!;
 c.providers.setPolicy({adaptive:false,minimumSamples:3});
 c.providers.setScoring({enabled:true,quality:60,cost:20,speed:20});
 const input={agentKey:'benchmark.arithmetic',model:'gemini-2.5-flash' as const,credentialId:id,systemPrompt:'synthetic',userContent:'17+25',qualityCheck:(t:string)=>t==='42'?'VALID' as const:'INVALID' as const};
 for(let n=0;n<3;n++)expect(await c.call(input)).toMatchObject({ok:true,quality:'VALID',credentialId:id});
 expect(c.providers.taskSample(entry,'benchmark.arithmetic','TEXT',entry.model||input.model)).toMatchObject({samples:3,valid:3,invalid:0});
 expect(c.providers.reliabilityOverview(10)[0]?.score).toBeGreaterThan(0);
 expect(c.providers.taskSample(entry,'workspace.debate','TEXT',entry.model||input.model).samples).toBe(0);
 c.providers.update(id,{apiKey:'reliability-new-key-123456'});
 expect(c.providers.reliabilityOverview(10)).toEqual([]);
});
it('4.0.5 rejects malformed scoring and duplicate comparison selections before external calls',async()=>{
 expect((await call('ai.providers.scoring.set',{policy:{enabled:true,quality:60,cost:40,speed:40},confirmed:true})).ok).toBe(false);
 expect((await call('ai.providers.scoring.set',{policy:{enabled:true,quality:60,cost:20,speed:20},confirmed:true})).ok).toBe(true);
 expect((await call('ai.providers.overview',{})).result).toMatchObject({scoring:{enabled:true,quality:60,cost:20,speed:20}});
 seedImportAccount('compare-405');
 expect((await call('agent.workspace.ask',{accountId:'compare-405',topic:'Comparar',credentialIds:['legacy','legacy'],confirmedExternal:true})).ok).toBe(false);
 expect((await call('ai.providers.benchmark',{id:'legacy',task:'arithmetic',repeats:4,confirmed:true})).ok).toBe(false);
});

it('4.0.6 benchmark schedules are bounded, claimed once and tied to the authorized credential revision',async()=>{
 const client=new GeminiClient(db,new SecretStore(db,join(dir,'adaptive-406')));
 const id=client.providers.add(poolInput('adaptive-fixture-key-12345'));
 const pool=client.providers;
 expect(pool.dueBenchmark()).toBeUndefined();
 const sid=pool.setBenchmarkSchedule(id,'arithmetic',undefined,15,'owner');
 expect(pool.dueBenchmark()).toBeUndefined();
 db.db.prepare('UPDATE ai_benchmark_schedules SET next_at=? WHERE id=?').run(new Date(Date.now()-1000).toISOString(),sid);
 const due=pool.dueBenchmark()!;
 expect(due.owner_id).toBe('owner');expect(pool.claimBenchmark(due)).toBe(true);expect(pool.claimBenchmark(due)).toBe(false);
 pool.finishBenchmark(sid,'VALID');
 expect(pool.benchmarkSchedules()[0]).toMatchObject({last_status:'VALID'});
 pool.update(id,{apiKey:'adaptive-replaced-key-123456'});
 expect(pool.revision(pool.entries()[0]!)).not.toBe(due.credential_revision);
 expect(pool.removeBenchmarkSchedule(sid)).toBe(true);
});
it('4.0.6 adaptive controls are opt-in and reject invalid scheduling',async()=>{
 const initial=await call('ai.providers.overview',{});
 expect(initial.result).toMatchObject({adaptiveOps:{costOptimization:false,recovery:false},benchmarkSchedules:[]});
 expect((await call('ai.providers.benchmark.schedule',{id:'legacy',task:'arithmetic',intervalMinutes:1,confirmed:true})).ok).toBe(false);
 expect((await call('ai.providers.adaptive.set',{policy:{costOptimization:true,recovery:true,qualityFloor:90,degradationPoints:20,minimumSamples:5},confirmed:true})).ok).toBe(true);
 expect((await call('ai.providers.adaptive.set',{policy:{costOptimization:true,recovery:true,qualityFloor:101,degradationPoints:20,minimumSamples:5},confirmed:true})).ok).toBe(false);
});


describe('4.0.10 — recuperação visual com screenshot',()=>{
 it('preserva opções automáticas ao alterar a API e invalida diagnósticos não comprovados ao ativar imagem',async()=>{
  const accountId='screenshot-policy',origin='https://vendedores.mercadolivre.com.br';seedImportAccount(accountId);
  const ctx={accountId,origin,layoutHash:'a'.repeat(64),pageKind:'seller_listings'};
  const first=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,automatic:true,confirmed:true});
  await call('capture.vision.remember',{...ctx,diagnosis:'UNSUPPORTED_LAYOUT',confirmed:true});
  const second=await call('capture.vision.set',{accountId,origin,expectedRevision:(first.result as any).revision,enabled:true,apiFallback:true,screenshotAutomatic:true,confirmed:true});
  expect(second.result).toMatchObject({automatic:true,apiFallback:true,screenshotAutomatic:true});
  expect((await call('capture.vision.lookup',ctx)).result).toMatchObject({diagnosis:null});
  const third=await call('capture.vision.set',{accountId,origin,expectedRevision:(second.result as any).revision,enabled:true,apiFallback:false,confirmed:true});
  expect(third.result).toMatchObject({automatic:true,apiFallback:false,screenshotAutomatic:true});
 });
 it('valida PNG, corrupção, tamanho, truncamento e não aceita texto como imagem',()=>{
  const png=renderVisionImage([{kind:'TABLE',x:0,y:0,w:100,h:100}]);expect(validateVisionScreenshot(png)).toBe(png);
  expect(()=>validateVisionScreenshot('not an image')).toThrow();
  expect(()=>validateVisionScreenshot(png.slice(0,-8))).toThrow();
  const broken=Buffer.from(png,'base64');broken[30]=broken[30]!^1;
  expect(()=>validateVisionScreenshot(broken.toString('base64'))).toThrow();
  expect(()=>validateVisionScreenshot('a'.repeat(1_400_004))).toThrow();
 });
 it('API exige autorização de imagem e revisão; envia imagem real sem persistir os pixels',async()=>{
  const accountId='screenshot-api',origin='https://vendedores.mercadolivre.com.br';seedImportAccount(accountId);
  const ctx={accountId,origin,layoutHash:'a'.repeat(64),pageKind:'seller_listings'},png=renderVisionImage([{kind:'CHART',x:0,y:0,w:100,h:100}]);
  const first=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,apiFallback:true,confirmed:true});
  const input={...ctx,layout:[],screenshotPng:png,expectedRevision:(first.result as any).revision};
  expect((await call('capture.vision.api',input)).ok).toBe(false);
  const second=await call('capture.vision.set',{accountId,origin,expectedRevision:input.expectedRevision,enabled:true,screenshotAutomatic:true,confirmed:true});
  expect((await call('capture.vision.api',input)).ok).toBe(false);
  input.expectedRevision=(second.result as any).revision;
  await call('gemini.setKey',{apiKey:'AIzaSyTesteChaveComTamanhoSuficiente123'});
  const spy=vi.spyOn(GeminiClient.prototype,'call').mockResolvedValue({ok:true,text:'TABLE_LAYOUT_CHANGED',tokensIn:100,tokensOut:5,costUsd:0.001,model:'gemini-2.5-flash-lite',latencyMs:1});
  try{
   expect((await call('capture.vision.api',input)).result).toMatchObject({ok:true,diagnosis:'TABLE_LAYOUT_CHANGED'});
   expect(spy).toHaveBeenCalledWith(expect.objectContaining({visionPng:png}));
   expect(JSON.stringify(db.rows('SELECT * FROM settings'))).not.toContain(png);
   expect(JSON.stringify(db.rows('SELECT * FROM audit_log'))).not.toContain(png);
  }finally{spy.mockRestore();}
 });
 it('integra falha, Gemini Web, leitor semântico, ingestão real e reutilização sem nova consulta',async()=>{
  const accountId='recovery-integration',origin='https://vendedores.mercadolivre.com.br';seedImportAccount(accountId);
  const config=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,automatic:true,confirmed:true});
  const ctx={accountId,origin,url:origin+'/anuncios',tabId:1,windowId:1,pageKind:'seller_listings',layoutHash:'b'.repeat(64),filterSignature:'',revision:(config.result as any).revision,layout:[]};
  const source=readFileSync(new URL('../../extension/service-worker.js',import.meta.url),'utf8');
  const cut=(a:string,b:string)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
  let webQueries=0,accept=true;
  const snapshot={accountId,marketplace:'mercado_livre',pageKind:'seller_listings',url:ctx.url,filterSignature:'',listings:[]};
  const store:Record<string,any>={};
  const sandbox=vm.createContext({URL,crypto,TextEncoder,setTimeout:(f:()=>void)=>f(),visionRunning:false,GEMINI_VISION_URL:'https://gemini.google.com/app',ctx,
   readCapturePageInfo:async()=>({ok:true,...ctx}),visualContext:async()=>ctx,
   prepareVisualFallback:async()=>({...ctx,...(await call('capture.vision.lookup',{accountId,origin,pageKind:ctx.pageKind,layoutHash:ctx.layoutHash})).result as object}),
   callService:async(method:string,payload:unknown)=>method==='capture.ingest'&&!accept?{ok:false,error:{message:'service failure'}}:call(method,payload),
   callHttp:async()=>{throw Error('API should not run');},
   geminiLayoutPng:async()=>[1,2],geminiWebPrepare:function prepare(){},geminiWebSend:function send(){},geminiWebRead:function read(){},parseGeminiVisionAnswer:(v:unknown)=>v==='TABLE_LAYOUT_CHANGED'?v:null,waitForTabComplete:async()=>{},
   chrome:{permissions:{contains:async()=>true},storage:{local:{get:async(k:string|null)=>k?{[k]:store[k]}:{...store},set:async(o:object)=>Object.assign(store,o),remove:async(k:string)=>{delete store[k];}}},
    tabs:{get:async()=>({active:false,url:'https://gemini.google.com/app'}),create:async()=>({id:9}),remove:async()=>{},sendMessage:async(_id:number,args:any)=>({ok:true,snapshot:{...snapshot,...(args.visionProfile==='SEMANTIC_TABLE'?{visionProfile:'SEMANTIC_TABLE',listings:[{listingId:'MLB123456',price:123.45,stockAvailable:7}]}:{listings:[]})}})},
    scripting:{executeScript:async({func}:{func:Function})=>{if(func.name==='send'){webQueries++;return [{result:{sent:true}}];}return [{result:func.name==='prepare'?{ok:true}:'TABLE_LAYOUT_CHANGED'}];}}},
   captureAccepted:(r:any)=>r?.ok&&r.result?.ok!==false,enqueue:async()=>{},acknowledgeCapture:async()=>{},ensureAccount:async()=>{},recordDiagnostic:async()=>{},captureDiagnostic:()=>'',observeLayout:async()=>{},
  });
  vm.runInContext(cut('async function readCaptureWithVision(','function explicitListingTable(')+cut('async function automaticVisualDiagnosis(','async function learnCapturedRoute('),sandbox);
  const first=await vm.runInContext('captureTab(1)',sandbox);
  expect(first.ok).toBe(true);expect(first.visual.automaticResult).toContain('aprendido');expect(webQueries).toBe(1);
  expect((await call('capture.vision.lookup',{accountId,origin,pageKind:ctx.pageKind,layoutHash:ctx.layoutHash})).result).toMatchObject({rule:'SEMANTIC_TABLE'});
  expect(db.row('SELECT records_written,status FROM data_source_runs WHERE id=?',first.res.result.runId)).toMatchObject({status:'OK',records_written:1});
  expect((await vm.runInContext('captureTab(1)',sandbox)).ok).toBe(true);expect(webQueries).toBe(1);
  // Failed ingestion must not turn a fresh diagnostic into a learned rule.
  ctx.layoutHash='c'.repeat(64);delete store['mi.vision.auto.attempts'];accept=false;
  expect((await vm.runInContext('captureTab(1)',sandbox)).ok).toBe(false);
  expect((await call('capture.vision.lookup',{accountId,origin,pageKind:ctx.pageKind,layoutHash:ctx.layoutHash})).result).toMatchObject({rule:null});
 });
});

it('reconcilia recibos reais do SQLite somente quando todos os métodos e o contexto conferem',async()=>{
 seedImportAccount('reconcile-a');seedImportAccount('reconcile-b');
 const origin='https://vendedores.mercadolivre.com.br',url=origin+'/resumo',at='2026-11-27T12:00:00.000Z',captureKey='9'.repeat(64),filterSignature='period=last 7 days';
 const q={accountId:'reconcile-a',origin,url,captureKey,filterSignature,methods:['capture.ingest','voc.ingestBatch']};
 expect((await call('capture.receipt.status',q)).result).toMatchObject({ok:true,complete:false,statuses:[{confirmed:false},{confirmed:false}]});
 const payload={marketplace:'mercado_livre',accountId:q.accountId,pageKind:'seller_dashboard',url,captureKey,filterSignature,sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],accountMetrics:{orders:12,gmv:200}};
 expect((await call('capture.ingest',payload)).result).toMatchObject({ok:true});
 expect((await call('capture.receipt.status',q)).result).toMatchObject({complete:false,statuses:[{confirmed:true},{confirmed:false}]});
 expect((await call('capture.receipt.status',{...q,filterSignature:'period=last 30 days'})).ok).toBe(false);
 expect((await call('capture.receipt.status',{...q,url:origin+'/pedidos'})).ok).toBe(false);
 expect((await call('capture.receipt.status',{...q,accountId:'reconcile-b'})).result).toMatchObject({complete:false});
 expect((await call('capture.receipt.status',q,false)).ok).toBe(false);
 expect((await call('voc.ingestBatch',{accountId:q.accountId,sourceUrl:url,captureKey,filterSignature,items:[{kind:'QUESTION',text:'Disponível?'}]})).ok).toBe(true);
 expect((await call('capture.receipt.status',q)).result).toMatchObject({ok:true,complete:true,statuses:[{confirmed:true},{confirmed:true}]});
 db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
 expect((await call('capture.receipt.status',q)).result).toMatchObject({complete:true});
 expect(db.row<{total:number}>('SELECT COUNT(*) total FROM account_snapshots WHERE account_id=?',q.accountId)?.total).toBe(1);
 expect(db.row<{total:number}>('SELECT COUNT(*) total FROM customer_voice_items WHERE account_id=?',q.accountId)?.total).toBe(1);
});

describe('Dashboard preferences — isolated authenticated persistence',()=>{
  it('persists across service reconstruction, rejects impersonation and generic settings writes',async()=>{
    const prefs={theme:'dark',order:['alerts','history'],hidden:['forecast'],compact:['history']};
    expect((await call('ui.preferences.get',{})).result).toBeNull();
    expect((await call('ui.preferences.set',prefs,false)).ok).toBe(false);
    expect((await call('ui.preferences.set',{...prefs,userId:'other'})).ok).toBe(false);
    expect((await call('ui.preferences.set',{...prefs,order:['history','history']})).ok).toBe(false);
    expect((await call('ui.preferences.set',prefs)).ok).toBe(true);
    service=build();
    expect((await call('ui.preferences.get',{})).result).toEqual(prefs);
    const saved=db.row<{key:string}>("SELECT key FROM settings WHERE key GLOB 'lord_ui:*'");
    expect(saved?.key).toBeTruthy();
    expect((await call('settings.set',{key:saved!.key,value:{}})).ok).toBe(false);
    expect(Object.keys((await call('settings.get')).result as object)).not.toContain(saved!.key);
    expect((await call('ui.preferences.get',{userId:'other'})).ok).toBe(false);
    expect((await call('user.upsert',{email:'viewer@local.test',displayName:'Viewer',role:'visualizador',password:'senha-viewer-123'})).ok).toBe(true);
    const second=await call('auth.login',{email:'viewer@local.test',password:'senha-viewer-123'},false);
    const secondToken=(second.result as {token:string}).token;
    const secondCall=(method:string,payload:unknown)=>service.handle({id:'second',protocolVersion:1,method,payload,token:secondToken});
    expect((await secondCall('ui.preferences.get',{})).result).toBeNull();
    const different={...prefs,theme:'light',favorites:['agents']};
    expect((await secondCall('ui.preferences.set',different)).ok).toBe(true);
    expect((await secondCall('ui.preferences.get',{})).result).toEqual(different);
    expect((await call('ui.preferences.get',{})).result).toEqual(prefs);
    const session=await secondCall('auth.session',{token:secondToken,includePermissions:true});
    expect(session.result).toMatchObject({ok:true,role:'visualizador',allowedMethods:expect.arrayContaining(['agent.runs','task.list'])});
    expect((session.result as {allowedMethods:string[]}).allowedMethods).not.toContain('analysis.run');
    expect((await secondCall('task.list',{summaryOnly:true})).result).toEqual([]);
  });
});


describe('UI read-only history and rollback preview',()=>{
  it('scopes competitor history to the selected account and validates active account',async()=>{
    seedImportAccount('cmp-a');seedImportAccount('cmp-b');
    const payload={accountId:'cmp-a',marketplace:'mercado_livre',name:'Marca testada',groupKind:'BRAND'};
    expect((await call('competitor.upsert',{...payload,accountId:'absent'})).ok).toBe(false);
    expect((await call('competitor.upsert',{...payload,name:' '})).ok).toBe(false);
    const result=await call('competitor.upsert',payload);
    expect(result.ok).toBe(true);
    const id=(result.result as {id:string}).id;
    expect((await call('competitor.list',{accountId:'cmp-a'})).result).toEqual([expect.objectContaining({id})]);
    expect((await call('competitor.timeline',{competitorId:id,accountId:'cmp-b'})).ok).toBe(false);
    expect((await call('competitor.timeline',{competitorId:id,accountId:'cmp-a'})).result).toEqual([]);
  });
  it('returns only changes for the selected account, never modifies a task',async()=>{
    const at='2026-11-25T12:00:00.000Z';
    seedImportAccount('rb-a');seedImportAccount('rb-b');
    db.db.prepare("INSERT INTO tasks(id,name,kind,status,mode,typing_json,created_by,created_at,updated_at) VALUES('rb-task','Task','edit_title','COMPLETED','DRAFT','{}','ci',?,?)").run(at,at);
    const item=db.db.prepare("INSERT INTO task_items(id,task_id,listing_id,marketplace,account_id,status) VALUES(?,'rb-task','same-listing','mercado_livre',?,'COMPLETED')");
    item.run('item-a','rb-a');item.run('item-b','rb-b');
    const change=db.db.prepare("INSERT INTO change_sets(id,account_id,listing_id,field,before_text,after_text,applied_at,task_id) VALUES(?,?,'same-listing','title',?, 'after',?,'rb-task')");
    change.run('change-a','rb-a','A',at);change.run('change-b','rb-b','B',at);
    const result=await call('task.rollbackPlan',{taskId:'rb-task',accountId:'rb-a'});
    expect(result.ok).toBe(true);
    expect(result.result).toMatchObject({execution:'PLAN_ONLY',requiresManualApproval:true,items:[{id:'item-a',change_set_id:'change-a',before_text:'A'}]});
    expect((await call('task.rollbackPlan',{taskId:'rb-task',accountId:'rb-a',itemId:'item-b'})).ok).toBe(false);
    expect(db.row<{n:number}>("SELECT COUNT(*) n FROM change_sets WHERE rolled_back_at IS NOT NULL")?.n).toBe(0);
  });
});


describe('Named workspace layouts',()=>{
  it('persists multiple named layouts and rejects duplicates and invalid fields',async()=>{
    const a={name:'Financeiro',order:['financial'],hidden:['history'],compact:[],theme:'dark',accent:'teal',accountId:null,filters:{marketplace:'',days:30,listingId:'',skuId:'',comparisonDays:30}};
    const b={name:'Marketing',order:['history'],hidden:[],compact:['history'],theme:'light',accent:'blue'};
    const prefs={theme:'dark',accent:'teal',order:['history'],hidden:[],compact:[],layouts:[a,b]};
    expect((await call('ui.preferences.set',prefs)).ok).toBe(true);
    service=build();
    expect((await call('ui.preferences.get',{})).result).toEqual(prefs);
    expect((await call('ui.preferences.set',{...prefs,layouts:[{...a,accent:'invalid'}]})).ok).toBe(false);
    expect((await call('ui.preferences.set',{...prefs,layouts:[{...a,filters:{...a.filters,comparisonDays:8}}]})).ok).toBe(false);
    expect((await call('ui.preferences.set',{...prefs,layouts:[a,{...b,name:'financeiro'}]})).ok).toBe(false);
    expect((await call('ui.preferences.set',{...prefs,layouts:[{...a,order:['unknown']}]})).ok).toBe(false);
    expect((await call('ui.preferences.get',{})).result).toEqual(prefs);
  });
});


describe('Opportunity triage',()=>{
  it('records deferral without inventing a measured outcome',async()=>{
    seedImportAccount('opp-defer');
    const at=new Date().toISOString();
    db.db.prepare('INSERT INTO agent_runs(id,agent_key,account_id,started_at,status) VALUES(?,?,?,?,?)').run('opp-run','seo_demand','opp-defer',at,'OK');
    db.db.prepare('INSERT INTO agent_recommendations(id,agent_run_id,account_id,diagnosis,evidence_json,confidence,status,created_at) VALUES(?,?,?,?,?,?,?,?)').run('opp-id','opp-run','opp-defer','Review','[]',.8,'PROPOSTA',at);
    const classification={priority:'HIGH',urgency:'MEDIUM',complexity:null,risk:'LOW',effort:null,category:'SEO'};
    expect((await call('agent.opportunity.classify',{recommendationId:'opp-id',accountId:'other',classification})).ok).toBe(false);
    expect((await call('agent.opportunity.classify',{recommendationId:'opp-id',accountId:'opp-defer',classification:{...classification,risk:'INVALID'}})).ok).toBe(false);
    const classified=await call('agent.opportunity.classify',{recommendationId:'opp-id',accountId:'opp-defer',classification});
    expect(classified.ok,JSON.stringify(classified.error)).toBe(true);
    service=build();
    const recommendations=(await call('agent.recommendations',{accountId:'opp-defer'})).result as {classification_json:string}[];
    expect(recommendations).toHaveLength(1);
    expect(JSON.parse(recommendations[0]!.classification_json)).toEqual(classification);
    expect((await call('user.upsert',{email:'opportunity-viewer@local.test',displayName:'Viewer',role:'visualizador',password:'senha-viewer-123'})).ok).toBe(true);
    const otherLogin=await call('auth.login',{email:'opportunity-viewer@local.test',password:'senha-viewer-123'},false);
    const otherToken=(otherLogin.result as {token:string}).token;
    const other=(method:string,payload:unknown)=>service.handle({id:'opp-other',protocolVersion:1,method,payload,token:otherToken});
    expect((await other('agent.recommendations',{accountId:'opp-defer'})).result).toEqual([expect.objectContaining({id:'opp-id',classification_json:null})]);
    expect((await other('agent.opportunity.classify',{recommendationId:'opp-id',accountId:'opp-defer',classification})).error?.code).toBe('FORBIDDEN');
    const result=await call('agent.feedback',{recommendationId:'opp-id',decision:'ADIADO',reason:'Revisão na próxima janela'});
    expect(result.ok).toBe(true);
    expect(result.result).toMatchObject({decision:'ADIADO',verificationStatus:'NOT_PROVIDED'});
    expect((await call('agent.recommendations',{accountId:'opp-defer',status:'ADIADO'})).result).toEqual([expect.objectContaining({id:'opp-id'})]);
    expect(db.row<{outcome_json:string|null}>("SELECT outcome_json FROM human_feedback WHERE recommendation_id='opp-id'")?.outcome_json).toBeNull();
  });
});

describe('Personal browser supervision',()=>{
  it('returns authenticated actor events only and validates bounded requests',async()=>{
    const jobId='123e4567-e89b-42d3-a456-426614174000';
    expect((await call('browser.agent.event',{jobId,event:'START'})).ok).toBe(true);
    expect((await call('browser.agent.event',{jobId,event:'CAPTURE',count:0})).ok).toBe(true);
    expect((await call('browser.agent.status',{limit:0})).ok).toBe(false);
    expect((await call('browser.agent.status',{limit:10})).result).toEqual([expect.objectContaining({jobId,action:'BROWSER_AGENT_CAPTURE',count:0}),expect.objectContaining({jobId,action:'BROWSER_AGENT_START'})]);
    expect((await call('user.upsert',{email:'browser-viewer@local.test',displayName:'Viewer',role:'visualizador',password:'senha-viewer-123'})).ok).toBe(true);
    const login=await call('auth.login',{email:'browser-viewer@local.test',password:'senha-viewer-123'},false);
    const other=(login.result as {token:string}).token;
    expect((await service.handle({id:'other-browser',protocolVersion:1,method:'browser.agent.status',payload:{},token:other})).result).toEqual([]);
  });
});
describe('Exhaustive registered IPC authorization boundary',()=>{
  it('denies every nonpublic handler without a session before executing it',async()=>{
    const registered=[...(service as unknown as {handlers:Map<string,unknown>}).handlers.keys()];
    const publicMethods=new Set(['ping','auth.bootstrap','auth.login','auth.session']);
    expect(registered.length).toBeGreaterThanOrEqual(409);
    for(const method of registered.filter(m=>!publicMethods.has(m))){
      const result=await call(method,{},false);
      expect(result.error?.code,method).toBe('UNAUTHORIZED');
    }
  });
});

describe('Registered IPC role boundary — every forbidden method',()=>{
  it('rejects disallowed methods for both existing roles, before dispatch',async()=>{
    const handlers=(service as unknown as {handlers:Map<string,unknown>}).handlers;
    const registered=[...handlers.keys()];
    const exempt=new Set(['ping','auth.bootstrap','auth.login','auth.session','auth.logout']);
    for(const role of ['operador','visualizador'] as const){
      const email=role+'-audit@local.test',password='senha-audit-role-123';
      expect((await call('user.upsert',{email,displayName:role,role,password})).ok).toBe(true);
      const login=await call('auth.login',{email,password},false);
      expect(login.ok).toBe(true);
      const roleToken=(login.result as {token:string}).token;
      const send=(method:string,payload:unknown={})=>service.handle({id:'role-audit',protocolVersion:1,method,payload,token:roleToken});
      const session=await send('auth.session',{token:roleToken,includePermissions:true});
      const allowed=new Set((session.result as {allowedMethods:string[]}).allowedMethods);
      const forbidden=registered.filter(m=>!exempt.has(m)&&!allowed.has(m));
      expect(forbidden.length).toBeGreaterThan(0);
      for(const method of forbidden){
        const original=handlers.get(method);
        const unreachable=vi.fn(()=>({ok:true}));
        handlers.set(method,unreachable);
        try{
          expect((await send(method)).error?.code,method+' / '+role).toBe('FORBIDDEN');
          expect(unreachable,method).not.toHaveBeenCalled();
        }finally{handlers.set(method,original);}
      }
    }
  });
});


describe('4.2.2 durable autonomous evidence',()=>{
 it('matches SPA identity and persists scoped learning across actual SQLite reopen without counting a receipt twice',async()=>{
  seedImportAccount('durable-a');seedImportAccount('durable-b');
  const origin='https://vendedores.mercadolivre.com.br',url=origin+'/resumo',at=new Date().toISOString();
  const q={accountId:'durable-a',origin,url,captureKey:'a'.repeat(64),capturePageIdentity:'b'.repeat(64),filterSignature:'period=7d',methods:['capture.ingest','voc.ingestBatch']};
  const experience={...q,goal:'SALES',hash:'c'.repeat(64)};
  const payload={marketplace:'mercado_livre',accountId:q.accountId,pageKind:'seller_dashboard',url,captureKey:q.captureKey,capturePageIdentity:q.capturePageIdentity,filterSignature:q.filterSignature,sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',listings:[],accountMetrics:{orders:12,gmv:200}};
  expect((await call('navigation.experience.record',experience)).ok).toBe(false);
  expect((await call('capture.ingest',payload)).result).toMatchObject({ok:true});
  expect((await call('capture.receipt.status',q)).result).toMatchObject({complete:false,statuses:[{confirmed:true},{confirmed:false}]});
  expect((await call('capture.receipt.status',{...q,capturePageIdentity:undefined})).ok).toBe(false);
  expect((await call('capture.receipt.status',{...q,capturePageIdentity:'d'.repeat(64)})).ok).toBe(false);
  expect((await call('navigation.experience.record',experience)).ok).toBe(false);
  expect((await call('voc.ingestBatch',{accountId:q.accountId,sourceUrl:url,captureKey:q.captureKey,capturePageIdentity:q.capturePageIdentity,filterSignature:q.filterSignature,items:[{kind:'QUESTION',text:'Disponível?'}]})).ok).toBe(true);
  expect((await call('navigation.experience.record',experience,false)).ok).toBe(false);
  expect((await call('navigation.experience.record',{...experience,filterSignature:'period=30d'})).ok).toBe(false);
  expect((await call('navigation.experience.record',{...experience,accountId:'durable-b'})).ok).toBe(false);
  expect((await call('navigation.experience.record',experience)).result).toMatchObject({ok:true,duplicate:false});
  expect((await call('navigation.experience.record',experience)).result).toMatchObject({ok:true,duplicate:true});
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  expect((await call('capture.receipt.status',q)).result).toMatchObject({complete:true});
  expect((await call('capture.ingest',payload)).result).toMatchObject({ok:true});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM account_snapshots WHERE account_id=?',q.accountId)?.n).toBe(1);
  const scope={accountId:q.accountId,origin,goal:'SALES'};
  expect((await call('navigation.experience.get',scope)).result).toEqual([expect.objectContaining({hash:experience.hash,successes:1,filterSignature:q.filterSignature})]);
  expect((await call('navigation.experience.get',{...scope,goal:'ADS'})).result).toEqual([]);
  expect((await call('navigation.experience.get',{...scope,accountId:'durable-b'})).result).toEqual([]);
  expect((await call('navigation.experience.get',{...scope,ownerId:'another'})).ok).toBe(false);
  expect((await call('navigation.experience.get',scope,false)).ok).toBe(false);
  expect((await call('settings.set',{key:'lord_control:navigation_experience:test',value:[]})).ok).toBe(false);
  const pause=await call('control.emergency.get',{});
  expect((await call('control.emergency.set',{paused:true,expectedRevision:(pause.result as any).revision,confirmed:true})).ok).toBe(true);
  expect((await call('navigation.experience.record',experience)).ok).toBe(false);
 });
});

describe('Individual IPC business contract closure',()=>{
  async function ok(method:string,payload?:unknown){
    const r=await call(method,payload);
    expect(r.ok,method+': '+JSON.stringify(r.error)).toBe(true);
    if(r.result&&typeof r.result==='object'&&'ok' in r.result)expect(r.result.ok,method).not.toBe(false);
    return r.result;
  }
  it('persists catalog, financial, ranking and capture records and isolates accounts',async()=>{
    const accountId='audit-a',other='audit-b',listingId='audit-listing',at='2025-01-01T00:00:00.000Z';
    seedImportAccount(accountId);seedImportAccount(other);
    const product=await ok('catalog.product.upsert',{accountId,name:'Produto auditado'}) as {id:string};
    expect(await ok('catalog.product.list',{accountId})).toEqual([expect.objectContaining({id:product.id,name:'Produto auditado'})]);
    expect(await ok('catalog.product.list',{accountId:other})).toEqual([]);
    db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLBAUDIT','Fixture','ACTIVE',at,at);
    db.db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,evidence_json) VALUES(?,?,?,?,?,?,?,?)').run('audit-snap',listingId,accountId,at,at,'{"orders":3}','A_PRIMARY_UI','{}');
    expect(await ok('capture.snapshot',{accountId})).toEqual([expect.objectContaining({id:'audit-snap',metrics:{orders:3}})]);
    expect(await ok('capture.snapshot',{accountId:other})).toEqual([]);
    await ok('finance.realized.upsert',{accountId,listingId,periodStart:at,periodEnd:'2025-01-07T23:59:59.999Z',netRevenueCents:10000,productCostCents:3000,packagingCents:100,shippingCents:200,marketplaceFeesCents:300,taxesCents:400,adSpendCents:500,refundsCents:600,returnLogisticsCents:700,cancellationLossCents:800,otherCostsCents:900,sourceClass:'F_USER_INPUT',evidence:{reference:'Fixture de auditoria'}});
    expect(await ok('finance.realized.list',{accountId,listingId})).toEqual([expect.objectContaining({realizedProfitCents:2500})]);
    expect(await ok('finance.realized.list',{accountId:other})).toEqual([]);
    const kw=await ok('keyword.upsert',{term:'Capacete Azul',marketplace:'mercado_livre',intent:'commercial'}) as {id:string};
    expect(await ok('keyword.upsert',{term:'CAPACETE AZUL',marketplace:'mercado_livre',intent:'commercial'})).toMatchObject({id:kw.id});
    expect(await ok('keyword.list',{marketplace:'mercado_livre'})).toEqual([expect.objectContaining({id:kw.id,normalized:'capacete azul'})]);
    expect(await ok('keyword.list',{marketplace:'shopee'})).toEqual([]);
    await ok('rank.record',{listingId,keywordId:kw.id,position:12});
    expect(await ok('rank.history',{listingId})).toEqual([expect.objectContaining({position:12,keyword_id:kw.id})]);
    expect((await call('rank.record',{listingId,position:-1})).ok).toBe(false);
    expect(await ok('keyword.gap',{accountId})).toEqual([]);
    expect(await ok('market.categorySnapshot',{marketplace:'mercado_livre',category:'fixture'})).toEqual([]);
    expect(await ok('market.opportunities')).toEqual([]);
  });
  it('executes task lifecycle with real persistence and audit events',async()=>{
    const accountId='task-audit',at=new Date().toISOString();seedImportAccount(accountId);
    db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('audit-task-listing',accountId,'mercado_livre','MLBTASKAUDIT','Fixture','ACTIVE',at,at);
    const created=await ok('task.create',{name:'Auditoria individual',kind:'edit_title',mode:'DRAFT',typing:{mode:'set_value',charDelayMs:0,settleDelayMs:0,verifyAfterTyping:true},items:[{listingId:'MLBTASKAUDIT',marketplace:'mercado_livre',accountId,title:'Novo título'}]}) as {taskId:string};
    const taskId=created.taskId;
    await ok('task.runNow',{taskId});
    for(const [method,status] of [['task.pause','PAUSED'],['task.resume','RUNNING'],['task.cancel','CANCELLED']] as const){
      await ok(method,{taskId});
      expect(await ok('task.list',{accountId})).toEqual([expect.objectContaining({id:taskId,status})]);
    }
    expect((await call('task.resume',{taskId})).ok).toBe(false);
    const audit=await ok('audit.list',{limit:100}) as {action:string}[];
    expect(audit.map(x=>x.action)).toEqual(expect.arrayContaining(['TASK_PAUSE','TASK_RESUME','TASK_CANCEL']));
  });
  it('creates, disables and reads schedules and experiment results without external execution',async()=>{
    const accountId='sched-audit',other='sched-other';seedImportAccount(accountId);seedImportAccount(other);
    const analysis=await ok('analysis.schedule.create',{accountId,mode:'RAPIDA',days:7,cadence:'daily'}) as {id:string};
    expect(await ok('analysis.schedule.list',{accountId})).toEqual([expect.objectContaining({id:analysis.id,enabled:1})]);
    expect(await ok('analysis.schedule.list',{accountId:other})).toEqual([]);
    await ok('analysis.schedule.setEnabled',{id:analysis.id,enabled:false});
    expect(await ok('analysis.schedule.list',{accountId})).toEqual([expect.objectContaining({id:analysis.id,enabled:0})]);
    expect(await ok('analysis.schedule.runs',{scheduleId:analysis.id})).toEqual([]);
    const sync=await ok('sync.schedule.create',{scope:'ACCOUNT',accountId,cadence:'custom',intervalMinutes:45}) as {id:string};
    expect(await ok('sync.schedule.list')).toEqual([expect.objectContaining({id:sync.id,cadence_label:'custom',enabled:1})]);
    await ok('sync.schedule.setEnabled',{id:sync.id,enabled:false});
    expect(await ok('sync.schedule.list')).toEqual([expect.objectContaining({id:sync.id,enabled:0})]);
    expect(await ok('sync.schedule.runs',{scheduleId:sync.id})).toEqual([]);
    const exp=await ok('experiment.create',{accountId,title:'Fixture',design:'AB',variable:'title',primaryMetric:'orders',guardrailMetrics:['margin'],baselineRate:.1,mde:.02,plannedDays:14}) as {id:string};
    expect(await ok('experiment.list')).toEqual([expect.objectContaining({id:exp.id,status:'PLANEJADO'})]);
    expect(await ok('experiment.result',{experimentId:exp.id})).toEqual([]);
  });
  it('reads media and local operational reports without leaking other stores',async()=>{
    const accountId='read-audit',other='read-other';seedImportAccount(accountId);seedImportAccount(other);
    const media=await ok('media.add',{accountId,filename:'pixel.png',mimeType:'image/png',base64:'iVBORw0KGgo='}) as {id:string};
    expect(await ok('media.list',{accountId})).toEqual([expect.objectContaining({id:media.id,filename:'pixel.png'})]);
    expect(await ok('media.list',{accountId:other})).toEqual([]);
    expect(await ok('listing.change.list',{accountId})).toEqual([]);
    expect(await ok('campaign.change.list',{accountId})).toEqual([]);
    expect(await ok('audit.changes',{accountId})).toEqual([]);
    expect(await ok('voc.topics',{accountId})).toEqual([]);
    expect(await ok('autoupgrade.list')).toEqual([]);
    expect(await ok('control.scope.list',{accountId})).toEqual([]);
    expect(await ok('control.learning.get',{accountId})).toHaveProperty('policy');
    expect(await ok('agent.workspace.learning',{accountId})).toMatchObject({causal:false});
    expect(Array.isArray(await ok('agent.workspace.models'))).toBe(true);
    expect(await ok('control.audit.list',{method:'media.add'})).toEqual(expect.arrayContaining([expect.objectContaining({entity_id:'media.add',result:'COMPLETED'})]));
  });
});

describe('IPC closure — individually asserted local contracts',()=>{
  it('validates public status, session identity and actual session revocation',async()=>{
    expect((await call('ping',{},false)).result).toMatchObject({pong:true,version:'1.0.0-test'});
    expect((await call('auth.session',{token,includePermissions:true},false)).result).toMatchObject({ok:true,role:'super_admin',allowedMethods:expect.any(Array)});
    const userId=db.row<{id:string}>('SELECT id FROM users WHERE email=?','admin@local.test')!.id;
    expect((await call('control.user.get',{userId})).result).toMatchObject({role:'super_admin',effective:expect.any(Array)});
    expect((await call('auth.logout',{token})).result).toMatchObject({ok:true});
    expect((await call('auth.session',{token},false)).result).toMatchObject({ok:false});
    expect((await call('control.user.get',{userId})).error?.code).toBe('UNAUTHORIZED');
  });
  it('persists ordinary settings and reads a real backup',async()=>{
    expect((await call('settings.set',{key:'audit_fixture',value:{enabled:true}})).result).toMatchObject({ok:true});
    expect(db.row('SELECT value_json FROM settings WHERE key=?','audit_fixture')).toMatchObject({value_json:'{"enabled":true}'});
    expect((await call('settings.set',{key:'secret_token',value:'never'})).ok).toBe(false);
    expect((await call('backup.list')).result).toEqual([]);
    expect((await call('backup.create',{note:'Fixture de auditoria'})).result).toMatchObject({ok:true});
    expect((await call('backup.list')).result).toHaveLength(1);
  });
  it('lists and disables persisted report schedules and handles an empty sync queue',async()=>{
    const accountId='report-closure';seedImportAccount(accountId);
    const report=await call('report.schedule.create',{accountId,reportType:'EXECUTIVO',format:'json',cadence:'daily'});
    expect(report.ok).toBe(true);
    const id=(report.result as {id:string}).id;
    expect((await call('report.schedule.list',{accountId})).result).toEqual([expect.objectContaining({id,enabled:1})]);
    expect((await call('report.schedule.setEnabled',{id,enabled:false})).result).toMatchObject({ok:true});
    expect((await call('report.schedule.list',{accountId})).result).toEqual([expect.objectContaining({id,enabled:0})]);
    expect((await call('sync.claimScheduled')).result).toMatchObject({claimed:false});
  });
  it('returns the account-specific agent history and competitor products',async()=>{
    const accountId='ipc-closure-a',other='ipc-closure-b',at=new Date().toISOString();seedImportAccount(accountId);seedImportAccount(other);
    db.db.prepare('INSERT INTO agent_runs(id,agent_key,account_id,started_at,status) VALUES(?,?,?,?,?)').run('closure-run','seo_demand',accountId,at,'OK');
    expect((await call('agent.runs',{accountId})).result).toEqual([expect.objectContaining({id:'closure-run',recommendation_count:0})]);
    expect((await call('agent.runs',{accountId:other})).result).toEqual([]);
    const product=await call('competitor.ownProduct.upsert',{accountId,marketplace:'mercado_livre',title:'Fixture'});
    expect(product.ok).toBe(true);
    const id=(product.result as {id:string}).id;
    expect((await call('competitor.ownProduct.list',{accountId})).result).toEqual([expect.objectContaining({id})]);
    expect((await call('competitor.ownProduct.list',{accountId:other})).result).toEqual([]);
    expect((await call('competitor.relations',{accountId,ownProductId:id})).result).toEqual([]);
    expect((await call('adapter.diagnostics',{marketplace:'mercado_livre',observed:{}})).result).toMatchObject({ok:true,diagnostics:expect.anything()});
    expect((await call('adapter.diagnostics',{marketplace:'unknown-fixture'})).result).toMatchObject({ok:false});
  });
  it('keeps source rollback blocked by design',async()=>{
    expect((await call('autoupgrade.rollback',{proposalId:'123e4567-e89b-42d3-a456-426614174000'})).result).toMatchObject({ok:false,message:expect.stringContaining('reinstalação')});
    expect(db.row("SELECT result FROM audit_log WHERE action='AUTOUPGRADE_ROLLBACK'")).toMatchObject({result:'BLOCKED'});
  });
});

describe('4.2.2 — explicit IPC scenarios for remaining integration references',()=>{
  it('reviews, edits, switches and reanalyses competitor candidates in SQLite',async()=>{
    const accountId='audit-competitor',other='audit-competitor-other';seedImportAccount(accountId);seedImportAccount(other);
    const own=(await call('competitor.ownProduct.upsert',{accountId,marketplace:'mercado_livre',title:'Capacete teste',priceCents:10000})).result as {id:string};
    const search=await call('competitor.search',{ownProductId:own.id,marketplaces:['mercado_livre'],sourceClass:'A_PRIMARY_UI',discoveryMethod:'BUSCA_ASSISTIDA',candidates:[
      {marketplace:'mercado_livre',externalId:'MLB1234567',title:'Capacete teste A',priceCents:13000},
      {marketplace:'mercado_livre',externalId:'MLB1234568',title:'Capacete teste B',priceCents:14000}
    ]});expect(search.ok).toBe(true);
    const rel=db.rows<{id:string;candidate_id:string}>('SELECT id,candidate_id FROM competitor_relations WHERE own_product_id=? ORDER BY id',own.id);
    expect(rel).toHaveLength(2);const a=rel[0]!,b=rel[1]!;
    expect((await call('competitor.stats',{accountId})).result).toMatchObject({pending:2,approved:0,rejected:0});
    expect((await call('competitor.stats',{accountId:other})).result).toMatchObject({pending:0,approved:0,rejected:0});
    expect((await call('competitor.edit',{relationId:a.id,title:'Capacete corrigido',priceCents:12500})).result).toMatchObject({ok:true});
    expect(db.row('SELECT title,price_cents FROM competitor_candidates WHERE id=?',a.candidate_id)).toMatchObject({title:'Capacete corrigido',price_cents:12500});
    expect((await call('competitor.reject',{relationId:a.id,reason:'Amostra incompatível'})).result).toMatchObject({ok:true});
    expect(db.row('SELECT status,rejection_reason FROM competitor_relations WHERE id=?',a.id)).toMatchObject({status:'REJEITADO',rejection_reason:'Amostra incompatível'});
    expect((await call('competitor.reanalyze',{relationId:a.id})).result).toMatchObject({ok:true,similarityPct:expect.any(Number)});
    expect(db.row('SELECT status FROM competitor_relations WHERE id=?',a.id)).toMatchObject({status:'PENDENTE'});
    expect((await call('competitor.changeCandidate',{relationId:a.id,candidateId:b.candidate_id})).ok).toBe(false);
    expect((await call('competitor.changeCandidate',{relationId:a.id,candidateId:a.candidate_id})).result).toMatchObject({ok:true});
    db.db.prepare('DELETE FROM competitor_relations WHERE id=?').run(b.id);
    expect((await call('competitor.changeCandidate',{relationId:a.id,candidateId:b.candidate_id})).result).toMatchObject({ok:true});
    expect(db.row('SELECT candidate_id,status FROM competitor_relations WHERE id=?',a.id)).toMatchObject({candidate_id:b.candidate_id,status:'PENDENTE'});
  });
  it('configures monitoring and removes benchmark schedules through authenticated IPC',async()=>{
    const created=await call('ai.providers.add',poolInput('audit-credential-fixture-123456'));
    expect(created.ok).toBe(true);const id=(created.result as {id:string}).id;
    expect((await call('ai.providers.test',{id,vision:false})).result).toMatchObject({ok:true});
    expect((await call('ai.providers.monitor.set',{enabled:true,intervalMinutes:30,confirmed:true})).result).toMatchObject({enabled:true,intervalMinutes:30});
    expect((await call('ai.providers.overview',{})).result).toMatchObject({monitor:{enabled:true,intervalMinutes:30}});
    const schedule=await call('ai.providers.benchmark.schedule',{id,task:'arithmetic',intervalMinutes:30,confirmed:true});
    expect(schedule.ok,JSON.stringify(schedule.error)).toBe(true);const scheduleId=(schedule.result as {id:string}).id;
    expect(db.row('SELECT id FROM ai_benchmark_schedules WHERE id=?',scheduleId)).toMatchObject({id:scheduleId});
    expect((await call('ai.providers.benchmark.remove',{id:scheduleId,confirmed:true})).result).toMatchObject({ok:true});
    expect(db.row('SELECT id FROM ai_benchmark_schedules WHERE id=?',scheduleId)).toBeFalsy();
    expect((await call('ai.providers.benchmark.remove',{id:scheduleId,confirmed:true})).ok).toBe(false);
    expect((await call('ai.providers.monitor.set',{enabled:false,intervalMinutes:30,confirmed:true})).result).toMatchObject({enabled:false});
  });
  it('refreshes a mocked external model catalog and only selects a verified free model',async()=>{
    const created=await call('ai.providers.add',{...poolInput('audit-catalog-fixture-key-123456','audit-catalog'),provider:'openrouter',model:'vendor/old:free',inputPrice:0,outputPrice:0});
    expect(created.ok).toBe(true);const id=(created.result as {id:string}).id;
    const models={data:[
      {id:'vendor/free:free',architecture:{input_modalities:['text','image'],output_modalities:['text']},pricing:{prompt:'0',completion:'0',image:'0'}},
      {id:'vendor/paid:free',architecture:{input_modalities:['text','image'],output_modalities:['text']},pricing:{prompt:'0',completion:'0',image:'0.01'}}
    ]};
    const transport=vi.fn(async()=>Response.json(models));vi.stubGlobal('fetch',transport);
    try{
      expect((await call('ai.providers.catalog.refresh',{id,confirmed:true})).result).toMatchObject({status:'OK'});
      expect(transport).toHaveBeenCalledTimes(1);
      expect((await call('ai.providers.catalog.useFree',{id,model:'vendor/paid:free',confirmed:true})).ok).toBe(false);
      expect((await call('ai.providers.catalog.useFree',{id,model:'vendor/free:free',confirmed:true})).result).toMatchObject({ok:true});
      expect((await call('ai.providers.list',{})).result).toEqual(expect.arrayContaining([expect.objectContaining({id,model:'vendor/free:free'})]));
    }finally{vi.unstubAllGlobals();}
  });
  it('records workspace corrections only for a matching answered session and rejects an invalid upgrade proposal',async()=>{
    const accountId='audit-workspace',other='audit-workspace-other';seedImportAccount(accountId);seedImportAccount(other);
    expect((await call('gemini.setKey',{apiKey:'audit-gemini-fixture-key-123456'})).ok).toBe(true);
    expect((await call('gemini.testKey',{})).result).toMatchObject({ok:true});
    expect((await call('agent.debate',{accountId,topic:'Revisar dados',context:'Amostra isolada',confirmedExternal:true})).result).toMatchObject({ok:true,text:'ok'});
    const answer=await call('agent.workspace.ask',{accountId,topic:'Avaliar loja',confirmedExternal:true});
    expect(answer.result).toMatchObject({ok:true});const sessionId=(answer.result as {id:string}).id;
    const correction={sessionId,accountId,correction:'MISSING_EVIDENCE',confirmed:true};
    expect((await call('agent.workspace.feedback',{...correction,accountId:other})).ok).toBe(false);
    expect((await call('agent.workspace.feedback',correction)).result).toMatchObject({ok:true,verified:false});
    expect(db.row('SELECT correction FROM ai_workspace_feedback WHERE session_id=? AND account_id=?',sessionId,accountId)).toMatchObject({correction:'MISSING_EVIDENCE'});
    expect((await call('autoupgrade.propose',{module:'fixture',symptoms:'Falha de teste',currentCode:'const x=1;',confirmedExternal:true})).result).toMatchObject({ok:false});
    expect((await call('autoupgrade.list',{})).result).toEqual([]);
    const proposalId='11111111-1111-4111-8111-111111111111';
    const diff='diff --git a/safe.ts b/safe.ts\n--- a/safe.ts\n+++ b/safe.ts\n@@ -1 +1 @@\n-a\n+b\n';
    db.db.prepare("INSERT INTO auto_upgrade_proposals(id,created_at,module,diagnosis,diff_text,risk,tests_json,status) VALUES(?,?,?,?,?,?,?,'PROPOSTO')").run(proposalId,new Date().toISOString(),'fixture','fixture',diff,'LOW','[]');
    const inspected=await call('autoupgrade.inspect',{proposalId});expect(inspected.ok,JSON.stringify(inspected.error)).toBe(true);
    expect(inspected.result).toMatchObject({id:proposalId,diff,syntaxValid:true,status:'PROPOSTO'});
  });
  it('checks browser planning scope and guard blocking and verifies task evidence without claiming a remote click',async()=>{
    const accountId='audit-plan';seedImportAccount(accountId);
    db.db.prepare('UPDATE accounts SET verified_by_user=1 WHERE id=?').run(accountId);
    const ownerId=db.row<{id:string}>('SELECT id FROM users WHERE email=?','admin@local.test')!.id;
    const plan={jobId:'123e4567-e89b-42d3-a456-426614174000',ownerId,accountId,goal:'SALES',categories:['SALES','ADS'],controls:{menus:2,buttons:1,fields:0,filters:0},mode:'WEB_CHECK',confirmed:true};
    expect((await call('browser.agent.plan',{...plan,ownerId:'another'})).ok).toBe(false);
    expect((await call('browser.agent.plan',plan)).result).toMatchObject({ok:true});
    expect((await call('browser.agent.plan',{...plan,mode:'API'})).result).toMatchObject({ok:false,error:'NO_KEY'});
    const guard=await call('guard.evaluate',{action:'edit_title',marketplace:{id:'mercado_livre',enabled:true}});
    expect(guard.result).toMatchObject({allowed:false,blockedReasons:expect.any(Array)});
    const at=new Date().toISOString();
    db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('audit-verify-listing',accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
    db.db.prepare("INSERT INTO tasks(id,name,kind,status,mode,typing_json,created_by,created_at,updated_at) VALUES('audit-verify-task','Task','edit_title','COMPLETED','DRAFT','{}',?,?,?)").run(ownerId,at,at);
    db.db.prepare("INSERT INTO task_items(id,task_id,listing_id,marketplace,account_id,status) VALUES('audit-verify-item','audit-verify-task','audit-verify-listing','mercado_livre',?,'COMPLETED')").run(accountId);
    const evidence={taskId:'audit-verify-task',itemId:'audit-verify-item',listingId:'audit-verify-listing',field:'title',expected:'Novo',observed:'Novo'};
    expect((await call('task.verifySaved',evidence)).result).toMatchObject({status:'NOT_VERIFIABLE',remoteSaveConfirmed:false});
    expect((await call('task.verifySaved',{...evidence,sourceUrl:'https://example.com'})).ok).toBe(false);
    expect((await call('task.verifySaved',{...evidence,sourceUrl:'https://produto.mercadolivre.com.br/MLB-1234567',observed:'Antigo'})).result).toMatchObject({status:'MISMATCH',verified:false});
    expect((await call('task.verifySaved',{...evidence,sourceUrl:'https://produto.mercadolivre.com.br/MLB-1234567'})).result).toMatchObject({status:'VERIFIED',verified:true});
    expect(db.row<{n:number}>('SELECT COUNT(*) n FROM change_verifications WHERE task_id=?',evidence.taskId)?.n).toBe(3);
    const origin='https://vendedores.mercadolivre.com.br';
    const ctx={accountId,origin,layoutHash:'a'.repeat(64),pageKind:'seller_listings'};
    const policy=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true});expect(policy.ok).toBe(true);
    const revision=(policy.result as {revision:string}).revision;
    expect((await call('capture.vision.local',{...ctx,expectedRevision:'11111111-1111-4111-8111-111111111111',screenshotPng:'not-a-png'})).ok).toBe(false);
    expect((await call('capture.vision.local',{...ctx,expectedRevision:revision,screenshotPng:'not-a-png'},false)).error?.code).toBe('UNAUTHORIZED');
  });
  it('stores Google Ads volume provenance through the configured SEO IPC without actual paid traffic',async()=>{
    const accountId='audit-seo-volume';seedImportAccount(accountId);
    vi.stubEnv('MI_DATAFORSEO_LOGIN','fixture-user');vi.stubEnv('MI_DATAFORSEO_PASSWORD','fixture-secret');
    const transport=vi.fn(async()=>Response.json({status_code:20000,cost:0.02,tasks:[{status_code:20000,result:[{keyword:'capacete',search_volume:0,competition:'LOW',competition_index:0}]}]}));
    vi.stubGlobal('fetch',transport);
    try{
      expect((await call('seo.external.volume',{accountId,terms:['capacete'],confirmed:false})).ok).toBe(false);
      expect(transport).not.toHaveBeenCalled();
      const volume=await call('seo.external.volume',{accountId,terms:['capacete'],confirmed:true});
      expect(volume.ok,JSON.stringify(volume.error)).toBe(true);
      expect(volume.result).toMatchObject({scope:'GOOGLE_ADS_BR_PT',status:'OK',items:[{term:'capacete',volume:0}]});
      expect(db.row('SELECT status,mode FROM seo_external_runs WHERE account_id=?',accountId)).toMatchObject({status:'OK',mode:'googleVolume'});
    }finally{vi.unstubAllGlobals();vi.unstubAllEnvs();}
  });
});

describe('4.2.2 final positive IPC evidence',()=>{
  it('runs an authorized benchmark and persists its validated quality',async()=>{
    service=build('42');
    const created=await call('ai.providers.add',poolInput('audit-benchmark-fixture-123456'));
    expect(created.ok).toBe(true);const id=(created.result as {id:string}).id;
    const benchmark=await call('ai.providers.benchmark',{id,task:'arithmetic',repeats:1,confirmed:true});
    expect(benchmark.ok,JSON.stringify(benchmark.error)).toBe(true);
    expect(benchmark.result).toMatchObject({requested:1,completed:1,rows:[{ok:true,quality:'VALID'}]});
    expect(db.row("SELECT quality FROM ai_provider_attempts WHERE credential_id=? AND task='benchmark.arithmetic'",id)).toMatchObject({quality:'VALID'});
  });
  it('registers a local diff without a provider or execution and refuses direct application',async()=>{
    const diff='diff --git a/safe.ts b/safe.ts\n--- a/safe.ts\n+++ b/safe.ts\n@@ -1 +1 @@\n-a\n+b\n';
    const input={module:'fixture',symptoms:'Falha reproduzida em fixture',localDiff:diff,confirmedLocal:true};
    expect((await call('autoupgrade.propose',input,false)).ok).toBe(false);
    expect((await call('autoupgrade.propose',{...input,confirmedLocal:false})).ok).toBe(false);
    expect((await call('autoupgrade.propose',{...input,localDiff:'invalid'})).result).toMatchObject({ok:false});
    const result=await call('autoupgrade.propose',input);expect(result.ok,JSON.stringify(result.error)).toBe(true);
    const proposalId=(result.result as {proposalId:string}).proposalId;
    expect((await call('autoupgrade.inspect',{proposalId})).result).toMatchObject({diff,status:'PROPOSTO',tests:[{passed:false,output:'não executado'}]});
    expect((await call('autoupgrade.apply',{proposalId,approved:true})).result).toMatchObject({applied:false});
    expect(db.row('SELECT status FROM auto_upgrade_proposals WHERE id=?',proposalId)).toMatchObject({status:'PROPOSTO'});
  });
  it('creates a valid proposed patch without applying or pretending to roll back code',async()=>{
    const diff='diff --git a/safe.ts b/safe.ts\n--- a/safe.ts\n+++ b/safe.ts\n@@ -1 +1 @@\n-a\n+b\n';
    service=build(diff);
    expect((await call('gemini.setKey',{apiKey:'audit-patch-fixture-key-123456'})).ok).toBe(true);
    const result=await call('autoupgrade.propose',{module:'fixture',symptoms:'Falha de teste',currentCode:'a',confirmedExternal:true});
    expect(result.ok,JSON.stringify(result.error)).toBe(true);
    expect(result.result).toMatchObject({ok:true,proposalId:expect.any(String)});
    const proposalId=(result.result as {proposalId:string}).proposalId;
    const inspection=await call('autoupgrade.inspect',{proposalId});
    expect(inspection.result).toMatchObject({status:'PROPOSTO',syntaxValid:true,tests:[{passed:false,output:'não executado'}]});
    const storedDiff=(inspection.result as {diff:string}).diff;
    // Ignore only terminal line endings, not any hunk content or internal whitespace.
    expect(storedDiff.replace(/\r?\n$/,'')).toBe(diff.replace(/\r?\n$/,''));
    expect(db.row('SELECT diff_text FROM auto_upgrade_proposals WHERE id=?',proposalId)).toMatchObject({diff_text:storedDiff});
    expect((await call('autoupgrade.rollback',{proposalId})).result).toMatchObject({ok:false,message:expect.stringContaining('Nenhum arquivo foi alterado')});
    expect(db.row('SELECT status FROM auto_upgrade_proposals WHERE id=?',proposalId)).toMatchObject({status:'PROPOSTO'});
    expect(db.row("SELECT result FROM audit_log WHERE action='AUTOUPGRADE_ROLLBACK' AND entity_id=?",proposalId)).toMatchObject({result:'BLOCKED'});
    verifiedPolicyBlocks.add('autoupgrade.rollback');
  });
  it('creates one local rollback draft via audit IPC and requires subsequent verified publication',async()=>{
    const accountId='audit-rollback-positive',listingId='audit-rollback-listing',at=new Date().toISOString();seedImportAccount(accountId);
    db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Novo','ACTIVE',at,at);
    db.db.prepare("INSERT INTO tasks(id,name,kind,status,mode,typing_json,created_by,created_at,updated_at) VALUES('audit-rollback-task','Task','edit_title','COMPLETED','DRAFT','{}','ci',?,?)").run(at,at);
    db.db.prepare("INSERT INTO change_sets(id,account_id,listing_id,field,before_text,after_text,applied_at,task_id,verified_after_save) VALUES('audit-rollback-change',?,?,'title','Original','Novo',?,'audit-rollback-task',1)").run(accountId,listingId,at);
    const payload={changeSetId:'audit-rollback-change',accountId,confirmed:true};
    const result=await call('audit.rollback',payload);expect(result.ok,JSON.stringify(result.error)).toBe(true);
    expect(result.result).toMatchObject({ok:true,execution:'DRAFT_ONLY',changeSetId:payload.changeSetId});
    const taskId=(result.result as {taskId:string}).taskId;
    expect(db.row('SELECT title,status FROM task_items WHERE task_id=?',taskId)).toMatchObject({title:'Original',status:'PENDING'});
    expect(db.row('SELECT rolled_back_at FROM change_sets WHERE id=?',payload.changeSetId)).toMatchObject({rolled_back_at:null});
    expect((await call('audit.rollback',payload)).ok).toBe(false);
  });
});

describe('Lord Director 4.2.3 — scoped policy and transactional local plans',()=>{
 const accountId='director-fixture',other='director-other',listingIds=['director-list-a','director-list-b'];
 const policy={enabled:true,objectives:[{goal:'PROFIT',weight:80}],maxSpecialists:2};
 function fixture(){
  seedImportAccount(accountId);seedImportAccount(other);
  const at=new Date().toISOString();
  for(const [n,id] of listingIds.entries())db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id,accountId,'mercado_livre','MLB123456'+n,'Fixture','ACTIVE',at,at);
 }
 async function configure(){
  const response=await call('director.policy.set',{accountId,expectedRevision:null,policy,confirmed:true});
  expect(response.ok,JSON.stringify(response.error)).toBe(true);
  return (response.result as {revision:string}).revision;
 }
 async function create(revision:string){
  const input={accountId,expectedRevision:revision,requestId:'123e4567-e89b-42d3-a456-426614174000',listingIds,days:30,confirmed:true};
  const response=await call('director.plan.create',input);expect(response.ok,JSON.stringify(response.error)).toBe(true);
  return {input,plan:response.result as {id:string;steps:{id:string;dependsOn:string|null}[]}};
 }
 it('persists a personal policy and rejects stale revisions and cross-account plans',async()=>{
  fixture();expect((await call('director.policy.get',{accountId})).result).toMatchObject({revision:null,policy:{enabled:false}});
  const revision=await configure();
  expect((await call('director.policy.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(false);
  expect((await call('director.policy.get',{accountId:other})).result).toMatchObject({revision:null});
  expect((await call('settings.get',{})).result).not.toHaveProperty('director_policies');
  const {input,plan}=await create(revision);
  expect((await call('director.plan.create',input)).result).toMatchObject({id:plan.id});
  expect((await call('director.plan.create',{...input,days:31})).ok).toBe(false);
  expect((await call('director.plan.get',{accountId:other,planId:plan.id})).ok).toBe(false);
  expect((await call('director.plan.list',{accountId})).result).toEqual([expect.objectContaining({id:plan.id})]);
  expect((await call('user.upsert',{email:'director-other@local.test',displayName:'Director other',role:'super_admin',password:'senha-director-other-123'})).ok).toBe(true);
  const login=await call('auth.login',{email:'director-other@local.test',password:'senha-director-other-123'},false);
  const otherToken=(login.result as {token:string}).token;
  const remote=(method:string,payload:unknown)=>service.handle({id:'director-other',protocolVersion:1,method,payload,token:otherToken});
  expect((await remote('director.policy.get',{accountId})).result).toMatchObject({revision:null,policy:{enabled:false}});
  expect((await remote('director.plan.list',{accountId})).result).toEqual([]);
  expect((await remote('director.plan.get',{accountId,planId:plan.id})).ok).toBe(false);
 });
 it('commits real local analysis and receipt together, enforces dependencies, resumes after reopen and deduplicates',async()=>{
  fixture();const revision=await configure();const {plan}=await create(revision);
  const step=(stepId:string)=>call('director.plan.step',{accountId,planId:plan.id,stepId,confirmed:true});
  expect((await step(plan.steps[1]!.id)).ok).toBe(false);
  const first=await step(plan.steps[0]!.id);expect(first.ok,JSON.stringify(first.error)).toBe(true);
  expect(first.result).toMatchObject({replayed:false,plan:{status:'PENDING',steps:[{status:'COMPLETED',result:{listingCount:1,analyses:[{contextEvidence:{windowVerified:false},directorPriority:{tier:'COLLECT_EVIDENCE',projectedGainCents:null},directorRouting:{requiresEvidence:true,externalCallsMade:0,verifiedRouteCount:0}}]}},{status:'PENDING'}]}});
  const count=()=>db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n;
  const before=count();expect(before).toBe(2);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  expect((await step(plan.steps[0]!.id)).result).toMatchObject({replayed:true});expect(count()).toBe(before);
  const last=await step(plan.steps[1]!.id);expect(last.ok,JSON.stringify(last.error)).toBe(true);
  expect(last.result).toMatchObject({plan:{status:'COMPLETED'}});
  expect(count()).toBe(4);
  expect(db.row('SELECT actor_user_id,account_id FROM audit_log WHERE action=? AND entity_id=?','DIRECTOR_STEP_COMPLETED',plan.steps[1]!.id)).toMatchObject({actor_user_id:expect.any(String),account_id:accountId});
 });
 it('isolates null, missing, malformed and cross-listing historical receipts without replaying work',async()=>{
  fixture();const revision=await configure();const {plan}=await create(revision);
  const step=(stepId:string)=>call('director.plan.step',{accountId,planId:plan.id,stepId,confirmed:true});
  const detail=()=>call('director.plan.get',{accountId,planId:plan.id});
  expect((await detail()).result).toMatchObject({steps:[{receiptStatus:'PENDING'},{receiptStatus:'PENDING'}]});
  expect((await step(plan.steps[0]!.id)).ok).toBe(true);
  expect((await step(plan.steps[1]!.id)).ok).toBe(true);
  const get=db.db.prepare('SELECT result_json FROM director_plan_steps WHERE id=?');
  const original=db.row<{result_json:string}>('SELECT result_json FROM director_plan_steps WHERE id=?',plan.steps[0]!.id)!.result_json;
  const validOther=db.row<{result_json:string}>('SELECT result_json FROM director_plan_steps WHERE id=?',plan.steps[1]!.id)!.result_json;
  const set=db.db.prepare('UPDATE director_plan_steps SET result_json=? WHERE id=?');
  const count=()=>db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n;
  const before=count();
  for(const [raw,state] of [[null,'MISSING'],['null','INVALID'],['{','INVALID'],[validOther,'INVALID']] as const){
   set.run(raw,plan.steps[0]!.id);
   const result=await detail();expect(result.ok,JSON.stringify(result.error)).toBe(true);
   expect(result.result).toMatchObject({steps:[{receiptStatus:state},{receiptStatus:'AVAILABLE'}],priorities:[{listingId:listingIds[1]}]});
   expect((await step(plan.steps[0]!.id)).result).toMatchObject({replayed:true,plan:{steps:[{receiptStatus:state},{receiptStatus:'AVAILABLE'}]}});
   expect(count()).toBe(before);
   expect(get.get(plan.steps[0]!.id)).toMatchObject({result_json:raw});
  }
  set.run(original,plan.steps[0]!.id);
  expect((await detail()).result).toMatchObject({steps:[{receiptStatus:'AVAILABLE'},{receiptStatus:'AVAILABLE'}]});
 });
 it('rejects a newly produced receipt for a different account or listing transactionally',async()=>{
  fixture();const revision=await configure();const {plan}=await create(revision);
  const owner=db.row<{user_id:string}>('SELECT user_id FROM director_plans WHERE id=?',plan.id)!.user_id;
  const role=db.row<{role:string}>('SELECT role FROM users WHERE id=?',owner)!.role;
  const {executeDirectorStep}=await import('../src/ai/director-plans');
  for(const analysis of [{accountId:other,listingId:listingIds[0]},{accountId,listingId:listingIds[1]}]){
   expect(()=>executeDirectorStep(db,{userId:owner,role},{accountId,planId:plan.id,stepId:plan.steps[0]!.id,confirmed:true},()=>({ok:true,listingCount:1,analyses:[analysis]}))).toThrow('fora do escopo');
   expect(db.row('SELECT status,result_json FROM director_plan_steps WHERE id=?',plan.steps[0]!.id)).toMatchObject({status:'PENDING',result_json:null});
  }
 });
 it('blocks emergency, policy changes and cancelled plans without creating agent runs',async()=>{
  fixture();const revision=await configure();const {plan}=await create(revision);
  const payload={accountId,planId:plan.id,stepId:plan.steps[0]!.id,confirmed:true};
  const stop=await call('control.emergency.set',{paused:true,expectedRevision:null,confirmed:true});expect(stop.ok).toBe(true);
  expect((await call('director.plan.step',payload)).error?.code).toBe('BLOCKED_BY_GUARD');
  expect((await call('control.emergency.set',{paused:false,expectedRevision:(stop.result as {revision:string}).revision,confirmed:true})).ok).toBe(true);
  expect((await call('director.policy.set',{accountId,expectedRevision:revision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
  expect((await call('director.plan.step',payload)).ok).toBe(false);
  expect((await call('director.plan.cancel',{accountId,planId:plan.id,confirmed:true})).result).toMatchObject({status:'CANCELLED'});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(0);
 });
 it('rolls back reservations and analysis if the Director receipt audit fails',async()=>{
  fixture();const revision=await configure();const {plan}=await create(revision);
  db.db.exec("CREATE TRIGGER ci_director_audit_fail BEFORE INSERT ON audit_log WHEN NEW.action='DIRECTOR_STEP_COMPLETED' BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END");
  const result=await call('director.plan.step',{accountId,planId:plan.id,stepId:plan.steps[0]!.id,confirmed:true});
  expect(result.ok).toBe(false);
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(0);
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM control_action_reservations WHERE account_id=?',accountId)?.n).toBe(0);
  expect(db.row('SELECT status,result_json FROM director_plan_steps WHERE id=?',plan.steps[0]!.id)).toMatchObject({status:'PENDING',result_json:null});
 });
});

describe('Director autonomous local scheduler',()=>{
 const accountId='director-auto',listingId='director-auto-listing';
 async function fixture(automatic:boolean){
  seedImportAccount(accountId);
  const at=new Date().toISOString();
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const policy={enabled:true,automatic,objectives:[{goal:'PROFIT',weight:80}],maxSpecialists:1};
  const response=await call('director.policy.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(response.ok).toBe(true);
  return {policy,revision:(response.result as {revision:string}).revision};
 }
 async function plan(revision:string,automatic:boolean){
  return call('director.plan.create',{accountId,expectedRevision:revision,requestId:'123e4567-e89b-42d3-a456-426614174001',listingIds:[listingId],days:30,automatic,confirmed:true});
 }
 it('does not execute an unapproved or manual plan automatically',async()=>{
  const {revision}=await fixture(false);
  expect((await plan(revision,true)).ok).toBe(false);
  const manual=await plan(revision,false);expect(manual.ok).toBe(true);
  await service.processScheduledWork();
  expect(db.row('SELECT status FROM director_plans WHERE account_id=?',accountId)).toMatchObject({status:'PENDING'});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(0);
 });
 it('executes once after reopening SQLite, with technical executor and original initiator',async()=>{
  const {revision}=await fixture(true);
  expect((await plan(revision,true)).ok).toBe(true);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  await service.processScheduledWork();await service.processScheduledWork();
  expect(db.row('SELECT status,next_at FROM director_plans WHERE account_id=?',accountId)).toMatchObject({status:'COMPLETED',next_at:null});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(1);
  const audit=db.row<{actor_user_id:string|null;after_json:string}>("SELECT actor_user_id,after_json FROM audit_log WHERE action='DIRECTOR_STEP_COMPLETED' AND account_id=?",accountId)!;
  expect(audit.actor_user_id).toBeNull();expect(JSON.parse(audit.after_json)).toMatchObject({initiatorUserId:expect.any(String),executor:'local_scheduler'});
 });
 it('pauses instead of repeating a step after a policy revision',async()=>{
  const {revision,policy}=await fixture(true);expect((await plan(revision,true)).ok).toBe(true);
  expect((await call('director.policy.set',{accountId,expectedRevision:revision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
  await service.processScheduledWork();await service.processScheduledWork();
  expect(db.row('SELECT status,pause_reason FROM director_plans WHERE account_id=?',accountId)).toMatchObject({status:'PENDING',pause_reason:'LOCAL_STEP_FAILED'});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(0);
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE account_id=? AND action='DIRECTOR_SCHEDULE_PAUSED'",accountId)?.n).toBe(1);
 });
});

describe('Director collection scope and receipt boundary',()=>{
 it('does not claim work for an unrelated user and rejects unknown receipts',async()=>{
  expect((await call('director.collection.claim',{})).result).toEqual({job:null});
  expect((await call('director.collection.claim',{},false)).ok).toBe(false);
  expect((await call('director.collection.finish',{jobId:'123e4567-e89b-42d3-a456-426614174099',status:'NO_DATA'})).ok).toBe(false);
  expect((await call('director.collection.receipt',{jobId:'123e4567-e89b-42d3-a456-426614174099',accountId:'other',origin:'https://vendedores.mercadolivre.com.br',url:'https://vendedores.mercadolivre.com.br/anuncios',pageKind:'seller_listings',filterSignature:'',captureKey:'a'.repeat(64),methods:['capture.ingest']})).ok).toBe(false);
 });
});

describe('Director collection — real SQLite and capture receipts',()=>{
 const accountId='director-capture',listingId='director-capture-list',external='MLB123456789',origin='https://vendedores.mercadolivre.com.br',url=origin+'/anuncios';
 const proof=(jobId:string,filterSignature:string,at:string,metrics:Record<string,number>)=>({jobId,source:'STRUCTURED_DOM',accountId,url,filterSignature,observedAt:at,rows:[{listingId:external,sku:null,fields:Object.fromEntries(Object.entries(metrics).map(([key,value])=>[key,{value,unit:['price','gmv','netRevenue'].includes(key)?'BRL':'COUNT'}]))}]});
 const period=()=>{const day=86400000;return 'start_date='+new Date(Date.now()-30*day).toISOString().slice(0,10)+'|end_date='+new Date(Date.now()-day).toISOString().slice(0,10);};
 async function setup(officialApiEvidence=false){
  seedImportAccount(accountId);
  const at=new Date().toISOString();
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',external,'Fixture','ACTIVE',at,at);
  const captureKey='a'.repeat(64);
  const base={accountId,marketplace:'mercado_livre',pageKind:'seller_listings',url,sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',filterSignature:'period=unknown',listings:[{listingId:external,price:100}]};
  expect((await call('capture.ingest',{...base,captureKey})).result).toMatchObject({ok:true});
  expect((await call('navigation.observe',{accountId,origin,route:'/anuncios',pageKind:'seller_listings'})).ok).toBe(true);
  expect((await call('navigation.experience.record',{accountId,origin,url,goal:'LISTINGS',filterSignature:base.filterSignature,captureKey,methods:['capture.ingest'],hash:'b'.repeat(64)})).result).toMatchObject({ok:true});
  const policy={enabled:true,automatic:true,collectEvidence:true,...(officialApiEvidence?{officialApiEvidence:true}:{}),objectives:[{goal:'PROFIT',weight:90}],maxSpecialists:1};
  const config=await call('director.policy.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(config.ok).toBe(true);
  const revision=(config.result as {revision:string}).revision;
  const p=await call('director.plan.create',{accountId,expectedRevision:revision,requestId:'123e4567-e89b-42d3-a456-426614174099',listingIds:[listingId],days:30,automatic:true,confirmed:true});expect(p.ok).toBe(true);
  const plan=p.result as {id:string;steps:{id:string}[]};
  const first=await call('director.plan.step',{accountId,planId:plan.id,stepId:plan.steps[0]!.id,confirmed:true});expect(first.ok,JSON.stringify(first.error)).toBe(true);
  expect(first.result).toMatchObject({plan:{collections:[{status:'QUEUED'}]}});
  const claim=await call('director.collection.claim',{});expect(claim.ok).toBe(true);
  const job=(claim.result as {job:{id:string;accountId:string;url:string}}).job;
  expect(job).toMatchObject({accountId,url});
  return {base,plan,job,revision,policy};
 }
 it('consults only as advisor in a claimed simulated listing job; actual SQLite capture and replay remain independent',async()=>{
  const {base,plan,job}=await setup();service=build('ok',dir);
  const policy=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,localQwen:true,confirmed:true});
  expect(policy.ok).toBe(true);
  const revision=(policy.result as {revision:string}).revision;
  const filterSignature=period(),captureKey=(await import('node:crypto')).createHash('sha256').update(JSON.stringify([job.id,accountId,url,'seller_listings',filterSignature])).digest('hex');
  const png=renderVisionImage([{kind:'TABLE',x:10,y:10,w:80,h:80}]);
  const box:[[number,number],[number,number],[number,number],[number,number]]=[[.1,.1],[.2,.1],[.2,.2],[.1,.2]];
  const worker=vi.spyOn(localOcr,'recognizeLocalPng').mockResolvedValue({engine:'rapidocr-paddle-v5-latin',width:128,height:128,elapsedMs:1,lines:['Produto','Estoque','Código interno'].map(text=>({text,confidence:.99,box})),detectorStatus:'OK',regions:[[.1,.1,.2,.2],[.3,.1,.4,.2],[.5,.1,.6,.2]].map(b=>({box:b as [number,number,number,number],confidence:.99,textMatches:1}))});
  const available=vi.spyOn(localOcr,'localOcrAvailable').mockReturnValue(true),omni=vi.spyOn(localOcr,'localOmniAvailable').mockReturnValue(true);
  const packageState=vi.spyOn(localQwen,'qwenStatus').mockReturnValue({state:'READY',bytes:42,supported:true,runtime:true,filesPresent:true});
  const infer=vi.spyOn(localQwen,'runLocalQwen').mockResolvedValue({screen:'TABLE',elements:['ROW'],evidence:[0,1,2],uncertain:false});
  const input={accountId,origin,layoutHash:'a'.repeat(64),pageKind:'seller_listings',expectedRevision:revision,screenshotPng:png,director:{jobId:job.id,url,filterSignature}};
  try{
   seedImportAccount('director-other');
   expect((await call('capture.vision.local',{...input,accountId:'director-other'})).ok).toBe(false);
   expect((await call('capture.vision.local',{...input,director:{...input.director,url:origin+'/estoque'}})).ok).toBe(false);
   expect((await call('capture.vision.local',input,false)).ok).toBe(false);
   expect((await call('capture.vision.local',{...input,pageKind:'seller_dashboard'})).result).toMatchObject({diagnosis:null,directorAdvice:{state:'NOT_LISTINGS',attempted:false}});
   expect(infer).not.toHaveBeenCalled();
   const advice=await call('capture.vision.local',input);expect(advice.ok,JSON.stringify(advice.error)).toBe(true);
   expect(advice.result).toMatchObject({diagnosis:null,directorAdvice:{state:'CONSULTED',hint:'LABELS_CHANGED',valid:true,advisoryOnly:true}});
   expect(infer).toHaveBeenCalledTimes(1);
   expect((await call('capture.vision.lookup',{accountId,origin,pageKind:'seller_listings',layoutHash:input.layoutHash})).result).toMatchObject({diagnosis:null});
   const receipt={jobId:job.id,accountId,origin,url,pageKind:'seller_listings',filterSignature,captureKey,methods:['capture.ingest']};
   expect((await call('director.collection.receipt',receipt)).ok).toBe(false);
   expect((await call('capture.vision.local',input)).result).toMatchObject({directorAdvice:{state:'ALREADY_ATTEMPTED',attempted:false}});
   await new Promise(resolve=>setTimeout(resolve,5));const at=new Date().toISOString();
   const payload={...base,captureKey,filterSignature,collectedAt:at,referenceAt:at,evidence:{filtersAndPeriod:filterSignature},directorEvidence:proof(job.id,filterSignature,at,{stockAvailable:15,price:100,visits:200,orders:10,gmv:1000,netRevenue:900}),listings:[{listingId:external,stockAvailable:15,price:100,visits:200,orders:10,gmv:1000,netRevenue:900}]};
   expect((await call('capture.ingest',payload)).result).toMatchObject({ok:true,listingsIngested:1});
   db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build('ok',dir);
   expect((await call('capture.vision.local',input)).result).toMatchObject({directorAdvice:{state:'ALREADY_ATTEMPTED'}});
   expect((await call('director.collection.claim',{})).result).toEqual({job:null});
   expect((await call('director.collection.receipt',receipt)).result).toMatchObject({status:'RECONCILED',replayed:false});
   expect((await call('director.collection.receipt',receipt)).result).toMatchObject({status:'RECONCILED',replayed:true});
   expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE action='DIRECTOR_QWEN_ATTEMPT' AND entity_id=?",job.id)?.n).toBe(1);
   expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(2);
   expect(db.row<{n:number}>('SELECT COUNT(*) n FROM listing_snapshots WHERE account_id=?',accountId)?.n).toBe(2);
   const detail=await call('director.plan.get',{accountId,planId:plan.id});expect(detail.result).toMatchObject({collections:[{status:'RECONCILED',snapshot_id:expect.any(String)}]});
   expect(infer).toHaveBeenCalledTimes(1);
  }finally{worker.mockRestore();available.mockRestore();omni.mockRestore();packageState.mockRestore();infer.mockRestore();}
 });
 it('keeps disabled Qwen independent of DOM collection and rejects expired session during consultation',async()=>{
  const {job}=await setup();service=build('ok',dir);
  const p=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true});
  const png=renderVisionImage([{kind:'TABLE',x:10,y:10,w:80,h:80}]);
  const box:[[number,number],[number,number],[number,number],[number,number]]=[[.1,.1],[.2,.1],[.2,.2],[.1,.2]];
  const worker=vi.spyOn(localOcr,'recognizeLocalPng').mockResolvedValue({engine:'rapidocr-paddle-v5-latin',width:128,height:128,elapsedMs:1,lines:['Produto','Estoque'].map(text=>({text,confidence:.99,box})),detectorStatus:'OK',regions:[[.1,.1,.2,.2],[.3,.1,.4,.2],[.5,.1,.6,.2]].map(b=>({box:b as [number,number,number,number],confidence:.99,textMatches:1}))});
  const available=vi.spyOn(localOcr,'localOcrAvailable').mockReturnValue(true);
  const state=vi.spyOn(localQwen,'qwenStatus').mockReturnValue({state:'READY',bytes:42,supported:true,runtime:true,filesPresent:true});
  const infer=vi.spyOn(localQwen,'runLocalQwen').mockImplementation(async()=>{db.db.prepare('UPDATE auth_sessions SET expires_at=?').run('2000-01-01T00:00:00.000Z');return {screen:'TABLE',elements:['ROW'],evidence:[0,1,2],uncertain:false};});
  const input={accountId,origin,layoutHash:'a'.repeat(64),pageKind:'seller_listings',expectedRevision:(p.result as {revision:string}).revision,screenshotPng:png,director:{jobId:job.id,url,filterSignature:period()}};
  try{
   expect((await call('capture.vision.local',input)).result).toMatchObject({directorAdvice:{state:'DISABLED',attempted:false}});
   expect(infer).not.toHaveBeenCalled();
   const enabled=await call('capture.vision.set',{accountId,origin,expectedRevision:input.expectedRevision,enabled:true,localQwen:true,confirmed:true});
   expect(enabled.ok).toBe(true);
   expect((await call('capture.vision.local',{...input,expectedRevision:(enabled.result as {revision:string}).revision})).ok).toBe(false);
   expect(infer).toHaveBeenCalledTimes(1);
   expect((await call('director.collection.claim',{})).ok).toBe(false);
   expect(db.row("SELECT 1 FROM audit_log WHERE action='DIRECTOR_QWEN_ADVICE' AND entity_id=? AND after_json LIKE '%CONSULTED%'",job.id)).toBeNull();
   expect(db.row('SELECT status FROM director_collections WHERE id=?',job.id)).toMatchObject({status:'CLAIMED'});
  }finally{worker.mockRestore();available.mockRestore();state.mockRestore();infer.mockRestore();}
 });
 it('claims once, matches the new capture and reanalyzes only once across SQLite reopen',async()=>{
  const {base,plan,job}=await setup();
  expect((await call('director.collection.claim',{})).result).toEqual({job:null});
  const filterSignature=period(),captureKey=(await import('node:crypto')).createHash('sha256').update(JSON.stringify([job.id,accountId,url,'seller_listings',filterSignature])).digest('hex');
  const input={jobId:job.id,accountId,origin,url,pageKind:'seller_listings',filterSignature,captureKey,methods:['capture.ingest']};
  expect((await call('director.collection.receipt',input)).ok).toBe(false);
  await new Promise(resolve=>setTimeout(resolve,5));
  const at=new Date().toISOString();
  const capture=await call('capture.ingest',{...base,captureKey,filterSignature,collectedAt:at,referenceAt:at,evidence:{filtersAndPeriod:filterSignature},directorEvidence:proof(job.id,filterSignature,at,{price:100,visits:200,orders:10,gmv:1000,netRevenue:900}),listings:[{listingId:external,price:100,visits:200,orders:10,gmv:1000,netRevenue:900}]});
  expect(capture.result).toMatchObject({ok:true,listingsIngested:1});
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  const result=await call('director.collection.receipt',input);expect(result.ok,JSON.stringify(result.error)).toBe(true);
  expect(result.result).toMatchObject({status:'RECONCILED',replayed:false});
  expect((await call('director.collection.receipt',input)).result).toMatchObject({status:'RECONCILED',replayed:true});
  expect((await call('director.collection.finish',{jobId:job.id,status:'NO_DATA'})).result).toMatchObject({status:'RECONCILED'});
  const detail=await call('director.plan.get',{accountId,planId:plan.id});
  expect(detail.result).toMatchObject({collections:[{status:'RECONCILED',snapshot_id:expect.any(String),result:{analyses:[{contextEvidence:{windowVerified:true}}]}}]});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(2);
 });
 it('records authorized Director learning from two closed primary capture windows and rejects replay conflicts',async()=>{
  const {base,plan,job}=await setup();
  const day=86400000,now=Date.now();
  const date=(offset:number)=>new Date(now+offset*day).toISOString().slice(0,10);
  const signature='start_date='+date(-30)+'|end_date='+date(-1);
  const captureKey=(await import('node:crypto')).createHash('sha256').update(JSON.stringify([job.id,accountId,url,'seller_listings',signature])).digest('hex');
  await new Promise(resolve=>setTimeout(resolve,5));
  const at=new Date().toISOString();
  expect((await call('capture.ingest',{...base,captureKey,filterSignature:signature,collectedAt:at,referenceAt:at,evidence:{filtersAndPeriod:signature},directorEvidence:proof(job.id,signature,at,{price:100,visits:200,orders:20,gmv:2000,netRevenue:1800}),listings:[{listingId:external,price:100,visits:200,orders:20,gmv:2000,netRevenue:1800}]})).result).toMatchObject({ok:true});
  const profit=await call('finance.realized.upsert',{accountId,listingId,periodStart:date(-30)+'T00:00:00.000Z',periodEnd:date(-1)+'T23:59:59.999Z',netRevenueCents:180000,productCostCents:200000,packagingCents:1000,shippingCents:1000,marketplaceFeesCents:1000,taxesCents:1000,adSpendCents:1000,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{fixture:'confirmed negative margin'}});
  expect(profit.ok,JSON.stringify(profit.error)).toBe(true);
  expect((await call('director.collection.receipt',{jobId:job.id,accountId,origin,url,pageKind:'seller_listings',filterSignature:signature,captureKey,methods:['capture.ingest']})).ok).toBe(true);
  const detail=await call('director.plan.get',{accountId,planId:plan.id});
  const analysis=(detail.result as {collections:{result:{analyses:{recommendationRefs:{id:string}[];contextEvidence:{snapshotId:string}}[]}}[]}).collections[0]!.result.analyses[0]!;
  expect(analysis.recommendationRefs.length,JSON.stringify(analysis)).toBeGreaterThan(0);
  const recommendationId=analysis.recommendationRefs[0]!.id,beforeSnapshotId=analysis.contextEvidence.snapshotId;
  expect(beforeSnapshotId).toBeTruthy();
  const policy={enabled:true,days:90,minObservations:3,minSampleSize:10,warnBelowPct:40,positiveAtPct:75,sources:['A_PRIMARY_UI']};
  expect((await call('control.learning.set',{accountId,expectedRevision:null,policy,confirmed:true})).ok).toBe(true);
  // Move the isolated fixture's clock history back 62 days, preserving the
  // actual generated recommendation, receipt and baseline identity.
  const beforeSignature='start_date='+date(-92)+'|end_date='+date(-63);
  const beforeAt=new Date(now-62*day).toISOString(),appliedAt=new Date(now-61*day).toISOString();
  const snapshot=db.row<{evidence_json:string}>('SELECT evidence_json FROM listing_snapshots WHERE id=?',beforeSnapshotId)!;
  db.db.prepare('UPDATE listing_snapshots SET captured_at=?,evidence_json=? WHERE id=?').run(beforeAt,JSON.stringify({...JSON.parse(snapshot.evidence_json),filtersAndPeriod:beforeSignature}),beforeSnapshotId);
  db.db.prepare('UPDATE agent_recommendations SET created_at=? WHERE id=?').run(beforeAt,recommendationId);
  const afterKey='c'.repeat(64),afterAt=new Date().toISOString();
  expect((await call('capture.ingest',{...base,captureKey:afterKey,filterSignature:signature,collectedAt:afterAt,referenceAt:afterAt,evidence:{filtersAndPeriod:signature},listings:[{listingId:external,price:100,visits:300,orders:30,gmv:3000,netRevenue:2700}]})).result).toMatchObject({ok:true});
  const afterSnapshotId=db.rows<{id:string;evidence_json:string}>('SELECT id,evidence_json FROM listing_snapshots WHERE account_id=? AND listing_id=?',accountId,listingId).find(row=>JSON.parse(row.evidence_json).receiptCaptureKey===afterKey)?.id;
  expect(afterSnapshotId).toBeTruthy();
  const input={accountId,planId:plan.id,recommendationId,beforeSnapshotId,afterSnapshotId,appliedAt,metric:'orders',confirmed:true};
  expect((await call('director.learning.observe',input,false)).ok).toBe(false);
  expect((await call('director.learning.observe',{...input,afterSnapshotId:beforeSnapshotId})).ok).toBe(false);
  const observed=await call('director.learning.observe',input);
  expect(observed.ok,JSON.stringify(observed.error)).toBe(true);
  expect(observed.result).toMatchObject({ok:true,replayed:false,causalProof:false,observation:{baseline:20,observed:30,sample:20,improved:true}});
  expect((await call('director.learning.observe',input)).result).toMatchObject({ok:true,replayed:true,causalProof:false});
  expect((await call('director.learning.observe',{...input,metric:'gmv'})).ok).toBe(false);
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM director_verified_outcomes WHERE recommendation_id=?',recommendationId)?.n).toBe(1);
  const {observedLearning,learningPolicySchema}=await import('../src/control/observed-learning');
  const owner=db.row<{user_id:string}>('SELECT user_id FROM director_verified_outcomes WHERE recommendation_id=?',recommendationId)!.user_id;
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  const validated=learningPolicySchema.parse(policy);
  const own=observedLearning(db,accountId,validated,new Date(),true,owner);
  expect(own.groups).toEqual([expect.objectContaining({observations:1,successes:1,status:'INSUFFICIENT'})]);
  expect(observedLearning(db,accountId,validated,new Date(),true,'unrelated-owner').groups).toEqual([]);
  expect(observedLearning(db,accountId,validated,new Date(),true).groups).toEqual(own.groups);
 });
 it('persists a confirmed local reader and revalidates a different capture after SQLite restart',async()=>{
  const {base,job,revision}=await setup();
  const cfg=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true});expect(cfg.ok).toBe(true);
  const signature=period(),layoutHash='d'.repeat(64);
  const key=async(id:string)=>(await import('node:crypto')).createHash('sha256').update(JSON.stringify([id,accountId,url,'seller_listings',signature])).digest('hex');
  const lookup=(id:string)=>call('capture.vision.lookup',{accountId,origin,pageKind:'seller_listings',layoutHash,director:{jobId:id,url,filterSignature:signature}});
  expect((await lookup(job.id)).result).toMatchObject({directorRule:null,automatic:false,apiFallback:false});
  const capture=async(id:string,price:number,usedLearnedRule:boolean)=>{
   await new Promise(resolve=>setTimeout(resolve,5));const at=new Date().toISOString(),captureKey=await key(id);
   const result=await call('capture.ingest',{...base,captureKey,filterSignature:signature,collectedAt:at,referenceAt:at,evidence:{filtersAndPeriod:signature},directorEvidence:{...proof(id,signature,at,{price,stockAvailable:15}),readerProfile:'SEMANTIC_TABLE',layoutHash,usedLearnedRule},listings:[{listingId:external,price,stockAvailable:15}]});
   expect(result.ok,JSON.stringify(result.error)).toBe(true);expect(result.result).toMatchObject({listingsIngested:1,directorStatus:'CONFIRMED'});
   expect((await call('director.collection.receipt',{jobId:id,accountId,origin,url,pageKind:'seller_listings',filterSignature:signature,captureKey,methods:['capture.ingest']})).result).toMatchObject({status:'RECONCILED'});
   return captureKey;
  };
  const first=await capture(job.id,100,false);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build('ok',dir);
  const p=await call('director.plan.create',{accountId,expectedRevision:revision,requestId:'123e4567-e89b-42d3-a456-426614174098',listingIds:[listingId],days:30,automatic:true,confirmed:true});
  expect(p.ok,JSON.stringify(p.error)).toBe(true);
  const next=p.result as {id:string;steps:{id:string}[]};
  const owner=db.row<{user_id:string}>('SELECT user_id FROM director_collections WHERE id=?',job.id)!;
  const freshId='123e4567-e89b-42d3-a456-426614174097',at=new Date().toISOString();
  // Explicit synthetic second collection, not a replay of the first receipt.
  db.db.prepare("INSERT INTO director_collections(id,plan_id,step_id,user_id,account_id,url,policy_revision,status,created_at,claimed_at) VALUES(?,?,?,?,?,?,?,'CLAIMED',?,?)").run(freshId,next.id,next.steps[0]!.id,owner.user_id,accountId,url,revision,at,at);
  const remembered=await lookup(freshId);expect(remembered.ok,JSON.stringify(remembered.error)).toBe(true);
  expect(remembered.result).toMatchObject({directorRule:{profile:'SEMANTIC_TABLE',captureKey:first,fields:['price','stockAvailable']}});
  const second=await capture(freshId,101,true);expect(second).not.toBe(first);
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE action='DIRECTOR_READER_VERIFIED' AND entity_id IN (?,?)",job.id,freshId)?.n).toBe(2);
  const snapshot=db.row<{metrics_json:string;evidence_json:string}>("SELECT s.metrics_json,s.evidence_json FROM listing_snapshots s JOIN director_collections c ON c.snapshot_id=s.id WHERE c.id=?",freshId)!;
  expect(JSON.parse(snapshot.metrics_json).price).toBe(101);
  expect(JSON.parse(JSON.parse(snapshot.evidence_json).directorCrossCheck)).toMatchObject({usedLearnedRule:true,confirmed:['price','stockAvailable']});
 });
 it('cross-checks official API through authenticated IPC and real SQLite; divergence is excluded and receipt replay makes no remote call',async()=>{
  const {base,job}=await setup(true);
  const connectorId='mercado_livre_official_api',accessToken='fixture-only-token',sellerId='123456789';
  const owner=db.row<{user_id:string}>('SELECT user_id FROM director_collections WHERE id=?',job.id)!;
  db.db.prepare('INSERT INTO settings(key,value_json,updated_at,updated_by) VALUES(?,?,?,?)').run('seller_identity:'+accountId,JSON.stringify({officialSellerId:sellerId,origin,source:'VISIBLE_LABEL'}),new Date().toISOString(),owner.user_id);
  const transport=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({id:Number(sellerId),site_id:'MLB'})).mockResolvedValueOnce(Response.json({id:Number(sellerId),site_id:'MLB'})).mockResolvedValueOnce(Response.json({id:external,seller_id:Number(sellerId),site_id:'MLB',status:'active',currency_id:'BRL',variations:[],attributes:[]})).mockResolvedValueOnce(Response.json({currency_id:'BRL',amount:99}));
  vi.stubGlobal('fetch',transport);
  try{
   expect((await call('connector.configure',{connectorId,provider:'MARKETPLACE_SERVICE',publicConfig:{accountId,sellerId},secrets:{accessToken}})).ok).toBe(true);
   expect((await call('connector.test',{connectorId})).result).toMatchObject({ok:true});
   expect((await call('connector.setEnabled',{connectorId,enabled:true})).ok).toBe(true);
   const filterSignature=period(),captureKey=(await import('node:crypto')).createHash('sha256').update(JSON.stringify([job.id,accountId,url,'seller_listings',filterSignature])).digest('hex');
   const at=new Date().toISOString();
   const payload={...base,captureKey,filterSignature,collectedAt:at,referenceAt:at,evidence:{filtersAndPeriod:filterSignature},directorEvidence:proof(job.id,filterSignature,at,{price:100,stockAvailable:15}),listings:[{listingId:external,price:100,stockAvailable:15}]};
   const captured=await call('capture.ingest',payload);expect(captured.ok,JSON.stringify(captured.error)).toBe(true);
   expect(captured.result).toMatchObject({ok:true,listingsIngested:1});
   expect(transport).toHaveBeenCalledTimes(4);
   expect((await call('director.collection.receipt',{jobId:job.id,accountId,origin,url,pageKind:'seller_listings',filterSignature,captureKey,methods:['capture.ingest']})).result).toMatchObject({status:'RECONCILED'});
   const snapshot=db.row<{metrics_json:string;evidence_json:string}>('SELECT s.metrics_json,s.evidence_json FROM listing_snapshots s JOIN director_collections c ON c.snapshot_id=s.id WHERE c.id=?',job.id)!;
   expect(JSON.parse(snapshot.metrics_json)).toEqual({stockAvailable:15});
   expect(JSON.parse(JSON.parse(snapshot.evidence_json).directorCrossCheck)).toMatchObject({officialApi:'OBSERVED',officialConnector:connectorId,inconclusive:{price:'OFFICIAL_VALUE_DIVERGENCE'}});
   expect(snapshot.evidence_json).not.toContain(accessToken);
   expect((await call('capture.ingest',payload)).result).toMatchObject({ok:true,listingsIngested:1});
   expect(transport).toHaveBeenCalledTimes(4);
   expect(db.row<{n:number}>("SELECT COUNT(*) n FROM connector_request_log WHERE connector_id=? AND operation='DIRECTOR_READ'",connectorId)?.n).toBe(3);
  }finally{vi.unstubAllGlobals();}
 });
 it('reconciles an explicit historical basis through authenticated Director IPC with simulated Mercado Livre orders',async()=>{
  const {base,job}=await setup(true);
  const connectorId='mercado_livre_official_api',sellerId='123456789',accessToken='fixture-only-token';
  const owner=db.row<{user_id:string}>('SELECT user_id FROM director_collections WHERE id=?',job.id)!;
  db.db.prepare('INSERT INTO settings(key,value_json,updated_at,updated_by) VALUES(?,?,?,?)').run('seller_identity:'+accountId,JSON.stringify({officialSellerId:sellerId,origin,source:'VISIBLE_LABEL'}),new Date().toISOString(),owner.user_id);
  // The official API accepts only days closed in Brasília, not UTC.
  // At 00:00–02:59 UTC, yesterday in UTC is still today in Brazil.
  const brNow=Date.now()-3*3600000,day=86400000;
  const date=new Date(brNow-30*day).toISOString().slice(0,10);
  const filterSignature='start_date='+date+'|end_date='+new Date(brNow-day).toISOString().slice(0,10);
  const basis='ML_PAID_DATE_CLOSED_BRASILIA_MARKETPLACE_GROSS_BEFORE_DISCOUNTS_V1';
  const order={id:'12345',seller:{id:Number(sellerId)},status:'paid',cancel_detail:null,context:{channel:'marketplace',site:'MLB'},currency_id:'BRL',date_closed:date+'T12:00:00-03:00',order_items:[{item:{id:external,seller_sku:null,variation_id:null},quantity:2,currency_id:'BRL',gross_price:200}]};
  const transport=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({id:Number(sellerId),site_id:'MLB'})).mockResolvedValueOnce(Response.json({id:Number(sellerId),site_id:'MLB'})).mockResolvedValueOnce(Response.json({results:[order],paging:{offset:0,limit:50,total:1}}));
  vi.stubGlobal('fetch',transport);
  try{
   expect((await call('connector.configure',{connectorId,provider:'MARKETPLACE_SERVICE',publicConfig:{accountId,sellerId},secrets:{accessToken}})).ok).toBe(true);
   expect((await call('connector.test',{connectorId})).result).toMatchObject({ok:true});
   expect((await call('connector.setEnabled',{connectorId,enabled:true})).ok).toBe(true);
   const captureKey=(await import('node:crypto')).createHash('sha256').update(JSON.stringify([job.id,accountId,url,'seller_listings',filterSignature])).digest('hex'),at=new Date().toISOString();
   const fields={orders:{value:1,unit:'COUNT',periodBasis:basis},units:{value:2,unit:'COUNT',periodBasis:basis},gmv:{value:201,unit:'BRL',periodBasis:basis}};
   const result=await call('capture.ingest',{...base,captureKey,filterSignature,collectedAt:at,referenceAt:at,evidence:{filtersAndPeriod:filterSignature},listings:[{listingId:external,orders:1,units:2,gmv:201}],directorEvidence:{...proof(job.id,filterSignature,at,{}),rows:[{listingId:external,sku:null,fields}]}});
   expect(result.ok,JSON.stringify(result.error)).toBe(true);expect(result.result).toMatchObject({ok:true,listingsIngested:1});
   expect(transport).toHaveBeenCalledTimes(3);
   const rows=db.rows<{metrics_json:string;evidence_json:string}>('SELECT metrics_json,evidence_json FROM listing_snapshots WHERE account_id=?',accountId);
   const snapshot=rows.find(r=>JSON.parse(r.evidence_json).receiptCaptureKey===captureKey)!;
   expect(JSON.parse(snapshot.metrics_json)).toEqual({orders:1,units:2});
   expect(JSON.parse(JSON.parse(snapshot.evidence_json).directorCrossCheck)).toMatchObject({historicalApi:'OBSERVED',officialFields:['orders','units'],inconclusive:{gmv:'OFFICIAL_VALUE_DIVERGENCE'}});
  }finally{vi.unstubAllGlobals();}
 });
 it('blocks further navigation after policy revocation and does not re-dispatch an uncertain job',async()=>{
  const {job,revision,policy}=await setup();
  expect((await call('director.policy.set',{accountId,expectedRevision:revision,policy:{...policy,collectEvidence:false},confirmed:true})).ok).toBe(true);
  expect((await call('browser.agent.event',{jobId:job.id,event:'OPEN',origin})).ok).toBe(false);
  expect((await call('director.collection.claim',{})).result).toEqual({job:null});
  expect(db.row('SELECT status FROM director_collections WHERE id=?',job.id)).toMatchObject({status:'REVIEW'});
 });
});

describe('IPC closure — local vision boundary',()=>{
  it('runs the actual IPC policy and classifier with an isolated worker response, without external traffic',async()=>{
    const accountId='audit-ocr-worker',origin='https://vendedores.mercadolivre.com.br';seedImportAccount(accountId);
    const policy=await call('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true});
    expect(policy.ok).toBe(true);
    const revision=(policy.result as {revision:string}).revision;
    const png=renderVisionImage([{kind:'TABLE',x:10,y:10,w:80,h:80}]);
    const box:[[number,number],[number,number],[number,number],[number,number]]=[[0.1,0.1],[0.2,0.1],[0.2,0.2],[0.1,0.2]];
    const raw=['SKU','Preço','Estoque','R$ 19,90'].map(text=>({text,confidence:.99,box}));
    const available=vi.spyOn(localOcr,'localOcrAvailable').mockReturnValue(true);
    const omni=vi.spyOn(localOcr,'localOmniAvailable').mockReturnValue(false);
    const worker=vi.spyOn(localOcr,'recognizeLocalPng').mockResolvedValue({engine:'rapidocr-paddle-v5-latin',width:128,height:128,elapsedMs:1,lines:raw,detectorStatus:'UNAVAILABLE'});
    try{
      const input={accountId,origin,layoutHash:'a'.repeat(64),pageKind:'seller_listings',expectedRevision:revision,screenshotPng:png};
      const accepted=await call('capture.vision.local',input);
      expect(accepted.ok,JSON.stringify(accepted.error)).toBe(true);
      expect(accepted.result).toMatchObject({ok:true,engine:'rapidocr-paddle-v5-latin',lineCount:4,diagnosis:'TABLE_LAYOUT_CHANGED',regions:[]});
      expect(worker).toHaveBeenCalledTimes(1);
      expect(worker).toHaveBeenCalledWith(png,false);
      expect(JSON.stringify(accepted.result)).not.toContain('R$ 19,90');
      expect(db.row("SELECT result,entity_id FROM audit_log WHERE action='CAPTURE_LOCAL_OCR'")).toMatchObject({result:'OK',entity_id:accountId});
      expect(JSON.stringify(db.rows('SELECT * FROM audit_log'))).not.toContain(png);
      expect((await call('capture.vision.local',{...input,expectedRevision:'11111111-1111-4111-8111-111111111111'})).ok).toBe(false);
      expect(worker).toHaveBeenCalledTimes(1);
    }finally{worker.mockRestore();omni.mockRestore();available.mockRestore();}
  });
});

describe('Jarvis autonomous persistent local missions',()=>{
 it('diagnoses missing receipts, pauses the next cycle and preserves audit and work across restart',async()=>{
  const accountId='jarvis-receipt-review',listingId='jarvis-receipt-list',at=new Date().toISOString();
  seedImportAccount(accountId);
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const cfg=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,objectives:[{goal:'PROFIT',weight:80}],maxSpecialists:1},confirmed:true});expect(cfg.ok).toBe(true);
  const mission={missionId:'12345678-1234-4234-8234-123456789059',title:'Revisar recibos',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:(cfg.result as {revision:string}).revision};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
  await service.processScheduledWork();await service.processScheduledWork();
  const step=db.row<{id:string;plan_id:string;status:string}>('SELECT s.id,s.plan_id,s.status FROM director_plan_steps s JOIN director_plans p ON p.id=s.plan_id WHERE p.account_id=?',accountId)!;
  expect(step.status).toBe('COMPLETED');
  db.db.prepare('UPDATE director_plan_steps SET result_json=? WHERE id=?').run('null',step.id);
  const status=()=>call('autonomous.status',{accountId});
  expect((await status()).result).toMatchObject({missions:[{status:'REVIEW',receiptIssues:[{stepId:step.id,listingId,origin:'STEP',state:'INVALID'}]}],opportunities:[]});
  const owner=db.row<{user_id:string}>('SELECT user_id FROM autonomous_missions WHERE id=?',mission.missionId)!.user_id;
  const role=db.row<{role:string}>('SELECT role FROM users WHERE id=?',owner)!.role;
  const {dispatchAutonomousMission}=await import('../src/ai/autonomous-store');
  const count=()=>db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n;
  const before=count();
  expect(dispatchAutonomousMission(db,{userId:owner,role},accountId,mission.missionId,Date.parse(at)+3600001)).toBe(0);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  await service.processScheduledWork();
  expect((await status()).result).toMatchObject({missions:[{enabled:false,status:'PAUSED',pauseReason:'RECEIPT_REVIEW',receiptIssues:[{state:'INVALID'}]}],lessons:[{reason:'RECEIPT_REVIEW',count:1,automaticRetry:false}]});
  expect(db.row('SELECT result_json FROM director_plan_steps WHERE id=?',step.id)).toMatchObject({result_json:'null'});
  expect(count()).toBe(before);
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_mission_batches')?.n).toBe(1);
 });

 it('persists scoped preferences and dispatches once across restart; stop preserves receipts',async()=>{
  const accountId='jarvis-local',listingId='jarvis-listing',at=new Date().toISOString();
  seedImportAccount(accountId);seedImportAccount('jarvis-other');
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const config=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,objectives:[{goal:'PROFIT',weight:80}],maxSpecialists:1},confirmed:true});
  expect(config.ok).toBe(true);const revision=(config.result as {revision:string}).revision;
  expect((await call('autonomous.status',{accountId},false)).ok).toBe(false);
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({profile:{revision:null},missions:[]});
  const prefs={name:'Jarvis Lord',tone:'DIRECT',focus:'PROFIT'};
  const save=await call('autonomous.update',{action:'PROFILE',accountId,expectedRevision:null,preferences:prefs,confirmed:true});expect(save.ok,JSON.stringify(save.error)).toBe(true);
  expect((await call('autonomous.status',{accountId:'jarvis-other'})).result).toMatchObject({profile:{revision:null},missions:[]});
  expect((await call('autonomous.update',{action:'PROFILE',accountId,expectedRevision:null,preferences:prefs,confirmed:true})).ok).toBe(false);
  const mission={missionId:'12345678-1234-4234-8234-123456789012',title:'Lucro diário',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:revision};
  const request={action:'CREATE',accountId,mission,confirmed:true};
  expect((await call('autonomous.update',request)).ok).toBe(true);
  expect((await call('autonomous.update',request)).ok).toBe(true);
  expect((await call('autonomous.update',{...request,mission:{...mission,listingIds:['unknown']}})).ok).toBe(false);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({profile:{preferences:prefs},missions:[{enabled:true,title:mission.title}]});
  await service.processScheduledWork();await service.processScheduledWork();
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_mission_batches')?.n).toBe(1);
  expect(db.row('SELECT status FROM director_plans WHERE account_id=?',accountId)).toMatchObject({status:'COMPLETED'});
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({missions:[{plans:[{status:'COMPLETED',steps:1,completed:1}]}]});
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({alertHistory:[{listingId,tier:'COLLECT_EVIDENCE',snapshotId:null,historical:true,requiresHumanReview:true}]});
  expect((await call('autonomous.status',{accountId:'jarvis-other'})).result).toMatchObject({alertHistory:[]});
  const {recordMissionAlert}=await import('../src/ai/autonomous-insights');
  const row=db.row<{plan_id:string;id:string;user_id:string;role:string}>(`SELECT p.id plan_id,s.id,p.user_id,u.role FROM director_plans p JOIN director_plan_steps s ON s.plan_id=p.id JOIN users u ON u.id=p.user_id WHERE p.account_id=?`,accountId)!;
  expect(recordMissionAlert(db,{userId:row.user_id,role:row.role},accountId,row.plan_id,row.id)).toBe(false);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({alertHistory:[{listingId,tier:'COLLECT_EVIDENCE'}]});
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE action='AUTONOMOUS_ALERT_OBSERVED' AND account_id=?",accountId)?.n).toBe(1);
  expect((await call('autonomous.update',{action:'STOP',accountId,missionId:mission.missionId,confirmed:true})).ok).toBe(true);
  await service.processScheduledWork();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({missions:[{enabled:false,status:'STOPPED',plans:[{status:'COMPLETED'}]}]});
  const profileRevision=(save.result as {profile:{revision:string}}).profile.revision;
  expect((await call('autonomous.update',{action:'RESET_PROFILE',accountId,expectedRevision:profileRevision,confirmed:true})).ok).toBe(true);
 });
});

describe('Jarvis contextual memory and operational reviews',()=>{
 it('stores explicit account-scoped notes across restart, rejects stale revisions and erases active memory',async()=>{
  const accountId='jarvis-context',noteId='12345678-1234-4234-8234-123456789019';
  seedImportAccount(accountId);seedImportAccount('jarvis-context-other');
  const request={action:'REMEMBER',accountId,noteId,expectedRevision:null,category:'GOAL',body:'Priorizar margem sem alteração automática',confirmed:true};
  expect((await call('autonomous.update',request,false)).ok).toBe(false);
  const saved=await call('autonomous.update',request);expect(saved.ok,JSON.stringify(saved.error)).toBe(true);
  const revision=(saved.result as {context:Array<{revision:string}>}).context[0]!.revision;
  expect((await call('autonomous.status',{accountId:'jarvis-context-other'})).result).toMatchObject({context:[]});
  expect((await call('autonomous.update',{...request,accountId:'jarvis-context-other'})).ok).toBe(false);
  expect((await call('autonomous.update',request)).ok).toBe(false);
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE after_json LIKE '%Priorizar margem%'")?.n).toBe(0);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({context:[{id:noteId,body:request.body,revision}],opportunities:[],lessons:[]});
  expect((await call('autonomous.update',{action:'FORGET',accountId,noteId,expectedRevision:noteId,confirmed:true})).ok).toBe(false);
  expect((await call('autonomous.update',{action:'FORGET',accountId,noteId,expectedRevision:revision,confirmed:true})).result).toMatchObject({context:[]});
 });
 it('recalls a confirmed constraint after real SQLite reopen even when goals saturate the mission context',async()=>{
  const accountId='jarvis-recall-saturated',listingId='jarvis-recall-list',at=new Date().toISOString();
  const {randomUUID}=await import('node:crypto');
  seedImportAccount(accountId);seedImportAccount('jarvis-recall-other');
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const constraintId=randomUUID();
  const remember=(noteId:string,category:string,body:string)=>call('autonomous.update',{action:'REMEMBER',accountId,noteId,expectedRevision:null,category,body,confirmed:true});
  expect((await remember(constraintId,'CONSTRAINT','Não modificar preços')).ok).toBe(true);
  for(let n=0;n<6;n++)expect((await remember(randomUUID(),'GOAL','Estoque vendas margem '+n)).ok).toBe(true);
  const cfg=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,objectives:[{goal:'STOCK',weight:80}],maxSpecialists:2},confirmed:true});expect(cfg.ok).toBe(true);
  const mission={missionId:randomUUID(),title:'Estoque vendas margem',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:(cfg.result as {revision:string}).revision};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
  const status=async()=>{
   const r=await call('autonomous.status',{accountId});expect(r.ok).toBe(true);
   return r.result as {context:Array<{id:string;revision:string}>,missions:Array<{id:string;recalledContext:Array<{id:string;category:string;revision:string}>}>};
  };
  const before=await status();
  const recalled=before.missions.find(m=>m.id===mission.missionId)!.recalledContext;
  expect(recalled).toHaveLength(5);expect(recalled.some(n=>n.id===constraintId&&n.category==='CONSTRAINT')).toBe(true);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  const after=await status();expect(after.missions.find(m=>m.id===mission.missionId)!.recalledContext).toEqual(recalled);
  expect((await call('autonomous.status',{accountId:'jarvis-recall-other'})).result).toMatchObject({context:[],missions:[]});
  const revision=after.context.find(n=>n.id===constraintId)!.revision;
  expect((await call('autonomous.update',{action:'FORGET',accountId,noteId:constraintId,expectedRevision:revision,confirmed:true})).ok).toBe(true);
  expect((await status()).missions.find(m=>m.id===mission.missionId)!.recalledContext.some(n=>n.id===constraintId)).toBe(false);
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE after_json LIKE '%Não modificar preços%'")?.n).toBe(0);
 });
 it('records actual scheduler pauses as review lessons without retry or invented commercial results',async()=>{
  const accountId='jarvis-lessons',listingId='jarvis-lesson-list',at=new Date().toISOString();
  seedImportAccount(accountId);
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const policy={enabled:true,automatic:true,objectives:[{goal:'PROFIT',weight:80}],maxSpecialists:1};
  const cfg=await call('director.policy.set',{accountId,expectedRevision:null,policy,confirmed:true});expect(cfg.ok).toBe(true);
  const revision=(cfg.result as {revision:string}).revision;
  const mission={missionId:'12345678-1234-4234-8234-123456789018',title:'Revisão',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:revision};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
  expect((await call('director.policy.set',{accountId,expectedRevision:revision,policy:{...policy,enabled:false},confirmed:true})).ok).toBe(true);
  await service.processScheduledWork();await service.processScheduledWork();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({missions:[{enabled:false,status:'PAUSED'}],lessons:[{reason:'POLICY_OR_DISPATCH_FAILED',count:1,automaticRetry:false}],opportunities:[]});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_mission_batches')?.n).toBe(0);
 });
});

describe('Jarvis optional read-only browser mission and custom skills',()=>{
 it('pauses a browser mission with missing verified route and preserves analysis receipts',async()=>{
  const accountId='jarvis-no-route',listingId='jarvis-no-route-list',at=new Date().toISOString();
  seedImportAccount(accountId);
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const cfg=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,collectEvidence:true,objectives:[{goal:'PROFIT',weight:100}],maxSpecialists:1},confirmed:true});
  expect(cfg.ok).toBe(true);
  const mission={missionId:'12345678-1234-4234-8234-123456789048',title:'Revisar dados faltantes',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:(cfg.result as {revision:string}).revision,browserRead:true};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
  await service.processScheduledWork();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({missions:[{enabled:false,status:'PAUSED',pauseReason:'BROWSER_ROUTE_UNAVAILABLE',collections:[],plans:[{completed:1}]}],lessons:[{reason:'BROWSER_ROUTE_UNAVAILABLE',count:1,automaticRetry:false}]});
  const suggestion=(await call('autonomous.status',{accountId})).result as {suggestions:Array<{id:string;fingerprint:string;kind?:string;sourceCount:number}>};
  const recoverySkill=suggestion.suggestions.find(k=>k.id==='SUGGEST_ROUTE_REVIEW')!;
  expect(recoverySkill).toMatchObject({kind:'RECOVERY_REVIEW',sourceCount:1});
  const skillId='12345678-1234-4234-8234-123456789061',approve={action:'APPROVE_SUGGESTION',accountId,suggestionId:recoverySkill.id,fingerprint:recoverySkill.fingerprint,skillId,confirmed:true};
  expect((await call('autonomous.update',{...approve,confirmed:false})).ok).toBe(false);
  expect((await call('autonomous.update',{...approve,fingerprint:'0'.repeat(64)})).ok).toBe(false);
  expect((await call('autonomous.update',approve)).result).toMatchObject({customSkills:[{id:skillId,title:'Revisar rota e sessão autorizada'}],missions:[{enabled:false,status:'PAUSED'}]});
  expect((await call('autonomous.update',approve)).ok).toBe(true);
  expect((await call('autonomous.update',{...approve,skillId:'12345678-1234-4234-8234-123456789062'})).ok).toBe(false);
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE action='AUTONOMOUS_SUGGESTION_APPROVED' AND entity_id=?",skillId)?.n).toBe(1);
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_mission_batches')?.n).toBe(1);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  await service.processScheduledWork();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({missions:[{enabled:false,status:'PAUSED',pauseReason:'BROWSER_ROUTE_UNAVAILABLE'}],customSkills:[{id:skillId,title:'Revisar rota e sessão autorizada'}]});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_mission_batches')?.n).toBe(1);
  expect((await call('autonomous.update',{action:'STOP',accountId,missionId:mission.missionId,confirmed:true})).ok).toBe(true);
  const stopped=(await call('autonomous.status',{accountId})).result as {suggestions:Array<{id:string}>};
  expect(stopped.suggestions.some(x=>x.id==='SUGGEST_ROUTE_REVIEW')).toBe(false);
  expect((await call('autonomous.update',approve)).ok).toBe(false);
 });
 it('recovers a missing route only after fresh scoped evidence, without replaying the local analysis',async()=>{
  const accountId='jarvis-recover-browser',other='jarvis-recover-other',listingId='jarvis-recover-list',external='MLB123456789',origin='https://vendedores.mercadolivre.com.br',url=origin+'/anuncios',at=new Date().toISOString();
  seedImportAccount(accountId);seedImportAccount(other);
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',external,'Fixture','ACTIVE',at,at);
  const cfg=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,collectEvidence:true,objectives:[{goal:'PROFIT',weight:80}],maxSpecialists:1},confirmed:true});expect(cfg.ok).toBe(true);
  const mission={missionId:'12345678-1234-4234-8234-123456789060',title:'Recuperar coleta',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:(cfg.result as {revision:string}).revision,browserRead:true};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
  await service.processScheduledWork();
  const recovery={action:'RECOVER_BROWSER',accountId,missionId:mission.missionId,confirmed:true};
  expect((await call('autonomous.update',recovery)).ok).toBe(false);
  expect((await call('autonomous.update',{...recovery,accountId:other})).ok).toBe(false);
  expect((await call('autonomous.update',{...recovery,url})).ok).toBe(false);
  const step=db.row<{id:string;result_json:string;status:string}>('SELECT s.id,s.result_json,s.status FROM director_plan_steps s JOIN director_plans p ON p.id=s.plan_id WHERE p.account_id=?',accountId)!;
  expect(step.status).toBe('COMPLETED');
  const count=()=>db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n;
  const before=count();
  await new Promise(resolve=>setTimeout(resolve,15));
  const capturedAt=new Date().toISOString(),captureKey='a'.repeat(64);
  expect((await call('capture.ingest',{accountId,marketplace:'mercado_livre',pageKind:'seller_listings',url,sourceClass:'A_PRIMARY_UI',referenceAt:capturedAt,collectedAt:capturedAt,method:'content_script_dom',filterSignature:'period=unknown',listings:[{listingId:external,price:100}],captureKey})).result).toMatchObject({ok:true});
  expect((await call('navigation.observe',{accountId,origin,route:'/anuncios',pageKind:'seller_listings'})).ok).toBe(true);
  expect((await call('navigation.experience.record',{accountId,origin,url,goal:'LISTINGS',filterSignature:'period=unknown',captureKey,methods:['capture.ingest'],hash:'b'.repeat(64)})).result).toMatchObject({ok:true});
  expect((await call('autonomous.update',{...recovery,confirmed:false})).ok).toBe(false);
  const resumed=await call('autonomous.update',recovery);expect(resumed.ok,JSON.stringify(resumed.error)).toBe(true);
  expect(resumed.result).toMatchObject({missions:[{enabled:true,status:'WAITING_BROWSER',collections:[{status:'QUEUED'}]}]});
  expect((await call('autonomous.update',recovery)).ok).toBe(false);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  await service.processScheduledWork();
  expect(db.row('SELECT result_json FROM director_plan_steps WHERE id=?',step.id)).toMatchObject({result_json:step.result_json});
  expect(count()).toBe(before);
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_mission_batches')?.n).toBe(1);
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE action='AUTONOMOUS_MISSION_BROWSER_RECOVERED' AND entity_id=?",mission.missionId)?.n).toBe(1);
  expect((await call('director.collection.claim',{})).result).toMatchObject({job:{accountId,url}});
  expect((await call('director.collection.claim',{})).result).toEqual({job:null});
 });
 it('learns from distinct persisted Qwen outcomes and enforces the UTC budget after restart',async()=>{
  const accountId='jarvis-budget',listingId='jarvis-budget-list',external='MLB123456789',origin='https://vendedores.mercadolivre.com.br',url=origin+'/anuncios',at=new Date().toISOString();
  seedImportAccount(accountId);
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',external,'Fixture','ACTIVE',at,at);
  const captureKey='a'.repeat(64);
  expect((await call('capture.ingest',{accountId,marketplace:'mercado_livre',pageKind:'seller_listings',url,sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',filterSignature:'period=unknown',listings:[{listingId:external,price:100}],captureKey})).result).toMatchObject({ok:true});
  expect((await call('navigation.observe',{accountId,origin,route:'/anuncios',pageKind:'seller_listings'})).ok).toBe(true);
  expect((await call('navigation.experience.record',{accountId,origin,url,goal:'LISTINGS',filterSignature:'period=unknown',captureKey,methods:['capture.ingest'],hash:'b'.repeat(64)})).result).toMatchObject({ok:true});
  const cfg=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,collectEvidence:true,objectives:[{goal:'PROFIT',weight:80}],maxSpecialists:1},confirmed:true});expect(cfg.ok).toBe(true);
  const revision=(cfg.result as {revision:string}).revision;
  const {missionAdvisorGate,missionModelUsage}=await import('../src/ai/autonomous-model-budget');
  const {randomUUID}=await import('node:crypto');
  const jobs:string[]=[];
  const layoutHash='b'.repeat(64);
  let owner='';
  for(let n=0;n<6;n++){
   const mission={missionId:randomUUID(),title:'Revisar evidência '+n,listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:new Date().toISOString(),expectedRevision:revision,browserRead:true};
   expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
   await service.processScheduledWork();
   const claim=await call('director.collection.claim',{});
   const jobId=(claim.result as {job:{id:string}}).job.id;
   jobs.push(jobId);
   owner=db.row<{user_id:string}>('SELECT user_id FROM autonomous_missions WHERE id=?',mission.missionId)!.user_id;
   expect(missionAdvisorGate(db,jobId,owner,accountId,layoutHash,revision)).toBe(n>=5?'DAILY_LOCAL_LIMIT':n>=3?'HISTORY_REVIEW':'ELIGIBLE');
   if(n===3){
    expect(missionAdvisorGate(db,jobId,owner,accountId,layoutHash,randomUUID())).toBe('ELIGIBLE');
    expect(missionAdvisorGate(db,jobId,owner,accountId,'c'.repeat(64),revision)).toBe('ELIGIBLE');
   }
   // Explicitly synthetic observations; record 3 inconclusive outcomes for one
   // layout and 2 reserved attempts on a different layout, as if authorized.
   if(n<5){
    const detail={accountId,layoutHash:n<3?layoutHash:'c'.repeat(64),visualRevision:revision};
    db.db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,result,after_json) VALUES(?,?,'DIRECTOR_QWEN_ATTEMPT','director_collection',?,'STARTED',?)").run(new Date().toISOString(),owner,jobId,JSON.stringify(detail));
    if(n<3)db.db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,result,after_json) VALUES(?,?,'DIRECTOR_QWEN_ADVICE','director_collection',?,'OK',?)").run(new Date().toISOString(),owner,jobId,JSON.stringify({...detail,attempted:true,state:'INCONCLUSIVE',elapsedMs:42}));
   }
   expect((await call('director.collection.finish',{jobId,status:'NO_DATA'})).ok).toBe(true);
   await service.processScheduledWork();
  }
  const duplicate=db.db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,result,after_json) VALUES(?,?,'DIRECTOR_QWEN_ADVICE','director_collection',?,'OK',?)");
  duplicate.run(new Date().toISOString(),owner,jobs[0]!,JSON.stringify({accountId,layoutHash,visualRevision:revision,attempted:true,state:'INCONCLUSIVE',elapsedMs:42}));
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  expect(missionModelUsage(db,owner,accountId)).toMatchObject({attempts:5,today:5,inconclusive:3,elapsedMs:126});
  db.db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,result,after_json) VALUES(?,?,'DIRECTOR_QWEN_ADVICE','director_collection',?,'OK',?)").run(new Date().toISOString(),owner,jobs[0]!,JSON.stringify({accountId,layoutHash,visualRevision:revision,attempted:true,state:'INCONCLUSIVE',elapsedMs:43}));
  expect(missionModelUsage(db,owner,accountId)).toMatchObject({attempts:5,today:5,inconclusive:3,elapsedMs:84});
  expect(missionAdvisorGate(db,jobs[5]!,owner,accountId,layoutHash,revision)).toBe('DAILY_LOCAL_LIMIT');
  expect(missionModelUsage(db,owner,'unrelated-account')).toMatchObject({attempts:0,today:0,inconclusive:0});
  expect(missionModelUsage(db,owner,accountId,Date.now()+86400000)).toMatchObject({attempts:5,today:0});
 });
 it('dispatches existing authorized collection, stops it with the mission, and never reclaims stopped work',async()=>{
  const accountId='jarvis-browser',listingId='jarvis-browser-list',external='MLB123456789',origin='https://vendedores.mercadolivre.com.br',url=origin+'/anuncios',at=new Date().toISOString();
  seedImportAccount(accountId);
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre',external,'Fixture','ACTIVE',at,at);
  const captureKey='a'.repeat(64);
  expect((await call('capture.ingest',{accountId,marketplace:'mercado_livre',pageKind:'seller_listings',url,sourceClass:'A_PRIMARY_UI',referenceAt:at,collectedAt:at,method:'content_script_dom',filterSignature:'period=unknown',listings:[{listingId:external,price:100}],captureKey})).result).toMatchObject({ok:true});
  expect((await call('navigation.observe',{accountId,origin,route:'/anuncios',pageKind:'seller_listings'})).ok).toBe(true);
  expect((await call('navigation.experience.record',{accountId,origin,url,goal:'LISTINGS',filterSignature:'period=unknown',captureKey,methods:['capture.ingest'],hash:'b'.repeat(64)})).result).toMatchObject({ok:true});
  const cfg=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,collectEvidence:true,objectives:[{goal:'PROFIT',weight:80}],maxSpecialists:1},confirmed:true});expect(cfg.ok).toBe(true);
  const revision=(cfg.result as {revision:string}).revision;
  const mission={missionId:'12345678-1234-4234-8234-123456789022',title:'Revisar estoque',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:revision};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(false);
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission:{...mission,browserRead:true},confirmed:true})).ok).toBe(true);
  await service.processScheduledWork();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({missions:[{browserRead:true,status:'WAITING_BROWSER',collections:[{status:'QUEUED'}]}]});
  const claim=await call('director.collection.claim',{});expect(claim.result).toMatchObject({job:{accountId,url}});
  // Synthetic audit fixture for a real, scoped collection job; no commercial evidence.
  const jobId=(claim.result as {job:{id:string}}).job.id;
  const owner=db.row<{user_id:string}>('SELECT user_id FROM autonomous_missions WHERE id=?',mission.missionId)!.user_id;
  const auditFixture={accountId,layoutHash:'a'.repeat(64),visualRevision:revision};
  db.db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,result,after_json) VALUES(?,?,'DIRECTOR_QWEN_ATTEMPT','director_collection',?,'STARTED',?)").run(new Date().toISOString(),owner,jobId,JSON.stringify(auditFixture));
  db.db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,result,after_json) VALUES(?,?,'DIRECTOR_QWEN_ADVICE','director_collection',?,'OK',?)").run(new Date().toISOString(),owner,jobId,JSON.stringify({...auditFixture,attempted:true,state:'INCONCLUSIVE',elapsedMs:42}));
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({usage:{advisorAttempts:1,advisorToday:1,advisorInconclusive:1,advisorElapsedMs:42,advisorDailyLimit:5,externalAiAllowed:false}});
  const {missionAdvisorGate}=await import('../src/ai/autonomous-model-budget');
  expect(missionAdvisorGate(db,jobId,owner,accountId,auditFixture.layoutHash,revision)).toBe('ELIGIBLE');
  // Expired claimed collection must pause on the next scheduler pass, not
  // after the next recurrence. This fixture changes only the clock in SQLite.
  db.db.prepare("UPDATE director_collections SET claimed_at=? WHERE id=?").run(new Date(Date.now()-31*60000).toISOString(),jobId);
  db.db.prepare("UPDATE autonomous_missions SET next_at=? WHERE id=?").run(new Date(Date.now()+12*3600000).toISOString(),mission.missionId);
  await service.processScheduledWork();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({missions:[{enabled:false,status:'PAUSED',pauseReason:'PLAN_REVIEW',collections:[{status:'REVIEW',reason:'MISSION_COLLECTION_TIMEOUT'}]}],lessons:[{reason:'PLAN_REVIEW',count:1,automaticRetry:false}]});


  expect((await call('autonomous.update',{action:'STOP',accountId,missionId:mission.missionId,confirmed:true})).ok).toBe(true);
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({missions:[{enabled:false,collections:[{status:'REVIEW',reason:'MISSION_COLLECTION_TIMEOUT'}]}]});
  expect((await call('director.collection.claim',{})).result).toEqual({job:null});
 });
 it('persists a scoped reusable skill and automatically retrieves related context for its mission',async()=>{
  const accountId='jarvis-skill',listingId='jarvis-skill-list',at=new Date().toISOString();
  seedImportAccount(accountId);seedImportAccount('jarvis-skill-other');
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const skill={action:'SAVE_SKILL',accountId,skillId:'12345678-1234-4234-8234-123456789023',expectedRevision:null,title:'Revisar estoque',days:30,cadenceMinutes:60,confirmed:true};
  const saved=await call('autonomous.update',skill);expect(saved.ok,JSON.stringify(saved.error)).toBe(true);
  expect((await call('autonomous.update',{...skill,script:'code'})).ok).toBe(false);
  expect((await call('autonomous.status',{accountId:'jarvis-skill-other'})).result).toMatchObject({customSkills:[]});
  const note={action:'REMEMBER',accountId,noteId:'12345678-1234-4234-8234-123456789024',expectedRevision:null,category:'GOAL',body:'Revisar estoque toda semana',confirmed:true};
  expect((await call('autonomous.update',note)).ok).toBe(true);
  const cfg=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,objectives:[{goal:'STOCK',weight:80}],maxSpecialists:2},confirmed:true});expect(cfg.ok).toBe(true);
  const revision=(cfg.result as {revision:string}).revision;
  const mission={missionId:'12345678-1234-4234-8234-123456789025',title:skill.title,listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:revision};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({customSkills:[{id:skill.skillId,title:skill.title}],missions:[{recalledContext:[{id:note.noteId}]}]});
  const skillRevision=(saved.result as {customSkills:Array<{revision:string}>}).customSkills[0]!.revision;
  expect((await call('autonomous.update',{action:'DELETE_SKILL',accountId,skillId:skill.skillId,expectedRevision:skillRevision,confirmed:true})).result).toMatchObject({customSkills:[],missions:[{id:mission.missionId,enabled:true}]});
 });
});

describe('Jarvis parallel Director integration',()=>{
 it('recovers a missing worker once with the guarded sequential engine and persists one receipt',async()=>{
  const accountId='jarvis-worker-recovery',listingId='jarvis-worker-recovery-list',at=new Date().toISOString();
  seedImportAccount(accountId);
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const config=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,objectives:[{goal:'PROFIT',weight:100}],maxSpecialists:2},confirmed:true});expect(config.ok).toBe(true);
  const mission={missionId:'12345678-1234-4234-8234-123456789063',title:'Recuperar especialistas',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:(config.result as {revision:string}).revision};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build('ok',dir,join(dir,'missing-worker.cjs'));
  const cycle=await service.processScheduledWork();expect(cycle.errors).toEqual([]);
  const step=db.row<{id:string;result_json:string;status:string}>('SELECT s.id,s.result_json,s.status FROM director_plan_steps s JOIN director_plans p ON p.id=s.plan_id WHERE p.account_id=?',accountId)!;
  expect(step.status).toBe('COMPLETED');
  expect(JSON.parse(step.result_json)).toMatchObject({analyses:[{parallelExecution:{mode:'LOCAL_SEQUENTIAL_RECOVERY',threadIds:[],externalCallsMade:0},directorRouting:{externalCallsMade:0}}]});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(2);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
  await service.processScheduledWork();
  expect(db.row('SELECT result_json FROM director_plan_steps WHERE id=?',step.id)).toMatchObject({result_json:step.result_json});
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(2);
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE action='AUTONOMOUS_WORKER_RECOVERED' AND entity_id=?",step.id)?.n).toBe(1);
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({engineeringBriefs:[{reason:'WORKER_RECOVERED',count:1,requiresReview:true}]});
 },20000);
 it('persists real worker receipts after restart and keeps local transactions idempotent',async()=>{
  const {buildSync}=await import('esbuild');
  const {fileURLToPath}=await import('node:url');
  const worker=join(dir,'parallel-worker.cjs');
  buildSync({entryPoints:[fileURLToPath(new URL('../src/ai/parallel-agent-worker.ts',import.meta.url))],outfile:worker,bundle:true,platform:'node',target:'node22',format:'cjs'});
  const accountId='jarvis-parallel',listingId='jarvis-parallel-list',at=new Date().toISOString();
  seedImportAccount(accountId);
  db.db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listingId,accountId,'mercado_livre','MLB1234567','Fixture','ACTIVE',at,at);
  const config=await call('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,objectives:[{goal:'PROFIT',weight:100}],maxSpecialists:2},confirmed:true});expect(config.ok).toBe(true);
  const revision=(config.result as {revision:string}).revision;
  const note={action:'REMEMBER',accountId,noteId:'12345678-1234-4234-8234-123456789036',expectedRevision:null,category:'CONSTRAINT',body:'Não alterar preços',confirmed:true};
  expect((await call('autonomous.update',note)).ok).toBe(true);
  const mission={missionId:'12345678-1234-4234-8234-123456789035',title:'Revisar margem',listingIds:[listingId],days:30,cadenceMinutes:60,startsAt:at,expectedRevision:revision};
  expect((await call('autonomous.update',{action:'CREATE',accountId,mission,confirmed:true})).ok).toBe(true);
  db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build('ok',dir,worker);
  const cycle=await service.processScheduledWork();expect(cycle.errors).toEqual([]);
  await service.processScheduledWork();
  const row=db.row<{result_json:string;status:string}>('SELECT s.result_json,s.status FROM director_plan_steps s JOIN director_plans p ON p.id=s.plan_id WHERE p.account_id=?',accountId)!;
  expect(row.status).toBe('COMPLETED');
  const result=JSON.parse(row.result_json);
  expect(result.analyses[0].parallelExecution).toMatchObject({mode:'LOCAL_WORKERS',externalCallsMade:0});
  expect(new Set(result.analyses[0].parallelExecution.threadIds).size).toBe(2);
  expect(result.analyses[0].missionContext).toMatchObject({requiresConstraintReview:true,relatedNotes:[{id:note.noteId,category:'CONSTRAINT'}]});
  expect(result.analyses[0].director.finalAction).toBeNull();
  expect(result.analyses[0].directorRouting).toMatchObject({geminiWeb:'DISABLED',apiFallback:'DISABLED_OR_NO_KEY',externalCallsMade:0});
  expect(row.result_json).not.toContain(note.body);
  expect((await call('autonomous.status',{accountId})).result).toMatchObject({usage:{completed:1,parallel:1,externalAiAllowed:false}});
  const status=(await call('autonomous.status',{accountId})).result as {suggestions:Array<{id:string;fingerprint:string;sourceCount:number}>};
  const suggestion=status.suggestions.find(k=>k.id==='SUGGEST_EVIDENCE')!;
  expect(suggestion.sourceCount).toBe(1);
  const skillId='12345678-1234-4234-8234-123456789037';
  const approve={action:'APPROVE_SUGGESTION',accountId,suggestionId:suggestion.id,fingerprint:suggestion.fingerprint,skillId,confirmed:true};
  expect((await call('autonomous.update',{...approve,fingerprint:'0'.repeat(64)})).ok).toBe(false);
  expect((await call('autonomous.update',{...approve,confirmed:false})).ok).toBe(false);
  expect((await call('autonomous.update',approve)).result).toMatchObject({customSkills:[{id:skillId,title:'Revisar evidências faltantes'}]});
  expect((await call('autonomous.update',approve)).ok).toBe(true);
  expect(db.row<{n:number}>("SELECT COUNT(*) n FROM audit_log WHERE action='AUTONOMOUS_SUGGESTION_APPROVED' AND entity_id=?",skillId)?.n).toBe(1);
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_missions WHERE account_id=?',accountId)?.n).toBe(1);


  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId)?.n).toBe(2);
  expect(db.row<{n:number}>('SELECT COUNT(*) n FROM autonomous_mission_batches')?.n).toBe(1);
 },20000);
});

it('lote avançado manual vencido termina sem redespacho e preserva progresso confirmado',async()=>{
 seedImportAccount('acct-advanced-timeout');
 const req={scope:'ACCOUNT',accountId:'acct-advanced-timeout',browserRequest:true,collectionMode:'ADVANCED_LISTINGS'};
 const first=(await call('sync.createAll',req)).result as {batchId:string};
 db.db.prepare("UPDATE sync_batches SET requested_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(first.batchId);
 expect((await call('sync.claimBrowserRequest',{})).result).toEqual({claimed:false});
 const old=(await call('sync.list',{batchId:first.batchId})).result as any;
 expect(old.batch.status).toBe('FAILED');
 expect(old.accounts[0]).toMatchObject({status:'FAILED',pages_scanned:0,pages_succeeded:0,error:expect.stringContaining('TIMEOUT_AGUARDANDO_EXTENSAO')});
 const second=(await call('sync.createAll',req)).result as {batchId:string};
 const scope={batchId:second.batchId,accountId:req.accountId};
 const lease=(await call('sync.claimAccount',scope)).result as {leaseToken:string};
 const url='https://vendedores.mercadolivre.com.br/anuncios';
 const pages=[{page:1,pageKind:'seller_listings',url,listingFingerprint:'a'.repeat(64),listingIds:['MLB123456'],filterSignature:'',ok:true}];
 expect((await call('sync.accountProgress',{...scope,leaseToken:lease.leaseToken,pagesScanned:1,pagesSucceeded:1,pages,seenUrls:[url],pendingLinks:[{url,label:'retomada'}],maxPages:5,unsupportedLinks:true})).ok).toBe(true);
 db.db.prepare("UPDATE sync_batch_accounts SET lease_expires_at='2000-01-01T00:00:00.000Z',progress_updated_at='2000-01-01T00:00:00.000Z' WHERE batch_id=?").run(second.batchId);
 expect((await call('sync.claimBrowserRequest',{})).result).toEqual({claimed:false});
 const result=(await call('sync.list',{batchId:second.batchId})).result as any;
 expect(result.batch.status).toBe('PARTIAL');
 expect(result.accounts[0]).toMatchObject({status:'PARTIAL',pages_scanned:1,pages_succeeded:1,error:expect.stringContaining('TIMEOUT_RESERVA_EXPIRADA')});
 expect(result.pageRuns).toHaveLength(1);
 expect((await call('sync.claimAccount',scope)).result).toMatchObject({claimed:false});
 expect((await call('sync.completeAccount',{...scope,leaseToken:lease.leaseToken,status:'FAILED'})).ok).toBe(false);
 const retry=(await call('sync.retryFailed',{batchId:second.batchId,browserRequest:true})).result as {batchId:string};
 const resumed=(await call('sync.list',{batchId:retry.batchId})).result as any;
 expect(resumed.batch.logical_batch_id).toBe(second.batchId);
 expect(resumed.pageRuns).toHaveLength(1);
 expect(JSON.parse(resumed.accounts[0].progress_json).pages).toEqual([expect.objectContaining(pages[0])]);
});

it('exporta a mesma execução pública para JSON, XLSX e PDF sem usar preços de outra captura',async()=>{
 const accountId='public-report-a',other='public-report-b';seedImportAccount(accountId);seedImportAccount(other);
 const own=await call('competitor.ownProduct.upsert',{accountId,marketplace:'mercado_livre',title:'Capacete sintético',brand:'Marca CI',researchOnly:true});
 const ownProductId=(own.result as {id:string}).id;
 const capture={accountId,ownProductId,marketplace:'mercado_livre',sourceUrl:'https://lista.mercadolivre.com.br/capacete',observedAt:new Date().toISOString(),candidates:[{externalId:'MLB987654',title:'Capacete sintético',url:'https://produto.mercadolivre.com.br/MLB-987654-capacete',priceCents:0,sponsored:null,observedOrder:1},{externalId:'MLB987655',title:'Outra variante sintética',url:'https://produto.mercadolivre.com.br/MLB-987655-capacete',priceCents:null,sponsored:null,observedOrder:2}]};
 const observed=await call('competitor.capturePublicSearch',capture);expect(observed.ok).toBe(true);
 const publicSearchRunId=(observed.result as {runId:string}).runId;
 expect((await call('competitor.capturePublicSearch',{...capture,observedAt:new Date().toISOString(),candidates:[{...capture.candidates[0],priceCents:12000}]})).ok).toBe(true);
 const input={type:'CONCORRENCIA',accountId,publicSearchRunId};
 const results=[];
 for(const format of ['json','xlsx','pdf']){
  const result=await call('report.export',{...input,format});expect(result.ok,JSON.stringify(result.error)).toBe(true);
  const report=result.result as any;results.push(report);
  expect(report.summary).toMatchObject({publicSearchRunId,observedCards:2,distinctIds:2,coverageVerified:false});
  expect(report.rows).toMatchObject([{external_id:'MLB987654',price_cents:0,fullPriceCents:null,pixPriceCents:null,couponPriceCents:null},{external_id:'MLB987655',price_cents:null}]);
 }
 expect(results[0].rows).toEqual(results[1].rows);expect(results[0].rows).toEqual(results[2].rows);
 expect(results[0].summary).toEqual(results[2].summary);
 expect(Buffer.from(results[2].pdfBase64,'base64').subarray(0,5).toString()).toBe('%PDF-');
 expect((await call('report.export',{...input,accountId:other})).ok).toBe(false);
 expect((await call('report.export',{...input,days:30})).ok).toBe(false);
});

it('separa falhas IPC de bloqueios, limita a janela e omite motivos livres e payloads',async()=>{
 const at=new Date(Date.now()-1000).toISOString(),old=new Date(Date.now()-25*3600000).toISOString();
 const insert=db.db.prepare("INSERT INTO audit_log(at,action,entity,entity_id,result,reason) VALUES(?,'IPC_COMMAND','ipc',?,?,?)");
 insert.run(at,'fixture.validation','FAILED','VALIDATION_ERROR');
 insert.run(at,'fixture.validation','FAILED','VALIDATION_ERROR');
 insert.run(at,'fixture.guard','DENIED','EMERGENCY_STOP');
 insert.run(at,'fixture.handler','FAILED','token=fixture-sensitive-not-for-display');
 insert.run(old,'fixture.old','FAILED','HANDLER_ERROR');
 const result=await call('control.health.get',{integrity:false});expect(result.ok).toBe(true);
 const health=result.result as any;
 expect(health.thresholds).toMatchObject({failureLimit:20,failureWindowHours:24});
 expect(health.checks.find((x:any)=>x.key==='ipc_failures').value).toBe(3);
 expect(health.ipcDiagnostics).toMatchObject({failed:3,denied:1,byCommand:expect.arrayContaining([
 {method:'fixture.validation',result:'FAILED',reason:'VALIDATION_ERROR',count:2,lastAt:at},
 {method:'fixture.guard',result:'DENIED',reason:'EMERGENCY_STOP',count:1,lastAt:at},
 {method:'fixture.handler',result:'FAILED',reason:'UNCLASSIFIED',count:1,lastAt:at}
 ])});
 expect(JSON.stringify(health.ipcDiagnostics)).not.toContain('fixture-sensitive-not-for-display');
 expect(JSON.stringify(health.ipcDiagnostics)).not.toContain('fixture.old');
});


it('lista filas por loja sem cruzar lotes e permite reservas simultâneas de lojas diferentes',async()=>{
 const a='queue-scope-a',b='queue-scope-b';seedImportAccount(a);seedImportAccount(b);
 const create=async(accountId:string)=>(await call('sync.createAll',{scope:'ACCOUNT',accountId,browserRequest:true})).result as {batchId:string};
 const first=await create(a),second=await create(b);
 const ids=async(accountId:string)=>(await call('sync.list',{accountId})).result as Array<{id:string}>;
 expect((await ids(a)).map(x=>x.id)).toEqual([first.batchId]);
 expect((await ids(b)).map(x=>x.id)).toEqual([second.batchId]);
 expect(await ids('unknown-store')).toEqual([]);
 const claimA=(await call('sync.claimAccount',{batchId:first.batchId,accountId:a})).result as {claimed:boolean;leaseToken:string};
 const claimB=(await call('sync.claimAccount',{batchId:second.batchId,accountId:b})).result as {claimed:boolean;leaseToken:string};
 expect(claimA.claimed).toBe(true);expect(claimB.claimed).toBe(true);
 expect(claimA.leaseToken).not.toBe(claimB.leaseToken);
 expect((await call('sync.claimAccount',{batchId:first.batchId,accountId:b})).result).toMatchObject({claimed:false});
 expect((await call('sync.claimAccount',{batchId:second.batchId,accountId:a})).result).toMatchObject({claimed:false});
});

it('persiste registros manuais do Radar com autoria e escopo, sem transformar premissas em score',async()=>{
 const accountId='radar-a',other='radar-b';seedImportAccount(accountId);seedImportAccount(other);
 const scope={accountId,marketplace:'mercado_livre',confirmed:true,evidenceRef:'relatorio sintetico CI'};
 const snapshot={...scope,category:'Capacetes CI',minPriceCents:0,medianPriceCents:null,maxPriceCents:15000,observedListings:3};
 const opportunity={...scope,term:'Nicho CI',demand:0,competition:null,marginPct:-5};
 const a=await call('market.categorySnapshot.record',snapshot),b=await call('market.opportunity.record',opportunity);
 expect(a.ok,JSON.stringify(a.error)).toBe(true);expect(b.ok,JSON.stringify(b.error)).toBe(true);
 const ai=(a.result as {id:string}).id,bi=(b.result as {id:string}).id;
 const row=db.row<any>('SELECT * FROM category_snapshots WHERE id=?',ai)!;
 expect(row).toMatchObject({account_id:accountId,source_class:'F_USER_INPUT',sample_size:3});
 expect(JSON.parse(row.data_json)).toMatchObject({minPriceCents:0,medianPriceCents:null,maxPriceCents:15000,classification:'MANUAL_UNVERIFIED'});
 const opp=db.row<any>('SELECT * FROM product_opportunities WHERE id=?',bi)!;
 expect(opp.account_id).toBe(accountId);expect(JSON.parse(opp.validation_plan_json)).toMatchObject({demand:0,competition:null,marginPct:-5,sourceClass:'F_USER_INPUT'});
 expect(db.row('SELECT score,confidence FROM opportunity_scores WHERE product_opportunity_id=?',bi)).toMatchObject({score:null,confidence:null});
 const audit=db.rows<any>("SELECT entity_id,actor_user_id,account_id,correlation_id FROM audit_log WHERE action IN ('MARKET_CATEGORY_RECORD','MARKET_OPPORTUNITY_RECORD')");
 expect(audit).toHaveLength(2);expect(audit.every(r=>r.account_id===accountId&&r.actor_user_id&&r.correlation_id)).toBe(true);
 expect(JSON.parse(row.data_json).recordedBy).toBe(audit.find(r=>r.entity_id===ai).actor_user_id);
 expect((await call('market.categorySnapshot',{accountId,marketplace:'mercado_livre',category:snapshot.category})).result).toHaveLength(1);
 expect((await call('market.categorySnapshot',{accountId:other,marketplace:'mercado_livre',category:snapshot.category})).result).toEqual([]);
 expect((await call('market.opportunities',{accountId:other})).result).toEqual([]);
 expect((await call('market.opportunities',{})).result).toEqual([]);
 expect((await call('market.categorySnapshot.record',{...snapshot,marketplace:'shopee'})).ok).toBe(false);
 expect((await call('market.categorySnapshot.record',{...snapshot,minPriceCents:20000})).ok).toBe(false);
 expect((await call('market.opportunity.record',{...opportunity,demand:101})).ok).toBe(false);
 expect((await call('market.opportunity.record',{...opportunity,confirmed:false})).ok).toBe(false);
 const {hash,salt}=hashPassword('senha-radar-view-123');
 db.db.prepare('INSERT INTO users(id,email,display_name,role,password_hash,password_salt,is_active,created_at) VALUES(?,?,?,?,?,?,1,?)').run('radar-view','radar-view@local.test','Viewer','visualizador',hash,salt,new Date().toISOString());
 const login=await service.handle({id:'l',protocolVersion:1,method:'auth.login',payload:{email:'radar-view@local.test',password:'senha-radar-view-123'}});
 const viewerToken=(login.result as {token:string}).token;
 for(const [method,payload] of [['market.categorySnapshot.record',snapshot],['market.opportunity.record',opportunity]] as const){
  const denied=await service.handle({id:'v',protocolVersion:1,method,payload,token:viewerToken});expect(denied.error?.code).toBe('FORBIDDEN');
 }
 db.db.exec("CREATE TRIGGER reject_radar_audit BEFORE INSERT ON audit_log WHEN NEW.action='MARKET_CATEGORY_RECORD' BEGIN SELECT RAISE(ABORT,'audit offline'); END");
 expect((await call('market.categorySnapshot.record',snapshot)).ok).toBe(false);
 db.db.exec('DROP TRIGGER reject_radar_audit');
 expect(db.rows('SELECT id FROM category_snapshots')).toHaveLength(1);
 expect(db.rows('SELECT id FROM product_opportunities')).toHaveLength(1);
 db.close();db=new LocalDatabase({file:join(dir,'test.db')});db.migrate();service=build();
 expect(db.row('SELECT id FROM category_snapshots WHERE id=?',ai)).toMatchObject({id:ai});
 expect(db.row('SELECT id FROM product_opportunities WHERE id=?',bi)).toMatchObject({id:bi});
});
