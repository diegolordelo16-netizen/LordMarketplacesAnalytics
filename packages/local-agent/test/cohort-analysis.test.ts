import {describe,it,expect} from 'vitest';
import {evaluateCohorts,defaultCohort,cohortInputSchema,cohortMetadata} from '../src/growth/cohort-analysis';
const p={...defaultCohort(),enabled:true,minLookbackDays:10,minCohortCustomers:5,followupMonths:3};
const token=(n:number)=>n.toString(16).padStart(64,'0');
const rows=[...Array.from({length:5},(_,j)=>({buyerToken:token(j+100),orderedOn:'2025-01-10'})),{buyerToken:token(100),orderedOn:'2025-02-01'},{buyerToken:token(100),orderedOn:'2025-02-15'},{buyerToken:token(101),orderedOn:'2025-03-01'},{buyerToken:token(200),orderedOn:'2024-12-15'},{buyerToken:token(200),orderedOn:'2025-01-01'},{buyerToken:token(300),orderedOn:'2025-02-01'}].map((o,j)=>({...o,orderToken:token(j+1)}));
const i=cohortInputSchema.parse({from:'2024-12-01',to:'2025-03-15',entryFrom:'2025-01-01',entryTo:'2025-03-01',reference:'relatório de pedidos',method:'pedidos efetivos',orders:rows,completeConfirmed:true,stablePseudonymsConfirmed:true,effectiveOrdersConfirmed:true});
describe('E45 cohort analysis',()=>{
 it('counts unique active buyers per complete calendar month and censors incomplete months',()=>{
 const r=evaluateCohorts(i,p);
 expect(r.eligibleCohorts).toBe(1);
 expect(r.rows[0]).toMatchObject({cohortMonth:'2025-01',cohortSize:5,cells:[{monthOffset:0,activeCustomers:5,retentionPct:100},{monthOffset:1,activeCustomers:1,retentionPct:20},{monthOffset:2,status:'CENSORED',retentionPct:null},{monthOffset:3,status:'CENSORED',retentionPct:null}]});
 expect(r.rows[1]).toMatchObject({cohortSize:null,status:'INSUFFICIENT_COHORT'});
 });
 it('rejects incomplete entry months, duplicate orders and missing lookback',()=>{
 expect(cohortInputSchema.safeParse({...i,entryFrom:'2025-01-02'}).success).toBe(false);
 expect(cohortInputSchema.safeParse({...i,orders:[rows[0],rows[0]]}).success).toBe(false);
 expect(()=>evaluateCohorts(i,{...p,minLookbackDays:32})).toThrow();
 expect(JSON.stringify(cohortMetadata(i))).not.toContain(token(100));
 });
 it('distinguishes zero retention from censored months',()=>{
 const r=evaluateCohorts({...i,to:'2025-05-01'},p);
 expect(r.rows[0]?.cells[2]).toMatchObject({retentionPct:20,status:'AVAILABLE'});
 expect(r.rows[0]?.cells[3]).toMatchObject({retentionPct:0,status:'AVAILABLE'});
 });
});
