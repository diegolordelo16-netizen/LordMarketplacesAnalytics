import { describe,it,expect,vi } from 'vitest';
import { readReport,refreshAccess,shopeeUrl,verifyMarketplace,windowDays,type RequestFn } from '../src/connectors/sync';
import { createHmac } from 'node:crypto';
describe('adaptadores oficiais com respostas simuladas',()=>{
  it('Search Console preserva CTR zero e não inventa dias ausentes',async()=>{
    const request=vi.fn<RequestFn>().mockResolvedValue({rows:[{keys:['2025-01-01'],clicks:0,impressions:10,ctr:0,position:4}]});
    const r=await readReport('google_search_console',{siteUrl:'sc-domain:example.com'},{accessToken:'fixture'},'2025-01-01','2025-01-03',request);
    expect(r.rows).toEqual([{key:'2025-01-01',date:'2025-01-01',values:{clicks:0,impressions:10,ctr:0,position:4}}]);
    expect(request.mock.calls[0]?.[0]).toContain('sc-domain%3Aexample.com/searchAnalytics/query');
    expect(()=>windowDays('2025-02-30','2025-03-01')).toThrow();
  });
  it('assina Shopee HMAC e valida continuidade e região',async()=>{
    const cfg={partnerId:'123',shopId:'456',accountId:'shop'},secrets={partnerKey:'fixture-key',accessToken:'fixture-token'};
    const url=new URL(shopeeUrl('/api/v2/shop/get_shop_info',cfg,secrets,false,1700000000));
    expect(url.searchParams.get('sign')).toBe(createHmac('sha256','fixture-key').update('123/api/v2/shop/get_shop_info1700000000fixture-token456').digest('hex'));
    const request=vi.fn<RequestFn>().mockResolvedValueOnce({region:'BR',shop_name:'Fixture',shop_id:456}).mockResolvedValueOnce({response:{item:[{item_id:900,item_status:'NORMAL'}],has_next_page:true,next_offset:50}});
    expect(await readReport('shopee_official_api',cfg,secrets,'','',request)).toMatchObject({rows:[{key:'900'}],partial:true,nextCursor:'50'});
    const invalid=vi.fn<RequestFn>().mockResolvedValue({region:'SG',shop_name:'Fixture',shop_id:456});
    await expect(verifyMarketplace('shopee_official_api',cfg,secrets,invalid)).rejects.toThrow('IDENTIDADE_DIVERGENTE');
  });
  it('Amazon lê somente marketplace Brasil e transmite cursor sem expor credencial no URL',async()=>{
    const request=vi.fn<RequestFn>().mockResolvedValue({items:[{sku:'SKU-1',summaries:[{marketplaceId:'A2Q3Y263D00KWC',asin:'B012345678',itemName:'Produto'}]}],pagination:{nextToken:'next-private'},numberOfResults:40});
    const r=await readReport('amazon_sp_api',{accountId:'a',sellerId:'A12345'},{accessToken:'fixture-token'},'','',request,'old-private');
    expect(r).toMatchObject({rows:[{key:'SKU-1',values:{asin:'B012345678'}}],nextCursor:'next-private'});
    expect(request.mock.calls[0]?.[0]).toContain('pageToken=old-private');
    expect(request.mock.calls[0]?.[0]).not.toContain('fixture-token');
    expect(request.mock.calls[0]?.[1]).toMatchObject({headers:{'x-amz-access-token':'fixture-token'}});
  });
  it('renova token ML e conserva refresh rotacionado sem aceitar resposta inválida',async()=>{
    const cfg={accountId:'a',sellerId:'123'},s={accessToken:'old',refreshToken:'refresh',clientId:'id',clientSecret:'secret'};
    const request=vi.fn<RequestFn>().mockResolvedValueOnce({access_token:'new',refresh_token:'new-refresh'}).mockResolvedValueOnce({access_token:''});
    expect(await refreshAccess('mercado_livre_official_api',cfg,s,request)).toMatchObject({accessToken:'new',refreshToken:'new-refresh'});
    await expect(refreshAccess('mercado_livre_official_api',cfg,s,request)).rejects.toThrow('REFRESH_RECUSADO');
  });
});

