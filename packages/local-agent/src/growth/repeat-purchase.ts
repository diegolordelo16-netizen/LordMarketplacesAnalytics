import {z} from 'zod';
import {createHash} from 'node:crypto';
import type {LocalDatabase} from '../db/database';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const epoch=(d:string)=>Date.parse(d+'T00:00:00Z')/day;
const token=z.string().regex(/^[a-f0-9]{64}$/);
export const repeatPurchasePolicySchema=z.object({enabled:z.boolean(),maxHistoryDays:z.number().int().min(2).max(730),minLookbackDays:z.number().int().min(1).max(365),followupDays:z.number().int().min(1).max(365),minEligibleCustomers:z.number().int().min(5).max(1000),minRepeatPct:z.number().finite().min(0).max(100),maxOrders:z.number().int().min(1).max(1000)}).strict().refine(p=>p.minLookbackDays+p.followupDays+1<=p.maxHistoryDays&&p.minEligibleCustomers<=p.maxOrders,'limites incompatíveis');
export type RepeatPurchasePolicy=z.infer<typeof repeatPurchasePolicySchema>;
export const defaultRepeatPurchase=():RepeatPurchasePolicy=>({enabled:false,maxHistoryDays:365,minLookbackDays:30,followupDays:30,minEligibleCustomers:20,minRepeatPct:15,maxOrders:1000});
export const repeatPurchaseKey=(accountId:string)=>'lord_control:repeat_purchase:'+JSON.stringify(accountId);
export function readRepeatPurchase(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',repeatPurchaseKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:repeatPurchasePolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultRepeatPurchase()};
}
const order=z.object({orderToken:token,buyerToken:token,orderedOn:date}).strict();
export const repeatPurchaseInputSchema=z.object({from:date,to:date,entryFrom:date,entryTo:date,reference:z.string().trim().min(5).max(400),method:z.string().trim().min(5).max(400),orders:z.array(order).max(1000),completeConfirmed:z.literal(true),stablePseudonymsConfirmed:z.literal(true),effectiveOrdersConfirmed:z.literal(true)}).strict().superRefine((i,c)=>{
 if(!(i.from<i.entryFrom&&i.entryFrom<i.entryTo&&i.entryTo<=i.to)||epoch(i.to)-epoch(i.from)>730)c.addIssue({code:'custom',message:'janelas UTC incompatíveis'});
 if(new Set(i.orders.map(o=>o.orderToken)).size!==i.orders.length)c.addIssue({code:'custom',message:'pedido duplicado'});
 if(i.orders.some(o=>o.orderedOn<i.from||o.orderedOn>=i.to))c.addIssue({code:'custom',message:'pedido fora da janela'});
});
export type RepeatPurchaseInput=z.infer<typeof repeatPurchaseInputSchema>;
export function repeatPurchaseMetadata(i:RepeatPurchaseInput){
 const {orders,...meta}=i;
 const digest=createHash('sha256').update(JSON.stringify([...orders].sort((a,b)=>a.orderToken.localeCompare(b.orderToken)).map(o=>[o.orderToken,o.buyerToken,o.orderedOn]))).digest('hex');
 return {...meta,orderCount:orders.length,digest,source:'F_USER_INPUT'};
}
export function observedBuyerDays(i:RepeatPurchaseInput){
 const buyers=new Map<string,Set<number>>();
 for(const o of i.orders){const days=buyers.get(o.buyerToken)??new Set<number>();days.add(epoch(o.orderedOn));buyers.set(o.buyerToken,days);}
 return [...buyers.values()].map(days=>[...days].sort((a,b)=>a-b));
}
const median=(a:number[])=>{const s=[...a].sort((x,y)=>x-y),m=Math.floor(s.length/2);return s.length%2?s[m]!:(s[m-1]!+s[m]!)/2;};
export function evaluateRepeatPurchase(i:RepeatPurchaseInput,p:RepeatPurchasePolicy){
 if(!p.enabled)throw Error('recompra desativada');
 if(epoch(i.to)-epoch(i.from)>p.maxHistoryDays||epoch(i.entryFrom)-epoch(i.from)<p.minLookbackDays||i.orders.length>p.maxOrders)throw Error('histórico, lookback ou volume fora dos limites');
 const start=epoch(i.entryFrom),end=epoch(i.entryTo),cutoff=epoch(i.to);
 const buyers=observedBuyerDays(i),delays:number[]=[];
 let entry=0,censored=0,eligible=0;
 for(const days of buyers){
  const first=days[0]!;
  if(first<start||first>=end)continue;
  entry++;
  if(first+p.followupDays>=cutoff){censored++;continue;}
  eligible++;
  const next=days[1];
  if(next!==undefined&&next-first<=p.followupDays)delays.push(next-first);
 }
 const available=eligible>=p.minEligibleCustomers,repeat=delays.length;
 const rate=available?repeat/eligible:null;
 // Wilson is descriptive only; declared data and customer dependence are not verified.
 const z95=1.959963984540054;
 const interval=rate===null?null:(()=>{const d=1+z95*z95/eligible,center=(rate+z95*z95/(2*eligible))/d,half=z95*Math.sqrt(rate*(1-rate)/eligible+z95*z95/(4*eligible*eligible))/d;return {lowPct:100*Math.max(0,center-half),highPct:100*Math.min(1,center+half)};})();
 return {status:rate===null?'INSUFFICIENT_ELIGIBLE_CUSTOMERS':rate*100<p.minRepeatPct?'BELOW_INTERNAL_TARGET':'WITHIN_INTERNAL_TARGET',observedOrders:i.orders.length,observedCustomers:buyers.length,entryCustomers:entry,censoredCustomers:censored,eligibleCustomers:eligible,repeatCustomers:available?repeat:null,repeatPct:rate===null?null:rate*100,wilson95:interval,medianDaysToRepeat:available&&repeat>=5?median(delays):null,followupDays:p.followupDays,source:'F_USER_INPUT',firstLifetimePurchaseVerified:false,completenessVerifiedExternally:false,causalProof:false,remoteWritesEnabled:false};
}
export function repeatPurchaseReport(db:LocalDatabase,accountId:string,i:RepeatPurchaseInput,p:RepeatPurchasePolicy,now=new Date()){
 if(i.to>now.toISOString().slice(0,10))throw Error('janela futura');
 const account=db.row<{id:string;marketplace:string}>('SELECT id,marketplace FROM accounts WHERE id=?',accountId);
 if(!account)throw Error('conta não encontrada');
 return {accountId,marketplace:account.marketplace,metadata:repeatPurchaseMetadata(i),...evaluateRepeatPurchase(i,p)};
}
