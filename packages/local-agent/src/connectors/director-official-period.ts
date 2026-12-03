import {ProviderError,verifyMarketplace,validDay,type Config,type Secrets,type RequestFn} from './sync';
/** These definitions are deliberately not aliases for arbitrary dashboard KPIs.
 * Orders are currently paid, grouped by order ID, closed in Brasilia time;
 * gross is the original item price before discounts, NOT settlement revenue.
 * A future UI reconciliation must demonstrate precisely the same semantics.
 */
export const ML_PAID_PERIOD_BASIS='ML_PAID_DATE_CLOSED_BRASILIA_MARKETPLACE_GROSS_BEFORE_DISCOUNTS_V1' as const;
export type MlPaidPeriodScope={accountId:string;officialSellerId:string;listingId:string;sku:string|null;from:string;to:string;basis:typeof ML_PAID_PERIOD_BASIS};
type Field='orders'|'units'|'gmv';
export type MlPaidPeriodEvidence={source:'OFFICIAL_API';connector:'mercado_livre_official_api';scope:MlPaidPeriodScope;observedAt:string;complete:true;fields:Partial<Record<Field,{value:number;unit:'BRL'|'COUNT'}>>;fieldReasons:Partial<Record<Field,string>>;pages:number};
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const id=(v:unknown)=>typeof v==='string'&&/^\d+$/.test(v)?v:typeof v==='number'&&Number.isSafeInteger(v)&&v>0?String(v):null;
const cents=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-6?Math.round(v*100):null;
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const bad=(reason:string):never=>{throw new ProviderError(reason);};
const day=86400000;
export async function readMlPaidPeriod(c:Config,s:Secrets,scope:MlPaidPeriodScope,request:RequestFn,now=Date.now()):Promise<MlPaidPeriodEvidence>{
 if(scope.basis!==ML_PAID_PERIOD_BASIS||c.accountId!==scope.accountId||c.sellerId!==scope.officialSellerId||!s.accessToken||!/^MLB\d{5,14}$/.test(scope.listingId))bad('IDENTIDADE_DIVERGENTE');
 // Restrict to recent closed days, well after Brazil abolished daylight saving.
 const start=Date.parse(scope.from+'T00:00:00-03:00'),end=Date.parse(scope.to+'T00:00:00-03:00')+day;
 if(!validDay(scope.from)||!validDay(scope.to)||scope.from<'2020-01-01'||!Number.isFinite(now)||end<=start||end>now||now-start>365*day||end-start>90*day)bad('PERIODO_NAO_COMPARAVEL');
 await verifyMarketplace('mercado_livre_official_api',c,s,request);
 const headers={authorization:'Bearer '+s.accessToken,accept:'application/json'};
 // Request twice at most after identity verification. Never accept a truncated total.
 // Order search rounds its date filter to an hour; query through next midnight,
 // then use the exact half-open interval locally.
 const until=new Date(end-3*3600000).toISOString().slice(0,10);
 const seen=new Set<string>();
 let orders=0,units=0,gross=0,grossKnown=true,total:number|null=null,offset=0,pages=0;
 for(let page=0;page<2;page++){
  const url=new URL('https://api.mercadolibre.com/orders/search');
  url.searchParams.set('seller',scope.officialSellerId);url.searchParams.set('item',scope.listingId);
  url.searchParams.set('order.status','paid');
  url.searchParams.set('order.date_closed.from',scope.from+'T00:00:00.000-03:00');
  url.searchParams.set('order.date_closed.to',until+'T00:00:00.000-03:00');
  url.searchParams.set('sort','date_asc');url.searchParams.set('limit','50');url.searchParams.set('offset',String(offset));
  const body=await request(url.toString(),{method:'GET',headers});pages++;
  const paging=object(body.paging);
  const results=body.results;
  if(!Array.isArray(results))throw new ProviderError('PAGINACAO_INCONSISTENTE');
  if(!integer(paging.total)||paging.offset!==offset||paging.limit!==50||results.length>50||(total!==null&&paging.total!==total))bad('PAGINACAO_INCONSISTENTE');
  total=paging.total as number;
  if(total>100||results.length!==Math.min(50,total-offset))bad('COBERTURA_INCOMPLETA');
  for(const raw of results as unknown[]){
   const row=object(raw),orderId=id(row.id);
   if(!orderId||seen.has(orderId))bad('PEDIDO_DUPLICADO_OU_INVALIDO');
   seen.add(orderId!);
   if(id(object(row.seller).id)!==scope.officialSellerId)bad('IDENTIDADE_DIVERGENTE');
   if(row.status!=='paid'||(row.cancel_detail!==null&&row.cancel_detail!==undefined)||object(row.context).channel!=='marketplace'||object(row.context).site!=='MLB'||row.currency_id!=='BRL')bad('ESCOPO_NAO_COMPARAVEL');
   if(typeof row.date_closed!=='string'||!/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(row.date_closed))bad('DATA_INVALIDA');
   const at=Date.parse(row.date_closed as string);
   if(!Number.isFinite(at)||at<start||at>end)bad('PERIODO_DIVERGENTE');
   if(at===end)continue;
   if(!Array.isArray(row.order_items))bad('ITENS_INCOMPLETOS');
   const matches=(row.order_items as unknown[]).map(object).filter(line=>object(line.item).id===scope.listingId);
   if(matches.length!==1)bad('ANUNCIO_AUSENTE_OU_AMBIGUO');
   const line=matches[0]!,item=object(line.item);
   if(!Object.hasOwn(item,'variation_id')||item.variation_id!==null||!Object.hasOwn(item,'seller_sku')||item.seller_sku!==scope.sku)bad('SKU_OU_VARIACAO_DIVERGENTE');
   if(line.currency_id!=='BRL'||!integer(line.quantity)||line.quantity===0)bad('UNIDADE_INVALIDA');
   const quantity=line.quantity as number;
   orders++;units+=quantity;
   const amount=cents(line.gross_price);
   // gross_price is already multiplied by quantity. Do not substitute total_amount,
   // unit_price, full_unit_price or payment totals.
   if(amount===null)grossKnown=false;else gross+=amount;
   if(!Number.isSafeInteger(units)||!Number.isSafeInteger(gross))bad('TOTAL_EXCEDE_LIMITE');
  }
  offset+=results.length;
  if(offset===total){
   const fields:MlPaidPeriodEvidence['fields']={orders:{value:orders,unit:'COUNT'},units:{value:units,unit:'COUNT'}};
   const fieldReasons:MlPaidPeriodEvidence['fieldReasons']={};
   if(grossKnown)fields.gmv={value:gross/100,unit:'BRL'};else fieldReasons.gmv='GROSS_PRICE_AUSENTE';
   return {source:'OFFICIAL_API',connector:'mercado_livre_official_api',scope:{...scope},observedAt:new Date().toISOString(),complete:true,fields,fieldReasons,pages};
  }
 }
 return bad('COBERTURA_INCOMPLETA');
}

/** Strictly interpret the same explicit, unfiltered closed calendar window.
 * Unknown status/channel/filter or generic UI labels cannot establish equivalence.
 */
export function comparableMlPeriod(signature:string|undefined,now=Date.now()){
 if(!signature)return null;
 const entries=signature.split('|').map(v=>v.split('='));
 if(entries.length!==2||entries.some(v=>v.length!==2))return null;
 const start=entries.filter(([k])=>/^(start_date|date_from|data inicial|start date)$/.test(k??''));
 const end=entries.filter(([k])=>/^(end_date|date_to|data final|end date)$/.test(k??''));
 const from=start[0]?.[1],to=end[0]?.[1];
 if(start.length!==1||end.length!==1||!from||!to||!validDay(from)||!validDay(to))return null;
 const first=Date.parse(from+'T00:00:00-03:00'),last=Date.parse(to+'T00:00:00-03:00')+day;
 if(from<'2020-01-01'||last<=first||last>now||now-first>365*day||last-first>90*day)return null;
 return {from,to};
}
