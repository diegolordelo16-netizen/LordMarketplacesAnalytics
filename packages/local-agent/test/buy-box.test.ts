import {describe,it,expect} from 'vitest';
import {buyBoxInputSchema,buyBoxOutcome,buyBoxReport,defaultBuyBox,summarizeBuyBox,validateBuyBox,type BuyBoxRecord} from '../src/growth/buy-box';
const p={...defaultBuyBox(),enabled:true,minSamples:1,minDistinctDays:1};
const own={priceCents:70000,shippingCents:2000,stock:'UNAVAILABLE' as const,deliveryDays:5};
const winner={priceCents:69000,shippingCents:1000,stock:'AVAILABLE' as const,deliveryDays:2};
const obs=buyBoxInputSchema.parse({listingId:'l',scope:'CEP de teste e desktop',method:'página de catálogo',capturedAt:'2025-01-10T12:00:00.000Z',reference:'captura de oferta',winnerId:'rival',own,winner,featuredConfirmed:true,sameContextConfirmed:true});
const rec:BuyBoxRecord={id:'x',observation:obs,ownExternalId:'own',marketplace:'mercado_livre',createdAt:'2025-01-10T12:00:00.000Z',createdBy:'u'};
describe('E37 Buy Box',()=>{
 it('uses explicit winner and only known total cost, shipping, stock and delivery signals',()=>{
 const r=buyBoxOutcome(rec,p);
 expect(r).toMatchObject({ownership:'OTHER',totalGapCents:2000,signals:['HIGHER_OBSERVED_TOTAL','OWN_UNAVAILABLE','LONGER_OBSERVED_DELIVERY','HIGHER_OBSERVED_SHIPPING'],causalProof:false});
 expect(buyBoxOutcome({...rec,observation:{...obs,own:{...own,shippingCents:null}}},p).totalGapCents).toBeNull();
 expect(buyBoxOutcome({...rec,observation:{...obs,winnerId:'own',winner:own}},p)).toMatchObject({ownership:'OWN',signals:[]});
 });
 it('excludes explicit no featured offer from the share denominator',()=>{
 const none=buyBoxOutcome({...rec,observation:{...obs,winnerId:null,winner:null}},p);
 expect(summarizeBuyBox([none],p)).toMatchObject({noFeatured:1,ownSharePct:null,eligible:false});
 expect(summarizeBuyBox([none,buyBoxOutcome(rec,p)],p)).toMatchObject({withFeatured:1,ownSharePct:0});
 });
 it('compares equal windows only within exact listing and context',()=>{
 const before={...rec,id:'a',observation:{...obs,capturedAt:'2025-01-03T12:00:00.000Z',winnerId:'own',winner:own}};
 const r=buyBoxReport({revision:null,policy:p,records:[rec,before]},'2025-01-15');
 expect(r.rows).toMatchObject([{previous:{ownSharePct:100},current:{ownSharePct:0},deltaPp:-100,status:'OBSERVED_LOSS'}]);
 expect(buyBoxReport({revision:null,policy:p,records:[rec,{...before,observation:{...before.observation,scope:'outro contexto'}}]},'2025-01-15').rows.every(x=>x.deltaPp===null)).toBe(true);
 });
 it('blocks duplicate observations, inconsistent winner data and missing confirmation',()=>{
 expect(()=>validateBuyBox(p,[rec,{...rec,id:'y'}])).toThrow();
 expect(()=>validateBuyBox(p,[{...rec,observation:{...obs,winnerId:'own'}}])).toThrow();
 expect(buyBoxInputSchema.safeParse({...obs,featuredConfirmed:false}).success).toBe(false);
 expect(buyBoxInputSchema.safeParse({...obs,winnerId:null}).success).toBe(false);
 });
});
