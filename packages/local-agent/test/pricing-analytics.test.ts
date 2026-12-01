import {describe,it,expect} from 'vitest';
import {defaultPricing,observedPriceStudy,reconciledPriceProfit} from '../src/growth/pricing-analytics';
describe('price analytics',()=>{
 const p={...defaultPricing(),enabled:true},a={gmv:1080,netRevenue:950,units:12,visits:220},b={gmv:1000,netRevenue:900,units:10,visits:200};
 it('calculates midpoint association without causal claim',()=>{
  const r=observedPriceStudy(a,b,true,p,null,null,null);
  expect(r.arcElasticityProxy).toBeCloseTo(-1.727272727,8);
  expect(r.causalProof).toBe(false);
  expect(observedPriceStudy({...a,units:0},b,true,p,null,null,null).arcElasticityProxy).toBeNull();
  expect(observedPriceStudy(a,b,false,p,null,null,null).arcElasticityProxy).toBeNull();
 });
 it('requires reconciled profit and explicit discount evidence',()=>{
  const scope={accountId:'a',listingId:'l',start:'2025-01-01',end:'2025-01-07'};
  const row={id:'profit',account_id:'a',listing_id:'l',period_start:scope.start,period_end:scope.end,source_class:'F_USER_INPUT',net_revenue_cents:95000,product_cost_cents:80000,packaging_cents:0,shipping_cents:0,marketplace_fees_cents:0,taxes_cents:0,ad_spend_cents:0,refunds_cents:0,return_logistics_cents:0,cancellation_loss_cents:0,other_costs_cents:0,evidence_json:'{"costFieldsConfirmed":true}'};
  const current=reconciledPriceProfit([row],a,scope);
  expect(current).toMatchObject({profitCents:15000});
  expect(reconciledPriceProfit([row,row],a,scope)).toBeNull();
  expect(reconciledPriceProfit([{...row,net_revenue_cents:94999}],a,scope)).toBeNull();
  const prior={profitCents:20000,recordId:'prior',sourceClass:'A_PRIMARY_UI'};
  expect(observedPriceStudy(a,b,true,p,current,prior,null).discountStatus).toBe('DISCOUNT_NOT_CONFIRMED');
  expect(observedPriceStudy(a,b,true,p,current,prior,'discount')).toMatchObject({discountStatus:'LOWER_OBSERVED_PROFIT_DURING_DISCOUNT',profitDeltaCents:-5000});
 });
});
