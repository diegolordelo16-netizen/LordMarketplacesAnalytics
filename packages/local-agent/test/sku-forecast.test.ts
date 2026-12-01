import {describe,it,expect} from 'vitest';
import {defaultSkuForecast,forecastSku,selectSkuWeeks,skuWeeks} from '../src/growth/sku-forecast';
const p={...defaultSkuForecast(),enabled:true,trainingWeeks:4,backtestWeeks:4,horizonWeeks:2};
describe('SKU forecast',()=>{
 it('validates constant historical demand against the baseline',()=>{
  const r=forecastSku(Array(8).fill(20),p);
  expect(r).toMatchObject({status:'FORECAST_AVAILABLE',expectedWeeklyUnits:20,lowWeeklyUnits:20,highWeeklyUnits:20,wapePct:0,baselineWapePct:0});
  expect(r.backtest).toHaveLength(4);
 });
 it('does not treat missing data or zero backtest demand as a forecast',()=>{
  expect(forecastSku([20,20,null,20,20,20,20,20],p).status).toBe('INSUFFICIENT_EVIDENCE');
  expect(forecastSku([20,20,20,20,0,0,0,0],p).status).toBe('TRAINING_VOLUME_TOO_SMALL');
  expect(forecastSku(Array(8).fill(1),p).status).toBe('TRAINING_VOLUME_TOO_SMALL');
 });
 it('rejects excess error and a better naive baseline',()=>{
  const rising=[10,20,30,40,50,60,70,80];
  expect(forecastSku(rising,{...p,maxWapePct:100}).status).toBe('BASELINE_BETTER');
  expect(forecastSku(rising,{...p,maxWapePct:1}).status).toBe('ERROR_ABOVE_LIMIT');
  expect(forecastSku(rising,{...p,maxWapePct:100,requireBeatBaseline:false})).toMatchObject({status:'FORECAST_AVAILABLE',expectedWeeklyUnits:65,lowWeeklyUnits:40,highWeeklyUnits:90});
 });
 it('selects latest closed exact window, preserves missing units and refuses partial coverage',()=>{
  const weeks=skuWeeks('2025-03-01',8),w=weeks[0]!;
  const row=(id:string,metrics:Record<string,unknown>,captured_at:string,extra:Record<string,unknown>={})=>({id,listing_id:'l',captured_at,metrics_json:JSON.stringify(metrics),evidence_json:JSON.stringify({filtersAndPeriod:'start_date='+w.from+'|end_date='+w.to+'|status=all',...extra})});
  const rows=[row('warning',{units:99},'2025-03-03T00:00:00.000Z',{coverageWarnings:['partial']}),row('latest',{},'2025-03-02T00:00:00.000Z'),row('old',{units:12},'2025-03-01T00:00:00.000Z'),row('open',{units:77},w.to+'T12:00:00.000Z')];
  expect(selectSkuWeeks(rows,weeks).get(JSON.stringify(['l',w.from]))).toMatchObject({id:'latest',units:null});
  expect(selectSkuWeeks([rows[3]!],weeks).size).toBe(0);
  expect(()=>skuWeeks('2025-02-30',8)).toThrow();
 });
});
