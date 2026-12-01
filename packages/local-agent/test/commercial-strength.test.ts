import {describe,it,expect} from 'vitest';
import {calculateStrength,defaultStrength,strengthPolicySchema,strengthWindows,type StrengthValues} from '../src/growth/commercial-strength';
const p={...defaultStrength(),enabled:true};
const v=(value:number|null)=>({value,reason:value===null?'missing':null,evidenceIds:['e']});
const values:StrengthValues={conversion:v(2.5),margin:v(20),orderGrowth:v(5),returnBurden:v(5),buyBox:v(null)};
describe('E38 commercial strength',()=>{
 it('normalizes transparent weighted scores, including inverse returns burden',()=>{
 const r=calculateStrength(values,p);
 expect(r).toMatchObject({score:65,coveragePct:100,status:'FULL_COVERAGE'});
 expect(r.components.find(x=>x.metric==='returnBurden')).toMatchObject({normalized:50,weightedPoints:7.5});
 expect(r.components.find(x=>x.metric==='buyBox')).toMatchObject({included:false,normalized:null});
 });
 it('does not impute missing evidence and explicitly renormalizes permitted partial coverage',()=>{
 const x={...values,margin:v(null)};
 expect(calculateStrength(x,p)).toMatchObject({score:null,coveragePct:70,status:'INSUFFICIENT_EVIDENCE'});
 expect(calculateStrength(x,{...p,minCoverageBps:7000})).toMatchObject({score:50,coveragePct:70,status:'PARTIAL_COVERAGE'});
 });
 it('clamps outliers and rejects invalid thresholds and weights',()=>{
 expect(calculateStrength({...values,conversion:v(500),margin:v(200),orderGrowth:v(500),returnBurden:v(0)},p).score).toBe(100);
 expect(strengthPolicySchema.safeParse({...p,rules:{...p.rules,margin:{...p.rules.margin,weightBps:1}}}).success).toBe(false);
 expect(strengthPolicySchema.safeParse({...p,rules:{...p.rules,returnBurden:{...p.rules.returnBurden,good:11}}}).success).toBe(false);
 expect(strengthWindows('2025-01-15',{...p,days:7})).toEqual({previousStart:'2025-01-01',previousTo:'2025-01-07',currentStart:'2025-01-08',currentTo:'2025-01-14',end:'2025-01-15'});
 });
});
