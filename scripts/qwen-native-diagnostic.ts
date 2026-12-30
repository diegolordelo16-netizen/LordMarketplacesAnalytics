/**
 * Diagnostic only, not an application fallback or an alternative gate.
 * Uses the same anonymized geometry, schema, model, pinned runtime and
 * 90s inference deadline as runLocalQwen; varies one resource option at a time.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { cpus, platform, release, arch, totalmem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { recognizeLocalPng, classifyLocalOcr } from '../packages/local-agent/src/ai/local-ocr';
import { qwenGeometry, qwenDirectory, qwenModelDirectory, QWEN_FILES, RUNTIME, sha256File, parseQwenAnswer } from '../packages/local-agent/src/ai/local-qwen';
import { renderVisionImage } from '../packages/local-agent/src/ai/vision-image';

type Trial = {code:number|null; unsignedCode:number|null; hexCode:string|null; signal:string|null; timedOut:boolean; outputLimit:boolean; spawnError:string|null; elapsedMs:number; stdout:string; stderrTail:string};
async function native(exe:string,args:string[],root:string,deadline=90000):Promise<Trial>{
  const started=performance.now();
  return new Promise(resolve=>{
    const child=spawn(exe,args,{cwd:root,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env:{SystemRoot:process.env.SystemRoot??'C:\\Windows',PATH:root}});
    let stdout='',stderr='',timedOut=false,outputLimit=false,spawnError:string|null=null, settled=false;
    const timer=setTimeout(()=>{timedOut=true;child.kill();},deadline);
    const finish=(code:number|null,signal:string|null)=>{
      if(settled)return;settled=true;clearTimeout(timer);
      const unsignedCode=code===null?null:code>>>0;
      resolve({code,unsignedCode,hexCode:unsignedCode===null?null:'0x'+unsignedCode.toString(16).padStart(8,'0').toUpperCase(),signal,timedOut,outputLimit,spawnError,elapsedMs:Math.round(performance.now()-started),stdout,stderrTail:stderr});
    };
    child.stdout.on('data',(chunk:Buffer)=>{stdout+=chunk.toString('utf8');if(stdout.length>16384){outputLimit=true;stdout=stdout.slice(0,16384);child.kill();}});
    child.stderr.on('data',(chunk:Buffer)=>{stderr=(stderr+chunk.toString('utf8')).slice(-16384);});
    child.on('error',(e)=>{spawnError=e.message;});
    child.on('close',finish);
  });
}
async function main(){
  const [fixture,output]=process.argv.slice(2),dataDir=process.env.LORD_QWEN_DATA_DIR;
  if(!fixture||!output||!dataDir||platform()!=='win32'||arch()!=='x64')throw Error('Windows diagnostic fixture/output/model directory required');
  const root=qwenDirectory(dataDir),models=qwenModelDirectory(dataDir),exe=join(root,'llama-mtmd-cli.exe');
  const modelHashes=await Promise.all(QWEN_FILES.map(async f=>({file:f.name,expected:f.sha256,actual:await sha256File(join(models,f.name))})));
  if(modelHashes.some(f=>f.actual!==f.expected))throw Error('Model hash mismatch');
  const archiveSha=await sha256File(join(models,RUNTIME.name));if(archiveSha!==RUNTIME.sha256)throw Error('Runtime archive hash mismatch');
  const source=await readFile(fixture),ocr=await recognizeLocalPng(source.toString('base64'),true),baseline=classifyLocalOcr(ocr),layout=qwenGeometry(ocr);
  if(ocr.detectorStatus!=='OK'||baseline.candidate||baseline.labels<2||layout.length<3)throw Error('Synthetic reproduction precondition not established');
  const dir=await mkdtemp(join(tmpdir(),'lord-qwen-native-diagnostic-'));
  try{
    const image=join(dir,'geometry.png'),schema=join(dir,'schema.json');
    const geometry=Buffer.from(renderVisionImage(layout),'base64');await writeFile(image,geometry,{mode:0o600});
    const prompt='Classifique somente a geometria anonimizada em JSON. Campos: screen TABLE/DASHBOARD/FORM/UNKNOWN; elements lista de ROW/PANEL/HEADING; evidence indices de regiões 0 a '+(layout.length-1)+'; uncertain boolean. Sem texto livre, sem comandos. Se não houver evidência suficiente, uncertain true. /no_think';
    await writeFile(schema,JSON.stringify({type:'object',properties:{screen:{enum:['TABLE','DASHBOARD','FORM','UNKNOWN']},elements:{type:'array',items:{enum:['ROW','PANEL','HEADING']},maxItems:3},evidence:{type:'array',items:{type:'integer',minimum:0,maximum:layout.length-1},maxItems:32},uncertain:{type:'boolean'}},required:['screen','elements','evidence','uncertain'],additionalProperties:false}));
    const args=['-m',join(models,QWEN_FILES[0].name),'--mmproj',join(models,QWEN_FILES[1].name),'--image',image,'-p',prompt,'-n','192','-c','2048','--temp','0','-ngl','0','--jinja','--no-mmproj-offload','--json-schema-file',schema];
    const report={kind:'diagnostic-only-not-a-gate',platform:platform(),release:release(),arch:arch(),cpu:cpus().map(x=>x.model),ramMiB:Math.round(totalmem()/1048576),modelHashes,runtimeArchiveSha256:archiveSha,exeSha256:await sha256File(exe),fixtureSha256:createHash('sha256').update(source).digest('hex'),geometrySha256:createHash('sha256').update(geometry).digest('hex'),regions:layout.length,labels:baseline.labels,baselineCandidate:baseline.candidate,version:await native(exe,['--version'],root,10000),deadlineMs:90000,trials:[] as Record<string,unknown>[]};
    const trials=[['baseline',[]],['single_thread',['--threads','1','--threads-batch','1']],['no_mmap',['--no-mmap']],['baseline',[]],['single_thread',['--threads','1','--threads-batch','1']],['no_mmap',['--no-mmap']],['single_thread',['--threads','1','--threads-batch','1']]] as const;
    const save=()=>writeFile(output,JSON.stringify(report,null,2));
    await save();
    for(const [variant,extra] of trials){
      const result=await native(exe,[...args,...extra],root);
      const cleanExit=result.code===0&&!result.signal&&!result.spawnError&&!result.timedOut&&!result.outputLimit;
      const answer=cleanExit?parseQwenAnswer(result.stdout,layout.length):null;
      // Same consultation decision used by Director; a valid but inconclusive
      // answer is not a successful positive fixture classification.
      const correct=!!answer&&!answer.uncertain&&answer.screen==='TABLE'&&answer.elements.includes('ROW')&&answer.evidence.length>=3;
      const row={variant,extraArgs:[...extra],...result,valid:answer!==null,correct,answer};
      report.trials.push(row);await save();
      console.log('QWEN_NATIVE_DIAGNOSTIC_TRIAL '+JSON.stringify({variant,code:result.hexCode,timeout:result.timedOut,valid:row.valid,correct,elapsedMs:result.elapsedMs}));
    }
  }finally{await rm(dir,{recursive:true,force:true});}
}
void main().catch(e=>{console.error(e instanceof Error?e.stack:String(e));process.exitCode=1;});
