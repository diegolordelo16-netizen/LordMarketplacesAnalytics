import {describe,it,expect,vi} from 'vitest';
import type {RequestFn} from '../src/connectors/sync';
import {readMlPaidPeriod,comparableMlPeriod,ML_PAID_PERIOD_BASIS} from '../src/connectors/director-official-period';
const scope={accountId:'fixture-shop',officialSellerId:'123',listingId:'MLB123456789',sku:'SKU-1',from:'2026-11-01',to:'2026-11-30',basis:ML_PAID_PERIOD_BASIS};
const config={accountId:scope.accountId,sellerId:scope.officialSellerId},secret={accessToken:'fixture'};
const now=Date.parse('2026-12-03T00:00:00Z');
const line={item:{id:scope.listingId,seller_sku:scope.sku,variation_id:null},currency_id:'BRL',quantity:2,unit_price:70,gross_price:200};
const order={id:'200000000001',seller:{id:123},status:'paid',cancel_detail:null,context:{channel:'marketplace',site:'MLB'},currency_id:'BRL',date_closed:'2026-11-05T10:00:00-03:00',order_items:[line],total_amount:140};
const response=(results:unknown[],total=results.length,offset=0)=>({results,paging:{total,offset,limit:50}});
const mock=(...pages:Record<string,unknown>[])=>{
 const fn=vi.fn<RequestFn>().mockResolvedValueOnce({id:123,site_id:'MLB'});
 for(const page of pages)fn.mockResolvedValueOnce(page);return fn;
};
describe('Mercado Livre official closed paid order period — simulated responses',()=>{
 it('counts distinct orders, units, and original gross once, not discounted or total payment',async()=>{
  const req=mock(response([order,{...order,id:'200000000002',order_items:[{...line,quantity:1,gross_price:100}]}]));
  const evidence=await readMlPaidPeriod(config,secret,scope,req,now);
  expect(evidence.fields).toEqual({orders:{value:2,unit:'COUNT'},units:{value:3,unit:'COUNT'},gmv:{value:300,unit:'BRL'}});
  expect(evidence.scope.basis).toBe(ML_PAID_PERIOD_BASIS);
  const url=new URL(req.mock.calls[1]![0]);expect(url.searchParams.get('order.status')).toBe('paid');expect(url.searchParams.get('order.date_closed.to')).toBe('2026-12-01T00:00:00.000-03:00');
  expect(req).toHaveBeenCalledTimes(2);
 });
 it('accepts zero only from a complete empty search',async()=>{
  expect((await readMlPaidPeriod(config,secret,scope,mock(response([])),now)).fields).toEqual({orders:{value:0,unit:'COUNT'},units:{value:0,unit:'COUNT'},gmv:{value:0,unit:'BRL'}});
  await expect(readMlPaidPeriod(config,secret,scope,mock(response([],1)),now)).rejects.toThrow('COBERTURA_INCOMPLETA');
 });
 it('rejects missing gross separately without replacing it with paid amount',async()=>{
  const e=await readMlPaidPeriod(config,secret,scope,mock(response([{...order,order_items:[{...line,gross_price:undefined}]}])),now);
  expect(e.fields.gmv).toBeUndefined();expect(e.fieldReasons.gmv).toBe('GROSS_PRICE_AUSENTE');expect(e.fields.units?.value).toBe(2);
 });
 it('rejects partial pages, duplicate IDs, wrong seller, SKU, currency, status and dates',async()=>{
  const cases:Array<[Record<string,unknown>,string]>=[
   [response([order],101),'COBERTURA_INCOMPLETA'],[response([order,order]),'PEDIDO_DUPLICADO_OU_INVALIDO'],
   [response([{...order,seller:{id:456}}]),'IDENTIDADE_DIVERGENTE'],
   [response([{...order,order_items:[{...line,item:{...line.item,seller_sku:'WRONG'}}]}]),'SKU_OU_VARIACAO_DIVERGENTE'],
   [response([{...order,order_items:[{...line,currency_id:'USD'}]}]),'UNIDADE_INVALIDA'],
   [response([{...order,status:'cancelled'}]),'ESCOPO_NAO_COMPARAVEL'],
   [response([{...order,date_closed:'2026-10-31T23:59:59-03:00'}]),'PERIODO_DIVERGENTE']
  ];
  for(const [page,reason] of cases)await expect(readMlPaidPeriod(config,secret,scope,mock(page),now)).rejects.toThrow(reason);
 });
 it('requires complete two-page coverage and excludes the exact next-day boundary',async()=>{
  const rows=Array.from({length:50},(_,i)=>({...order,id:String(1000+i)}));
  const req=mock(response(rows,51),response([{...order,id:'2000',date_closed:'2026-12-01T00:00:00-03:00'}],51,50));
  const e=await readMlPaidPeriod(config,secret,scope,req,now);
  expect(e.pages).toBe(2);expect(e.fields.orders?.value).toBe(50);
  await expect(readMlPaidPeriod(config,secret,scope,mock(response(rows,51),response([],51,50)),now)).rejects.toThrow('COBERTURA_INCOMPLETA');
 });
 it('rejects the still-open Brazilian day after UTC midnight and accepts it at 03:00 UTC',async()=>{
  const signature='start_date=2026-11-01|end_date=2026-11-30';
  const before=Date.parse('2026-12-01T00:38:00Z'),closed=Date.parse('2026-12-01T03:00:00Z');
  expect(comparableMlPeriod(signature,before)).toBeNull();
  expect(comparableMlPeriod(signature,closed)).toEqual({from:scope.from,to:scope.to});
  const req=mock();
  await expect(readMlPaidPeriod(config,secret,scope,req,before)).rejects.toThrow('PERIODO_NAO_COMPARAVEL');
  expect(req).not.toHaveBeenCalled();
  expect((await readMlPaidPeriod(config,secret,scope,mock(response([])),closed)).fields.orders?.value).toBe(0);
 });
 it('rejects open dates and different account before any network call',async()=>{
  const req=mock();
  await expect(readMlPaidPeriod(config,secret,{...scope,to:'2026-12-03'},req,now)).rejects.toThrow('PERIODO_NAO_COMPARAVEL');
  await expect(readMlPaidPeriod(config,secret,{...scope,accountId:'other'},req,now)).rejects.toThrow('IDENTIDADE_DIVERGENTE');
  expect(req).not.toHaveBeenCalled();
 });
});
