import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
export const skuForecastPolicySchema=z.object({
 enabled:z.boolean(),trainingWeeks:z.number().int().min(4).max(12),backtestWeeks:z.number().int().min(4).max(12),
 horizonWeeks:z.number().int().min(1).max(8),minTrainingUnits:z.number().int().min(1).max(1000000000),
 maxWapePct:z.number().finite().min(0).max(1000),requireBeatBaseline:z.boolean(),
 maxSkus:z.number().int().min(1).max(5000),
}).strict();
export type SkuForecastPolicy=z.infer<typeof skuForecastPolicySchema>;
export const defaultSkuForecast=():SkuForecastPolicy=>({enabled:false,trainingWeeks:8,backtestWeeks:4,horizonWeeks:4,minTrainingUnits:10,maxWapePct:30,requireBeatBaseline:true,maxSkus:500});
export const skuForecastKey=(accountId:string)=>'lord_control:sku_forecast:'+JSON.stringify(accountId);
export function readSkuForecast(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',skuForecastKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:skuForecastPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultSkuForecast()};
}
const day=86400000;
export function skuWeeks(end:string,n:number){
 const t=Date.parse(end+'T00:00:00.000Z');
 if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==end||t>Date.now())throw Error('fim UTC inválido ou futuro');
 return Array.from({length:n},(_,i)=>{const from=new Date(t-(n-i)*7*day).toISOString().slice(0,10),to=new Date(t-(n-i-1)*7*day-day).toISOString().slice(0,10);return {from,to};});
}
type Week={from:string;to:string};
type Raw={id:string;listing_id:string;captured_at:string;evidence_json:string;metrics_json:string};
type Seen={id:string;units:number|null;signature:string;capturedAt:string};
const units=(v:unknown):number|null=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
const parse=(v:string):Record<string,unknown>=>{try{const x:unknown=JSON.parse(v);return x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{}}catch{return {}}};
const startKey=/^(start_date|date_from|data inicial|start date)$/;
const endKey=/^(end_date|date_to|data final|end date)$/;
export function selectSkuWeeks(rows:Raw[],weeks:Week[]){
 const wanted=new Map(weeks.map(w=>[w.from+'|'+w.to,w])),latest=new Map<string,Seen>();
 // Rows ordered newest first by captured_at and ID.
 for(const row of rows){
  const e=parse(row.evidence_json);if(e.coverageWarnings||typeof e.filtersAndPeriod!=='string')continue;
  const filters=e.filtersAndPeriod.split('|').map(x=>x.split('='));
  if(filters.some(x=>x.length!==2)||new Set(filters.map(x=>x[0])).size!==filters.length)continue;
  const starts=filters.filter(x=>startKey.test(x[0]??'')),ends=filters.filter(x=>endKey.test(x[0]??''));
  if(starts.length!==1||ends.length!==1)continue;
  const w=wanted.get(starts[0]![1]+'|'+ends[0]![1]);if(!w||row.captured_at<=w.to+'T23:59:59.999Z')continue;
  const key=JSON.stringify([row.listing_id,w.from]);
  if(latest.has(key))continue;
  const signature=JSON.stringify(filters.filter(x=>!startKey.test(x[0]??'')&&!endKey.test(x[0]??'')).sort((a,b)=>(a[0]??'').localeCompare(b[0]??'')));
  latest.set(key,{id:row.id,units:units(parse(row.metrics_json).units),signature,capturedAt:row.captured_at});
 }
 return latest;
}
const mean=(a:number[])=>a.reduce((s,x)=>s+x,0)/a.length;
export function forecastSku(values:(number|null)[],p:SkuForecastPolicy){
 const blank={status:'INSUFFICIENT_EVIDENCE',expectedWeeklyUnits:null as number|null,lowWeeklyUnits:null as number|null,highWeeklyUnits:null as number|null,wapePct:null as number|null,baselineWapePct:null as number|null,mae:null as number|null,maxAbsoluteError:null as number|null,backtest:[] as Array<{actual:number;prediction:number;baseline:number;absoluteError:number}>};
 if(!p.enabled||values.length!==p.trainingWeeks+p.backtestWeeks||values.some(x=>x===null||units(x)===null))return blank;
 const y=values as number[];
 if(!Number.isSafeInteger(y.reduce((s,x)=>s+x,0)))return blank;
 const training=y.slice(-p.trainingWeeks),trainingTotal=training.reduce((s,x)=>s+x,0);
 if(trainingTotal<p.minTrainingUnits)return {...blank,status:'TRAINING_VOLUME_TOO_SMALL'};
 const backtest=[];
 for(let i=p.trainingWeeks;i<y.length;i++){
  const prediction=mean(y.slice(i-p.trainingWeeks,i)),baseline=y[i-1]!,actual=y[i]!;
  backtest.push({actual,prediction,baseline,absoluteError:Math.abs(actual-prediction)});
 }
 const actualTotal=backtest.reduce((s,x)=>s+x.actual,0);
 if(actualTotal<=0)return {...blank,backtest,status:'NO_POSITIVE_BACKTEST_DEMAND'};
 const errors=backtest.map(x=>x.absoluteError),mae=mean(errors),maxAbsoluteError=Math.max(...errors);
 const wapePct=errors.reduce((s,x)=>s+x,0)/actualTotal*100,baselineWapePct=backtest.reduce((s,x)=>s+Math.abs(x.actual-x.baseline),0)/actualTotal*100;
 const diagnostics={...blank,backtest,wapePct,baselineWapePct,mae,maxAbsoluteError};
 if(wapePct>p.maxWapePct)return {...diagnostics,status:'ERROR_ABOVE_LIMIT'};
 if(p.requireBeatBaseline&&wapePct>baselineWapePct+1e-9)return {...diagnostics,status:'BASELINE_BETTER'};
 const expected=mean(training);
 return {...diagnostics,status:'FORECAST_AVAILABLE',expectedWeeklyUnits:expected,lowWeeklyUnits:Math.max(0,expected-maxAbsoluteError),highWeeklyUnits:expected+maxAbsoluteError};
}
type Sku={id:string;sku_code:string;product_name:string|null};
export function skuForecastReport(db:LocalDatabase,accountId:string,p:SkuForecastPolicy,end:string,now=new Date(),onlySku?:string,evidenceWeek?:{from:string;offset:number;limit:number}){
 const weeks=skuWeeks(end,p.trainingWeeks+p.backtestWeeks);
 if(evidenceWeek&&(!onlySku||!weeks.some(w=>w.from===evidenceWeek.from)))throw Error('semana fora da janela ou SKU ausente');
 const empty={weeks,rows:[],totalSkus:0,availableSkus:0,truncated:false,remoteWritesEnabled:false};
 if(!p.enabled)return empty;
 const skus=db.rows<Sku>(`SELECT s.id,s.sku_code,cp.name product_name FROM skus s LEFT JOIN catalog_products cp ON cp.id=s.catalog_product_id AND cp.account_id=s.account_id WHERE s.account_id=? AND (? IS NULL OR s.id=?) ORDER BY s.sku_code,s.id LIMIT 5001`,accountId,onlySku??null,onlySku??null);
 if(skus.length>5000)throw Error('mais de 5000 SKUs; reduza o escopo');
 const listingRows=db.rows<{id:string;sku_id:string}>(`SELECT l.id,l.sku_id FROM listings l JOIN skus s ON s.id=l.sku_id AND s.account_id=l.account_id WHERE l.account_id=? AND (? IS NULL OR s.id=?) ORDER BY l.id LIMIT 10001`,accountId,onlySku??null,onlySku??null);
 if(listingRows.length>10000)throw Error('mais de 10000 anúncios vinculados; reduza o escopo');
 const raw=db.rows<Raw>(`SELECT o.id,o.listing_id,o.captured_at,o.evidence_json,o.metrics_json FROM listing_snapshots o JOIN listings l ON l.id=o.listing_id AND l.account_id=o.account_id JOIN skus s ON s.id=l.sku_id AND s.account_id=l.account_id WHERE o.account_id=? AND o.source_class='A_PRIMARY_UI' AND o.captured_at>? AND o.captured_at<=? AND (? IS NULL OR s.id=?) ORDER BY o.captured_at DESC,o.id DESC LIMIT 50001`,accountId,weeks[0]!.to+'T23:59:59.999Z',now.toISOString(),onlySku??null,onlySku??null);
 if(raw.length>50000)throw Error('mais de 50000 capturas vinculadas; reduza o escopo');
 const selected=selectSkuWeeks(raw,weeks),bySku=new Map<string,string[]>();
 for(const l of listingRows){const g=bySku.get(l.sku_id)??[];g.push(l.id);bySku.set(l.sku_id,g);}
 const rows=skus.map(s=>{
  const listings=bySku.get(s.id)??[],signatures=new Set<string>();
  const observations=weeks.map(w=>{
   const found=listings.map(id=>selected.get(JSON.stringify([id,w.from])));
   for(const item of found)if(item)signatures.add(item.signature);
   const known=found.filter(x=>x?.units!==null&&x?.units!==undefined).length;
   const total=found.reduce((sum,x)=>sum+(x?.units??0),0);
   return {...w,units:listings.length>0&&known===listings.length&&Number.isSafeInteger(total)?total:null,observedListings:known,...(evidenceWeek?.from===w.from?{evidenceTotal:listings.length,evidenceOffset:evidenceWeek.offset,evidence:found.slice(evidenceWeek.offset,evidenceWeek.offset+evidenceWeek.limit).map((item,i)=>({listingId:listings[evidenceWeek.offset+i],observation:item??null}))}:{})};
  });
  const comparable=signatures.size===1&&listings.length>0;
  const study=forecastSku(comparable?observations.map(w=>w.units):[],p);
  const horizon=Array.from({length:p.horizonWeeks},(_,i)=>{const from=new Date(Date.parse(end+'T00:00:00Z')+i*7*day).toISOString().slice(0,10);const to=new Date(Date.parse(from+'T00:00:00Z')+6*day).toISOString().slice(0,10);return {from,to,expectedUnits:study.expectedWeeklyUnits,lowUnits:study.lowWeeklyUnits,highUnits:study.highWeeklyUnits};});
  return {skuId:s.id,sku:s.sku_code,product:s.product_name,listingCount:listings.length,completeWeeks:observations.filter(w=>w.units!==null).length,comparable,observations:onlySku?observations:undefined,...study,backtest:onlySku?study.backtest:[],horizon:study.status==='FORECAST_AVAILABLE'?horizon:[],causalProof:false};
 }).sort((a,b)=>(b.expectedWeeklyUnits??-1)-(a.expectedWeeklyUnits??-1)||a.skuId.localeCompare(b.skuId));
 return {weeks,rows:rows.slice(0,p.maxSkus),totalSkus:rows.length,availableSkus:Math.min(rows.length,p.maxSkus),truncated:rows.length>p.maxSkus,remoteWritesEnabled:false};
}
