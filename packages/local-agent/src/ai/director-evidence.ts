import type {CaptureIngest} from '@mi/shared';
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
export function crossCheckDirectorCapture(data:CaptureIngest,target:Target,now=Date.now()){
 const result={version:1,listingId:target.listingId,sku:target.sku,confirmed:[] as string[],inconclusive:{} as Record<string,string>,reason:''};
 const deny=(reason:string)=>({listing:null,report:{...result,reason}});
 const p=data.directorEvidence;
 if(!p)return deny('MISSING_INDEPENDENT_EVIDENCE');
 if(p.jobId!==target.jobId||p.accountId!==target.accountId||data.accountId!==target.accountId||p.url!==data.url||data.pageKind!=='seller_listings')return deny('SCOPE_MISMATCH');
 if(p.filterSignature!==data.filterSignature||data.evidence?.filtersAndPeriod!==data.filterSignature||!target.windowValid)return deny('PERIOD_MISMATCH');
 const at=Date.parse(data.collectedAt),seen=Date.parse(p.observedAt),claim=Date.parse(target.claimedAt);
 if(!Number.isFinite(at)||!Number.isFinite(seen)||!Number.isFinite(claim)||at<claim||seen<claim||at>now+1000||seen>now+1000||Math.abs(at-seen)>10000||Date.parse(data.referenceAt)!==at||now-at>30*60000)return deny('CAPTURE_TIME_MISMATCH');
 const primary=data.listings.filter(row=>row.listingId===target.listingId),secondary=p.rows.filter(row=>row.listingId===target.listingId);
 if(primary.length!==1||secondary.length!==1)return deny('LISTING_MISSING_OR_AMBIGUOUS');
 const a=primary[0]!,b=secondary[0]!,sku=a.sku?.trim()||null;
 if(sku!==b.sku||(target.sku!==null&&sku!==target.sku))return deny('SKU_MISMATCH');
 result.sku=sku;
 const listing:CaptureIngest['listings'][number]={listingId:target.listingId,...(sku?{sku}:{})};
 const out=listing as Record<string,unknown>;
 for(const [field,value] of Object.entries(a)){
  if(['listingId','sku','title','funnelEvidence'].includes(field)||value===undefined)continue;
  const unit=Object.hasOwn(units,field)?units[field]:undefined;
  const observed=Object.hasOwn(b.fields,field)?b.fields[field]:undefined;
  if(!unit||!observed){result.inconclusive[field]='NO_INDEPENDENT_CONFIRMATION';continue;}
  if(observed.unit!==unit){result.inconclusive[field]='UNIT_MISMATCH';continue;}
  if(!valid(value,unit)||!valid(observed.value,unit)){result.inconclusive[field]='INVALID_VALUE';continue;}
  if(value!==observed.value){result.inconclusive[field]='VALUE_DIVERGENCE';continue;}
  out[field]=value;result.confirmed.push(field);
 }
 // A field only seen by the secondary reader is not accepted either.
 for(const field of Object.keys(b.fields))if(!result.confirmed.includes(field)&&!Object.hasOwn(result.inconclusive,field))result.inconclusive[field]='NO_PRIMARY_CONFIRMATION';
 result.reason=result.confirmed.length?'CONFIRMED_FIELDS_ONLY':'NO_CONFIRMED_FIELDS';
 return {listing:result.confirmed.length?listing:null,report:result};
}
