import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {compareCatalogText} from '../competitive/customer-insights';
import {compareDescription,comparePromotions} from '../competitive/content-evidence';
import {selectWindows,type Observation} from './ads-intelligence';
export const contentFeatures=['reverseEngineering','coverAudit','intent','attributeSales'] as const;
const words=z.array(z.string().trim().min(2).max(60)).max(50);
export const contentPolicySchema=z.object({
 enabled:z.boolean(),features:z.array(z.enum(contentFeatures)).max(4).refine(x=>new Set(x).size===x.length),
 days:z.number().int().min(7).max(90),maxItems:z.number().int().min(1).max(500),
 minReferenceSamples:z.number().int().min(1).max(100),maxObservedOrder:z.number().int().min(1).max(20),
 minImageWidth:z.number().int().min(1).max(10000),minImageHeight:z.number().int().min(1).max(10000),
 minAspect:z.number().finite().min(0.1).max(10),maxAspect:z.number().finite().min(0.1).max(10),
 minLuma:z.number().min(0).max(255),maxLuma:z.number().min(0).max(255),minContrast:z.number().min(0).max(128),
 minListingsPerAttribute:z.number().int().min(2).max(1000),minVisits:z.number().int().min(1).max(1000000000),
 attributeKeys:words,intentWords:z.object({purchase:words,comparison:words,information:words}).strict(),
}).strict().refine(x=>x.minAspect<=x.maxAspect&&x.minLuma<=x.maxLuma,'faixas inválidas');
export type ContentPolicy=z.infer<typeof contentPolicySchema>;
export const defaultContentPolicy=():ContentPolicy=>({enabled:false,features:[...contentFeatures],days:30,maxItems:100,minReferenceSamples:2,maxObservedOrder:5,minImageWidth:800,minImageHeight:800,minAspect:0.8,maxAspect:1.25,minLuma:35,maxLuma:240,minContrast:20,minListingsPerAttribute:3,minVisits:100,attributeKeys:[],intentWords:{purchase:['comprar','preço','oferta','frete grátis','promoção'],comparison:['melhor','comparação','versus','review'],information:['como','o que','guia','tamanho']}});
export const contentPolicyKey=(accountId:string)=>'lord_control:content_intelligence:'+JSON.stringify(accountId);
export function readContentPolicy(db:LocalDatabase,accountId:string){
 const row=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',contentPolicyKey(accountId));
 return row?z.object({revision:z.string().uuid(),policy:contentPolicySchema}).strict().parse(JSON.parse(row.value_json)):{revision:null,policy:defaultContentPolicy()};
}
type Data=Record<string,unknown>;
const parse=(raw:unknown):Data=>{try{const x:unknown=JSON.parse(String(raw));return x&&typeof x==='object'&&!Array.isArray(x)?x as Data:{}}catch{return {}}};
const array=(raw:unknown):unknown[]|null=>{try{const x:unknown=JSON.parse(String(raw));return Array.isArray(x)?x:null;}catch{return null;}};
const normalize=(s:string)=>s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
export function classifyIntent(term:string,p:ContentPolicy){
 const t=' '+normalize(term)+' ';
 const matches=Object.entries(p.intentWords).flatMap(([kind,values])=>{const words=values.filter(w=>{const n=normalize(w);return !!n&&t.includes(' '+n+' ');});return words.length?[{kind,words}]:[];});
 return {classification:matches.length===1?matches[0]!.kind.toUpperCase():matches.length>1?'MIXED':'UNCLASSIFIED',matches,hypothesis:true};
}
export function auditCover(image:Data|null,p:ContentPolicy){
 const width=Number(image?.width),height=Number(image?.height);
 if(!image||image.role!=='COVER'||!Number.isSafeInteger(width)||width<=0||!Number.isSafeInteger(height)||height<=0)return {status:'NO_EXPLICIT_COVER',width:null,height:null,aspect:null,meanLuma:null,contrast:null,issues:[]};
 const aspect=width/height,mean=typeof image.meanLuma==='number'?image.meanLuma:null,contrast=typeof image.contrast==='number'?image.contrast:null;
 const issues=[width<p.minImageWidth?'WIDTH_BELOW_LIMIT':null,height<p.minImageHeight?'HEIGHT_BELOW_LIMIT':null,aspect<p.minAspect||aspect>p.maxAspect?'ASPECT_OUTSIDE_RANGE':null,mean!==null&&(mean<p.minLuma||mean>p.maxLuma)?'LUMA_OUTSIDE_RANGE':null,contrast!==null&&contrast<p.minContrast?'LOW_GLOBAL_CONTRAST':null].filter(Boolean);
 return {status:issues.length?'REVIEW_MEASURED_PROPERTIES':mean===null||contrast===null?'PARTIAL_DIMENSIONS_ONLY':'NO_THRESHOLD_ISSUE',width,height,aspect,meanLuma:mean,contrast,issues};
}
type ContentRow={id:string;own_product_id:string;candidate_id:string|null;side:string;source_class:string;captured_at:string;description:string|null;promotions_json:string|null;images_json:string|null};
const textArray=(x:unknown)=>{const a=array(x);return a&&a.every(v=>typeof v==='string')?a as string[]:null;};
const contentKey=(own:string,candidate:string|null)=>JSON.stringify([own,candidate]);
export function contentIntelligence(db:LocalDatabase,accountId:string,p:ContentPolicy,windows:{previousStart:string;currentStart:string;end:string},now=new Date()){
 const start=windows.currentStart+'T00:00:00.000Z',end=windows.end+'T00:00:00.000Z';
 const currentTo=new Date(Date.parse(end)-1).toISOString().slice(0,10),previousTo=new Date(Date.parse(start)-1).toISOString().slice(0,10);
 const out={references:[] as Data[],covers:[] as Data[],intents:[] as Data[],attributes:[] as Data[],truncated:false,remoteWritesEnabled:false};
 if(!p.enabled)return out;
 const cap=(rows:Data[])=>{if(rows.length>p.maxItems)out.truncated=true;return rows.slice(0,p.maxItems);};
 const contentRows=p.features.some(f=>f==='reverseEngineering'||f==='coverAudit')?db.rows<ContentRow>(`SELECT * FROM competitor_content_observations WHERE account_id=? AND captured_at>=? AND captured_at<? AND source_class='A_PRIMARY_UI' ORDER BY captured_at DESC,id DESC LIMIT 20001`,accountId,start,end):[];
 if(contentRows.length>20000)throw Error('limite de 20000 evidências de conteúdo');
 const content=new Map<string,{description?:ContentRow;promotions?:ContentRow;images?:ContentRow}>();
 for(const row of contentRows){const key=contentKey(row.own_product_id,row.candidate_id),x=content.get(key)??{};if(row.description!==null&&!x.description)x.description=row;if(row.promotions_json!==null&&!x.promotions)x.promotions=row;if(row.images_json!==null&&!x.images)x.images=row;content.set(key,x);}
 if(p.features.includes('reverseEngineering')){
  const refs=db.rows<Data>(`WITH sample AS (
   SELECT own_product_id,candidate_id,marketplace,COUNT(DISTINCT observed_at||'|'||source_url) samples,COUNT(DISTINCT CASE WHEN observed_order<=? THEN observed_at||'|'||source_url END) topSamples,MIN(observed_order) bestObservedOrder
   FROM competitor_public_search_observations WHERE account_id=? AND observed_at>=? AND observed_at<? GROUP BY own_product_id,candidate_id,marketplace
  ) SELECT s.*,o.title ownTitle,o.attributes_json ownAttributes,c.title rivalTitle,c.attributes_json rivalAttributes,r.id relationId
  FROM sample s JOIN own_products o ON o.id=s.own_product_id AND o.account_id=? JOIN competitor_candidates c ON c.id=s.candidate_id AND c.own_product_id=o.id AND c.marketplace=s.marketplace
  JOIN competitor_relations r ON r.own_product_id=o.id AND r.candidate_id=c.id AND r.status='APROVADO'
  WHERE s.topSamples>=? ORDER BY s.topSamples DESC,s.bestObservedOrder,s.candidate_id LIMIT 501`,p.maxObservedOrder,accountId,start,end,accountId,p.minReferenceSamples);
  out.references=cap(refs.map(row=>{const own=content.get(contentKey(String(row.own_product_id),null)),rival=content.get(contentKey(String(row.own_product_id),String(row.candidate_id)));
   return {relationId:row.relationId,ownTitle:row.ownTitle,rivalTitle:row.rivalTitle,marketplace:row.marketplace,samples:row.samples,topSamples:row.topSamples,bestObservedOrder:row.bestObservedOrder,catalog:compareCatalogText(String(row.ownTitle),String(row.rivalTitle),parse(row.ownAttributes),parse(row.rivalAttributes)),description:compareDescription(own?.description?.description??null,rival?.description?.description??null),promotions:comparePromotions(textArray(own?.promotions?.promotions_json),textArray(rival?.promotions?.promotions_json)),evidenceIds:[own?.description?.id,rival?.description?.id,own?.promotions?.id,rival?.promotions?.id].filter(Boolean),classification:'REFERENCE_VISIBLE_CARD_NOT_SALES_WINNER'};
  }));
 }
 if(p.features.includes('coverAudit')){
  const ownRows=db.rows<{id:string;title:string}>('SELECT id,title FROM own_products WHERE account_id=? ORDER BY id LIMIT 501',accountId);
  out.covers=cap(ownRows.map(row=>{const evidence=content.get(contentKey(row.id,null))?.images;const images=array(evidence?.images_json)??[],covers=images.filter((v):v is Data=>!!v&&typeof v==='object'&&!Array.isArray(v)&&(v as Data).role==='COVER');
   return {ownProductId:row.id,title:row.title,evidenceId:evidence?.id??null,capturedAt:evidence?.captured_at??null,...auditCover(covers.length===1?covers[0]!:null,p)};
  }));
 }
 if(p.features.includes('intent')){
  const terms=db.rows<{term:string;marketplace:string;samples:number}>('SELECT term,marketplace,COUNT(DISTINCT captured_at) samples FROM search_snapshots WHERE account_id=? AND captured_at>=? AND captured_at<? GROUP BY marketplace,term ORDER BY samples DESC,marketplace,term LIMIT 501',accountId,start,end);
  out.intents=cap(terms.map(row=>({...row,...classifyIntent(row.term,p)})));
 }
 if(p.features.includes('attributeSales')){
  const raw=db.rows<Data>(`SELECT s.*,l.title,l.external_id FROM listing_snapshots s JOIN listings l ON l.id=s.listing_id AND l.account_id=s.account_id WHERE s.account_id=? AND s.source_class='A_PRIMARY_UI' AND s.captured_at>=? AND s.captured_at<=? ORDER BY s.captured_at DESC,s.id DESC LIMIT 20001`,accountId,end,now.toISOString());
  if(raw.length>20000)throw Error('limite de 20000 capturas de anúncios');
  const {current}=selectWindows(raw,{from:windows.currentStart,to:currentTo},{from:windows.previousStart,to:previousTo},'listing');
  const catalog=db.rows<{listing_id:string;category:string;attributes_json:string;marketplace:string}>('SELECT listing_id,category,attributes_json,marketplace FROM own_products WHERE account_id=? AND listing_id IS NOT NULL AND category IS NOT NULL AND updated_at<? ORDER BY listing_id LIMIT 10001',accountId,end);
  if(catalog.length>10000)throw Error('limite de 10000 registros de catálogo');
  const counts=new Map<string,number>();for(const row of catalog)counts.set(row.listing_id,(counts.get(row.listing_id)??0)+1);
  out.attributes=cap(attributeAssociations(catalog.filter(row=>counts.get(row.listing_id)===1),current,p));
 }
 return out;
}
export function attributeAssociations(catalog:Array<{listing_id:string;category:string;attributes_json:string;marketplace:string}>,observed:Map<string,Observation>,p:ContentPolicy){
 type Aggregate={listings:number;visits:number;orders:number};
 type Bucket={category:string;marketplace:string;attribute:string;values:Map<string,Aggregate>;total:Aggregate};
 const groups=new Map<string,Bucket>(),allowed=new Set(p.attributeKeys.map(normalize));
 for(const row of catalog){
  const o=observed.get(row.listing_id);if(!o)continue;
  const visits=o.metrics.visits,orders=o.metrics.orders;
  if(typeof visits!=='number'||typeof orders!=='number'||!Number.isSafeInteger(visits)||!Number.isSafeInteger(orders)||visits<p.minVisits||orders<0)continue;
  const attrs=new Map<string,string|null>();
  for(const [raw,value] of Object.entries(parse(row.attributes_json)).slice(0,50)){if(typeof value!=='string'||!value.trim())continue;const key=normalize(raw),v=value.trim().slice(0,200);if(!key||(allowed.size&&!allowed.has(key)))continue;attrs.set(key,attrs.has(key)?null:v);}
  for(const [attribute,value] of attrs){if(value===null)continue;const key=JSON.stringify([row.marketplace,row.category,o.signature,attribute]),g=groups.get(key)??{category:row.category,marketplace:row.marketplace,attribute,values:new Map<string,Aggregate>(),total:{listings:0,visits:0,orders:0}};
   const v=g.values.get(value)??{listings:0,visits:0,orders:0};v.listings++;v.visits+=visits;v.orders+=orders;g.values.set(value,v);if(groups.size>50000)throw Error('atributos acima do limite; configure chaves específicas');g.total.listings++;g.total.visits+=visits;g.total.orders+=orders;groups.set(key,g);
  }
 }
 const result:Data[]=[];
 for(const g of groups.values())for(const [value,v] of g.values){const other={listings:g.total.listings-v.listings,visits:g.total.visits-v.visits,orders:g.total.orders-v.orders};if(v.listings<p.minListingsPerAttribute||other.listings<p.minListingsPerAttribute||v.visits<=0||other.visits<=0||![v.visits,v.orders,other.visits,other.orders].every(Number.isSafeInteger))continue;
  result.push({category:g.category,marketplace:g.marketplace,attribute:g.attribute,value,listings:v.listings,otherListings:other.listings,visits:v.visits,otherVisits:other.visits,conversionPct:v.orders/v.visits*100,otherConversionPct:other.orders/other.visits*100,differencePp:(v.orders/v.visits-other.orders/other.visits)*100,causalProof:false});
 }
 return result.sort((a,b)=>Math.abs(Number(b.differencePp))-Math.abs(Number(a.differencePp)));
}
