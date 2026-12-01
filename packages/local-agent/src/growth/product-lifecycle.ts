import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {selectSkuWeeks,skuWeeks} from './sku-forecast';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
export const lifecyclePolicySchema=z.object({
 enabled:z.boolean(),blockWeeks:z.number().int().min(2).max(12),
 launchMaxWeeks:z.number().int().min(2).max(16),launchMinWeeks:z.number().int().min(1).max(4),
 minBlockUnits:z.number().int().min(1).max(1000000000),growthPct:z.number().finite().min(1).max(1000),
 declinePct:z.number().finite().min(1).max(100),stabilityPct:z.number().finite().min(0).max(99),maxProducts:z.number().int().min(1).max(5000)
}).strict().refine(p=>p.launchMinWeeks<=p.launchMaxWeeks&&p.stabilityPct<Math.min(p.growthPct,p.declinePct),'limites de estabilidade e lançamento incompatíveis');
export type LifecyclePolicy=z.infer<typeof lifecyclePolicySchema>;
export const defaultLifecycle=():LifecyclePolicy=>({enabled:false,blockWeeks:4,launchMaxWeeks:8,launchMinWeeks:2,minBlockUnits:10,growthPct:20,declinePct:20,stabilityPct:10,maxProducts:500});
export const lifecycleKey=(accountId:string)=>'lord_control:lifecycle:'+JSON.stringify(accountId);
export const launchPrefix=(accountId:string)=>lifecycleKey(accountId)+':launch:';
export const launchKey=(accountId:string,productId:string)=>launchPrefix(accountId)+productId;
export const launchSchema=z.object({date,reference:z.string().trim().min(5).max(400),confirmed:z.literal(true)}).strict();
export type Launch=z.infer<typeof launchSchema>;
const launchRecord=z.object({revision:z.string().uuid(),launch:launchSchema.nullable(),updatedAt:z.string().datetime(),updatedBy:z.string().min(1)}).strict();
const policyRecord=z.object({revision:z.string().uuid(),policy:lifecyclePolicySchema}).strict();
export function readLifecycle(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',lifecycleKey(accountId));
 return r?policyRecord.parse(JSON.parse(r.value_json)):{revision:null,policy:defaultLifecycle()};
}
export function readLaunch(db:LocalDatabase,accountId:string,productId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',launchKey(accountId,productId));
 return r?launchRecord.parse(JSON.parse(r.value_json)):{revision:null,launch:null,updatedAt:null,updatedBy:null};
}
type Week={from:string;to:string;units:number|null};
const sum=(a:Week[])=>{if(!a.length||a.some(w=>w.units===null||!Number.isSafeInteger(w.units)||w.units!<0))return null;const n=a.reduce((s,w)=>s+w.units!,0);return Number.isSafeInteger(n)?n:null;};
export function classifyLifecycle(weeks:Week[],launch:Launch|null,end:string,p:LifecyclePolicy,comparable:boolean){
 const n=p.blockWeeks,blocks=[weeks.slice(-3*n,-2*n),weeks.slice(-2*n,-n),weeks.slice(-n)].map(sum);
 const [older,prior,recent]=blocks;
 const firstChange=older!=null&&older>0&&prior!=null?(prior-older)/older*100:null,latestChange=prior!=null&&prior>0&&recent!=null?(recent-prior)/prior*100:null;
 const ageWeeks=launch?(Date.parse(end+'T00:00:00Z')-Date.parse(launch.date+'T00:00:00Z'))/(7*day):null;
 const fullAfter=launch?weeks.filter(w=>w.from>=launch.date):[];
 const diagnostics={olderUnits:older??null,priorUnits:prior??null,recentUnits:recent??null,firstChangePct:firstChange,latestChangePct:latestChange,ageWeeks,completeWeeks:weeks.filter(w=>w.units!==null).length};
 const out=(status:string)=>({...diagnostics,status});
 if(!p.enabled||!comparable||weeks.length<3*n)return out('INSUFFICIENT_EVIDENCE');
 if(launch&&(ageWeeks!<0||weeks.some(w=>w.to<launch.date&&w.units!==null&&w.units>0)))return out('LAUNCH_DATE_CONFLICT');
 if(launch&&ageWeeks!<=p.launchMaxWeeks){
  const observed=sum(fullAfter);
  return out(fullAfter.length>=p.launchMinWeeks&&observed!==null&&observed>=p.minBlockUnits?'LAUNCH_SIGNAL':'INSUFFICIENT_LAUNCH_EVIDENCE');
 }
 if(launch&&weeks.slice(-3*n)[0]!.from<launch.date)return out('INSUFFICIENT_POST_LAUNCH_HISTORY');
 if(older==null||prior==null||recent==null||older<p.minBlockUnits||prior<p.minBlockUnits||firstChange===null||latestChange===null)return out('INSUFFICIENT_EVIDENCE');
 if(firstChange>=p.growthPct&&latestChange>=p.growthPct&&recent>=p.minBlockUnits)return out('GROWTH_SIGNAL');
 if(firstChange<=-p.declinePct&&latestChange<=-p.declinePct)return out('DECLINE_SIGNAL');
 if(Math.abs(firstChange)<=p.stabilityPct&&Math.abs(latestChange)<=p.stabilityPct&&recent>=p.minBlockUnits)return out('MATURITY_SIGNAL');
 return out('TRANSITION_OR_MIXED');
}
type Product={id:string;name:string;value_json:string|null};
type Raw={id:string;listing_id:string;captured_at:string;evidence_json:string;metrics_json:string};
export function lifecycleReport(db:LocalDatabase,accountId:string,p:LifecyclePolicy,end:string,now=new Date(),onlyProduct?:string,evidenceWeek?:{from:string;offset:number;limit:number}){
 const weeks=skuWeeks(end,Math.max(3*p.blockWeeks,p.launchMaxWeeks+1));
 if(evidenceWeek&&(!onlyProduct||!weeks.some(w=>w.from===evidenceWeek.from)))throw Error('semana ou produto inválido');
 const empty={weeks,rows:[],totalProducts:0,availableProducts:0,truncated:false,remoteWritesEnabled:false};
 if(!p.enabled)return empty;
 const products=db.rows<Product>(`SELECT p.id,p.name,st.value_json FROM catalog_products p LEFT JOIN settings st ON st.key=?||p.id WHERE p.account_id=? AND (? IS NULL OR p.id=?) ORDER BY p.id LIMIT 5001`,launchPrefix(accountId),accountId,onlyProduct??null,onlyProduct??null);
 if(products.length>5000)throw Error('mais de 5000 produtos; reduza o escopo');
 const listings=db.rows<{id:string;product_id:string}>(`SELECT l.id,p.id product_id FROM listings l JOIN skus s ON s.id=l.sku_id AND s.account_id=l.account_id JOIN catalog_products p ON p.id=s.catalog_product_id AND p.account_id=s.account_id WHERE l.account_id=? AND (? IS NULL OR p.id=?) ORDER BY l.id LIMIT 10001`,accountId,onlyProduct??null,onlyProduct??null);
 if(listings.length>10000)throw Error('mais de 10000 anúncios; reduza o escopo');
 const raw=db.rows<Raw>(`SELECT o.id,o.listing_id,o.captured_at,o.evidence_json,o.metrics_json FROM listing_snapshots o JOIN listings l ON l.id=o.listing_id AND l.account_id=o.account_id JOIN skus s ON s.id=l.sku_id AND s.account_id=l.account_id JOIN catalog_products p ON p.id=s.catalog_product_id AND p.account_id=s.account_id WHERE o.account_id=? AND o.source_class='A_PRIMARY_UI' AND o.captured_at>? AND o.captured_at<=? AND (? IS NULL OR p.id=?) ORDER BY o.captured_at DESC,o.id DESC LIMIT 50001`,accountId,weeks[0]!.to+'T23:59:59.999Z',now.toISOString(),onlyProduct??null,onlyProduct??null);
 if(raw.length>50000)throw Error('mais de 50000 capturas; reduza o escopo');
 const selected=selectSkuWeeks(raw,weeks),byProduct=new Map<string,string[]>();
 for(const l of listings){const g=byProduct.get(l.product_id)??[];g.push(l.id);byProduct.set(l.product_id,g);}
 const rows=products.map(product=>{
  const ids=byProduct.get(product.id)??[],signatures=new Set<string>();
  const record=product.value_json?launchRecord.parse(JSON.parse(product.value_json)):null;
  const series=weeks.map(w=>{
   const observations=ids.map(id=>selected.get(JSON.stringify([id,w.from])));
   for(const o of observations)if(o)signatures.add(o.signature);
   const known=observations.filter(o=>o?.units!==null&&o?.units!==undefined).length;
   const total=observations.reduce((s,o)=>s+(o?.units??0),0);
   return {...w,units:ids.length>0&&known===ids.length&&Number.isSafeInteger(total)?total:null,observedListings:known,...(evidenceWeek?.from===w.from?{evidenceTotal:ids.length,evidenceOffset:evidenceWeek.offset,evidence:observations.slice(evidenceWeek.offset,evidenceWeek.offset+evidenceWeek.limit).map((o,i)=>({listingId:ids[evidenceWeek.offset+i],observation:o??null}))}:{})};
  });
  const comparable=ids.length>0&&signatures.size===1;
  return {productId:product.id,product:product.name,listingCount:ids.length,launch:record?.launch??null,launchRevision:record?.revision??null,launchUpdatedBy:record?.updatedBy??null,launchUpdatedAt:record?.updatedAt??null,comparable,...classifyLifecycle(series,record?.launch??null,end,p,comparable),series:onlyProduct?series:undefined};
 }).sort((a,b)=>(b.recentUnits??-1)-(a.recentUnits??-1)||a.productId.localeCompare(b.productId));
 return {weeks,rows:rows.slice(0,p.maxProducts),totalProducts:rows.length,availableProducts:Math.min(rows.length,p.maxProducts),truncated:rows.length>p.maxProducts,remoteWritesEnabled:false};
}
