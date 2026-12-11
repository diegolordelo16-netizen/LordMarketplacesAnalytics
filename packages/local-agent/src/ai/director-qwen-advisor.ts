import {qwenGeometry,runLocalQwen} from './local-qwen';
import {classifyLocalOcr,type LocalOcrResult} from './local-ocr';
export type DirectorAdvice={state:'DISABLED'|'BASELINE_SUFFICIENT'|'NOT_LISTINGS'|'INSUFFICIENT_GEOMETRY'|'UNAVAILABLE'|'ALREADY_ATTEMPTED'|'DAILY_LOCAL_LIMIT'|'HISTORY_REVIEW'|'CONSULTED'|'INCONCLUSIVE';attempted:boolean;valid:boolean;hint:'LABELS_CHANGED'|null;elapsedMs:number;advisoryOnly:true};
export async function consultDirectorQwen(input:{ocr:LocalOcrResult;pageKind:string;enabled:boolean;available:boolean;allowed:()=>boolean;reserve:()=>boolean;historyGate?:()=> 'ELIGIBLE'|'DAILY_LOCAL_LIMIT'|'HISTORY_REVIEW';infer:typeof runLocalQwen;dataDir?:string}):Promise<DirectorAdvice>{
 const result=(state:DirectorAdvice['state'],attempted=false,valid=false,hint:DirectorAdvice['hint']=null,elapsedMs=0):DirectorAdvice=>({state,attempted,valid,hint,elapsedMs,advisoryOnly:true});
 if(!input.allowed())throw Error('consulta Director revogada');
 if(!input.enabled)return result('DISABLED');
 if(input.pageKind!=='seller_listings')return result('NOT_LISTINGS');
 const baseline=classifyLocalOcr(input.ocr);
 if(baseline.candidate)return result('BASELINE_SUFFICIENT');
 if(baseline.labels<2||qwenGeometry(input.ocr).length<3)return result('INSUFFICIENT_GEOMETRY');
 if(!input.available)return result('UNAVAILABLE');
 const gate=input.historyGate?.()??'ELIGIBLE';
 if(gate!=='ELIGIBLE')return result(gate);
 if(!input.reserve())return result('ALREADY_ATTEMPTED');
 if(!input.allowed())throw Error('consulta Director revogada');
 const start=performance.now(),answer=await input.infer(input.ocr,input.dataDir);
 if(!input.allowed())throw Error('consulta Director revogada');
 const hint=answer&&!answer.uncertain&&answer.screen==='TABLE'&&answer.elements.includes('ROW')&&answer.evidence.length>=3?'LABELS_CHANGED':null;
 return result(hint?'CONSULTED':'INCONCLUSIVE',true,answer!==null,hint,performance.now()-start);
}
