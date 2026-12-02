import {describe,it,expect} from 'vitest';
import {directorPriority} from '../src/ai/director-priority';
import {reconcileHistoricalContribution} from '../src/growth/financial-opportunity';
import type {AgentContext,DirectorSynthesis} from '../src/ai/agents';
const start='2026-11-01T00:00:00.000Z',end='2026-11-30T23:59:59.999Z',now=Date.parse('2026-12-02T12:00:00Z');
const context:AgentContext={accountId:'a',listingId:'l',marketplace:'mercado_livre',window:{start,end,days:30},metrics:{stockCoverageDays:20},dataConfidence:.9,missingData:[]};
const summary:DirectorSynthesis={recommendations:[],conflicts:[],finalAction:null,notes:[]};
const record={id:'profit',account_id:'a',listing_id:'l',period_start:start,period_end:end,source_class:'B_PLATFORM_EXPORT',evidence_json:'{"costFieldsConfirmed":true}',net_revenue_cents:9000,product_cost_cents:10000,packaging_cents:0,shipping_cents:0,marketplace_fees_cents:0,taxes_cents:0,ad_spend_cents:0,refunds_cents:0,return_logistics_cents:0,cancellation_loss_cents:0,other_costs_cents:0};
const input={context,summary,snapshotId:'snapshot',capturedAt:end,windowVerified:true,records:[record],observedRevenue:{gmv:100,netRevenue:90}};
describe('Director financial evidence ranking',()=>{
 it('protects observed negative contribution without projecting invented gains',()=>{
  const result=directorPriority(input,now);
  expect(result).toMatchObject({tier:'PROTECT_MARGIN',historical:{status:'RECONCILED',profitCents:-1000,recordId:'profit'},projectedGainCents:null,finalActionEligible:false});
 });
 it('does not use a stale, conflicting, mismatched or foreign record',()=>{
  for(const candidate of [{...input,records:[record,record]},{...input,records:[{...record,account_id:'other'}]},{...input,observedRevenue:{gmv:100,netRevenue:80}}]){
   expect(directorPriority(candidate,now)).toMatchObject({tier:'RECONCILE_FINANCE',historical:{profitCents:null},projectedGainCents:null});
  }
  expect(directorPriority({...input,capturedAt:'2026-09-01T00:00:00Z'},now)).toMatchObject({tier:'COLLECT_EVIDENCE',evidence:{snapshotId:null},historical:{profitCents:null}});
 });
 it('protects low observed stock and refuses to infer stock or effort when absent',()=>{
  expect(directorPriority({...input,records:[],context:{...context,metrics:{stockCoverageDays:2}}},now)).toMatchObject({tier:'PROTECT_STOCK',stockDays:2});
  expect(directorPriority({...input,records:[],context:{...context,metrics:{}}},now)).toMatchObject({stockDays:null,effort:'UNKNOWN',tier:'RECONCILE_FINANCE'});
 });
 it('reuses the financial reconciliation even with no hypothetical recovery scenario',()=>{
  expect(reconcileHistoricalContribution([record],{accountId:'a',listingId:'l',start,end},input.observedRevenue)).toMatchObject({status:'RECONCILED',profitCents:-1000});
 });
});
