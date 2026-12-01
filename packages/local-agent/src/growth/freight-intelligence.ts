import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
const day=86400000;
const money=z.number().int().min(0).max(1000000000000);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
export const freightRegions=['N','NE','CO','SE','S'] as const;
export const freightModes=['STANDARD','EXPRESS','PICKUP','OTHER'] as const;
export const freightPolicySchema=z.object({enabled:z.boolean(),maxDays:z.number().int().min(1).max(90),minOrders:z.number().int().min(1).max(1000000000),maxGroups:z.number().int().min(2).max(20),maxAdjustmentBps:z.number().int().min(0).max(10000),minGapCents:z.number().int().min(0).max(1000000000)}).strict();
export type FreightPolicy=z.infer<typeof freightPolicySchema>;
export const defaultFreight=():FreightPolicy=>({enabled:false,maxDays:30,minOrders:10,maxGroups:20,maxAdjustmentBps:3000,minGapCents:100});
export const freightKey=(accountId:string)=>'lord_control:freight_intelligence:'+JSON.stringify(accountId);
export function readFreight(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',freightKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:freightPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultFreight()};
}
const group=z.object({region:z.enum(freightRegions),mode:z.enum(freightModes),orders:z.number().int().min(1).max(1000000000),netRevenueCents:money,sellerFreightCents:money,otherCostsCents:money,reference:z.string().trim().min(5).max(400)}).strict();
export const freightInputSchema=z.object({listingId:z.string().min(1).max(200),from:date,to:date,scope:z.string().trim().min(5).max(400),method:z.string().trim().min(5).max(400),referenceRegion:z.enum(freightRegions),referenceMode:z.enum(freightModes),adjustmentBps:z.number().int().min(-10000).max(10000),groups:z.array(group).min(2).max(20),comparableConfirmed:z.literal(true),completeCostsConfirmed:z.literal(true),distinctGroupsConfirmed:z.literal(true)}).strict().superRefine((i,c)=>{
 const n=(Date.parse(i.to)-Date.parse(i.from))/day;
 if(n<1||n>90)c.addIssue({code:'custom',message:'período UTC de 1–90 dias, fim exclusivo'});
 if(new Set(i.groups.map(g=>g.region+'|'+g.mode)).size!==i.groups.length)c.addIssue({code:'custom',message:'região/modalidade duplicada'});
});
export type FreightInput=z.infer<typeof freightInputSchema>;
const margin=(profit:number,revenue:number)=>revenue>0?100*profit/revenue:null;
export function evaluateFreight(i:FreightInput,p:FreightPolicy){
 if(!p.enabled)throw Error('frete desativado');
 if(i.groups.length>p.maxGroups||(Date.parse(i.to)-Date.parse(i.from))/day>p.maxDays||Math.abs(i.adjustmentBps)>p.maxAdjustmentBps)throw Error('escopo ou cenário acima dos limites');
 const rows=i.groups.map(g=>{
  const eligible=g.orders>=p.minOrders;
  const profit=g.netRevenueCents-g.sellerFreightCents-g.otherCostsCents;
  const revisedFreight=Number((BigInt(g.sellerFreightCents)*BigInt(10000+i.adjustmentBps)+5000n)/10000n);
  const hypotheticalProfit=g.netRevenueCents-revisedFreight-g.otherCostsCents;
  return {...g,eligible,status:eligible?'AVAILABLE':'INSUFFICIENT_ORDERS',averageFreightCents:eligible?g.sellerFreightCents/g.orders:null,profitCents:eligible?profit:null,profitPerOrderCents:eligible?profit/g.orders:null,marginPct:eligible?margin(profit,g.netRevenueCents):null,scenario:eligible?{freightCents:revisedFreight,profitCents:hypotheticalProfit,profitDeltaCents:hypotheticalProfit-profit,marginPct:margin(hypotheticalProfit,g.netRevenueCents)}:null};
 });
 const byKey=new Map(rows.map(x=>[x.region+'|'+x.mode,x]));
 type Row=typeof rows[number];
 const compare=(row:Row,ref:Row|undefined)=>{
  if(!ref||!ref.eligible||!row.eligible||row===ref)return null;
  const freightGapCents=row.averageFreightCents!-ref.averageFreightCents!,profitGapCents=row.profitPerOrderCents!-ref.profitPerOrderCents!;
  const status=freightGapCents>0&&freightGapCents>=p.minGapCents?'MORE_EXPENSIVE':freightGapCents<0&&-freightGapCents>=p.minGapCents?'LESS_EXPENSIVE':'WITHIN_THRESHOLD';
  return {referenceRegion:ref.region,referenceMode:ref.mode,freightGapCents,profitGapCents,marginGapPp:row.marginPct!==null&&ref.marginPct!==null?row.marginPct-ref.marginPct:null,status};
 };
 return {rows:rows.map(x=>({...x,versusRegion:compare(x,byKey.get(i.referenceRegion+'|'+x.mode)),versusMode:compare(x,byKey.get(x.region+'|'+i.referenceMode))})),eligibleGroups:rows.filter(x=>x.eligible).length,adjustmentBps:i.adjustmentBps,source:'F_USER_INPUT',regionalReconciliationVerified:false,causalProof:false,scenarioFixedOrdersAndRevenue:true,remoteWritesEnabled:false};
}
export function freightReport(db:LocalDatabase,accountId:string,i:FreightInput,p:FreightPolicy,now=new Date()){
 if(i.to>now.toISOString().slice(0,10))throw Error('janela futura');
 const listing=db.row<{id:string;marketplace:string}>('SELECT l.id,l.marketplace FROM listings l JOIN accounts a ON a.id=l.account_id AND a.marketplace=l.marketplace WHERE l.id=? AND l.account_id=?',i.listingId,accountId);
 if(!listing)throw Error('anúncio não pertence à conta/canal');
 return {listingId:i.listingId,marketplace:listing.marketplace,from:i.from,to:i.to,referenceRegion:i.referenceRegion,referenceMode:i.referenceMode,...evaluateFreight(i,p)};
}
