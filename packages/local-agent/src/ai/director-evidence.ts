import type {CaptureIngest} from '@mi/shared';
import type {LocalDatabase} from '../db/database';
import {z} from 'zod';
import type {OfficialCheck,OfficialField} from '../connectors/director-official';
import {comparableMlPeriod,ML_PAID_PERIOD_BASIS} from '../connectors/director-official-period';
type Unit='BRL'|'COUNT'|'PERCENT'|'DAYS'|'BRL_CENTS'|'RATING';
const units:Record<string,Unit>={
 price:'BRL',originalPrice:'BRL',stockAvailable:'COUNT',visits:'COUNT',orders:'COUNT',units:'COUNT',gmv:'BRL',netRevenue:'BRL',commission:'BRL',fixedFee:'BRL',shippingFee:'BRL',shippingCents:'BRL_CENTS',tax:'BRL',marketplaceFee:'BRL',promotionDiscountPct:'PERCENT',conversionRatePct:'PERCENT',adConversionRatePct:'PERCENT',organicClicks:'COUNT',totalImpressions:'COUNT',checkoutStarts:'COUNT',organicImpressions:'COUNT',paidImpressions:'COUNT',adSpend:'BRL',adClicks:'COUNT',adAttributedRevenue:'BRL',adAttributedOrders:'COUNT',addToCart:'COUNT',favorites:'COUNT',questionsAnswered:'COUNT',discounts:'BRL',cancellations:'COUNT',cancellationValue:'BRL',newCustomers:'COUNT',returningCustomers:'COUNT',returnsCount:'COUNT',returnsValue:'BRL',questionsPending:'COUNT',reviewRating:'RATING',reviewCount:'COUNT',deliveryDaysMin:'DAYS',deliveryDaysMax:'DAYS'
};
type Target={jobId:string;accountId:string;listingId:string;sku:string|null;claimedAt:string;windowValid:boolean};
const valid=(value:unknown,unit:Unit):value is number=>{
 if(typeof value!=='number'||!Number.isFinite(value)||value<0)return false;
 if(unit==='COUNT'||unit==='DAYS'||unit==='BRL_CENTS')return Number.isSafeInteger(value);
 if(unit==='BRL')return Number.isSafeInteger(Math.round(value*100))&&Math.abs(value*100-Math.round(value*100))<1e-6;
 if(unit==='PERCENT')return value<=100;
 return value<=5;
};
export function crossCheckDirectorCapture(data:CaptureIngest,target:Target,now=Date.now(),official?:OfficialCheck){
 const result={version:1,source:'STRUCTURED_DOM' as const,listingId:target.listingId,sku:target.sku,confirmed:[] as string[],inconclusive:{} as Record<string,string>,reason:'',readerProfile:data.directorEvidence?.readerProfile??'BASELINE_DOM',layoutHash:data.directorEvidence?.layoutHash??null,observedAt:data.directorEvidence?.observedAt??null,usedLearnedRule:data.directorEvidence?.usedLearnedRule===true,officialApi:official?.state??'DISABLED',officialReason:official&&official.state!=='OBSERVED'?official.reason:null,officialFields:[] as string[],officialConnector:official?.state==='OBSERVED'?official.evidence.connector:null,officialObservedAt:official?.state==='OBSERVED'?official.evidence.observedAt:null,officialStockScope:official?.state==='OBSERVED'?official.evidence.stockScope??null:null,historicalApi:official?.state==='OBSERVED'?official.evidence.historical?'OBSERVED':official.evidence.historicalReason??'NOT_REQUESTED':official?.state??'DISABLED',historicalWindow:official?.state==='OBSERVED'&&official.evidence.historical?{from:official.evidence.historical.scope.from,to:official.evidence.historical.scope.to,basis:official.evidence.historical.scope.basis}:null};
 const deny=(reason:string)=>({listing:null,report:{...result,reason}});
 const p=data.directorEvidence;
 if(!p)return deny('MISSING_INDEPENDENT_EVIDENCE');
 if(data.sourceClass!=='A_PRIMARY_UI'||p.jobId!==target.jobId||p.accountId!==target.accountId||data.accountId!==target.accountId||p.url!==data.url||data.pageKind!=='seller_listings')return deny('SCOPE_MISMATCH');
 if(p.filterSignature!==data.filterSignature||data.evidence?.filtersAndPeriod!==data.filterSignature||!target.windowValid)return deny('PERIOD_MISMATCH');
 const at=Date.parse(data.collectedAt),seen=Date.parse(p.observedAt),claim=Date.parse(target.claimedAt);
 if(!Number.isFinite(at)||!Number.isFinite(seen)||!Number.isFinite(claim)||at<claim||seen<claim||at>now+1000||seen>now+1000||Math.abs(at-seen)>10000||Date.parse(data.referenceAt)!==at||now-at>30*60000)return deny('CAPTURE_TIME_MISMATCH');
 const primary=data.listings.filter(row=>row.listingId===target.listingId),secondary=p.rows.filter(row=>row.listingId===target.listingId);
 if(primary.length!==1||secondary.length!==1)return deny('LISTING_MISSING_OR_AMBIGUOUS');
 const a=primary[0]!,b=secondary[0]!,sku=a.sku?.trim()||null;
 if(sku!==b.sku||(target.sku!==null&&sku!==target.sku))return deny('SKU_MISMATCH');
 result.sku=sku;
 const api=official?.state==='OBSERVED'?official.evidence:null;
 if(official?.state==='INCONCLUSIVE'&&official.scopeInvalid)return deny('OFFICIAL_SCOPE_INCONCLUSIVE');
 if(api&&(api.accountId!==target.accountId||api.listingId!==target.listingId||api.sku!==sku))return deny('OFFICIAL_SCOPE_MISMATCH');
 const apiAt=api?Date.parse(api.observedAt):NaN;
 if(api&&(!Number.isFinite(apiAt)||apiAt<claim||apiAt>now+1000||Math.abs(at-apiAt)>10000))return deny('OFFICIAL_CAPTURE_TIME_MISMATCH');
 const history=api?.historical;
 const window=comparableMlPeriod(data.filterSignature,now);
 const historyAt=history?Date.parse(history.observedAt):NaN;
 const historicalScopeOk=!!history&&api?.connector==='mercado_livre_official_api'&&data.marketplace==='mercado_livre'&&history.complete===true&&history.source==='OFFICIAL_API'&&history.connector==='mercado_livre_official_api'&&history.scope.accountId===target.accountId&&history.scope.listingId===target.listingId&&history.scope.sku===sku&&history.scope.basis===ML_PAID_PERIOD_BASIS&&!!window&&history.scope.from===window.from&&history.scope.to===window.to&&Number.isFinite(historyAt)&&historyAt>=claim&&historyAt<=now+1000&&Math.abs(at-historyAt)<=10000;
 const listing:CaptureIngest['listings'][number]={listingId:target.listingId,...(sku?{sku}:{})};
 const out=listing as Record<string,unknown>;
 for(const [field,value] of Object.entries(a)){
  if(['listingId','sku','title','funnelEvidence'].includes(field)||value===undefined)continue;
  const unit=Object.hasOwn(units,field)?units[field]:undefined;
  const observed=Object.hasOwn(b.fields,field)?b.fields[field]:undefined;
  const historyField=field==='orders'||field==='units'||field==='gmv'?field:null;
  const historyQualified=!!historyField&&observed?.periodBasis===ML_PAID_PERIOD_BASIS&&data.marketplace==='mercado_livre';
  // Generic UI metrics retain their independent DOM provenance. They never
  // acquire the paid-order API basis merely because the numbers coincide.
  if(historyQualified&&official?.state==='OBSERVED'&&(!historicalScopeOk||!history)){
   result.inconclusive[field]=api?.historicalReason??'HISTORICAL_SCOPE_UNVERIFIED';continue;
  }
  if(historyQualified&&official?.state==='INCONCLUSIVE'){result.inconclusive[field]='HISTORICAL_READ_INCONCLUSIVE';continue;}
  const historicalValue=historyQualified&&historicalScopeOk&&historyField?history?.fields[historyField]:undefined;
  const historicalReason=historyQualified&&historicalScopeOk&&historyField?history?.fieldReasons[historyField]:undefined;
  if(historyQualified&&history&&historicalScopeOk&&!historicalValue){result.inconclusive[field]=historicalReason??'HISTORICAL_FIELD_UNAVAILABLE';continue;}
  const apiValue=historicalValue??(api&&Object.hasOwn(api.fields,field)?api.fields[field as OfficialField]:undefined);
  const apiReason=api?.fieldReasons&&Object.hasOwn(api.fieldReasons,field)?api.fieldReasons[field as OfficialField]:undefined;
  if(apiReason){result.inconclusive[field]=apiReason;continue;}
  if(official?.state==='INCONCLUSIVE'&&['price','originalPrice','stockAvailable'].includes(field)){result.inconclusive[field]='OFFICIAL_READ_INCONCLUSIVE';continue;}
  if(!unit||(!observed&&!apiValue)){result.inconclusive[field]='NO_INDEPENDENT_CONFIRMATION';continue;}
  if((observed&&observed.unit!==unit)||(apiValue&&apiValue.unit!==unit)){result.inconclusive[field]='UNIT_MISMATCH';continue;}
  if(!valid(value,unit)||(observed&&!valid(observed.value,unit))||(apiValue&&!valid(apiValue.value,unit))){result.inconclusive[field]='INVALID_VALUE';continue;}
  if(observed&&value!==observed.value){result.inconclusive[field]='VALUE_DIVERGENCE';continue;}
  if(apiValue&&value!==apiValue.value){result.inconclusive[field]='OFFICIAL_VALUE_DIVERGENCE';continue;}
  out[field]=value;result.confirmed.push(field);if(apiValue)result.officialFields.push(field);
 }
 // A field only seen by the secondary reader is not accepted either.
 for(const field of Object.keys(b.fields))if(!result.confirmed.includes(field)&&!Object.hasOwn(result.inconclusive,field))result.inconclusive[field]='NO_PRIMARY_CONFIRMATION';
 result.reason=result.confirmed.length?'CONFIRMED_FIELDS_ONLY':'NO_CONFIRMED_FIELDS';
 return {listing:result.confirmed.length?listing:null,report:result};
}

