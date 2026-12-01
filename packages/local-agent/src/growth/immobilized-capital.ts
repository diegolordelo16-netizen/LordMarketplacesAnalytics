import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {stockCapitalReport} from './stock-capital';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const units=z.number().int().min(0).max(1000000000);
const money=z.number().int().min(0).max(1000000000);
export const immobilizedPolicySchema=z.object({enabled:z.boolean(),minAgeDays:z.number().int().min(1).max(3650),maxAgeHours:z.number().int().min(1).max(2160),reviewThresholdCents:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),maxSkus:z.number().int().min(1).max(100),maxHorizonDays:z.number().int().min(1).max(365),minMarginPct:z.number().finite().min(-100).max(100)}).strict();
export type ImmobilizedPolicy=z.infer<typeof immobilizedPolicySchema>;
export const defaultImmobilized=():ImmobilizedPolicy=>({enabled:false,minAgeDays:90,maxAgeHours:168,reviewThresholdCents:100000,maxSkus:50,maxHorizonDays:90,minMarginPct:10});
export const immobilizedKey=(accountId:string)=>'lord_control:immobilized_capital:'+JSON.stringify(accountId);
export function readImmobilized(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',immobilizedKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:immobilizedPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultImmobilized()};
}
const lot=z.object({lotKey:z.string().trim().min(1).max(100),receivedOn:date,units:units.min(1)}).strict();
const scenario=z.object({units:units.min(1),horizonDays:z.number().int().min(1).max(365),netPriceCents:money,otherCostsPerUnitCents:money,allOtherCostsConfirmed:z.literal(true)}).strict();
const item=z.object({skuId:z.string().min(1).max(200),positionRevision:z.string().uuid(),reference:z.string().trim().min(5).max(400),lots:z.array(lot).max(200),scenario:scenario.optional()}).strict().refine(x=>new Set(x.lots.map(l=>l.lotKey.toLowerCase())).size===x.lots.length,'lotes duplicados');
export const immobilizedInputSchema=z.object({items:z.array(item).min(1).max(100),completeLotsConfirmed:z.literal(true),distinctLotsConfirmed:z.literal(true)}).strict().superRefine((i,c)=>{
 if(new Set(i.items.map(x=>x.skuId)).size!==i.items.length)c.addIssue({code:'custom',message:'SKU duplicado'});
 if(i.items.reduce((sum,x)=>sum+x.lots.length,0)>2000)c.addIssue({code:'custom',message:'máximo de 2000 lotes'});
});
export type ImmobilizedInput=z.infer<typeof immobilizedInputSchema>;
type Item=ImmobilizedInput['items'][number];
type PositionRow=ReturnType<typeof stockCapitalReport>['rows'][number];
const safe=(x:bigint)=>{const n=Number(x);if(!Number.isSafeInteger(n))throw Error('valor fora da precisão segura');return n;};
export function evaluateImmobilized(i:Item,row:PositionRow,p:ImmobilizedPolicy){
 if(!p.enabled)throw Error('capital imobilizado desativado');
 const blank={skuId:i.skuId,sku:row.sku,positionRevision:row.revision,position:row.position,unitCostCents:row.unitCostCents,costId:row.costId,costVersion:row.costVersion,costValidFrom:row.costValidFrom,reference:i.reference,capitalCents:row.capitalCents,agedCapitalCents:null as number|null,agedUnits:null as number|null,agedPct:null as number|null,weightedAgeDays:null as number|null,review:false,lots:[] as Array<{lotKey:string;receivedOn:string;units:number;ageDays:number;aged:boolean}>,scenario:null as null|{status:string;horizonDays:number;units:number;netRevenueCents:number;profitCents:number;marginPct:number|null;releasedCapitalCents:number;remainingAgedCapitalCents:number}};
 if(row.revision!==i.positionRevision)return {...blank,status:'POSITION_REVISION_CHANGED'};
 if(row.status!=='VALUED'||!row.position||row.unitCostCents===null||row.capitalCents===null)return {...blank,status:row.status==='VALUED'?'MISSING_EVIDENCE':row.status};
 const observedDate=Date.parse(row.position.observedAt.slice(0,10)+'T00:00:00Z');
 const total=i.lots.reduce((sum,l)=>sum+l.units,0);
 if(total!==row.position.units)return {...blank,status:'LOT_BALANCE_MISMATCH'};
 const lots=i.lots.map(l=>({...l,ageDays:(observedDate-Date.parse(l.receivedOn+'T00:00:00Z'))/day})).map(l=>({...l,aged:l.ageDays>=p.minAgeDays}));
 if(lots.some(l=>l.ageDays<0))return {...blank,status:'LOT_AFTER_POSITION'};
 const agedUnits=lots.filter(l=>l.aged).reduce((sum,l)=>sum+l.units,0),agedCapitalCents=safe(BigInt(agedUnits)*BigInt(row.unitCostCents));
 let result:typeof blank.scenario=null;
 if(i.scenario){
  const v=i.scenario;
  if(v.units>agedUnits||v.horizonDays>p.maxHorizonDays)throw Error('cenário excede saldo envelhecido ou horizonte');
  const n=BigInt(v.units),revenue=safe(n*BigInt(v.netPriceCents)),released=safe(n*BigInt(row.unitCostCents)),profit=safe(BigInt(revenue)-BigInt(released)-n*BigInt(v.otherCostsPerUnitCents)),marginPct=revenue>0?profit/revenue*100:null;
  result={status:marginPct===null?'MARGIN_UNAVAILABLE':marginPct<p.minMarginPct?'BELOW_MARGIN_LIMIT':'WITHIN_MARGIN_LIMIT',horizonDays:v.horizonDays,units:v.units,netRevenueCents:revenue,profitCents:profit,marginPct,releasedCapitalCents:released,remainingAgedCapitalCents:agedCapitalCents-released};
 }
 return {...blank,status:'VALUED',agedCapitalCents,agedUnits,agedPct:total>0?agedUnits/total*100:null,weightedAgeDays:total>0?lots.reduce((sum,l)=>sum+l.ageDays*l.units,0)/total:null,review:agedCapitalCents>0&&agedCapitalCents>=p.reviewThresholdCents,lots,scenario:result};
}
export function immobilizedReport(db:LocalDatabase,accountId:string,i:ImmobilizedInput,p:ImmobilizedPolicy,now=new Date()){
 if(!p.enabled||i.items.length>p.maxSkus)throw Error('módulo desativado ou escopo excedido');
 const stock=stockCapitalReport(db,accountId,{enabled:true,maxAgeHours:p.maxAgeHours,maxSkus:5000,reviewThresholdCents:p.reviewThresholdCents},now);
 const byId=new Map(stock.rows.map(r=>[r.skuId,r]));
 const rows=i.items.map(x=>{const row=byId.get(x.skuId);if(!row)throw Error('SKU não pertence à conta');return evaluateImmobilized(x,row,p);});
 const complete=stock.complete&&rows.length===stock.totalSkus&&rows.every(r=>r.status==='VALUED');
 const sum=rows.reduce((a,r)=>a+BigInt(r.agedCapitalCents??0),0n);
 const valued=rows.filter(r=>r.status==='VALUED');
 return {rows,totalSkus:stock.totalSkus,selectedSkus:rows.length,valuedSkus:valued.length,complete,totalAgedCapitalCents:complete?safe(sum):null,source:'F_USER_INPUT',valuation:'CURRENT_UNIT_COST',scenarioForecast:false,remoteWritesEnabled:false};
}