import {readOfficialListingEvidence} from '../src/connectors/director-official';
describe('Director official listing evidence — simulated provider responses',()=>{
 const scope={accountId:'a',officialSellerId:'123',listingId:'MLB123456789',sku:'SKU-1'};
 const item={id:scope.listingId,seller_id:123,site_id:'MLB',status:'active',currency_id:'BRL',variations:[],attributes:[{id:'SELLER_SKU',value_name:'SKU-1'}],available_quantity:500};
 it('ML validates seller, SKU and marketplace price, never public stock buckets',async()=>{
  const request=vi.fn<RequestFn>().mockResolvedValueOnce({id:123,site_id:'MLB'}).mockResolvedValueOnce(item).mockResolvedValueOnce({currency_id:'BRL',amount:100,regular_amount:120});
  const e=await readOfficialListingEvidence('mercado_livre_official_api',{accountId:'a',sellerId:'123'},{accessToken:'fixture'},scope,request);
  expect(e.fields).toEqual({price:{value:100,unit:'BRL'},originalPrice:{value:120,unit:'BRL'}});
  expect(request.mock.calls[2]?.[0]).toContain('/sale_price?context=channel_marketplace');
  expect(request.mock.calls.every(c=>c[1].method===undefined||c[1].method==='GET')).toBe(true);
  const wrong=vi.fn<RequestFn>().mockResolvedValueOnce({id:123,site_id:'MLB'}).mockResolvedValueOnce({...item,seller_id:456});
  await expect(readOfficialListingEvidence('mercado_livre_official_api',{accountId:'a',sellerId:'123'},{accessToken:'fixture'},scope,wrong)).rejects.toThrow('IDENTIDADE_DIVERGENTE');
 });
 it('Shopee validates shop and nonvariant explicit fields including zero stock',async()=>{
  const request=vi.fn<RequestFn>().mockResolvedValueOnce({shop_id:123,region:'BR'}).mockResolvedValueOnce({response:{item_list:[{item_id:900001,item_sku:'SKU-1',has_model:false,item_status:'NORMAL',price_info:[{currency:'BRL',current_price:90,original_price:100}],stock_info_v2:{summary_info:{total_available_stock:0}}}]}});
  const e=await readOfficialListingEvidence('shopee_official_api',{accountId:'a',shopId:'123',partnerId:'321'},{accessToken:'fixture',partnerKey:'fixture'}, {...scope,listingId:'900001'},request);
  expect(e.fields).toEqual({price:{value:90,unit:'BRL'},originalPrice:{value:100,unit:'BRL'},stockAvailable:{value:0,unit:'COUNT'}});
  expect(request.mock.calls[1]?.[0]).toContain('item_id_list=900001');
 });
 it('Amazon validates seller-scoped SKU and single BRL consumer offer',async()=>{
  const request=vi.fn<RequestFn>().mockResolvedValue({sku:'SKU-1',summaries:[{marketplaceId:'A2Q3Y263D00KWC'}],offers:[{marketplaceId:'A2Q3Y263D00KWC',offerType:'B2B',price:{currencyCode:'BRL',amount:'80.00'}},{marketplaceId:'A2Q3Y263D00KWC',offerType:'B2C',price:{currencyCode:'BRL',amount:'100.00'},audience:{value:'ALL'}}]});
  const e=await readOfficialListingEvidence('amazon_sp_api',{accountId:'a',sellerId:'A12345'},{accessToken:'fixture'}, {...scope,officialSellerId:'A12345',listingId:'SKU:SKU-1'},request);
  expect(e.fields).toEqual({price:{value:100,unit:'BRL'}});
  expect(request.mock.calls[0]?.[0]).toContain('/items/A12345/SKU-1?marketplaceIds=A2Q3Y263D00KWC');
  expect(request.mock.calls[0]?.[0]).not.toContain('fixture');
 });
});

