import {ProviderError,shopeeUrl,verifyMarketplace,type Config,type Secrets,type RequestFn} from './sync';
export type OfficialConnector='mercado_livre_official_api'|'shopee_official_api'|'amazon_sp_api';
export type OfficialField='price'|'originalPrice'|'stockAvailable';
export type OfficialEvidence={connector:OfficialConnector;accountId:string;listingId:string;sku:string|null;observedAt:string;fields:Partial<Record<OfficialField,{value:number;unit:'BRL'|'COUNT'}>>};
export type OfficialCheck={state:'UNAVAILABLE'|'INCONCLUSIVE';reason:string;scopeInvalid?:boolean}|{state:'OBSERVED';evidence:OfficialEvidence};
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const arr=(v:unknown):Record<string,unknown>[]=>Array.isArray(v)?v.map(obj):[];
const idString=(v:unknown)=>typeof v==='string'?v:typeof v==='number'&&Number.isSafeInteger(v)?String(v):null;
const sku=(v:unknown)=>typeof v==='string'&&v.trim()&&v.length<=200?v.trim():null;
const money=(v:unknown)=>{const n=typeof v==='number'?v:typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v)?Number(v):NaN;return Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<1e-6?n:null;};
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
const mismatch=()=>{throw new ProviderError('IDENTIDADE_DIVERGENTE');};
/** Seller-scoped, read-only current fields, never lifetime totals or public stock buckets. */
export async function readOfficialListingEvidence(id:OfficialConnector,c:Config,s:Secrets,expected:{accountId:string;officialSellerId:string;listingId:string;sku:string|null},request:RequestFn):Promise<OfficialEvidence>{
 if(c.accountId!==expected.accountId||(id==='shopee_official_api'?c.shopId:c.sellerId)!==expected.officialSellerId||!s.accessToken)mismatch();
 const fields:OfficialEvidence['fields']={};
 const add=(field:OfficialField,v:unknown,unit:'BRL'|'COUNT')=>{const n=unit==='BRL'?money(v):count(v);if(n!==null)fields[field]={value:n,unit};};
 const headers={authorization:'Bearer '+s.accessToken,accept:'application/json'};
 const listing=expected.listingId;
 if(id==='mercado_livre_official_api'){
  if(!/^MLB\d{5,14}$/.test(listing))mismatch();
  await verifyMarketplace(id,c,s,request);
  const item=await request('https://api.mercadolibre.com/items/'+listing,{method:'GET',headers});
  if(item.id!==listing||idString(item.seller_id)!==c.sellerId||item.site_id!=='MLB')mismatch();
  if(!Array.isArray(item.variations)||item.variations.length||item.currency_id!=='BRL'||item.status!=='active')throw new ProviderError('ESCOPO_NAO_COMPARAVEL');
  const attrs=arr(item.attributes).filter(a=>a.id==='SELLER_SKU');
  if(attrs.length>1||sku(attrs[0]?.value_name)!==expected.sku)mismatch();
  const sale=await request('https://api.mercadolibre.com/items/'+listing+'/sale_price?context=channel_marketplace',{method:'GET',headers});
  if(sale.currency_id!=='BRL')throw new ProviderError('UNIDADE_DIVERGENTE');
  add('price',sale.amount,'BRL');add('originalPrice',sale.regular_amount,'BRL');
 }else if(id==='shopee_official_api'){
  if(!/^\d{5,20}$/.test(listing))mismatch();
  const shop=await request(shopeeUrl('/api/v2/shop/get_shop_info',c,s),{method:'GET'});
  if(shop.error||shop.region!=='BR'||idString(shop.shop_id)!==c.shopId)mismatch();
  const url=new URL(shopeeUrl('/api/v2/product/get_item_base_info',c,s));url.searchParams.set('item_id_list',listing);
  const body=await request(url.toString(),{method:'GET'});
  if(body.error)throw new ProviderError('SHOPEE_API_ERROR');
  const rows=arr(obj(body.response).item_list);
  if(rows.length!==1||idString(rows[0]?.item_id)!==listing)mismatch();
  const item=rows[0]!;
  if(item.has_model!==false||item.item_status!=='NORMAL')throw new ProviderError('ESCOPO_NAO_COMPARAVEL');
  if(sku(item.item_sku)!==expected.sku)mismatch();
  const prices=arr(item.price_info);
  if(prices.length>1||(prices.length===1&&prices[0]?.currency!=='BRL'))throw new ProviderError('UNIDADE_OU_PRECO_AMBIGUO');
  if(prices.length===1){add('price',prices[0]?.current_price,'BRL');add('originalPrice',prices[0]?.original_price,'BRL');}
  add('stockAvailable',obj(obj(item.stock_info_v2).summary_info).total_available_stock,'COUNT');
 }else{
  if(!expected.sku||listing!=='SKU:'+expected.sku||!/^[A-Za-z0-9_.-]{1,100}$/.test(expected.sku))mismatch();
  const url='https://sellingpartnerapi-na.amazon.com/listings/2021-08-01/items/'+encodeURIComponent(c.sellerId!)+'/'+encodeURIComponent(expected.sku!)+'?marketplaceIds=A2Q3Y263D00KWC&includedData=summaries,offers';
  const body=await request(url,{method:'GET',headers:{'x-amz-access-token':s.accessToken!,'user-agent':'MarketplaceIntelligence/4.2.3 (Language=JavaScript)'}});
  if(body.errors||body.sku!==expected.sku||arr(body.summaries).filter(x=>x.marketplaceId==='A2Q3Y263D00KWC').length!==1)mismatch();
  const offers=arr(body.offers).filter(x=>x.marketplaceId==='A2Q3Y263D00KWC'&&x.offerType==='B2C');
  if(offers.length!==1||obj(offers[0]?.price).currencyCode!=='BRL'||(offers[0]?.audience!==undefined&&obj(offers[0]?.audience).value!=='ALL'))throw new ProviderError('ESCOPO_NAO_COMPARAVEL');
  add('price',obj(offers[0]?.price).amount,'BRL');
 }
 return {connector:id,accountId:expected.accountId,listingId:listing,sku:expected.sku,observedAt:new Date().toISOString(),fields};
}
