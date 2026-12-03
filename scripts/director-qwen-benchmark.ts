import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {recognizeLocalPng,classifyLocalOcr} from '../packages/local-agent/src/ai/local-ocr';
import {runLocalQwen,qwenGeometry} from '../packages/local-agent/src/ai/local-qwen';
import {consultDirectorQwen} from '../packages/local-agent/src/ai/director-qwen-advisor';
async function main(){
 const [file,pageKind,enabled]=process.argv.slice(2);
 if(!file||!pageKind||!['on','off'].includes(enabled??''))throw Error('invalid benchmark input');
 const start=performance.now(),ocr=await recognizeLocalPng(readFileSync(file).toString('base64'),true),summary=classifyLocalOcr(ocr);
 const ocrMs=performance.now()-start,regions=qwenGeometry(ocr).length;
 const baseline=pageKind==='seller_listings'?summary.candidate:null;
 let diagnostic:string|null=null;
 const advice=await consultDirectorQwen({ocr,pageKind,enabled:enabled==='on',available:true,allowed:()=>true,reserve:()=>true,infer:(input,dir)=>runLocalQwen(input,dir,r=>{diagnostic=r;}),dataDir:process.env.LORD_QWEN_DATA_DIR});
 console.log(JSON.stringify({pageKind,enabled:enabled==='on',baseline,diagnosis:baseline,consultantClassification:baseline??advice.hint,advice,ocrMs,regions,legacyBroadAttempt:!summary.candidate&&regions>=3,diagnostic,detectorStatus:ocr.detectorStatus}));
}
void main().catch(e=>{console.error(String(e));process.exitCode=1;});
