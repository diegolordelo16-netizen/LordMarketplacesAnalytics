import {describe,it,expect} from 'vitest';
import {classifyLifecycle,defaultLifecycle,lifecyclePolicySchema} from '../src/growth/product-lifecycle';
import {skuWeeks} from '../src/growth/sku-forecast';
const p={...defaultLifecycle(),enabled:true,blockWeeks:2,launchMaxWeeks:4,launchMinWeeks:2};
const end='2025-03-01';
const series=(values:(number|null)[])=>skuWeeks(end,values.length).map((w,i)=>({...w,units:values[i]??null}));
describe('E30 lifecycle',()=>{
 it('requires two consecutive comparable movements',()=>{
 expect(classifyLifecycle(series([10,10,15,15,25,25]),null,end,p,true).status).toBe('GROWTH_SIGNAL');
 expect(classifyLifecycle(series([30,30,20,20,5,5]),null,end,p,true).status).toBe('DECLINE_SIGNAL');
 expect(classifyLifecycle(series([20,20,21,20,20,20]),null,end,p,true).status).toBe('MATURITY_SIGNAL');
 expect(classifyLifecycle(series([20,20,30,30,15,15]),null,end,p,true).status).toBe('TRANSITION_OR_MIXED');
 });
 it('blocks missing evidence and mismatched filters',()=>{
 expect(classifyLifecycle(series([10,10,15,null,25,25]),null,end,p,true).status).toBe('INSUFFICIENT_EVIDENCE');
 expect(classifyLifecycle(series([10,10,15,15,25,25]),null,end,p,false).status).toBe('INSUFFICIENT_EVIDENCE');
 });
 it('requires explicit launch date and complete post-launch weeks',()=>{
 const launch={date:'2025-02-15',reference:'registro ERP',confirmed:true as const};
 expect(classifyLifecycle(series([null,null,null,null,10,10]),launch,end,p,true).status).toBe('LAUNCH_SIGNAL');
 expect(classifyLifecycle(series([null,null,null,null,10,null]),launch,end,p,true).status).toBe('INSUFFICIENT_LAUNCH_EVIDENCE');
 expect(classifyLifecycle(series([10,null,null,null,10,10]),launch,end,p,true).status).toBe('LAUNCH_DATE_CONFLICT');
 expect(lifecyclePolicySchema.safeParse({...p,stabilityPct:20}).success).toBe(false);
 });
});
