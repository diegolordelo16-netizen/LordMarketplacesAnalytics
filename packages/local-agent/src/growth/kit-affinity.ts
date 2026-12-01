import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
export const kitPolicySchema=z.object({enabled:z.boolean(),minOrders:z.number().int().min(2).max(1000),minPairOrders:z.number().int().min(1).max(1000),minSupportPct:z.number().finite().min(0).max(100),minConfidencePct:z.number().finite().min(0).max(100),minLift:z.number().finite().min(1).max(1000),maxPairs:z.number().int().min(1).max(1000),minMarginPct:z.number().finite().min(0).max(100)}).strict();
export type KitPolicy=z.infer<typeof kitPolicySchema>;
export const defaultKitPolicy=():KitPolicy=>({enabled:false,minOrders:30,minPairOrders:3,minSupportPct:2,minConfidencePct:15,minLift:1.1,maxPairs:100,minMarginPct:15});
export const kitKey=(accountId:string)=>'lord_control:kit_affinity:'+JSON.stringify(accountId);
export const kitDatasetKey=(accountId:string)=>kitKey(accountId)+':dataset';
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const basketSchema=z.object({orderToken:z.string().regex(/^[a-f0-9]{64}$/),skuIds:z.array(z.string().min(1).max(200)).min(1).max(20)}).strict();
export const kitDatasetSchema=z.object({from:day,to:day,reference:z.string().trim().min(1).max(500),method:z.string().trim().min(1).max(300),completeConfirmed:z.literal(true),baskets:z.array(basketSchema).min(1).max(1000)}).strict();
export type KitDataset=z.infer<typeof kitDatasetSchema>;
const policyRecord=z.object({revision:z.string().uuid(),policy:kitPolicySchema}).strict();
const datasetRecord=z.object({revision:z.string().uuid(),dataset:kitDatasetSchema.nullable(),updatedAt:z.string().datetime(),updatedBy:z.string().min(1),digest:z.string().regex(/^[a-f0-9]{64}$/).nullable()}).strict();
export function readKitPolicy(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',kitKey(accountId));
 return r?policyRecord.parse(JSON.parse(r.value_json)):{revision:null,policy:defaultKitPolicy()};
}
export function readKitDataset(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',kitDatasetKey(accountId));
 return r?datasetRecord.parse(JSON.parse(r.value_json)):{revision:null,dataset:null,updatedAt:null,updatedBy:null,digest:null};
}
export function validateKitDataset(d:KitDataset,now=new Date()){
 const from=Date.parse(d.from+'T00:00:00Z'),to=Date.parse(d.to+'T00:00:00Z');
 if(!Number.isFinite(from)||!Number.isFinite(to)||new Date(from).toISOString().slice(0,10)!==d.from||new Date(to).toISOString().slice(0,10)!==d.to||to<=from||to>now.getTime()||to-from>366*86400000)throw Error('janela UTC inválida, futura ou superior a 366 dias');
 if(new Set(d.baskets.map(b=>b.orderToken)).size!==d.baskets.length)throw Error('pedido duplicado');
 if(d.baskets.some(b=>new Set(b.skuIds).size!==b.skuIds.length))throw Error('SKU duplicado na cesta; informe presença única por pedido');
}
export function basketAffinity(d:KitDataset,p:KitPolicy){
 validateKitDataset(d);
 const n=d.baskets.length,counts=new Map<string,number>(),pairs=new Map<string,{a:string;b:string;count:number}>();
 if(!p.enabled||n<p.minOrders)return {orders:n,eligiblePairs:0,rows:[]};
 for(const basket of d.baskets){
 const ids=[...basket.skuIds].sort();
 for(const id of ids)counts.set(id,(counts.get(id)??0)+1);
 for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++){
 const a=ids[i]!,b=ids[j]!,key=JSON.stringify([a,b]);const pair=pairs.get(key);
 if(pair)pair.count++;else pairs.set(key,{a,b,count:1});
 }
 }
 const rows=[...pairs.values()].map(x=>{
 const aOrders=counts.get(x.a)!,bOrders=counts.get(x.b)!;
 return {...x,aOrders,bOrders,supportPct:x.count/n*100,confidenceAB:x.count/aOrders*100,confidenceBA:x.count/bOrders*100,lift:x.count*n/(aOrders*bOrders)};
 }).filter(x=>x.count>=p.minPairOrders&&x.supportPct>=p.minSupportPct&&Math.max(x.confidenceAB,x.confidenceBA)>=p.minConfidencePct&&x.lift>=p.minLift)
 .sort((a,b)=>b.count-a.count||b.lift-a.lift||a.a.localeCompare(b.a)||a.b.localeCompare(b.b));
 return {orders:n,eligiblePairs:rows.length,rows:rows.slice(0,p.maxPairs)};
}
type Cost={id:string;sku_code:string;unit_cost_cents:number|null;version:number|null;cost_id:string|null;valid_to:string|null};
export function kitCosts(db:LocalDatabase,accountId:string,now=new Date()){
 const at=now.toISOString();
 const rows=db.rows<Cost>(`WITH ranked AS (SELECT c.*,ROW_NUMBER() OVER(PARTITION BY c.sku_id ORDER BY c.version DESC,c.id DESC) rn FROM sku_costs c JOIN skus s ON s.id=c.sku_id WHERE s.account_id=? AND c.valid_from<=?)
 SELECT s.id,s.sku_code,c.unit_cost_cents,c.version,c.id cost_id,c.valid_to FROM skus s LEFT JOIN ranked c ON c.sku_id=s.id AND c.rn=1 WHERE s.account_id=? ORDER BY s.id LIMIT 5001`,accountId,at,accountId);
 if(rows.length>5000)throw Error('mais de 5000 SKUs; reduza o escopo');
 return new Map(rows.map(r=>[r.id,{sku:r.sku_code,costCents:r.cost_id&&(!r.valid_to||r.valid_to>at)&&Number.isSafeInteger(r.unit_cost_cents)&&r.unit_cost_cents!>=0?r.unit_cost_cents:null,version:r.version,costId:r.cost_id}]));
}
export const kitScenarioSchema=z.object({priceCents:z.number().int().positive().max(1000000000),otherCostsCents:z.number().int().min(0).max(1000000000),allOtherCostsConfirmed:z.literal(true)}).strict();
export function simulateKit(a:number|null,b:number|null,s:z.infer<typeof kitScenarioSchema>,p:KitPolicy){
 if(a===null||b===null||!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<0||b<0||!Number.isSafeInteger(a+b+s.otherCostsCents))return {status:'MISSING_OR_INVALID_COST',productCostCents:null,profitCents:null,marginPct:null};
 const productCostCents=a+b,profitCents=s.priceCents-productCostCents-s.otherCostsCents,marginPct=profitCents/s.priceCents*100;
 return {status:marginPct>=p.minMarginPct?'MEETS_MARGIN':'BELOW_MARGIN',productCostCents,profitCents,marginPct};
}
export function kitMetadata(record:ReturnType<typeof readKitDataset>){
 const d=record.dataset;return {revision:record.revision,updatedAt:record.updatedAt,updatedBy:record.updatedBy,digest:record.digest,dataset:d?{from:d.from,to:d.to,reference:d.reference,method:d.method,orders:d.baskets.length,sourceClass:'F_USER_INPUT'}:null};
}
export function kitReport(db:LocalDatabase,accountId:string,p:KitPolicy,d:KitDataset|null){
 if(!p.enabled||!d)return {orders:0,eligiblePairs:0,rows:[],status:p.enabled?'NO_DATASET':'DISABLED',remoteWritesEnabled:false};
 const costs=kitCosts(db,accountId);
 if(d.baskets.some(b=>b.skuIds.some(id=>!costs.has(id))))return {orders:d.baskets.length,eligiblePairs:0,rows:[],status:'CATALOG_CHANGED',remoteWritesEnabled:false};
 const r=basketAffinity(d,p);
 return {...r,status:r.orders<p.minOrders?'INSUFFICIENT_ORDERS':'AVAILABLE',remoteWritesEnabled:false,rows:r.rows.map(x=>({...x,itemA:costs.get(x.a)!,itemB:costs.get(x.b)!}))};
}
