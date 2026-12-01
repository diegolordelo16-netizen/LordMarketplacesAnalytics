import {describe,it,expect} from 'vitest';
import {defaultAdsPolicy,campaignSignals,listingAdSignals,hourlyStudy,hourlyBucketsSchema} from '../src/growth/ads-intelligence';
const policy={...defaultAdsPolicy(),enabled:true,days:7};
const costs={productCostCents:10000,packagingCents:0,shippingCents:0,marketplaceFeesCents:0,taxesCents:0,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0};
const campaign=(id:string,metrics:Record<string,unknown>,net:number)=>({id,key:'c',label:'Campanha',capturedAt:'2025-01-15T12:00:00.000Z',signature:'same',metrics,raw:{net_attributed_revenue_cents:net,costs_json:JSON.stringify(costs)}});
describe('growth ads',()=>{
 it('uses confirmed costs and both periods for bounded spend test',()=>{
  const a=campaign('a',{adSpend:100,adAttributedRevenue:500,adClicks:100,paidImpressions:2000},45000),b=campaign('b',{adSpend:80,adAttributedRevenue:400,adClicks:100,paidImpressions:1000},36000);
  const r=campaignSignals(a,b,policy);
  expect(r).toMatchObject({budgetStatus:'REVIEW_TEST_INCREASE',profitCents:25000,testDailySpendIncreaseCents:142,saturationStatus:'SATURATION_SIGNAL'});
  expect(campaignSignals(a,{...b,signature:'other'},policy).budgetStatus).toBe('HOLD_REVIEW');
  expect(campaignSignals({...a,raw:{...a.raw,net_attributed_revenue_cents:51000}},b,policy).profitCents).toBeNull();
 });
 it('requires fresh stock and avoids attributing sales causally',()=>{
  const now=new Date('2025-01-16T00:00:00.000Z'),a=campaign('a',{adSpend:100,adAttributedRevenue:700,gmv:1000,adAttributedOrders:10,stockAvailable:70,units:14},0);
  const profit={profitCents:1000,recordId:'p',sourceClass:'A_PRIMARY_UI'};
  expect(listingAdSignals(a,policy,profit,now)).toMatchObject({dependencePct:70,dependencyStatus:'HIGH_ATTRIBUTED_SHARE',coverageDays:35,scaleStatus:'REVIEW_TEST_INCREASE',causalProof:false});
  expect(listingAdSignals({...a,capturedAt:'2025-01-01T00:00:00.000Z'},policy,profit,now).scaleStatus).toBe('INSUFFICIENT_EVIDENCE');
  expect(listingAdSignals({...a,metrics:{...a.metrics,adAttributedRevenue:1100}},policy,profit,now).dependencePct).toBeNull();
 });
 it('hourly profit only from explicit net, costs and spend',()=>{
  const x={hourUtc:8,spendCents:1000,attributedRevenueCents:5000,netAttributedRevenueCents:4000,otherCostsCents:2000,orders:8};
  expect(hourlyStudy([x],policy)[0]).toMatchObject({profitCents:1000,status:'POSITIVE_REPORTED_PROFIT'});
  expect(hourlyBucketsSchema.safeParse([x,x]).success).toBe(false);
 });
});
