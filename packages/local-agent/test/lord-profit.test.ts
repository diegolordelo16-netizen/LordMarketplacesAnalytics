import { describe, it, expect } from 'vitest';
import {simulate,minimumPrice} from '../panel/src/lord-profit.js';
const base={platform:'tiktok',mode:'reference',price:5000,materials:1000,labor:300,overhead:200,packaging:100,freight:0,tax:600,affiliate:0,ads:0,target:1500,volume:100,monthly:10000};
describe('Lord Profit',()=>{
  it('uses TikTok boundaries and caps the shipping program separately',()=>{
    expect(simulate({...base,price:4999})).toMatchObject({commission:500,fixed:400,programFee:300});
    expect(simulate(base)).toMatchObject({commission:300,fixed:600,programFee:300,platformFees:1200});
    expect(simulate({...base,price:100000})).toMatchObject({commission:6000,fixed:600,programFee:5000});
  });
  it('uses the Shopee CNPJ reference bands and rejects unsupported low ticket',()=>{
    const s={...base,platform:'shopee'};
    for(const [price,rate,fixed] of ([[900,2000,450],[7999,2000,450],[8000,1400,1600],[10000,1400,2000],[20000,1400,2600]] as const))expect(simulate({...s,price})).toMatchObject({rate,fixed});
    expect(()=>simulate({...s,price:899})).toThrow(/manual/);
  });
  it('requires real terms for Mercado Livre and SHEIN and does not force freight',()=>{
    for(const platform of ['mercado','shein']) expect(()=>simulate({...base,platform})).toThrow(/manual/);
    const s={...base,platform:'mercado',mode:'manual',commission:1200,fixed:350,program:0,programCap:0,price:7900};
    expect(simulate(s)).toMatchObject({unitCost:1600,commission:948,fixed:350});
    expect(()=>simulate({...s,commission:NaN})).toThrow(/Comissão/);
  });
  it('uses 0% Temu only on the selected reference; supports a contracted manual amount',()=>{
    expect(simulate({...base,platform:'temu'}).platformFees).toBe(0);
    expect(simulate({...base,platform:'temu',mode:'manual',commission:500,fixed:100,program:0,programCap:0}).platformFees).toBe(350);
  });
  it('uses the exact official quote and rejects reusing it for a different item or price',()=>{
    const s={...base,platform:'mercado',mode:'official',itemId:'MLB123456',quote:{source:'OFFICIAL_LISTING_QUOTE',itemId:'MLB123456',priceCents:5000,saleFeeCents:1100,fixedFeeCents:400}};
    expect(simulate(s)).toMatchObject({platformFees:1100,commission:700,fixed:400,contribution:2000});
    expect(minimumPrice(s)).toBeNull();
    expect(()=>simulate({...s,price:5100})).toThrow(/não confirmada/);
    expect(()=>simulate({...s,itemId:'MLB999999'})).toThrow(/não confirmada/);
    expect(()=>simulate({...s,quote:undefined})).toThrow(/não confirmada/);
  });
  it('calculates positive and negative projections including Ads and affiliates',()=>{
    expect(simulate({...base,affiliate:1000,ads:200})).toMatchObject({contribution:1200,monthlyProfit:110000,maxAds:1400,breakEvenVolume:9});
    expect(simulate({...base,ads:5000})).toMatchObject({maxAds:1900,breakEvenVolume:null});
  });
  it('finds the first exact cent across discontinuities and rounded fees',()=>{
    const fixtures=[
      {...base,platform:'shopee',materials:5100,labor:0,overhead:0,packaging:0,target:1000},
      {...base,platform:'shopee',materials:6200,labor:0,overhead:0,packaging:0,target:1000},
      {...base,materials:3250,labor:0,target:1500,affiliate:249,ads:99},
      {...base,platform:'mercado',mode:'manual',commission:1200,fixed:250,program:1200,programCap:200,affiliate:251,target:1800},
    ];
    for(const s of fixtures){
      const lo=s.platform==='shopee'?900:1;
      const expected=Array.from({length:30000},(_,i)=>lo+i).find(price=>simulate({...s,price}).contribution*10000>=s.target*price);
      expect(expected).toBeDefined();
      expect(minimumPrice(s)).toBe(expected);
    }
    expect(minimumPrice({...base,tax:10000})).toBeNull();
  });
});
