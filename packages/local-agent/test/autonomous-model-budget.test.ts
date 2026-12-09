import {describe,it,expect} from 'vitest';
import {chooseLocalAdvisor,AUTONOMOUS_LOCAL_DAILY_LIMIT,AUTONOMOUS_LAYOUT_REVIEW_LIMIT} from '../src/ai/autonomous-model-budget';
describe('autonomous local advisor routing budget',()=>{
 it('allows only bounded local advisory attempts; never selects an external model',()=>{
  expect(chooseLocalAdvisor(0,0)).toBe('ELIGIBLE');
  expect(chooseLocalAdvisor(AUTONOMOUS_LOCAL_DAILY_LIMIT-1,AUTONOMOUS_LAYOUT_REVIEW_LIMIT-1)).toBe('ELIGIBLE');
  expect(chooseLocalAdvisor(AUTONOMOUS_LOCAL_DAILY_LIMIT,0)).toBe('DAILY_LOCAL_LIMIT');
  expect(chooseLocalAdvisor(0,AUTONOMOUS_LAYOUT_REVIEW_LIMIT)).toBe('HISTORY_REVIEW');
 });
});
