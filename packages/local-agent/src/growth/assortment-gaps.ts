import {z} from 'zod';
import {createHash} from 'node:crypto';
import type {LocalDatabase} from '../db/database';
import {marketChannels,researchSchema,topicKey} from './market-research';
const label=z.string().trim().min(1).max(200);
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
export const assortmentPolicySchema=z.object({enabled:z.boolean(),minSearches:z.number().int().min(1).max(1000000000),minSearchesPerOffer:z.number().finite().min(0).max(1000000000),maxResearchAgeDays:z.number().int().min(1).max(365),maxCatalogAgeDays:z.number().int().min(1).max(90),maxRows:z.number().int().min(1).max(500)}).strict();
export type AssortmentPolicy=z.infer<typeof assortmentPolicySchema>;
export const defaultAssortmentPolicy=():AssortmentPolicy=>({enabled:false,minSearches:100,minSearchesPerOffer:10,maxResearchAgeDays:90,maxCatalogAgeDays:30,maxRows:100});
export const assortmentKey=(accountId:string)=>'lord_control:assortment:'+JSON.stringify(accountId);
export const assortmentMappingKey=(accountId:string)=>assortmentKey(accountId)+':mapping';
const attribute=z.object({key:label,value:label}).strict();
export const assortmentMappingSchema=z.object({marketplace:z.enum(marketChannels),method:z.string().trim().min(5).max(240),from:day,to:day,catalogReference:z.string().trim().min(5).max(400),catalogCompleteConfirmed:z.literal(true),mappings:z.array(z.object({researchId:z.string().uuid(),category:label,attributes:z.array(attribute).max(6)}).strict()).min(1).max(500)}).strict().superRefine((v,c)=>{
 const days=(Date.parse(v.to)-Date.parse(v.from))/86400000;
 if(days<1||days>90||Date.parse(v.to)>Date.now())c.addIssue({code:'custom',message:'janela encerrada de 1–90 dias obrigatória'});
 if(new Set(v.mappings.map(m=>m.researchId)).size!==v.mappings.length||new Set(v.mappings.map(m=>JSON.stringify([topicKey(m.category),m.attributes.map(a=>[topicKey(a.key),topicKey(a.value)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]))).size!==v.mappings.length)c.addIssue({code:'custom',message:'pesquisa ou alvo duplicado'});
 if(v.mappings.some(m=>new Set(m.attributes.map(a=>topicKey(a.key))).size!==m.attributes.length))c.addIssue({code:'custom',message:'chaves de atributo duplicadas'});
});
export type AssortmentMapping=z.infer<typeof assortmentMappingSchema>;
const policyRecord=z.object({revision:z.string().uuid(),policy:assortmentPolicySchema}).strict();
const mappingRecord=z.object({revision:z.string().uuid(),mapping:assortmentMappingSchema.nullable(),catalogDigest:z.string().regex(/^[a-f0-9]{64}$/).nullable(),updatedAt:z.string().datetime(),updatedBy:z.string().min(1)}).strict();
export function readAssortmentPolicy(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',assortmentKey(accountId));
 return r?policyRecord.parse(JSON.parse(r.value_json)):{revision:null,policy:defaultAssortmentPolicy()};
}
export function readAssortmentMapping(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',assortmentMappingKey(accountId));
 return r?mappingRecord.parse(JSON.parse(r.value_json)):{revision:null,mapping:null,catalogDigest:null,updatedAt:null,updatedBy:null};
}
type Product={id:string;category:string|null};
type Sku={id:string;catalog_product_id:string|null;attributes_json:string};
export function assortmentCatalog(db:LocalDatabase,accountId:string){
 const products=db.rows<Product>('SELECT id,category FROM catalog_products WHERE account_id=? ORDER BY id LIMIT 5001',accountId);
 const skus=db.rows<Sku>('SELECT id,catalog_product_id,attributes_json FROM skus WHERE account_id=? ORDER BY id LIMIT 10001',accountId);
 if(products.length>5000||skus.length>10000)throw Error('catálogo excede limites de 5000 produtos ou 10000 SKUs');
 return {products,skus,digest:createHash('sha256').update(JSON.stringify([products,skus])).digest('hex')};
}
type Research={id:string;topic:string;marketplace:string;method:string;period_start:string;period_end:string;evidence_ref:string;metrics_json:string;created_by:string;created_at:string};
export function assortmentResearch(db:LocalDatabase,accountId:string,m:AssortmentMapping){
 const rows=db.rows<Research>('SELECT id,topic,marketplace,method,period_start,period_end,evidence_ref,metrics_json,created_by,created_at FROM growth_market_research WHERE account_id=? AND marketplace=? AND method=? AND period_start=? AND period_end=? AND revoked_at IS NULL ORDER BY id LIMIT 5001',accountId,m.marketplace,m.method,m.from,m.to);
 if(rows.length>5000)throw Error('pesquisas excedem limite de 5000 no recorte');
 return new Map(rows.map(r=>[r.id,{id:r.id,createdBy:r.created_by,createdAt:r.created_at,sourceClass:'F_USER_INPUT' as const,...researchSchema.parse({topic:r.topic,marketplace:r.marketplace,method:r.method,periodStart:r.period_start,periodEnd:r.period_end,evidenceRef:r.evidence_ref,metrics:JSON.parse(r.metrics_json)})}]));
}
export function recentAssortmentResearch(db:LocalDatabase,accountId:string){
 return db.rows<Omit<Research,'metrics_json'>>('SELECT id,topic,marketplace,method,period_start,period_end,evidence_ref,created_by,created_at FROM growth_market_research WHERE account_id=? AND revoked_at IS NULL ORDER BY created_at DESC,id DESC LIMIT 100',accountId);
}
function parseAttributes(s:string){
 try{
  const raw:unknown=JSON.parse(s);
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
  const out=new Map<string,string|null>();
  for(const [k,v] of Object.entries(raw)){
   const key=topicKey(k);
   if(out.has(key)){out.set(key,null);continue;}
   out.set(key,typeof v==='string'&&v.trim()?topicKey(v):typeof v==='number'&&Number.isFinite(v)||typeof v==='boolean'?String(v):null);
  }
  return out;
 }catch{return null;}
}
export function catalogIndex(products:Product[],skus:Sku[]){
 const productIds=new Set(products.map(p=>p.id)),groups=new Map<string,Array<{id:string;attributes:ReturnType<typeof parseAttributes>}>>(),skuByProduct=new Map<string,Sku[]>();
 let unknownCategory=products.some(p=>!p.category?.trim())||skus.some(s=>!s.catalog_product_id||!productIds.has(s.catalog_product_id));
 for(const s of skus){if(!s.catalog_product_id)continue;const g=skuByProduct.get(s.catalog_product_id)??[];g.push(s);skuByProduct.set(s.catalog_product_id,g);}
 for(const p of products){
  if(!p.category?.trim())continue;
  const k=topicKey(p.category),g=groups.get(k)??[],items=skuByProduct.get(p.id)??[];
  if(!items.length)g.push({id:p.id,attributes:null});
  else for(const s of items)g.push({id:s.id,attributes:parseAttributes(s.attributes_json)});
  groups.set(k,g);
 }
 return {groups,unknownCategory};
}
export function catalogMatch(index:ReturnType<typeof catalogIndex>,target:AssortmentMapping['mappings'][number]){
 const group=index.groups.get(topicKey(target.category))??[];
 if(!target.attributes.length&&group.length)return {coverage:'PRESENT',matches:group.length,unknown:0};
 const attrs=target.attributes.map(a=>[topicKey(a.key),topicKey(a.value)] as const);
 let matches=0,unknown=0;
 for(const item of group){
  const values=attrs.map(([k,v])=>({actual:item.attributes?.get(k),expected:v}));
  if(values.some(v=>v.actual!==undefined&&v.actual!==null&&v.actual!==v.expected))continue;
  if(values.some(v=>v.actual===undefined||v.actual===null))unknown++;else matches++;
 }
 return {coverage:matches?'PRESENT':unknown||index.unknownCategory?'UNKNOWN':'ABSENT_IN_CATALOG',matches,unknown};
}
export function classifyAssortment(coverage:string,searches:number|null,offers:number|null,p:AssortmentPolicy,verified:boolean){
 const ratio=searches!==null&&offers!==null&&offers>0?searches/offers:null;
 const status=coverage==='PRESENT'?'ALREADY_COVERED':!verified?'CATALOG_REVIEW_REQUIRED':coverage!=='ABSENT_IN_CATALOG'?'CATALOG_INCOMPLETE':searches===null||offers===null?'INSUFFICIENT_DEMAND_EVIDENCE':searches<p.minSearches||(offers>0&&(ratio??0)<p.minSearchesPerOffer)?'BELOW_THRESHOLD':'ASSORTMENT_RESEARCH_CANDIDATE';
 return {status,searches,offers,searchesPerOffer:ratio};
}
export function assortmentReport(db:LocalDatabase,accountId:string,p:AssortmentPolicy,record:ReturnType<typeof readAssortmentMapping>,now=new Date()){
 const m=record.mapping;
 if(!p.enabled||!m)return {status:p.enabled?'NO_MAPPING':'DISABLED',rows:[],totalRows:0,eligibleRows:0,catalogVerified:false,remoteWritesEnabled:false};
 const catalog=assortmentCatalog(db,accountId),index=catalogIndex(catalog.products,catalog.skus),research=assortmentResearch(db,accountId,m);
 const age=now.getTime()-Date.parse(record.updatedAt??''),researchAge=now.getTime()-Date.parse(m.to+'T00:00:00Z');
 const verified=record.catalogDigest===catalog.digest&&age>=0&&age<=p.maxCatalogAgeDays*86400000;
 const fresh=researchAge>=0&&researchAge<=p.maxResearchAgeDays*86400000;
 const rows=m.mappings.map(target=>{
  const evidence=research.get(target.researchId),match=catalogMatch(index,target);
  const result=classifyAssortment(match.coverage,evidence?.metrics.searches??null,evidence?.metrics.activeOffers??null,p,verified);
  return {target,...match,...result,status:!evidence?'RESEARCH_REVOKED_OR_MISSING':!fresh?'RESEARCH_STALE':result.status,evidence:evidence??null};
 }).sort((a,b)=>Number(b.status==='ASSORTMENT_RESEARCH_CANDIDATE')-Number(a.status==='ASSORTMENT_RESEARCH_CANDIDATE')||(b.searches??-1)-(a.searches??-1)||a.target.researchId.localeCompare(b.target.researchId));
 return {status:'AVAILABLE',rows:rows.slice(0,p.maxRows),totalRows:rows.length,eligibleRows:rows.filter(r=>r.status==='ASSORTMENT_RESEARCH_CANDIDATE').length,catalogVerified:verified,remoteWritesEnabled:false};
}
