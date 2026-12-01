import {describe,it,expect} from 'vitest';
import {defaultStockCapital,valueStockCapital,stockPositionSchema} from '../src/growth/stock-capital';
const p={...defaultStockCapital(),enabled:true,maxAgeHours:24,reviewThresholdCents:1000};
const now=new Date('2025-01-02T00:00:00.000Z');
const pos=stockPositionSchema.parse({units:10,observedAt:'2025-01-01T12:00:00.000Z',poolKey:'ERP-SKU1',reference:'ERP relatório',unit:'UNIT',uniqueBalanceConfirmed:true});
describe('E27 stock capital',()=>{
 it('values physical units using only product cost',()=>expect(valueStockCapital(pos,100,p,now,false)).toEqual({status:'VALUED',capitalCents:1000,review:true}));
 it('blocks missing, duplicated, stale and future inventory',()=>{
 expect(valueStockCapital(null,100,p,now,false).status).toBe('MISSING_POSITION');
 expect(valueStockCapital(pos,100,p,now,true).status).toBe('DUPLICATE_BALANCE');
 expect(valueStockCapital({...pos,observedAt:'2024-12-30T00:00:00Z'},100,p,now,false).status).toBe('STALE_POSITION');
 expect(valueStockCapital({...pos,observedAt:'2025-01-03T00:00:00Z'},100,p,now,false).status).toBe('STALE_POSITION');
 });
 it('separates zero from unknown and prevents overflow',()=>{
 expect(valueStockCapital({...pos,units:0},100,p,now,false).capitalCents).toBe(0);
 expect(valueStockCapital(pos,null,p,now,false).capitalCents).toBeNull();
 expect(valueStockCapital(pos,Number.MAX_SAFE_INTEGER,p,now,false).status).toBe('VALUE_OUT_OF_RANGE');
 expect(()=>stockPositionSchema.parse({...pos,unit:'BOX'})).toThrow();
 expect(()=>stockPositionSchema.parse({...pos,uniqueBalanceConfirmed:false})).toThrow();
 });
});
