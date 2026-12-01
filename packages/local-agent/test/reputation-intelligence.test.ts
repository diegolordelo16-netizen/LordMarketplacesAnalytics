import {describe,it,expect} from 'vitest';
import {evaluateReputation,defaultReputation,reputationInputSchema} from '../src/growth/reputation-intelligence';
const p={...defaultReputation(),enabled:true};
const i=reputationInputSchema.parse({scope:'loja inteira',method:'relatório agregado',slaHours:24,previous:{from:'2025-01-01',to:'2025-01-08',reference:'relatório anterior',metrics:{complaints:{numerator:1,denominator:100},rating:{numerator:95,denominator:20},responseWithinSla:{numerator:20,denominator:20}}},current:{from:'2025-01-08',to:'2025-01-15',reference:'relatório atual',metrics:{complaints:{numerator:4,denominator:100},rating:{numerator:80,denominator:20},responseWithinSla:{numerator:16,denominator:20},lateDispatch:{numerator:0,denominator:100}}},comparableConfirmed:true,completeAggregatesConfirmed:true});
describe('E43 reputation',()=>{
 it('uses directional deterioration and critical thresholds',()=>{
 const r=evaluateReputation(i,p);
 expect(r.rows.find(x=>x.metric==='complaints')).toMatchObject({previous:1,current:4,delta:3,status:'DETERIORATION'});
 expect(r.rows.find(x=>x.metric==='rating')).toMatchObject({previous:4.75,current:4,delta:-0.75,status:'CRITICAL',worsening:true});
 expect(r.rows.find(x=>x.metric==='responseWithinSla')).toMatchObject({status:'CRITICAL',worsening:true});
 expect(r.rows.find(x=>x.metric==='lateDispatch')).toMatchObject({current:0,previous:null,status:'INSUFFICIENT_PREVIOUS'});
 expect(r.rows.find(x=>x.metric==='sellerCancellations')).toMatchObject({current:null,status:'INSUFFICIENT_CURRENT'});
 expect(r).toMatchObject({criticalCount:2,deteriorationCount:3,comparableCount:3,platformThresholdsVerified:false});
 });
 it('rejects incompatible windows, invalid ratios and missing SLA',()=>{
 expect(reputationInputSchema.safeParse({...i,current:{...i.current,to:'2025-01-16'}}).success).toBe(false);
 expect(reputationInputSchema.safeParse({...i,slaHours:undefined}).success).toBe(false);
 expect(reputationInputSchema.safeParse({...i,current:{...i.current,metrics:{rating:{numerator:101,denominator:20}}}}).success).toBe(false);
 expect(reputationInputSchema.safeParse({...i,current:{...i.current,metrics:{complaints:{numerator:2,denominator:1}}}}).success).toBe(false);
 });
 it('respects disabled indicators, low samples and window caps',()=>{
 const r=evaluateReputation(i,{...p,rules:{...p.rules,complaints:{...p.rules.complaints,enabled:false},rating:{...p.rules.rating,minSample:30}}});
 expect(r.rows.find(x=>x.metric==='complaints')).toMatchObject({status:'DISABLED',current:null});
 expect(r.rows.find(x=>x.metric==='rating')).toMatchObject({status:'INSUFFICIENT_CURRENT',critical:false});
 expect(()=>evaluateReputation(i,{...p,maxDays:6})).toThrow();
 });
});
