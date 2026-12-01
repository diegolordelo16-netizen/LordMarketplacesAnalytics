import {describe,it,expect} from 'vitest';
import {performance} from 'node:perf_hooks';
import {basketAffinity,defaultKitPolicy,type KitDataset} from '../src/growth/kit-affinity';
import {selectSkuWeeks} from '../src/growth/sku-forecast';
import {indexStrategyObservations} from '../src/growth/strategy-memory';
import {evaluateCohorts,defaultCohort,cohortInputSchema} from '../src/growth/cohort-analysis';
const token=(n:number)=>n.toString(16).padStart(64,'0');
describe('Growth F — benchmark sintético reproduzível',()=>{
 it('indexa 50 mil capturas e 1000 cestas, com validação de resultados',()=>{
  const from='2025-01-01',to='2025-01-07';
  const rows=Array.from({length:50000},(_,j)=>({id:'obs-'+j,listing_id:'l-'+j%5000,captured_at:'2025-01-08T12:00:00.000Z',source_class:'A_PRIMARY_UI',evidence_json:JSON.stringify({filtersAndPeriod:'start_date='+from+'|end_date='+to+'|status=all'}),metrics_json:JSON.stringify({units:10,orders:5})}));
  const wanted=new Set(Array.from({length:5000},(_,j)=>JSON.stringify(['l-'+j,from,to])));
  const measure=<T>(label:string,fn:()=>T)=>{const t=performance.now();const result=fn();console.info('[GROWTH_F_BENCH] '+label+' elapsed_ms='+((performance.now()-t).toFixed(2)));return result;};
  const weeks=measure('sku_weeks rows=50000 listings=5000',()=>selectSkuWeeks(rows,[{from,to}]));
  expect(weeks.size).toBe(5000);expect(weeks.get(JSON.stringify(['l-0',from]))).toMatchObject({id:'obs-0',units:10});
  const indexed=measure('strategy_index rows=50000 listings=5000',()=>indexStrategyObservations(rows,wanted));
  expect(indexed.size).toBe(5000);expect(indexed.get(JSON.stringify(['l-0',from,to]))).toMatchObject({id:'obs-0'});
  const dataset:KitDataset={from,to:'2025-02-01',reference:'base sintética',method:'pedidos efetivos',completeConfirmed:true,baskets:Array.from({length:1000},(_,j)=>({orderToken:token(j),skuIds:Array.from({length:20},(_,k)=>'sku-'+k)}))};
  const kits=measure('kit_affinity orders=1000 items_per_order=20',()=>basketAffinity(dataset,{...defaultKitPolicy(),enabled:true,minLift:1,maxPairs:1000}));
  expect(kits.eligiblePairs).toBe(190);expect(kits.rows[0]).toMatchObject({count:1000,lift:1});
  const input=cohortInputSchema.parse({from:'2024-12-01',to:'2025-03-01',entryFrom:'2025-01-01',entryTo:'2025-02-01',reference:'base sintética',method:'pedidos efetivos',orders:Array.from({length:1000},(_,j)=>({orderToken:token(j),buyerToken:token(j%500+10000),orderedOn:j<500?'2025-01-01':'2025-02-01'})),completeConfirmed:true,stablePseudonymsConfirmed:true,effectiveOrdersConfirmed:true});
  const cohorts=measure('cohorts orders=1000 buyers=500',()=>evaluateCohorts(input,{...defaultCohort(),enabled:true,minCohortCustomers:5,followupMonths:1}));
  expect(cohorts.rows[0]).toMatchObject({cohortSize:500,cells:[{retentionPct:100},{retentionPct:100}]});
 });
});
