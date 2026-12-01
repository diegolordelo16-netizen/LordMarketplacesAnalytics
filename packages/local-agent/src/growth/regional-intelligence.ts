import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {freightRegions} from './freight-intelligence';
const regions=[...freightRegions,'UNKNOWN'] as const;
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const count=z.number().int().min(0).max(1000000000);
const money=z.number().int().min(0).max(1000000000000);
const pct=z.number().finite().min(0).max(100);
export const regionalPolicySchema=z.object({enabled:z.boolean(),maxDays:z.number().int().min(1).max(366),minOrders:count.min(1),minVisits:count.min(1),minCoveragePct:pct,minMarginPct:z.number().finite().min(-100).max(100),minGapPp:pct.min(0.01)}).strict();
export type RegionalPolicy=z.infer<typeof regionalPolicySchema>;
export const defaultRegional=():RegionalPolicy=>({enabled:false,maxDays:90,minOrders:10,minVisits:100,minCoveragePct:90,minMarginPct:10,minGapPp:5});
export const regionalKey=(accountId:string)=>'lord_control:regional_intelligence:'+JSON.stringify(accountId);
export function readRegional(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',regionalKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:regionalPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultRegional()};
}
const aggregate=z.object({orders:count,visits:count.nullable(),netRevenueCents:money,totalCostsCents:money}).strict();
const group=aggregate.extend({region:z.enum(regions)}).strict();
export const regionalInputSchema=z.object({listingId:z.string().min(1).max(200),from:date,to:date,scope:z.string().trim().min(5).max(400),reference:z.string().trim().min(5).max(400),method:z.string().trim().min(5).max(400),total:aggregate,groups:z.array(group).length(6),comparableConfirmed:z.literal(true),completeCostsConfirmed:z.literal(true),distinctRegionsConfirmed:z.literal(true),attributableVisitsConfirmed:z.boolean()}).strict().superRefine((i,c)=>{
 const n=(Date.parse(i.to)-Date.parse(i.from))/day;
 if(n<1||n>366)c.addIssue({code:'custom',message:'período UTC inválido, fim exclusivo'});
 if(new Set(i.groups.map(g=>g.region)).size!==6)c.addIssue({code:'custom',message:'informe todas as cinco regiões e UNKNOWN exatamente uma vez'});
 if(i.attributableVisitsConfirmed&&[i.total,...i.groups].some(g=>g.visits!==null&&g.orders>g.visits))c.addIssue({code:'custom',message:'pedidos excedem visitas atribuíveis'});
});
export type RegionalInput=z.infer<typeof regionalInputSchema>;
export function evaluateRegional(i:RegionalInput,p:RegionalPolicy){
 if(!p.enabled)throw Error('regional desativado');
 if((Date.parse(i.to)-Date.parse(i.from))/day>p.maxDays)throw Error('janela acima do limite');
 const sum=(key:'orders'|'netRevenueCents'|'totalCostsCents')=>i.groups.reduce((s,g)=>s+g[key],0);
 const salesReconciled=sum('orders')===i.total.orders;
 const financeReconciled=sum('netRevenueCents')===i.total.netRevenueCents&&sum('totalCostsCents')===i.total.totalCostsCents;
 const visitsReconciled=i.total.visits!==null&&i.groups.every(g=>g.visits!==null)&&i.groups.reduce((s,g)=>s+(g.visits??0),0)===i.total.visits;
 const unknown=i.groups.find(g=>g.region==='UNKNOWN')!;
 const orderCoveragePct=salesReconciled&&i.total.orders>0?100*(i.total.orders-unknown.orders)/i.total.orders:null;
 const visitCoveragePct=visitsReconciled&&i.total.visits!>0?100*(i.total.visits!-unknown.visits!)/i.total.visits!:null;
 const salesCovered=orderCoveragePct!==null&&orderCoveragePct>=p.minCoveragePct;
 const demandCovered=visitCoveragePct!==null&&visitCoveragePct>=p.minCoveragePct;
 const comparable=salesCovered&&demandCovered&&financeReconciled&&i.attributableVisitsConfirmed;
 const rows=i.groups.map(g=>{
  const known=g.region!=='UNKNOWN',sample=known&&g.orders>=p.minOrders,visitSample=known&&g.visits!==null&&g.visits>=p.minVisits;
  const orderSharePct=known&&salesCovered?100*g.orders/i.total.orders:null;
  const visitSharePct=known&&demandCovered&&g.visits!==null?100*g.visits/i.total.visits!:null;
  const profitCents=sample&&salesReconciled&&financeReconciled?g.netRevenueCents-g.totalCostsCents:null;
  const marginPct=profitCents!==null&&g.netRevenueCents>0?100*profitCents/g.netRevenueCents:null;
  const conversionPct=comparable&&sample&&visitSample?100*g.orders/g.visits!:null;
  const gapPp=comparable&&sample&&visitSample&&orderSharePct!==null&&visitSharePct!==null?visitSharePct-orderSharePct:null;
  const status=!known?'UNATTRIBUTED':!comparable?'COVERAGE_OR_RECONCILIATION_INSUFFICIENT':!sample||!visitSample||marginPct===null||gapPp===null?'INSUFFICIENT_SAMPLE':marginPct<p.minMarginPct?'BELOW_MARGIN':gapPp>=p.minGapPp-1e-9?'REVIEW_CANDIDATE':'WITHIN_LIMITS';
  return {...g,orderSharePct,visitSharePct,profitCents,marginPct,conversionPct,gapPp,status};
 });
 return {rows,salesReconciled,financeReconciled,visitsReconciled,orderCoveragePct,visitCoveragePct,comparable,reviewCandidates:rows.filter(x=>x.status==='REVIEW_CANDIDATE').length,source:'F_USER_INPUT',externalReconciliationVerified:false,marketDemandEstimated:false,logisticsCoverageVerified:false,causalProof:false,remoteWritesEnabled:false};
}
export function regionalReport(db:LocalDatabase,accountId:string,i:RegionalInput,p:RegionalPolicy,now=new Date()){
 if(i.to>now.toISOString().slice(0,10))throw Error('janela futura');
 const listing=db.row<{id:string;marketplace:string}>('SELECT l.id,l.marketplace FROM listings l JOIN accounts a ON a.id=l.account_id AND a.marketplace=l.marketplace WHERE l.id=? AND l.account_id=?',i.listingId,accountId);
 if(!listing)throw Error('anúncio não pertence à conta/canal');
 return {accountId,listingId:i.listingId,marketplace:listing.marketplace,from:i.from,to:i.to,scope:i.scope,reference:i.reference,method:i.method,total:i.total,...evaluateRegional(i,p)};
}
