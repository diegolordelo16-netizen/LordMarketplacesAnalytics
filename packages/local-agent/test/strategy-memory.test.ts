import {describe,it,expect} from 'vitest';
import {classifyStrategy,defaultStrategy,strategyInputSchema,strategyWindows,validateStrategies,indexStrategyObservations} from '../src/growth/strategy-memory';
const p={...defaultStrategy(),enabled:true};
const s=strategyInputSchema.parse({listingId:'l',kind:'PRICE',label:'Preço',description:'Alteração de preço',actionReference:'registro da ação',actionDate:'2025-01-08',windowDays:7,washoutDays:0,confounders:'nenhum conhecido',sameScopeConfirmed:true,allActionCostsIncluded:true});
const a={observationId:'a',capturedAt:'2025-01-08T12:00:00.000Z',signature:'[]',orders:20,netRevenueCents:90000,profitCents:20000,financeId:'f-a',financeSource:'F_USER_INPUT'};
describe('E35 strategy memory',()=>{
 it('uses equal nonoverlapping windows and excludes action day',()=>{
 expect(strategyWindows(s)).toEqual({before:{from:'2025-01-01',to:'2025-01-07'},after:{from:'2025-01-09',to:'2025-01-15'}});
 expect(strategyWindows({...s,washoutDays:2}).after).toEqual({from:'2025-01-11',to:'2025-01-17'});
 });
 it('distinguishes profit improvement, decline and missing reconciliation',()=>{
 expect(classifyStrategy(a,{...a,profitCents:30000},p)).toMatchObject({status:'OBSERVED_PROFIT_IMPROVEMENT',profitDeltaCents:10000,causalProof:false});
 expect(classifyStrategy(a,{...a,profitCents:10000},p).status).toBe('OBSERVED_PROFIT_DECLINE');
 expect(classifyStrategy(a,{...a,profitCents:-1},p).status).toBe('OBSERVED_LOSS');
 expect(classifyStrategy(a,{...a,profitCents:null},p).status).toBe('PROFIT_NOT_RECONCILED');
 expect(classifyStrategy(a,{...a,signature:'different'},p).status).toBe('INCOMPATIBLE_OR_MISSING_WINDOWS');
 expect(classifyStrategy(a,{...a,orders:0},p).status).toBe('INSUFFICIENT_ORDERS');
 });
 it('blocks overlapping active evidence and oversized studies',()=>{
 const r={id:'id',study:s,updatedAt:'2025-01-08T00:00:00Z',updatedBy:'u'};
 expect(()=>validateStrategies(p,[r,{...r,id:'other'}])).toThrow();
 expect(()=>validateStrategies({...p,maxWindowDays:3},[r])).toThrow();
 expect(()=>validateStrategies(p,[r,{...r,id:'other',study:{...s,listingId:'other'}}])).not.toThrow();
 });
 it('does not select an incomplete or early capture',()=>{
 const f='start_date=2025-01-01|end_date=2025-01-07|status=all';
 const row=(id:string,at:string,warning:boolean)=>({id,listing_id:'l',source_class:'A_PRIMARY_UI',captured_at:at,evidence_json:JSON.stringify({filtersAndPeriod:f,coverageWarnings:warning}),metrics_json:'{}'});
 const k=JSON.stringify(['l','2025-01-01','2025-01-07']);
 expect(indexStrategyObservations([row('partial','2025-01-10T00:00:00Z',true),row('early','2025-01-07T00:00:00Z',false),row('valid','2025-01-08T00:00:00Z',false)],new Set([k])).get(k)?.id).toBe('valid');
 });
});
