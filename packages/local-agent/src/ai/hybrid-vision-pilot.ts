/** Experimental routing only: no live store actions, no external API, no policy bypass. */
import type {runLocalQwen} from './local-qwen';
type Answer=Awaited<ReturnType<typeof runLocalQwen>>;
type Hint='LABELS_CHANGED'|null;
export function visionHint(answer:Answer,labels:number):Hint{
 return answer&&!answer.uncertain&&answer.screen==='TABLE'&&answer.evidence.length>=3&&answer.elements.includes('ROW')&&labels>=2?'LABELS_CHANGED':null;
}
export async function hybridVisionPilot(input:{candidate:string|null;labels:number;regions:number;smol:()=>Promise<Answer>;qwen:()=>Promise<Answer>}){
 const trace:string[]=[];
 if(input.candidate)return {candidate:input.candidate,trace:['OCR_OMNI']};
 if(input.regions<3||input.labels<2)return {candidate:null,trace:['INSUFFICIENT_LOCAL_EVIDENCE']};
 trace.push('SMOL');
 const smol=await input.smol();
 const hint=visionHint(smol,input.labels);
 if(hint)return {candidate:hint,trace};
 trace.push('QWEN');
 return {candidate:visionHint(await input.qwen(),input.labels),trace};
}
