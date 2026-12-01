import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
export const marketChannels=['mercado_livre','shopee','amazon'] as const;
export const marketFeatures=['hunter','underserved','trends','crossChannel','newCompetitors','complaints'] as const;
const count=z.number().int().min(0).max(1000000000);
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00.000Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;},'data inválida');
export const marketPolicySchema=z.object({
 enabled:z.boolean(),features:z.array(z.enum(marketFeatures)).max(6).refine(v=>new Set(v).size===v.length),
 days:z.number().int().min(7).max(90),minSearches:count,minOffers:z.number().int().min(1).max(1000000000),
 minSearchesPerOffer:z.number().finite().min(0).max(1000000000),
 trendIncreasePct:z.number().finite().min(0).max(10000),
 minReviewSample:z.number().int().min(1).max(1000000),minComplaintPct:z.number().min(0).max(100),
 minSearchRuns:z.number().int().min(1).max(100),
}).strict();
export type MarketPolicy=z.infer<typeof marketPolicySchema>;
export const defaultMarketPolicy=():MarketPolicy=>({enabled:false,features:[...marketFeatures],days:30,minSearches:100,minOffers:3,minSearchesPerOffer:10,trendIncreasePct:20,minReviewSample:30,minComplaintPct:15,minSearchRuns:2});
export const marketPolicyKey=(accountId:string)=>'lord_control:market_research:'+JSON.stringify(accountId);
export function readMarketPolicy(db:LocalDatabase,accountId:string){
 const row=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',marketPolicyKey(accountId));
 return row?z.object({revision:z.string().uuid(),policy:marketPolicySchema}).strict().parse(JSON.parse(row.value_json)):{revision:null,policy:defaultMarketPolicy()};
}
export const researchSchema=z.object({
 topic:z.string().trim().min(2).max(160),marketplace:z.enum(marketChannels),
 method:z.string().trim().min(5).max(240),
 periodStart:day,periodEnd:day,evidenceRef:z.string().trim().min(5).max(400),
 metrics:z.object({searches:count.nullable(),activeOffers:count.nullable(),
 reviewsSample:count.nullable(),complaintReviews:count.nullable(),
 themes:z.array(z.object({label:z.string().trim().min(2).max(100),count}).strict()).max(20),
 }).strict(),
}).strict().superRefine((v,c)=>{
 const m=v.metrics,days=(Date.parse(v.periodEnd)-Date.parse(v.periodStart))/86400000;
 if(days<1||days>90||Date.parse(v.periodEnd)>Date.now())c.addIssue({code:'custom',message:'janela UTC exclusiva de fim deve estar encerrada e ter 1–90 dias'});
 if(m.searches===null&&m.activeOffers===null&&m.reviewsSample===null)c.addIssue({code:'custom',message:'informe ao menos uma métrica observada'});
 if(m.reviewsSample===null&&(m.complaintReviews!==null||m.themes.length)||m.complaintReviews!==null&&m.complaintReviews>(m.reviewsSample??0)||m.themes.some(t=>t.count>(m.complaintReviews??0)))c.addIssue({code:'custom',message:'amostra e contagens de reclamações inconsistentes'});
 if(new Set(m.themes.map(t=>topicKey(t.label))).size!==m.themes.length)c.addIssue({code:'custom',message:'temas duplicados'});
});
export type Research=z.infer<typeof researchSchema>;
export const topicKey=(v:string)=>v.normalize('NFKC').toLocaleLowerCase('pt-BR').trim().replace(/\s+/g,' ');
export function marketWindows(end:string,days:number){
 const e=Date.parse(end+'T00:00:00.000Z');
 if(!Number.isFinite(e)||new Date(e).toISOString().slice(0,10)!==end||e>Date.now())throw Error('fim UTC inválido ou futuro');
 const d=(t:number)=>new Date(t).toISOString().slice(0,10);
 return {previousStart:d(e-2*days*86400000),currentStart:d(e-days*86400000),end};
}
export type ResearchRow=Research & {id:string;topicKey:string;sourceClass:'F_USER_INPUT'};
export type Signal={feature:typeof marketFeatures[number];topic:string;marketplace:string;status:string;value:number|null;unit:string;evidenceIds:string[];detail:string};
export function researchSignals(rows:ResearchRow[],policy:MarketPolicy,windows:ReturnType<typeof marketWindows>):Signal[]{
 if(!policy.enabled)return [];
 const active=new Set(policy.features);
 const current=rows.filter(r=>r.periodStart===windows.currentStart&&r.periodEnd===windows.end);
 const prior=new Map(rows.filter(r=>r.periodStart===windows.previousStart&&r.periodEnd===windows.currentStart).map(r=>[JSON.stringify([r.topicKey,r.marketplace,r.method]),r]));
 const result:Signal[]=[];
 const ratios=new Map<string,Array<{r:ResearchRow;ratio:number}>>();
 for(const r of current){
  const m=r.metrics,ratio=m.searches!==null&&m.activeOffers!==null&&m.activeOffers>=policy.minOffers?m.searches/m.activeOffers:null;
  const push=(feature:Signal['feature'],status:string,value:number|null,unit:string,detail:string,ids=[r.id])=>{if(active.has(feature))result.push({feature,topic:r.topic,marketplace:r.marketplace,status,value,unit,evidenceIds:ids,detail});};
  const enough=ratio!==null&&m.searches!>=policy.minSearches;
  if(enough){
   push('hunter',ratio>=policy.minSearchesPerOffer?'RESEARCH_CANDIDATE':'BELOW_THRESHOLD',ratio,'buscas/oferta','Indicador de triagem; não estima vendas, margem ou demanda futura.');
   push('underserved',ratio>=policy.minSearchesPerOffer?'SUPPLY_GAP_SIGNAL':'BELOW_THRESHOLD',ratio,'buscas/oferta','Oferta ativa informada e buscas do mesmo escopo; não demonstra mercado mal atendido.');
   const key=JSON.stringify([r.topicKey,r.method]);const group=ratios.get(key)??[];group.push({r,ratio});ratios.set(key,group);
  }else{
   push('hunter','INSUFFICIENT_EVIDENCE',null,'buscas/oferta','Buscas ou oferta ausente/abaixo da amostra mínima.');
   push('underserved','INSUFFICIENT_EVIDENCE',null,'buscas/oferta','Sem denominador de oferta válido.');
  }
  const p=prior.get(JSON.stringify([r.topicKey,r.marketplace,r.method]));
  const delta=p&&p.metrics.searches!==null&&p.metrics.searches>0&&p.metrics.searches>=policy.minSearches&&m.searches!==null&&m.searches>=policy.minSearches?(m.searches-p.metrics.searches)/p.metrics.searches*100:null;
  push('trends',delta===null?'INSUFFICIENT_EVIDENCE':delta>=policy.trendIncreasePct?'EMERGING_SIGNAL':'BELOW_THRESHOLD',delta,'%','Variação entre janelas iguais, mesma metodologia declarada; não é previsão.',p?[r.id,p.id]:[r.id]);
  const rate=m.reviewsSample!==null&&m.reviewsSample>=policy.minReviewSample&&m.complaintReviews!==null?m.complaintReviews/m.reviewsSample*100:null;
  push('complaints',rate===null?'INSUFFICIENT_EVIDENCE':rate>=policy.minComplaintPct?'COMPLAINT_SIGNAL':'BELOW_THRESHOLD',rate,'% da amostra',rate===null?'Amostra de avaliações de concorrentes insuficiente.':'Temas informados (podem se sobrepor): '+m.themes.map(t=>t.label+': '+t.count).join('; '));
 }
 if(active.has('crossChannel'))for(const group of ratios.values()){
  if(group.length<2)continue;
  const sorted=[...group].sort((a,b)=>b.ratio-a.ratio||a.r.marketplace.localeCompare(b.r.marketplace));
  const top=sorted[0]!,bottom=sorted[sorted.length-1]!;
  result.push({feature:'crossChannel',topic:top.r.topic,marketplace:top.r.marketplace,status:top.ratio>bottom.ratio?'CHANNEL_RESEARCH_SIGNAL':'TIED',value:top.ratio-bottom.ratio,unit:'diferença buscas/oferta',evidenceIds:sorted.map(x=>x.r.id),detail:'Comparação de canais pela mesma metodologia declarada; não comprova equivalência de audiência, custos ou viabilidade.'});
 }
 return result;
}
/** Newly observed public cards, not new sellers or launch dates. Scope is collection, not SERP rank. */
export function newObservedCompetitors(db:LocalDatabase,accountId:string,w:ReturnType<typeof marketWindows>,minRuns:number){
 const begin=w.previousStart+'T00:00:00.000Z',middle=w.currentStart+'T00:00:00.000Z',end=w.end+'T00:00:00.000Z';
 return db.rows<{ownProductId:string;marketplace:string;candidateId:string;externalId:string;title:string;firstCurrent:string;baselineRuns:number;currentRuns:number}>(`
 WITH scoped AS (
 SELECT o.own_product_id,o.marketplace,o.candidate_id,o.observed_at,o.source_url,o.title
 FROM competitor_public_search_observations o JOIN own_products p ON p.id=o.own_product_id AND p.account_id=o.account_id
 JOIN competitor_candidates c ON c.id=o.candidate_id AND c.own_product_id=o.own_product_id AND c.marketplace=o.marketplace
 WHERE o.account_id=? AND o.observed_at>=? AND o.observed_at<?
 ), runs AS (
 SELECT own_product_id,marketplace,COUNT(DISTINCT CASE WHEN observed_at<? THEN observed_at||'|'||source_url END) baselineRuns,COUNT(DISTINCT CASE WHEN observed_at>=? THEN observed_at||'|'||source_url END) currentRuns
 FROM scoped GROUP BY own_product_id,marketplace
 ), candidates AS (
 SELECT own_product_id,marketplace,candidate_id,MIN(CASE WHEN observed_at>=? THEN observed_at END) firstCurrent,MAX(CASE WHEN observed_at<? THEN 1 ELSE 0 END) inBaseline
 FROM scoped GROUP BY own_product_id,marketplace,candidate_id
 )
 SELECT s.own_product_id ownProductId,s.marketplace,s.candidate_id candidateId,c.external_id externalId,(SELECT MIN(o.title) FROM scoped o WHERE o.own_product_id=s.own_product_id AND o.marketplace=s.marketplace AND o.candidate_id=s.candidate_id AND o.observed_at=s.firstCurrent) title,s.firstCurrent,r.baselineRuns,r.currentRuns
 FROM candidates s JOIN runs r ON r.own_product_id=s.own_product_id AND r.marketplace=s.marketplace
 JOIN competitor_candidates c ON c.id=s.candidate_id
 WHERE s.inBaseline=0 AND s.firstCurrent IS NOT NULL AND r.baselineRuns>=? AND r.currentRuns>=?
 ORDER BY s.firstCurrent DESC,s.candidate_id LIMIT 1001`,accountId,begin,end,middle,middle,middle,middle,minRuns,minRuns);
}