describe('Official inventory: exact source and single compatible scope',()=>{
 const target={accountId:'a',officialSellerId:'123',listingId:'MLB123456789',sku:'SKU-1',requestedFields:['stockAvailable'] as const};
 const cfg={accountId:'a',sellerId:'123'},secret={accessToken:'fixture'};
 const item={id:target.listingId,seller_id:123,site_id:'MLB',status:'active',currency_id:'BRL',variations:[],attributes:[{id:'SELLER_SKU',value_name:'SKU-1'}],user_product_id:'MLBU123456789',shipping:{logistic_type:'fulfillment'},available_quantity:500};
 const stock={id:item.user_product_id,user_id:123,locations:[{type:'meli_facility',quantity:7}]};
 const mock=(payload:unknown)=>vi.fn<RequestFn>().mockResolvedValueOnce({id:123,site_id:'MLB'}).mockResolvedValueOnce(item).mockResolvedValueOnce({currency_id:'BRL',amount:100}).mockResolvedValueOnce(payload as Record<string,unknown>);
 it('ML obtains real scoped UP quantity and does not use public bucket',async()=>{
  const request=mock(stock);
  const e=await readOfficialListingEvidence('mercado_livre_official_api',cfg,secret,target,request);
  expect(e).toMatchObject({stockScope:'ML_SINGLE_LOCATION',fields:{stockAvailable:{value:7,unit:'COUNT'}}});
  expect(request.mock.calls[3]?.[0]).toBe('https://api.mercadolibre.com/user-products/MLBU123456789/stock');
 });
 it('ML refuses mixed locations and wrong seller',async()=>{
  const mixed=await readOfficialListingEvidence('mercado_livre_official_api',cfg,secret,target,mock({...stock,locations:[...stock.locations,{type:'seller_warehouse',quantity:15}]}));
  expect(mixed.fields.stockAvailable).toBeUndefined();expect(mixed.fieldReasons?.stockAvailable).toBe('STOCK_LOCATION_AMBIGUOUS_OR_UNAVAILABLE');
  await expect(readOfficialListingEvidence('mercado_livre_official_api',cfg,secret,target,mock({...stock,user_id:456}))).rejects.toThrow('IDENTIDADE_DIVERGENTE');
 });
 it('Amazon preserves zero MFN stock and refuses combined channels',async()=>{
  const base={sku:'SKU-1',summaries:[{marketplaceId:'A2Q3Y263D00KWC'}],offers:[{marketplaceId:'A2Q3Y263D00KWC',offerType:'B2C',price:{currencyCode:'BRL',amount:'100.00'}}]};
  const scope={...target,officialSellerId:'A12345',listingId:'SKU:SKU-1'},config={accountId:'a',sellerId:'A12345'};
  const read=(availability:unknown)=>readOfficialListingEvidence('amazon_sp_api',config,secret,scope,vi.fn<RequestFn>().mockResolvedValue({...base,fulfillmentAvailability:availability}));
  expect(await read([{fulfillmentChannelCode:'DEFAULT',quantity:0}])).toMatchObject({stockScope:'AMAZON_SINGLE_MFN',fields:{stockAvailable:{value:0,unit:'COUNT'}}});
  const mixed=await read([{fulfillmentChannelCode:'DEFAULT',quantity:3},{fulfillmentChannelCode:'AMAZON_NA',quantity:10}]);
  expect(mixed.fields.stockAvailable).toBeUndefined();expect(mixed.fieldReasons?.stockAvailable).toBe('FULFILLMENT_CHANNEL_AMBIGUOUS_OR_UNAVAILABLE');
 });
});
