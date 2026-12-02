import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { validateVisionScreenshot } from './vision-image';

const point=z.tuple([z.number().finite().min(0).max(1),z.number().finite().min(0).max(1)]);
export const localOcrOutput=z.object({
  engine:z.literal('rapidocr-paddle-v5-latin'),
  width:z.number().int().min(1).max(1280),height:z.number().int().min(1).max(1280),
  elapsedMs:z.number().int().min(0).max(120000),
  lines:z.array(z.object({text:z.string().min(1).max(500),confidence:z.number().finite().min(0).max(1),box:z.tuple([point,point,point,point])}).strict()).max(300),
  detectorStatus:z.enum(['OK','UNAVAILABLE']).optional(),
  regions:z.array(z.object({box:z.tuple([z.number().min(0).max(1),z.number().min(0).max(1),z.number().min(0).max(1),z.number().min(0).max(1)]).refine(b=>b[0]<b[2]&&b[1]<b[3]),confidence:z.number().min(0).max(1),textMatches:z.number().int().min(0).max(300)}).strict()).max(200).optional()
}).strict();
export type LocalOcrResult=z.infer<typeof localOcrOutput>;

export function localOcrExecutable(){
  return join(__dirname,'vision','lord-ocr','lord-ocr.exe');
}
export function localOcrAvailable(){
  return process.platform==='win32'&&existsSync(localOcrExecutable());
}
let running=false;
export function localOmniAvailable(){return localOcrAvailable()&&existsSync(join(__dirname,'vision','lord-ocr','omni-runtime.json'))&&existsSync(join(__dirname,'vision','lord-ocr','models','omni-detector.onnx'));}
export async function recognizeLocalPng(base64:string,omni=false):Promise<LocalOcrResult>{
  if(!localOcrAvailable())throw Error('OCR local não instalado');
  if(running)throw Error('OCR local ocupado');
  const png=Buffer.from(validateVisionScreenshot(base64),'base64');
  running=true;
  try{
    return await new Promise<LocalOcrResult>((resolve,reject)=>{
      const child=spawn(localOcrExecutable(),omni&&localOmniAvailable()?['--omni']:[],{windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
      let output=Buffer.alloc(0),settled=false;
      const finish=(error?:Error,result?:LocalOcrResult)=>{
        if(settled)return;settled=true;clearTimeout(timer);
        if(error){child.kill();reject(error);}else resolve(result!);
      };
      const timer=setTimeout(()=>finish(Error('OCR local excedeu o tempo limite')),45000);
      child.stdout.on('data',(chunk:Buffer)=>{
        if(output.length+chunk.length>524288){finish(Error('resposta OCR excedeu o limite'));return;}
        output=Buffer.concat([output,chunk]);
      });
      child.on('error',()=>finish(Error('motor OCR indisponível')));
      child.stdin.on('error',()=>finish(Error('entrada OCR recusada')));
      child.on('close',code=>{
        if(code!==0){finish(Error('OCR local falhou'));return;}
        try{const parsed=localOcrOutput.parse(JSON.parse(output.toString('utf8')));
          if(parsed.width!==png.readUInt32BE(16)||parsed.height!==png.readUInt32BE(20))throw Error();
          finish(undefined,parsed);
        }catch{finish(Error('resposta OCR inválida'));}
      });
      child.stdin.end(png);
    });
  }finally{running=false;}
}

// Recognized labels are hints for verified DOM readers, never financial facts or executable commands.
export function classifyLocalOcr(result:LocalOcrResult){
  const lines=result.lines.filter(l=>l.confidence>=0.80).map(l=>l.text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase());
  const groups=[/\b(?:sku|codigo|anuncio|produto|listing|product)\b/,/\b(?:preco|price)\b/,/\b(?:estoque|stock|quantidade|quantity)\b/,/\b(?:vendas|sales|pedidos|orders)\b/];
  const labels=groups.filter(re=>lines.some(t=>re.test(t))).length;
  const currency=lines.some(t=>/r\$\s*\d[\d.]*,\d{2}/.test(t));
  // A label change may leave fewer known headings. Require independent visual regions
  // corroborating the OCR geometry before proposing the more tolerant DOM readers.
  const regions=result.detectorStatus==='OK'?(result.regions??[]).filter(r=>r.confidence>=.75):[];
  const matched=new Set<number>();
  const grounded=result.lines.filter(line=>{
    if(line.confidence<.85)return false;
    const x=line.box.reduce((n,p)=>n+p[0],0)/4,y=line.box.reduce((n,p)=>n+p[1],0)/4;
    const hits=regions.flatMap((r,i)=>x>=r.box[0]&&x<=r.box[2]&&y>=r.box[1]&&y<=r.box[3]?[i]:[]);
    if(hits.length!==1)return false;
    matched.add(hits[0]!);return true;
  }).map(l=>l.text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase());
  const groundedLabels=groups.filter(re=>grounded.some(t=>re.test(t))).length;
  const multimodal=matched.size>=3&&groundedLabels>=2&&grounded.some(t=>/r\$\s*\d[\d.]*,\d{2}/.test(t));
  return {lineCount:result.lines.length,highConfidenceLines:lines.length,labels,corroboratedRegions:matched.size,
    candidate:labels>=3&&currency?'TABLE_LAYOUT_CHANGED' as const:multimodal?'LABELS_CHANGED' as const:null};
}
