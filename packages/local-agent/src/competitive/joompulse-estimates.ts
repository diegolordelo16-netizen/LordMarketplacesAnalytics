/** Local adapter for explicitly supplied provider observations. No network or credentials. */
export type JoomPulseEstimate={
  marketplace:'mercado_livre'|'shopee';
  listingId:string;
  listingUrl:string;
  period:'7d'|'month'|'30d';
  start:string; end:string; observedAt:string;
  estimatedUnits?:number; estimatedRevenueCents?:number;
};
const oneDay=86400000;
const date=(s:string)=>{
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN;
  const t=Date.parse(s+'T00:00:00Z');
  return Number.isFinite(t)&&new Date(t).toISOString().startsWith(s+'T')?t:NaN;
};
function marketplaceListing(input:unknown,marketplace:JoomPulseEstimate['marketplace']){
  if(typeof input!=='string'||input.length>2048)return;
  try{
    const u=new URL(input);
    if(u.protocol!=='https:'||u.username||u.password||u.port)return;
    const ml=marketplace==='mercado_livre';
    if(ml?u.hostname!=='produto.mercadolivre.com.br':!['shopee.com.br','www.shopee.com.br'].includes(u.hostname))return;
    const m=ml?u.pathname.match(/^\/MLB-(\d{5,17})-[^/]+_JM\/?$/i):
      u.pathname.match(/(?:-i\.(\d{1,17})\.(\d{1,17})|^\/product\/(\d{1,17})\/(\d{1,17}))\/?$/);
    if(!m)return;
    const id=ml?'MLB'+m[1]:(m[1]??m[3])+'.'+(m[2]??m[4]);
    u.search='';u.hash='';
    return {id,url:u.toString()};
  }catch{return;}
}
const amount=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function normalizeJoomPulseEstimate(row:JoomPulseEstimate):JoomPulseEstimate|undefined{
  if(!row||!['mercado_livre','shopee'].includes(row.marketplace))return;
  const listing=marketplaceListing(row.listingUrl,row.marketplace);
  if(!listing||listing.id!==row.listingId)return;
  const start=date(row.start),end=date(row.end),observed=Date.parse(row.observedAt);
  if(!Number.isFinite(start)||!Number.isFinite(end)||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(row.observedAt)||!Number.isFinite(observed)||observed<end)return;
  const days=(end-start)/oneDay;
  if(row.marketplace==='shopee'?row.period!=='30d'||days!==30:
    !((row.period==='7d'&&days===7)||(row.period==='month'&&days>=28&&days<=31)))return;
  if((row.estimatedUnits!==undefined&&!amount(row.estimatedUnits))||
     (row.estimatedRevenueCents!==undefined&&!amount(row.estimatedRevenueCents))||
     (!amount(row.estimatedUnits)&&!amount(row.estimatedRevenueCents)))return;
  return {marketplace:row.marketplace,listingId:listing.id,listingUrl:listing.url,period:row.period,start:row.start,end:row.end,observedAt:new Date(observed).toISOString(),
    ...(row.estimatedUnits===undefined?{}:{estimatedUnits:row.estimatedUnits}),
    ...(row.estimatedRevenueCents===undefined?{}:{estimatedRevenueCents:row.estimatedRevenueCents})};
}
export function findJoomPulseEstimates(rows:readonly JoomPulseEstimate[]){
  const found=new Map<string,JoomPulseEstimate|null>();
  for(const raw of rows){
    const x=normalizeJoomPulseEstimate(raw);
    if(!x)continue;
    const k=[x.marketplace,x.listingId,x.period,x.start,x.end].join('|');
    const old=found.get(k);
    if(old===null)continue;
    if(!old)found.set(k,x);
    else if(old.estimatedUnits!==x.estimatedUnits||old.estimatedRevenueCents!==x.estimatedRevenueCents)found.set(k,null);
    else if(x.observedAt>old.observedAt)found.set(k,x);
  }
  return [...found.values()].filter((e):e is JoomPulseEstimate=>e!==null);
}
