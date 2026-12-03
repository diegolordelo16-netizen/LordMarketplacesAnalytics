import {readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {recognizeLocalPng,classifyLocalOcr} from '../packages/local-agent/src/ai/local-ocr';
import {runLocalQwen,runLocalSmol,qwenGeometry,provisionSmolPilot,smolModelDirectory} from '../packages/local-agent/src/ai/local-qwen';
import {visionHint,hybridVisionPilot} from '../packages/local-agent/src/ai/hybrid-vision-pilot';
async function main(){
 const data=process.env.LORD_QWEN_DATA_DIR;
 if(!data)throw Error('isolated data directory required');
 const mode=process.argv[2];
 if(mode==='provision'){
  const report=await provisionSmolPilot(data,()=>true);
  copyFileSync('scripts/smol-LICENSE',join(smolModelDirectory(data),'LICENSE'));
  copyFileSync('scripts/smol-NOTICE.md',join(smolModelDirectory(data),'NOTICE.md'));
  writeFileSync('smol-provision-results.json',JSON.stringify(report));
  console.log(JSON.stringify(report));return;
 }
 if(mode!=='qwen'&&mode!=='smol'&&mode!=='hybrid'&&mode!=='qwen-gated')throw Error('invalid benchmark mode');
 const image=readFileSync(process.argv[3]!).toString('base64');
 const start=performance.now(),ocr=await recognizeLocalPng(image,true),baseline=classifyLocalOcr(ocr);
 const ocrMs=performance.now()-start,regions=qwenGeometry(ocr).length;
 const attempts:{engine:string;ms:number;valid:boolean;diagnostic:string|null}[]=[];
 const run=async(engine:'smol'|'qwen')=>{
  const t=performance.now();let diagnostic:string|null=null;
  const answer=await (engine==='smol'?runLocalSmol:runLocalQwen)(ocr,data,reason=>{diagnostic=reason;});
  attempts.push({engine,ms:performance.now()-t,valid:answer!==null,diagnostic});
  return answer;
 };
 let candidate:string|null=baseline.candidate??null;
 let trace:string[]=[];
 if(mode==='hybrid'){
  const result=await hybridVisionPilot({candidate,labels:baseline.labels,regions,smol:()=>run('smol'),qwen:()=>run('qwen')});
  candidate=result.candidate;trace=result.trace;
 }else if(!candidate&&regions>=3&&(mode!=='qwen-gated'||baseline.labels>=2)){
  const engine=mode==='qwen-gated'?'qwen':mode;
  candidate=visionHint(await run(engine),baseline.labels);trace=[engine.toUpperCase()];
 }else trace=[candidate?'OCR_OMNI':'INSUFFICIENT_LOCAL_EVIDENCE'];
 console.log(JSON.stringify({mode,baseline:baseline.candidate??null,combined:candidate,trace,attempts,ocrMs,regions,detectorStatus:ocr.detectorStatus}));
}
void main().catch(e=>{console.error(String(e));process.exitCode=1;});
