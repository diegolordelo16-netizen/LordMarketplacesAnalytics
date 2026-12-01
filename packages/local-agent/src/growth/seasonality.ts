import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {skuWeeks,selectSkuWeeks} from './sku-forecast';
const day=86400000;
export const seasonalityPolicySchema=z.object({
 enabled:z.boolean(),cycleWeeks:z.number().int().min(2).max(52),trainingCycles:z.number().int().min(2).max(4),backtestCycles:z.number().int().min(1).max(2),
 minCycleUnits:z.number().int().min(1).max(1000000000),maxWapePct:z.number().finite().min(0).max(1000),minImprovementPp:z.number().finite().min(0).max(1000),minPhaseDeviationPct:z.number().finite().min(0).max(1000)
}).strict();
export type SeasonalityPolicy=z.infer<typeof seasonalityPolicySchema>;
export const defaultSeasonality=():SeasonalityPolicy=>({enabled:false,cycleWeeks:52,trainingCycles:2,backtestCycles:1,minCycleUnits:100,maxWapePct:30,minImprovementPp:2,minPhaseDeviationPct:20});
export const seasonalityKey=(accountId:string)=>'lord_control:seasonality:'+JSON.stringify(accountId);
export function readSeasonality(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',seasonalityKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:seasonalityPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultSeasonality()};
}
export const seasonalityInputSchema=z.object({listingId:z.string().min(1).max(200),end:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}).strict();
export type SeasonalityInput=z.infer<typeof seasonalityInputSchema>;
const mean=(a:number[])=>a.reduce((s,x)=>s+x,0)/a.length;
export function evaluateSeasonality(values:(number|null)[],p:SeasonalityPolicy){
 const blank={status:'INSUFFICIENT_EVIDENCE',wapePct:null as number|null,baselineWapePct:null as number|null,improvementPp:null as number|null,phases:[] as Array<{phase:number;index:number;meanUnits:number;signal:string}>,backtest:[] as Array<{cycle:number;phase:number;actual:number;seasonal:number;baseline:number}>};
 if(!p.enabled||values.length!==p.cycleWeeks*(p.trainingCycles+p.backtestCycles)||values.some(v=>v===null||!Number.isSafeInteger(v)||v<0))return blank;
 const y=values as number[];
 if(!Number.isSafeInteger(y.reduce((s,x)=>s+x,0)))return blank;
 const cycles=Array.from({length:p.trainingCycles+p.backtestCycles},(_,i)=>y.slice(i*p.cycleWeeks,(i+1)*p.cycleWeeks));
 if(cycles.some(c=>c.reduce((s,x)=>s+x,0)<p.minCycleUnits))return {...blank,status:'CYCLE_VOLUME_TOO_SMALL'};
 const backtest:typeof blank.backtest=[];
 for(let i=p.trainingCycles;i<cycles.length;i++){
  const train=cycles.slice(i-p.trainingCycles,i),baseline=mean(train.flat());
  for(let j=0;j<p.cycleWeeks;j++)backtest.push({cycle:i+1,phase:j+1,actual:cycles[i]![j]!,seasonal:mean(train.map(c=>c[j]!)),baseline});
 }
 const actual=backtest.reduce((s,x)=>s+x.actual,0);
 const wapePct=100*backtest.reduce((s,x)=>s+Math.abs(x.actual-x.seasonal),0)/actual,baselineWapePct=100*backtest.reduce((s,x)=>s+Math.abs(x.actual-x.baseline),0)/actual,improvementPp=baselineWapePct-wapePct;
 const diagnostics={...blank,backtest,wapePct,baselineWapePct,improvementPp};
 if(wapePct>p.maxWapePct)return {...diagnostics,status:'ERROR_ABOVE_LIMIT'};
 if(improvementPp<=0||improvementPp<p.minImprovementPp)return {...diagnostics,status:'NO_SEASONAL_ADVANTAGE'};
 const train=cycles.slice(0,p.trainingCycles),base=mean(train.flat());
 const phases=Array.from({length:p.cycleWeeks},(_,j)=>{const meanUnits=mean(train.map(c=>c[j]!)),index=100*meanUnits/base,delta=index-100;return {phase:j+1,index,meanUnits,signal:delta>0&&delta>=p.minPhaseDeviationPct?'HIGH':delta<0&&-delta>=p.minPhaseDeviationPct?'LOW':'TYPICAL'};});
 return {...diagnostics,status:'SEASONAL_PATTERN_OBSERVED',phases};
}
type Raw={id:string;listing_id:string;captured_at:string;evidence_json:string;metrics_json:string};
export function seasonalityReport(db:LocalDatabase,accountId:string,input:SeasonalityInput,p:SeasonalityPolicy,now=new Date()){
 if(!p.enabled)throw Error('sazonalidade desativada');
 const listing=db.row<{id:string;marketplace:string}>('SELECT l.id,l.marketplace FROM listings l JOIN accounts a ON a.id=l.account_id AND a.marketplace=l.marketplace WHERE l.id=? AND l.account_id=?',input.listingId,accountId);
 if(!listing)throw Error('anúncio não pertence à conta/canal');
 if(input.end>now.toISOString().slice(0,10))throw Error('fim UTC futuro');
 const weeks=skuWeeks(input.end,p.cycleWeeks*(p.trainingCycles+p.backtestCycles));
 const raw=db.rows<Raw>("SELECT id,listing_id,captured_at,evidence_json,metrics_json FROM listing_snapshots WHERE account_id=? AND listing_id=? AND source_class='A_PRIMARY_UI' AND captured_at>? AND captured_at<=? ORDER BY captured_at DESC,id DESC LIMIT 50001",accountId,input.listingId,weeks[0]!.to+'T23:59:59.999Z',now.toISOString());
 if(raw.length>50000)throw Error('mais de 50000 capturas; reduza o escopo');
 const selected=selectSkuWeeks(raw,weeks),signatures=new Set<string>();
 const observations=weeks.map(w=>{const x=selected.get(JSON.stringify([input.listingId,w.from]));if(x)signatures.add(x.signature);return {...w,units:x?.units??null,evidenceId:x?.id??null,capturedAt:x?.capturedAt??null};});
 const comparable=signatures.size===1&&observations.every(x=>x.units!==null);
 return {listingId:input.listingId,marketplace:listing.marketplace,end:input.end,cycleWeeks:p.cycleWeeks,trainingCycles:p.trainingCycles,backtestCycles:p.backtestCycles,observations,comparable,filterSignature:comparable?[...signatures][0]:null,...evaluateSeasonality(comparable?observations.map(x=>x.units):[],p),cycleLengthDays:p.cycleWeeks*7,calendarAligned:false,retrospectiveOnly:true,causalProof:false,remoteWritesEnabled:false};
}
