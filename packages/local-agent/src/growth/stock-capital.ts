import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
export const stockCapitalPolicySchema=z.object({enabled:z.boolean(),maxAgeHours:z.number().int().min(1).max(2160),maxSkus:z.number().int().min(1).max(5000),reviewThresholdCents:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)}).strict();
export type StockCapitalPolicy=z.infer<typeof stockCapitalPolicySchema>;
export const defaultStockCapital=():StockCapitalPolicy=>({enabled:false,maxAgeHours:168,maxSkus:500,reviewThresholdCents:1000000});
export const stockCapitalKey=(accountId:string)=>'lord_control:stock_capital:'+JSON.stringify(accountId);
export const stockPositionPrefix=(accountId:string)=>stockCapitalKey(accountId)+':position:';
export const stockPositionKey=(accountId:string,skuId:string)=>stockPositionPrefix(accountId)+skuId;
export const stockPositionSchema=z.object({units:z.number().int().min(0).max(1000000000),observedAt:z.string().datetime(),poolKey:z.string().trim().min(1).max(160),reference:z.string().trim().min(1).max(500),unit:z.literal('UNIT'),uniqueBalanceConfirmed:z.literal(true)}).strict();
export type StockPosition=z.infer<typeof stockPositionSchema>;
const positionRecord=z.object({revision:z.string().uuid(),position:stockPositionSchema.nullable(),updatedAt:z.string().datetime(),updatedBy:z.string().min(1)}).strict();
const policyRecord=z.object({revision:z.string().uuid(),policy:stockCapitalPolicySchema}).strict();
export function readStockCapital(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',stockCapitalKey(accountId));
 return r?policyRecord.parse(JSON.parse(r.value_json)):{revision:null,policy:defaultStockCapital()};
}
export function readStockPosition(db:LocalDatabase,accountId:string,skuId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',stockPositionKey(accountId,skuId));
 return r?positionRecord.parse(JSON.parse(r.value_json)):{revision:null,position:null,updatedAt:null,updatedBy:null};
}
export function valueStockCapital(position:StockPosition|null,cost:number|null,policy:StockCapitalPolicy,now:Date,duplicate:boolean){
 const blank={capitalCents:null as number|null,review:false};
 if(duplicate)return {...blank,status:'DUPLICATE_BALANCE'};
 if(!position)return {...blank,status:'MISSING_POSITION'};
 const age=now.getTime()-Date.parse(position.observedAt);
 if(!Number.isFinite(age)||age<0||age>policy.maxAgeHours*3600000)return {...blank,status:'STALE_POSITION'};
 if(cost===null||!Number.isSafeInteger(cost)||cost<0)return {...blank,status:'MISSING_COST'};
 const value=position.units*cost;
 if(!Number.isSafeInteger(value))return {...blank,status:'VALUE_OUT_OF_RANGE'};
 return {status:'VALUED',capitalCents:value,review:value>=policy.reviewThresholdCents};
}
type Raw={id:string;sku_code:string;value_json:string|null;cost_id:string|null;unit_cost_cents:number|null;version:number|null;valid_from:string|null;valid_to:string|null};
export function stockCapitalReport(db:LocalDatabase,accountId:string,p:StockCapitalPolicy,now=new Date()){
 const empty={rows:[],totalSkus:0,valuedSkus:0,totalCapitalCents:null as number|null,complete:false,truncated:false,remoteWritesEnabled:false};
 if(!p.enabled)return empty;
 const at=now.toISOString();
 const raw=db.rows<Raw>(`WITH ranked AS (
 SELECT c.*,ROW_NUMBER() OVER(PARTITION BY c.sku_id ORDER BY c.version DESC,c.id DESC) rn
 FROM sku_costs c JOIN skus s ON s.id=c.sku_id WHERE s.account_id=? AND c.valid_from<=?
 ) SELECT s.id,s.sku_code,st.value_json,c.id cost_id,c.unit_cost_cents,c.version,c.valid_from,c.valid_to
 FROM skus s LEFT JOIN settings st ON st.key=?||s.id LEFT JOIN ranked c ON c.sku_id=s.id AND c.rn=1
 WHERE s.account_id=? ORDER BY s.id LIMIT 5001`,accountId,at,stockPositionPrefix(accountId),accountId);
 if(raw.length>5000)throw Error('mais de 5000 SKUs; total não calculado');
 const pools=new Map<string,number>(),codes=new Map<string,number>();
 const parsed=raw.map(r=>{const record=r.value_json?positionRecord.parse(JSON.parse(r.value_json)):null;const pos=record?.position;
 const code=r.sku_code.trim().toLowerCase();codes.set(code,(codes.get(code)??0)+1);
 if(pos){const key=pos.poolKey.toLowerCase();pools.set(key,(pools.get(key)??0)+1);}
 return {r,record};});
 const rows=parsed.map(({r,record})=>{
 const position=record?.position??null;
 const duplicate=(codes.get(r.sku_code.trim().toLowerCase())??0)>1||!!position&&(pools.get(position.poolKey.toLowerCase())??0)>1;
 const cost=r.cost_id&&(!r.valid_to||r.valid_to>at)?r.unit_cost_cents:null;
 const result=valueStockCapital(position,cost,p,now,duplicate);
 return {skuId:r.id,sku:r.sku_code,revision:record?.revision??null,position,updatedBy:record?.updatedBy??null,updatedAt:record?.updatedAt??null,costId:r.cost_id,costVersion:r.version,costValidFrom:r.valid_from,unitCostCents:cost,...result};
 }).sort((a,b)=>(b.capitalCents??-1)-(a.capitalCents??-1)||a.skuId.localeCompare(b.skuId));
 const valuedSkus=rows.filter(r=>r.status==='VALUED').length,sum=rows.reduce((s,r)=>s+(r.capitalCents??0),0);
 const complete=rows.length>0&&valuedSkus===rows.length&&Number.isSafeInteger(sum);
 return {rows:rows.slice(0,p.maxSkus),totalSkus:rows.length,valuedSkus,totalCapitalCents:complete?sum:null,complete,truncated:rows.length>p.maxSkus,remoteWritesEnabled:false};
}
