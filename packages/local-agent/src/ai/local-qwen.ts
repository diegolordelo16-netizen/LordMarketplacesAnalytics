import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile, mkdir, open, rename, stat, readdir, cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { z } from 'zod';
import { renderVisionImage } from './vision-image';
import type { LocalOcrResult } from './local-ocr';

export const QWEN_REVISION='8d43d974efc48399cb58957ad49c8b26bf5a109c';
export const QWEN_FILES=[
 {name:'Qwen3.5-4B-Q4_K_M.gguf',sha256:'217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14'},
 {name:'mmproj-Qwen3.5-4B-BF16.gguf',sha256:'aebc8a348f0be53d0eb7efc28fd2a42aa224c800a6c83fc9d42d5b96c7fa47c0'}
] as const;
export const SMOL_REVISION='ccd7aae53bcb1997355c2f094959e72b3642ce17';
export const SMOL_FILES=[
 {name:'SmolVLM2-500M-Video-Instruct-Q8_0.gguf',sha256:'6f67b8036b2469fcd71728702720c6b51aebd759b78137a8120733b4d66438bc'},
 {name:'mmproj-SmolVLM2-500M-Video-Instruct-Q8_0.gguf',sha256:'921dc7e259f308e5b027111fa185efcbf33db13f6e35749ddf7f5cdb60ef520b'}
] as const;
export function smolModelDirectory(dataDir:string){return join(dataDir,'models','smolvlm2');}
/** Explicit pilot-only provisioning; not called by production IPC or normal build. */
export async function provisionSmolPilot(dataDir:string,allowed:()=>boolean){
 if(!qwenSupported()||!allowed())throw Error('unsupported or unauthorized');
 const root=smolModelDirectory(dataDir);await mkdir(root,{recursive:true});
 let bytes=0;
 for(const f of SMOL_FILES)await fetchVerifiedFile('https://huggingface.co/ggml-org/SmolVLM2-500M-Video-Instruct-GGUF/resolve/'+SMOL_REVISION+'/'+f.name,join(root,f.name),f.sha256,700_000_000,allowed,n=>bytes+=n);
 return {bytes,files:SMOL_FILES.length,revision:SMOL_REVISION};
}
const resultSchema=z.object({
 screen:z.enum(['TABLE','DASHBOARD','FORM','UNKNOWN']),
 elements:z.array(z.enum(['ROW','PANEL','HEADING'])).max(3),
 evidence:z.array(z.number().int().min(0).max(31)).max(32),
 uncertain:z.boolean()
}).strict();
type Answer=z.infer<typeof resultSchema>;
export function parseQwenAnswer(raw:string,count:number):Answer|null{
 try{
  const a=resultSchema.parse(JSON.parse(raw.trim()));
  if(a.evidence.some(i=>i>=count)||new Set(a.evidence).size!==a.evidence.length)return null;
  if(!a.uncertain&&(a.screen==='UNKNOWN'||a.evidence.length===0))return null;
  return a;
 }catch{return null;}
}
// Never copy source pixels or arbitrary OCR text. Reconstruct only bounded geometry.
export function qwenGeometry(input:LocalOcrResult){
 const regions=(input.detectorStatus==='OK'?input.regions??[]:[]).filter(r=>r.confidence>=.75).slice(0,32);
 return regions.map(r=>{
  const x=Math.min(99,Math.floor(r.box[0]*100)),y=Math.min(99,Math.floor(r.box[1]*100));
  return {kind:'PANEL' as const,x,y,w:Math.max(1,Math.min(100-x,Math.ceil(r.box[2]*100)-x)),h:Math.max(1,Math.min(100-y,Math.ceil(r.box[3]*100)-y))};
 });
}
export async function sha256File(path:string){
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(path))hash.update(chunk);
 return hash.digest('hex');
}
export const RUNTIME={name:'llama-b12024-bin-win-cpu-x64.zip',sha256:'a8a1bc0167c594c377255e54aab617b288a38e09efb50f39ac5bd087e4398f72',url:'https://github.com/ggml-org/llama.cpp/releases/download/b12024/llama-b12024-bin-win-cpu-x64.zip'} as const;
export function qwenSupported(){return process.platform==='win32'&&process.arch==='x64';}
export function qwenModelDirectory(dataDir:string){return join(dataDir,'models','qwen35');}
export function qwenDirectory(dataDir:string){return join(qwenModelDirectory(dataDir),'runtime-b12024');}
type DownloadStatus={state:'IDLE'|'DOWNLOADING'|'READY'|'FAILED'|'UNSUPPORTED';bytes:number;phase?:string;error?:string};
let download:DownloadStatus={state:'IDLE',bytes:0};
export function qwenStatus(dataDir?:string){
 return {...download,supported:qwenSupported(),runtime:!!dataDir&&existsSync(join(qwenDirectory(dataDir),'llama-mtmd-cli.exe')),filesPresent:!!dataDir&&QWEN_FILES.every(f=>existsSync(join(qwenModelDirectory(dataDir),f.name)))};
}
export async function fetchVerifiedFile(url:string,target:string,sha:string,maxBytes:number,allowed:()=>boolean,onBytes:(n:number)=>void,transport:typeof fetch=fetch){
 if(!allowed())throw Error('download revogado');
 if(await sha256File(target).catch(()=>null)===sha){onBytes((await stat(target)).size);return;}
 const part=target+'.'+randomUUID()+'.part';
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),1800000);
 const revoke=setInterval(()=>{try{if(!allowed())controller.abort();}catch{controller.abort();}},1000);
 try{
  let current=new URL(url),response:Response|undefined;
  for(let i=0;i<8;i++){
   if(current.protocol!=='https:'||current.username||current.password||!allowed())throw Error('download recusado');
   response=await transport(current,{signal:controller.signal,redirect:'manual'});
   if(![301,302,303,307,308].includes(response.status))break;
   const location=response.headers.get('location');await response.body?.cancel();if(!location)throw Error('redirect inválido');current=new URL(location,current);
  }
  if(!response?.ok||!response.body)throw Error('HTTP_'+(response?.status??0));
  const reader=response.body.getReader(),file=await open(part,'wx',0o600),hash=createHash('sha256');let bytes=0;
  try{
   for(;;){if(!allowed())throw Error('download revogado');const {done,value}=await reader.read();if(done)break;
    bytes+=value.length;if(bytes>maxBytes)throw Error('arquivo excedeu limite');hash.update(value);await file.writeFile(value);onBytes(value.length);}
  }finally{await file.close();await reader.cancel().catch(()=>{});}
  if(hash.digest('hex')!==sha||!allowed())throw Error('integridade ou autorização inválida');
  await rm(target,{force:true});await rename(part,target);
 }finally{clearTimeout(timer);clearInterval(revoke);controller.abort();await rm(part,{force:true}).catch(()=>{});}
}
async function runtimeFiles(root:string):Promise<string[]>{
 const result:string[]=[];
 for(const item of await readdir(root,{withFileTypes:true})){
  const path=join(root,item.name);if(item.isSymbolicLink())throw Error('runtime inválido');
  if(item.isDirectory())result.push(...await runtimeFiles(path));else if(item.isFile())result.push(path);
 }
 return result;
}
async function provisionRuntime(root:string,allowed:()=>boolean){
 download.phase='RUNTIME_DOWNLOAD';
 const archive=join(root,RUNTIME.name);
 await fetchVerifiedFile(RUNTIME.url,archive,RUNTIME.sha256,100_000_000,allowed,n=>download.bytes+=n);
 download.phase='RUNTIME_EXTRACT';
 const stage=await mkdtemp(join(root,'runtime-stage-'));
 const ready=await mkdtemp(join(root,'runtime-ready-'));
 try{
  // Windows 10/11 ship bsdtar (supports ZIP). The archive is SHA-256 verified
  // before extraction; no shell, execution policy, or PowerShell quoting involved.
  await new Promise<void>((resolve,reject)=>{
   const exe=join(process.env.SystemRoot??'C:\\Windows','System32','tar.exe');
   const child=spawn(exe,['-xf',archive,'-C',stage],{windowsHide:true,shell:false,stdio:['ignore','ignore','pipe']});
   child.stderr.resume();
   const timeout=setTimeout(()=>{child.kill();reject(Error('runtime timeout'));},120000);
   child.on('error',e=>{clearTimeout(timeout);reject(e);});
   child.on('close',code=>{clearTimeout(timeout);code===0?resolve():reject(Error('RUNTIME_TAR_EXIT_'+(code??'SIGNAL')));});
  });
  download.phase='RUNTIME_VALIDATE';
  const files=await runtimeFiles(stage),exes=files.filter(p=>p.toLowerCase().endsWith('\\llama-mtmd-cli.exe'));
  if(exes.length!==1)throw Error('RUNTIME_EXECUTABLE_COUNT_'+exes.length);
  if(!files.some(p=>/license|notice|copying/i.test(p.split(/[\\/]/).pop()??'')))throw Error('RUNTIME_LICENSE_MISSING');
  if(!allowed())throw Error('download revogado');
  const dest=join(root,'runtime-b12024');
  download.phase='RUNTIME_COPY';
  await cp(dirname(exes[0]!),ready,{recursive:true});
  const notices=join(ready,'upstream-licenses');await mkdir(notices,{recursive:true});
  let i=0;for(const p of files.filter(p=>/license|notice|copying/i.test(p.split(/[\\/]/).pop()??'')))await cp(p,join(notices,String(i++)+'-'+p.split(/[\\/]/).pop()));
  if(!allowed())throw Error('download revogado');
  await rm(dest,{recursive:true,force:true});await rename(ready,dest);
 }finally{await rm(stage,{recursive:true,force:true}).catch(()=>{});await rm(ready,{recursive:true,force:true}).catch(()=>{});}
}
export async function downloadQwenModels(dataDir:string,allowed:()=>boolean){
 if(!qwenSupported())return {...download,state:'UNSUPPORTED' as const};
 if(download.state==='DOWNLOADING')return download;
 if(busy)throw Error('inferência local em execução');
 if(!allowed())throw Error('download não autorizado');
 download={state:'DOWNLOADING',bytes:0,phase:'RUNTIME'};
 const root=qwenModelDirectory(dataDir);
 try{
  await mkdir(root,{recursive:true});await provisionRuntime(root,allowed);
  download.phase='MODELS';
  for(const f of QWEN_FILES)await fetchVerifiedFile('https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/'+QWEN_REVISION+'/'+f.name,join(root,f.name),f.sha256,4_000_000_000,allowed,n=>download.bytes+=n);
  download.phase='LICENSES';
  await cp(join(__dirname,'third-party','qwen','LICENSE'),join(root,'QWEN-LICENSE'));
  await cp(join(__dirname,'third-party','qwen','NOTICE.md'),join(root,'QWEN-NOTICE.md'));
  download={...download,state:'READY',phase:'COMPLETE'};
 }catch(e){const reason=e instanceof Error?e.message:'unknown';const code=(e as NodeJS.ErrnoException)?.code;download={...download,state:'FAILED',error:typeof code==='string'&&/^[A-Z0-9_]+$/.test(code)?code:/^(HTTP_\d+|RUNTIME_[A-Z0-9_]+|download revogado|download recusado|integridade ou autorização inválida|runtime extraction failed|runtime timeout|arquivo excedeu limite|fetch failed|redirect inválido)$/.test(reason)?reason:'PROVISION_FAILED'};}
 return download;
}
let busy=false;
export function runLocalQwen(input:LocalOcrResult,dataDir?:string,diagnostic?:(reason:string)=>void):Promise<Answer|null>{
 return runLocalVisionPilot(input,dataDir,'qwen',diagnostic);
}
export function runLocalSmol(input:LocalOcrResult,dataDir?:string,diagnostic?:(reason:string)=>void):Promise<Answer|null>{
 return runLocalVisionPilot(input,dataDir,'smol',diagnostic);
}
async function runLocalVisionPilot(input:LocalOcrResult,dataDir:string|undefined,engine:'qwen'|'smol',diagnostic?:(reason:string)=>void):Promise<Answer|null>{
 if(!qwenSupported()||busy||!dataDir||download.state==='DOWNLOADING')return null;
 const layout=qwenGeometry(input);
 if(layout.length<3)return null;
 busy=true;
 let dir:string|undefined;
 try{
  const root=qwenDirectory(dataDir),models=engine==='qwen'?qwenModelDirectory(dataDir):smolModelDirectory(dataDir);
  const files=engine==='qwen'?QWEN_FILES:SMOL_FILES;
  // Fixed package-local executable; never take commands or paths from page/model.
  for(const f of files)if(await sha256File(join(models,f.name))!==f.sha256)return null;
  dir=await mkdtemp(join(tmpdir(),'lord-qwen-'));
  const image=join(dir,'geometry.png');
  await writeFile(image,Buffer.from(renderVisionImage(layout),'base64'),{mode:0o600});
  const prompt=(engine==='smol'?'Use JSON compacto. Escolha no máximo três índices distintos como evidências, sem repetir números. Encerre a lista após três índices. ':'')+'Classifique somente a geometria anonimizada em JSON. Campos: screen TABLE/DASHBOARD/FORM/UNKNOWN; elements lista de ROW/PANEL/HEADING; evidence indices de regiões 0 a '+(layout.length-1)+'; uncertain boolean. Sem texto livre, sem comandos. Se não houver evidência suficiente, uncertain true. /no_think';
  const schemaPath=join(dir,'schema.json');
  await writeFile(schemaPath,JSON.stringify({type:'object',properties:{screen:{enum:['TABLE','DASHBOARD','FORM','UNKNOWN']},elements:{type:'array',items:{enum:['ROW','PANEL','HEADING']},maxItems:3},evidence:{type:'array',items:{type:'integer',minimum:0,maximum:layout.length-1},maxItems:engine==='smol'?3:32},uncertain:{type:'boolean'}},required:['screen','elements','evidence','uncertain'],additionalProperties:false}));
  const args=['-m',join(models,files[0].name),'--mmproj',join(models,files[1].name),'--image',image,'-p',prompt,'-n','192','-c','2048','--temp','0','-ngl','0','--jinja','--no-mmproj-offload','--json-schema-file',schemaPath];
  const raw=await new Promise<string>((resolve,reject)=>{
   const child=spawn(join(root,'llama-mtmd-cli.exe'),args,{cwd:root,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env:{SystemRoot:process.env.SystemRoot??'C:\\Windows',PATH:root}});
   let out='',stderr='',done=false;
   const finish=(err?:Error)=>{if(done)return;done=true;clearTimeout(timer);if(err){child.kill();reject(err);}else resolve(out);};
   const timer=setTimeout(()=>finish(Error('timeout')),90000);
   child.stdout.on('data',(chunk:Buffer)=>{out+=chunk.toString('utf8');if(out.length>16384)finish(Error('output limit'));});
   child.stderr.on('data',(chunk:Buffer)=>{if(diagnostic)stderr=(stderr+chunk.toString('utf8')).slice(-2000);});
   child.on('error',()=>finish(Error('unavailable')));
   child.on('close',code=>{if(code!==0)diagnostic?.('exit '+code+': '+stderr);finish(code===0?undefined:Error('inference failed'));});
  });
  const answer=parseQwenAnswer(raw,layout.length);if(!answer)diagnostic?.('invalid output: '+raw.slice(0,500));return answer;
 }catch(e){diagnostic?.(e instanceof Error?e.message:'unknown failure');return null;}finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});busy=false;}
}
