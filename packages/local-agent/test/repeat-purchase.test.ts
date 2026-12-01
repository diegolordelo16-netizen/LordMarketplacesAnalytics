import {describe,it,expect} from 'vitest';
import {evaluateRepeatPurchase,defaultRepeatPurchase,repeatPurchaseInputSchema,repeatPurchaseMetadata} from '../src/growth/repeat-purchase';
const p={...defaultRepeatPurchase(),enabled:true,minLookbackDays:5,followupDays:10,minEligibleCustomers:5};
const token=(n:number)=>n.toString(16).padStart(64,'0');
const rows=[...Array.from({length:5},(_,j)=>({buyerToken:token(j+100),orderedOn:'2025-01-10'})),{buyerToken:token(100),orderedOn:'2025-01-10'},{buyerToken:token(100),orderedOn:'2025-01-20'},{buyerToken:token(101),orderedOn:'2025-01-21'},{buyerToken:token(200),orderedOn:'2025-01-01'},{buyerToken:token(200),orderedOn:'2025-01-11'},{buyerToken:token(300),orderedOn:'2025-01-25'}].map((o,j)=>({...o,orderToken:token(j+1)}));
const i=repeatPurchaseInputSchema.parse({from:'2025-01-01',to:'2025-02-01',entryFrom:'2025-01-06',entryTo:'2025-02-01',reference:'relatório de pedidos',method:'pagos efetivos',orders:rows,completeConfirmed:true,stablePseudonymsConfirmed:true,effectiveOrdersConfirmed:true});
describe('E44 repeat purchase',()=>{
 it('excludes prior buyers and censored entries, counts later days once',()=>{
 const r=evaluateRepeatPurchase(i,p);
 expect(r).toMatchObject({observedCustomers:7,entryCustomers:6,censoredCustomers:1,eligibleCustomers:5,repeatCustomers:1,repeatPct:20,medianDaysToRepeat:null,status:'WITHIN_INTERNAL_TARGET'});
 expect(r.wilson95?.lowPct).toBeLessThan(20);expect(r.wilson95?.highPct).toBeGreaterThan(20);
 });
 it('rejects duplicates and suppresses small samples',()=>{
 expect(repeatPurchaseInputSchema.safeParse({...i,orders:[rows[0],rows[0]]}).success).toBe(false);
 expect(evaluateRepeatPurchase(i,{...p,minEligibleCustomers:6})).toMatchObject({repeatPct:null,repeatCustomers:null,wilson95:null,status:'INSUFFICIENT_ELIGIBLE_CUSTOMERS'});
 expect(()=>evaluateRepeatPurchase(i,{...p,minLookbackDays:6})).toThrow();
 });
 it('retains only order digest and metadata',()=>{
 const m=repeatPurchaseMetadata(i);
 expect(m).not.toHaveProperty('orders');
 expect(m.digest).toBe(repeatPurchaseMetadata({...i,orders:[...i.orders].reverse()}).digest);
 expect(JSON.stringify(m)).not.toContain(rows[0]!.buyerToken);
 });
});
