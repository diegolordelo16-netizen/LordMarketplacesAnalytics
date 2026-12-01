import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const shift=(s:string,n:number)=>new Date(Date.parse(s+'T00:00:00Z')+n*day).toISOString().slice(0,10);
const money=z.number().int().min(0).max(1000000000).nullable();
const offer=z.object({priceCents:money,shippingCents:money,stock:z.enum(['AVAILABLE','UNAVAILABLE','UNKNOWN']),deliveryDays:z.number().int().min(0).max(365).nullable()}).strict();
export const buyBoxPolicySchema=z.object({enabled:z.boolean(),days:z.number().int().min(1).max(90),maxRecords:z.number().int().min(1).max(500),minSamples:z.number().int().min(1).max(100),minDistinctDays:z.number().int().min(1).max(90),minChangePp:z.number().finite().min(0).max(100),minTotalGapCents:z.number().int().min(0).max(1000000000)}).strict().refine(p=>p.minSamples<=p.maxRecords&&p.minDistinctDays<=Math.min(p.days,p.maxRecords),'limites de amostragem incompatíveis');
export type BuyBoxPolicy=z.infer<typeof buyBoxPolicySchema>;
export const defaultBuyBox=():BuyBoxPolicy=>({enabled:false,days:7,maxRecords:200,minSamples:3,minDistinctDays:2,minChangePp:10,minTotalGapCents:100});
export const buyBoxKey=(accountId:string)=>'lord_control:buy_box:'+JSON.stringify(accountId);
export const buyBoxInputSchema=z.object({listingId:z.string().min(1).max(200),scope:z.string().trim().min(5).max(400),method:z.string().trim().min(5).max(240),capturedAt:z.string().datetime(),reference:z.string().trim().min(5).max(400),winnerId:z.string().trim().min(1).max(200).nullable(),own:offer,winner:offer.nullable(),featuredConfirmed:z.literal(true),sameContextConfirmed:z.literal(true)}).strict().refine(x=>(x.winnerId===null)===(x.winner===null),'oferta vencedora e identificação inconsistentes');
export type BuyBoxInput=z.infer<typeof buyBoxInputSchema>;
const record=z.object({id:z.string().uuid(),observation:buyBoxInputSchema,ownExternalId:z.string().min(1),marketplace:z.string().min(1),createdAt:z.string().datetime(),createdBy:z.string().min(1)}).strict();
export type BuyBoxRecord=z.infer<typeof record>;
const stateSchema=z.object({revision:z.string().uuid(),policy:buyBoxPolicySchema,records:z.array(record).max(500)}).strict();
export function readBuyBox(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',buyBoxKey(accountId));
 return r?stateSchema.parse(JSON.parse(r.value_json)):{revision:null,policy:defaultBuyBox(),records:[] as BuyBoxRecord[]};
}
export function validateBuyBox(p:BuyBoxPolicy,records:BuyBoxRecord[],now=new Date()){
 if(records.length>p.maxRecords)throw Error('limite de registros ativos excedido');
 const seen=new Set<string>();
 for(const r of records){
  const o=r.observation,t=Date.parse(o.capturedAt);
  if(!Number.isFinite(t)||t>now.getTime())throw Error('captura inválida ou futura');
  const k=JSON.stringify([r.marketplace,o.listingId,o.scope,o.method,new Date(t).toISOString()]);
  if(seen.has(k))throw Error('captura duplicada no mesmo contexto');seen.add(k);
  if(o.winnerId===r.ownExternalId&&o.winner&&Object.keys(o.own).some(k=>o.own[k as keyof typeof o.own]!==o.winner![k as keyof typeof o.own]))throw Error('oferta própria vencedora com dados divergentes');
 }
}
export function buyBoxWindows(end:string,p:BuyBoxPolicy,now=new Date()){
 if(!date.safeParse(end).success||end>now.toISOString().slice(0,10))throw Error('fim UTC inválido ou futuro');
 return {previousStart:shift(end,-2*p.days),currentStart:shift(end,-p.days),end};
}
export function buyBoxOutcome(r:BuyBoxRecord,p:BuyBoxPolicy){
 const o=r.observation,ownership=o.winnerId===null?'NO_FEATURED_OFFER':o.winnerId===r.ownExternalId?'OWN':'OTHER';
 const total=(x:BuyBoxInput['own']|null)=>x&&x.priceCents!==null&&x.shippingCents!==null?x.priceCents+x.shippingCents:null;
 const ownTotal=total(o.own),winnerTotal=total(o.winner),gap=ownership==='OTHER'&&ownTotal!==null&&winnerTotal!==null?ownTotal-winnerTotal:null;
 const signals:string[]=[];
 if(ownership==='OTHER'&&o.winner){
  if(gap!==null&&gap>0&&gap>=p.minTotalGapCents)signals.push('HIGHER_OBSERVED_TOTAL');
  if(o.own.stock==='UNAVAILABLE'&&o.winner.stock==='AVAILABLE')signals.push('OWN_UNAVAILABLE');
  if(o.own.deliveryDays!==null&&o.winner.deliveryDays!==null&&o.own.deliveryDays>o.winner.deliveryDays)signals.push('LONGER_OBSERVED_DELIVERY');
  if(o.own.shippingCents!==null&&o.winner.shippingCents!==null&&o.own.shippingCents>o.winner.shippingCents)signals.push('HIGHER_OBSERVED_SHIPPING');
 }
 return {...r,ownership,ownTotalCents:ownTotal,winnerTotalCents:winnerTotal,totalGapCents:gap,signals,sourceClass:'F_USER_INPUT',causalProof:false};
}
type Outcome=ReturnType<typeof buyBoxOutcome>;
export function summarizeBuyBox(rows:Outcome[],p:BuyBoxPolicy){
 const own=rows.filter(r=>r.ownership==='OWN').length,other=rows.filter(r=>r.ownership==='OTHER').length,noFeatured=rows.length-own-other,withFeatured=own+other;
 const distinctDays=new Set(rows.map(r=>r.observation.capturedAt.slice(0,10))).size;
 const featuredDays=new Set(rows.filter(r=>r.ownership!=='NO_FEATURED_OFFER').map(r=>r.observation.capturedAt.slice(0,10))).size;
 const eligible=withFeatured>=p.minSamples&&featuredDays>=p.minDistinctDays;
 return {sampleCount:rows.length,distinctDays,featuredDays,own,other,noFeatured,withFeatured,eligible,ownSharePct:eligible&&withFeatured>0?own/withFeatured*100:null,latest:rows[0]??null,evidenceIds:rows.map(r=>r.id)};
}
export function buyBoxReport(cfg:ReturnType<typeof readBuyBox>,end:string,now=new Date()){
 const p=cfg.policy,w=buyBoxWindows(end,p,now);
 if(!p.enabled)return {status:'DISABLED',windows:w,rows:[],remoteWritesEnabled:false};
 const groups=new Map<string,Outcome[]>();
 for(const r of cfg.records){
  const o=r.observation,t=new Date(o.capturedAt).toISOString(),date=t.slice(0,10);
  if(date<w.previousStart||date>=w.end)continue;
  const k=JSON.stringify([r.marketplace,o.listingId,r.ownExternalId,o.scope,o.method]),g=groups.get(k)??[];
  g.push(buyBoxOutcome(r,p));groups.set(k,g);
 }
 const rows=[...groups.values()].map(g=>{
  g.sort((a,b)=>Date.parse(b.observation.capturedAt)-Date.parse(a.observation.capturedAt)||a.id.localeCompare(b.id));
  const previous=summarizeBuyBox(g.filter(r=>r.observation.capturedAt.slice(0,10)<w.currentStart),p),current=summarizeBuyBox(g.filter(r=>r.observation.capturedAt.slice(0,10)>=w.currentStart),p);
  const delta=previous.ownSharePct!==null&&current.ownSharePct!==null?current.ownSharePct-previous.ownSharePct:null;
  const first=g[0]!;
  return {listingId:first.observation.listingId,marketplace:first.marketplace,ownExternalId:first.ownExternalId,scope:first.observation.scope,method:first.observation.method,previous,current,deltaPp:delta,status:delta===null?'INSUFFICIENT_EVIDENCE':delta>0&&delta>=p.minChangePp?'OBSERVED_GAIN':delta<0&&-delta>=p.minChangePp?'OBSERVED_LOSS':'BELOW_THRESHOLD',causalProof:false};
 }).sort((a,b)=>a.listingId.localeCompare(b.listingId)||a.scope.localeCompare(b.scope)||a.method.localeCompare(b.method));
 return {status:'AVAILABLE',windows:w,rows,remoteWritesEnabled:false};
}
