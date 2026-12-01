import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {indexStrategyObservations} from './strategy-memory';
import {reconciledPriceProfit} from './pricing-analytics';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const positive=(max:number)=>z.number().int().min(1).max(max);
export const benchmarkMetrics=['conversion','margin','returnBurden'] as const;
export const benchmarkPolicySchema=z.object({enabled:z.boolean(),maxDays:positive(90),minPeers:positive(100),maxPeers:positive(100),minVisits:positive(1000000000),minOrders:positive(1000000000),minNetRevenueCents:positive(1000000000000),minGapPp:z.number().finite().min(0).max(1000)}).strict().refine(p=>p.minPeers>=2&&p.minPeers<=p.maxPeers,'amostra de pares incompatível');
export type BenchmarkPolicy=z.infer<typeof benchmarkPolicySchema>;
export const defaultBenchmark=():BenchmarkPolicy=>({enabled:false,maxDays:30,minPeers:3,maxPeers:30,minVisits:100,minOrders:10,minNetRevenueCents:10000,minGapPp:1});
export const benchmarkKey=(accountId:string)=>'lord_control:competitive_benchmark:'+JSON.stringify(accountId);
export function readBenchmark(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',benchmarkKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:benchmarkPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultBenchmark()};
}
const filters=z.array(z.object({key:z.string().trim().min(1).max(100).regex(/^[^|=]+$/),value:z.string().trim().min(1).max(200).regex(/^[^|=]+$/)}).strict()).max(20).refine(f=>new Set(f.map(x=>x.key)).size===f.length&&f.every(x=>!/^(start_date|date_from|data inicial|start date|end_date|date_to|data final|end date)$/.test(x.key)),'filtros duplicados ou reservados');
const peer=z.object({peerKey:z.string().trim().min(1).max(100),numerator:z.number().int().min(-1000000000000).max(1000000000000),denominator:positive(1000000000000),reference:z.string().trim().min(5).max(400)}).strict();
export const benchmarkInputSchema=z.object({listingId:z.string().min(1).max(200),metric:z.enum(benchmarkMetrics),from:date,to:date,scope:z.string().trim().min(5).max(500),method:z.string().trim().min(5).max(400),filters,peers:z.array(peer).min(1).max(100),comparableConfirmed:z.literal(true),distinctPeersConfirmed:z.literal(true)}).strict().superRefine((i,c)=>{
 const days=(Date.parse(i.to)-Date.parse(i.from))/day;
 if(days<1||days>90)c.addIssue({code:'custom',message:'período UTC fechado de 1–90 dias, fim exclusivo'});
 if(new Set(i.peers.map(p=>p.peerKey.toLowerCase())).size!==i.peers.length)c.addIssue({code:'custom',message:'pares duplicados'});
 for(const p of i.peers){
  if(i.metric==='conversion'&&(p.numerator<0||p.numerator>p.denominator)||i.metric==='returnBurden'&&p.numerator<0||i.metric==='margin'&&p.numerator>p.denominator)c.addIssue({code:'custom',message:'numerador incompatível com métrica'});
  if(i.metric!=='margin'&&(p.denominator>1000000000||p.numerator>1000000000))c.addIssue({code:'custom',message:'contagem fora dos limites'});
 }
});
export type BenchmarkInput=z.infer<typeof benchmarkInputSchema>;
type Metric=BenchmarkInput['metric'];
type Measurement={numerator:number;denominator:number;evidenceIds:string[]};
const minimum=(m:Metric,p:BenchmarkPolicy)=>m==='conversion'?p.minVisits:m==='margin'?p.minNetRevenueCents:p.minOrders;
const quantile=(a:number[],q:number)=>{const j=(a.length-1)*q,l=Math.floor(j),h=Math.ceil(j);return a[l]!+(a[h]!-a[l]!)*(j-l);};
export function compareBenchmark(input:BenchmarkInput,own:Measurement|null,p:BenchmarkPolicy){
 if(!p.enabled)throw Error('benchmark desativado');
 if(input.peers.length>p.maxPeers||(Date.parse(input.to)-Date.parse(input.from))/day>p.maxDays)throw Error('escopo acima dos limites');
 const min=minimum(input.metric,p),eligible=input.peers.filter(x=>x.denominator>=min);
 const rates=eligible.map(x=>x.numerator/x.denominator*100).sort((a,b)=>a-b);
 const ownRate=own&&own.denominator>=min?own.numerator/own.denominator*100:null;
 const ready=rates.length>=p.minPeers,median=ready?quantile(rates,.5):null,lower=ready?quantile(rates,.25):null,upper=ready?quantile(rates,.75):null;
 const gap=ownRate!==null&&median!==null?ownRate-median:null,better=input.metric==='returnBurden'?-1:1;
 const percentile=ownRate!==null&&ready?100*(rates.filter(x=>(ownRate-x)*better>0).length+.5*rates.filter(x=>x===ownRate).length)/rates.length:null;
 const status=gap===null?'INSUFFICIENT_EVIDENCE':gap*better>0&&gap*better>=p.minGapPp?'ABOVE_REFERENCE':gap*better<0&&-gap*better>=p.minGapPp?'BELOW_REFERENCE':'WITHIN_THRESHOLD';
 return {metric:input.metric,own,ownRatePct:ownRate,eligiblePeers:eligible.length,excludedPeerKeys:input.peers.filter(x=>x.denominator<min).map(x=>x.peerKey),medianPct:median,p25Pct:lower,p75Pct:upper,gapPp:gap,performancePercentile:percentile,status,peerSource:'F_USER_INPUT',marketRepresentative:false,causalProof:false,remoteWritesEnabled:false};
}
type Data=Record<string,unknown>;
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
const cents=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?count(Math.round(v*100)):null;
export function benchmarkReport(db:LocalDatabase,accountId:string,i:BenchmarkInput,p:BenchmarkPolicy,now=new Date()){
 if(!p.enabled)throw Error('benchmark desativado');
 if(i.to>now.toISOString().slice(0,10)||i.peers.length>p.maxPeers||(Date.parse(i.to)-Date.parse(i.from))/day>p.maxDays)throw Error('janela ou amostra fora dos limites');
 const listing=db.row<{external_id:string;marketplace:string}>('SELECT l.external_id,l.marketplace FROM listings l JOIN accounts a ON a.id=l.account_id AND a.marketplace=l.marketplace WHERE l.id=? AND l.account_id=?',i.listingId,accountId);
 if(!listing)throw Error('anúncio não pertence à conta/canal');
 if(i.peers.some(x=>x.peerKey.toLowerCase()===listing.external_id.toLowerCase()||x.peerKey.toLowerCase()===i.listingId.toLowerCase()))throw Error('anúncio próprio não pode ser par externo');
 const to=new Date(Date.parse(i.to+'T00:00:00Z')-1).toISOString().slice(0,10),start=i.from+'T00:00:00.000Z',end=to+'T23:59:59.999Z',key=JSON.stringify([i.listingId,i.from,to]);
 const rows=db.rows<Data>('SELECT * FROM listing_snapshots WHERE account_id=? AND listing_id=? AND source_class=? AND captured_at>? AND captured_at<=? ORDER BY captured_at DESC,id DESC LIMIT 20001',accountId,i.listingId,'A_PRIMARY_UI',end,now.toISOString());
 if(rows.length>20000)throw Error('mais de 20000 capturas; reduza o escopo');
 const sig=JSON.stringify(i.filters.map(x=>[x.key,x.value]).sort((a,b)=>(a[0]??'').localeCompare(b[0]??'')));
 const o=indexStrategyObservations(rows,new Set([key])).get(key);
 let own:Measurement|null=null;
 if(o&&o.signature===sig){
  const orders=count(o.metrics.orders),visits=count(o.metrics.visits),returns=count(o.metrics.returnsCount),net=cents(o.metrics.netRevenue);
  if(i.metric==='conversion'&&orders!==null&&visits!==null&&visits>0&&orders<=visits)own={numerator:orders,denominator:visits,evidenceIds:[o.id]};
  if(i.metric==='returnBurden'&&returns!==null&&orders!==null&&orders>0)own={numerator:returns,denominator:orders,evidenceIds:[o.id]};
  if(i.metric==='margin'&&net!==null&&net>0){
   const finance=db.rows<Data>('SELECT * FROM realized_profit_snapshots WHERE account_id=? AND listing_id=? AND period_start<=? AND period_end>=? LIMIT 1001',accountId,i.listingId,end,start);
   if(finance.length>1000)throw Error('mais de 1000 registros financeiros; reduza o escopo');
   const f=reconciledPriceProfit(finance,o.metrics,{accountId,listingId:i.listingId,start,end});
   if(f)own={numerator:f.profitCents,denominator:net,evidenceIds:[o.id,f.recordId]};
  }
 }
 return {listingId:i.listingId,marketplace:listing.marketplace,from:i.from,to:i.to,filterSignature:sig,ownSource:'A_PRIMARY_UI',...compareBenchmark(i,own,p)};
}
