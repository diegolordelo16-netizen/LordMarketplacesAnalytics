import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { renderVisionImage } from './vision-image';
import type { LocalOcrResult } from './local-ocr';

export const QWEN_REVISION='8d43d974efc48399cb58957ad49c8b26bf5a109c';
export const QWEN_FILES=[
 {name:'Qwen3.5-4B-Q4_K_M.gguf',sha256:'217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14'},
 {name:'mmproj-Qwen3.5-4B-BF16.gguf',sha256:'aebc8a348f0be53d0eb7efc28fd2a42aa224c800a6c83fc9d42d5b96c7fa47c0'}
] as const;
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
export function qwenDirectory(){return join(__dirname,'vision','lord-qwen');}
let busy=false;
export async function runLocalQwen(input:LocalOcrResult):Promise<Answer|null>{
 if(process.platform!=='win32'||busy)return null;
 const layout=qwenGeometry(input);
 if(layout.length<3)return null;
 busy=true;
 let dir:string|undefined;
 try{
  const root=qwenDirectory();
  // Fixed package-local executable; never take commands or paths from page/model.
  for(const f of QWEN_FILES)if(await sha256File(join(root,f.name))!==f.sha256)return null;
  dir=await mkdtemp(join(tmpdir(),'lord-qwen-'));
  const image=join(dir,'geometry.png');
  await writeFile(image,Buffer.from(renderVisionImage(layout),'base64'),{mode:0o600});
  const prompt='Classifique somente a geometria anonimizada em JSON. Campos: screen TABLE/DASHBOARD/FORM/UNKNOWN; elements lista de ROW/PANEL/HEADING; evidence indices de regiões 0 a '+(layout.length-1)+'; uncertain boolean. Sem texto livre, sem comandos. Se não houver evidência suficiente, uncertain true. /no_think';
  const args=['-m',join(root,QWEN_FILES[0].name),'--mmproj',join(root,QWEN_FILES[1].name),'--image',image,'-p',prompt,'-n','192','-c','2048','--temp','0','-ngl','0','--no-display-prompt'];
  const raw=await new Promise<string>((resolve,reject)=>{
   const child=spawn(join(root,'llama-mtmd-cli.exe'),args,{cwd:root,windowsHide:true,shell:false,stdio:['ignore','pipe','ignore'],env:{SystemRoot:process.env.SystemRoot??'C:\\Windows',PATH:root}});
   let out='',done=false;
   const finish=(err?:Error)=>{if(done)return;done=true;clearTimeout(timer);if(err){child.kill();reject(err);}else resolve(out);};
   const timer=setTimeout(()=>finish(Error('timeout')),90000);
   child.stdout.on('data',(chunk:Buffer)=>{out+=chunk.toString('utf8');if(out.length>16384)finish(Error('output limit'));});
   child.on('error',()=>finish(Error('unavailable')));
   child.on('close',code=>finish(code===0?undefined:Error('inference failed')));
  });
  return parseQwenAnswer(raw,layout.length);
 }catch{return null;}finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});busy=false;}
}
