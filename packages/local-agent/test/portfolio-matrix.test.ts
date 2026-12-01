import {describe,it,expect} from 'vitest';
import {classifyPortfolio,defaultPortfolio} from '../src/growth/portfolio-matrix';
const policy={...defaultPortfolio(),enabled:true};
function entry(orders:number,prior:number,profit:number,signature='all'){
 const listing={id:'l',title:'Produto',external_id:'l',sku_id:null,sku_code:null,product_id:null,product_name:null,status:'ACTIVE'};
 const make=(n:number,sig:string)=>({id:'s'+n,key:'l',label:'Produto',capturedAt:'2025-01-15',signature:sig,metrics:{orders:n,gmv:1200,netRevenue:1000},raw:{}});
 return {listing,current:make(orders,signature),previous:make(prior,'all'),profit:{profitCents:profit,recordId:'f',sourceClass:'F_USER_INPUT'}};
}
describe('portfolio matrix',()=>{
 it('classifies the four quadrants and loss',()=>{
  for(const [orders,prior,profit,expected] of [[20,10,20000,'GROWTH_AND_MARGIN'],[20,10,10000,'GROWTH_LOW_MARGIN'],[10,20,20000,'MARGIN_LOW_GROWTH'],[10,20,10000,'LOW_GROWTH_LOW_MARGIN'],[20,10,-100,'LOSS_REVIEW']] as const){
   expect(classifyPortfolio([entry(orders,prior,profit)],policy).classification).toBe(expected);
  }
 });
 it('rejects incompatible filters, incomplete costs, and small samples',()=>{
  expect(classifyPortfolio([entry(20,10,20000,'other')],policy)).toMatchObject({classification:'INSUFFICIENT_EVIDENCE',growthPct:null});
  expect(classifyPortfolio([{...entry(20,10,20000),profit:null}],policy)).toMatchObject({classification:'INSUFFICIENT_EVIDENCE',marginPct:null});
  expect(classifyPortfolio([entry(9,10,20000)],policy).classification).toBe('INSUFFICIENT_EVIDENCE');
 });
 it('uses weighted net margin and sums only complete entries',()=>{
  const a=entry(20,10,20000),b=entry(30,20,10000);
  b.current.metrics.netRevenue=500;
  const r=classifyPortfolio([a,b],policy);
  expect(r).toMatchObject({profitCents:30000,currentNetCents:150000,marginPct:20,currentOrders:50,previousOrders:30});
  expect(classifyPortfolio([{...a,current:undefined},b],policy).currentOrders).toBeNull();
 });
});
