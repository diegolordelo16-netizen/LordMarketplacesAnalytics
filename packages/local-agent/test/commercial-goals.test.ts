import {describe,it,expect} from 'vitest';
import {defaultGoalPolicy,goalInputSchema,goalProgress,indexGoalObservations,goalObservationKey} from '../src/growth/commercial-goals';
const p={...defaultGoalPolicy(),enabled:true,paceToleranceBps:1000};
const g=goalInputSchema.parse({label:'Receita',metric:'gmv',pageKind:'seller_dashboard',from:'2025-01-01',to:'2025-01-11',target:100000,filters:[{key:'status',value:'all'}],scopeReference:'dashboard da loja',scopeConfirmed:true});
describe('E34 commercial goals',()=>{
 it('calculates progress and remaining daily pace without forecasting missing data',()=>{
 expect(goalProgress(g,'2025-01-06',30000,p)).toMatchObject({status:'BEHIND_PACE',elapsedDays:5,remainingDays:5,progressPct:30,expectedToDate:50000,requiredPerDay:14000,linearProjection:60000});
 expect(goalProgress(g,'2025-01-06',45000,p).status).toBe('ON_PACE');
 expect(goalProgress(g,'2025-01-06',null,p)).toMatchObject({status:'MISSING_EVIDENCE',progressPct:null,requiredPerDay:null});
 expect(goalProgress(g,'2025-01-06',0,p)).toMatchObject({status:'BEHIND_PACE',progressPct:0,requiredPerDay:20000});
 expect(goalProgress(g,'2025-01-01',null,p).status).toBe('NOT_STARTED');
 expect(goalProgress(g,'2025-01-06',100000,p).status).toBe('REACHED_EARLY');
 expect(goalProgress(g,'2025-01-12',99000,p).status).toBe('MISSED');
 expect(goalProgress(g,'2025-01-11',100000,p).status).toBe('MET');
 });
 it('accepts only exact cumulative window, page and filters after its end',()=>{
 const k=goalObservationKey('seller_dashboard','2025-01-01','2025-01-05',JSON.stringify([['status','all']]));
 const make=(id:string,filters:string,at='2025-01-07T00:00:00Z',page='seller_dashboard',warnings=false)=>({id,page_kind:page,captured_at:at,metrics_json:'{}',evidence_json:JSON.stringify({filtersAndPeriod:filters,coverageWarnings:warnings})});
 const f='start_date=2025-01-01|end_date=2025-01-05|status=all';
 const rows=[make('wrong-filter',f.replace('all','paid')),make('wrong-page',f,undefined,'seller_orders'),make('partial',f,undefined,undefined,true),make('early',f,'2025-01-05T12:00:00Z'),make('latest',f),make('older',f,'2025-01-06T12:00:00Z')];
 expect(indexGoalObservations(rows,new Set([k])).get(k)?.id).toBe('latest');
 });
 it('rejects invalid periods, metric-page pairs and reserved filters',()=>{
 expect(goalInputSchema.safeParse({...g,to:g.from}).success).toBe(false);
 expect(goalInputSchema.safeParse({...g,metric:'visits',pageKind:'seller_orders'}).success).toBe(false);
 expect(goalInputSchema.safeParse({...g,filters:[{key:'start_date',value:'2025-01-01'}]}).success).toBe(false);
 });
});
