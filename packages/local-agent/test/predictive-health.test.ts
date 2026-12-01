import {describe,it,expect} from 'vitest';
import {evaluateHealth,riskSignals,defaultPredictiveHealth,predictiveHealthPolicySchema} from '../src/growth/predictive-health';
const p={...defaultPredictiveHealth(),enabled:true,backtestWeeks:4,minEvaluated:4,minAlerts:1,minEvents:1,minOrders:1,minCoverageBps:10000,weights:{orders:10000,conversion:0,returns:0},minPrecisionPct:50,minLiftPp:1};
const o=(orders:number,signature='[]')=>({id:String(orders),signature,capturedAt:'2025-01-01T00:00:00Z',orders,visits:100,returns:0});
describe('E50 predictive health',()=>{
 it('blocks incomplete coverage and incomparable filters',()=>{
 expect(riskSignals(o(30),o(10),p)).toMatchObject({scorePct:100,alert:true});
 expect(riskSignals(o(30),o(10,'other'),p)).toMatchObject({scorePct:null,alert:null});
 expect(riskSignals(o(30),null,p).alert).toBeNull();
 expect(predictiveHealthPolicySchema.safeParse({...p,weights:{orders:1,conversion:0,returns:0}}).success).toBe(false);
 });
 it('evaluates non-overlapping targets, excludes recent target and tests against base rate',()=>{
 // t=3: 100->80 alerts, target 40 event; t=4:80->80 no alert, target 80 no event;
 // t=5:80->40 alerts, target 20 event; t=6:40->80 no alert, target 80 no event.
 const y=[100,80,80,40,80,20,80,999].map(x=>o(x));
 // t=3 base 80 -> 40; t=4 base 80 -> 80; t=5 base 40 ->20; t=6 base 80 ->80.
 const r=evaluateHealth(y,p);
 expect(r.diagnostics).toMatchObject({evaluated:4,alerts:2,events:2,tp:2,fp:0,fn:0,tn:2,precisionPct:100,baseRatePct:50,validated:true});
 expect(r.backtest.map(x=>x.targetIndex)).toEqual([3,4,5,6]);
 expect(r.current.scorePct).toBe(0);
 expect(r.status).toBe('NO_RISK_SIGNAL');
 expect(evaluateHealth(y,{...p,minAlerts:3}).status).toBe('BACKTEST_NOT_VALIDATED');
 });
});