const memorySchema=z.object({profile:z.enum(['SEMANTIC_TABLE','SEMANTIC_GRID']),fields:z.array(z.string().max(64)).min(1).max(50),captureKey:z.string().regex(/^[a-f0-9]{64}$/),listingId:z.string().min(1).max(200),observedAt:z.string().datetime()}).strict();
export type DirectorReaderMemory=z.infer<typeof memorySchema>;
type ReaderScope={userId:string;accountId:string;origin:string;layoutHash:string};
const readerKey=(s:ReaderScope)=>'lord_control:director_reader:'+JSON.stringify([s.userId,s.accountId,s.origin,s.layoutHash]);
export function readDirectorReader(db:LocalDatabase,scope:ReaderScope,now=Date.now()){
 const row=db.row<{value_json:string;updated_at:string}>('SELECT value_json,updated_at FROM settings WHERE key=?',readerKey(scope));
 if(!row||!Number.isFinite(Date.parse(row.updated_at))||now-Date.parse(row.updated_at)>30*86400000||Date.parse(row.updated_at)>now)return null;
 try{
  const value=memorySchema.parse(JSON.parse(row.value_json));
  // A setting alone is not proof. Require the committed Director receipt and
  // reconciled snapshot whose field check supported the rule.
  const receipt=db.row<{evidence_json:string}>(`SELECT s.evidence_json FROM director_collections c JOIN capture_receipts r ON r.account_id=c.account_id AND r.capture_key=c.capture_key AND r.method='capture.ingest' JOIN listing_snapshots s ON s.id=c.snapshot_id AND s.account_id=c.account_id WHERE c.account_id=? AND c.user_id=? AND c.status='RECONCILED' AND c.capture_key=?`,scope.accountId,scope.userId,value.captureKey);
  if(!receipt)return null;
  const proof=JSON.parse(JSON.parse(receipt.evidence_json).directorCrossCheck??'null');
  return proof?.reason==='CONFIRMED_FIELDS_ONLY'&&proof.layoutHash===scope.layoutHash&&proof.readerProfile===value.profile&&proof.listingId===value.listingId&&Array.isArray(proof.confirmed)&&value.fields.every(field=>proof.confirmed.includes(field))?value:null;
 }catch{return null;}
}
export function saveDirectorReader(db:LocalDatabase,scope:ReaderScope,value:DirectorReaderMemory){
 const verified=memorySchema.parse(value);
 db.db.prepare('INSERT INTO settings(key,value_json,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,updated_by=excluded.updated_by').run(readerKey(scope),JSON.stringify(verified),new Date().toISOString(),scope.userId);
}
export function invalidateDirectorReader(db:LocalDatabase,scope:ReaderScope){
 db.db.prepare('DELETE FROM settings WHERE key=?').run(readerKey(scope));
}
