import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { recognizeLocalPng,classifyLocalOcr } from '../packages/local-agent/src/ai/local-ocr';
import {runLocalQwen,qwenGeometry} from '../packages/local-agent/src/ai/local-qwen';
async function main(){
 const image=readFileSync(process.argv[2]!).toString('base64');
 const start=performance.now(),ocr=await recognizeLocalPng(image,true),baseline=classifyLocalOcr(ocr);
 const ocrMs=performance.now()-start;
 const attempted=!baseline.candidate&&qwenGeometry(ocr).length>=3;
 const modelStart=performance.now();
 let diagnostic:string|null=null;
 const answer=attempted?await runLocalQwen(ocr,process.env.LORD_QWEN_DATA_DIR,reason=>{diagnostic=reason;}):null;
 const qwenMs=attempted?performance.now()-modelStart:0;
 const hint=answer&&!answer.uncertain&&answer.screen==='TABLE'&&answer.evidence.length>=3&&answer.elements.includes('ROW')&&baseline.labels>=2?'LABELS_CHANGED':null;
 console.log(JSON.stringify({diagnostic,baseline:baseline.candidate,combined:baseline.candidate??hint,attempted,validResponse:answer!==null,ocrMs,qwenMs,detectorStatus:ocr.detectorStatus,regions:qwenGeometry(ocr).length}));
}
void main().catch(e=>{console.error(String(e));process.exitCode=1;});
