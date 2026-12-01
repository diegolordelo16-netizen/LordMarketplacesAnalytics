import type {Credential} from './provider-pool';
import {z} from 'zod';

export const modelInfoSchema=z.object({
 id:z.string().min(1).max(180).regex(/^[A-Za-z0-9@._:/-]+$/),
 text:z.boolean().nullable(),vision:z.boolean().nullable(),
 priceClass:z.enum(['FREE_MODEL','ACCOUNT_DEPENDENT','UNKNOWN']),
}).strict();
export type ModelInfo=z.infer<typeof modelInfoSchema>;
export type CatalogResult={status:'OK'|'AUTH_ERROR'|'RATE_LIMIT'|'HTTP_ERROR'|'NETWORK'|'INVALID';models:ModelInfo[];latencyMs:number};
type Dict=Record<string,unknown>;
const obj=(v:unknown):Dict=>v&&typeof v==='object'&&!Array.isArray(v)?v as Dict:{};
const arr=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
const has=(v:unknown,s:string)=>Array.isArray(v)?v.includes(s):null;
const zero=(v:unknown)=>v===0||typeof v==='string'&&/^(?:0+(?:\.0+)?)$/.test(v);
export function parseModelCatalog(provider:Credential['provider'],json:unknown):ModelInfo[]{
 const root=obj(json);
 const list=provider==='gemini'?root.models:provider==='cloudflare'?root.result:root.data;
 if(!Array.isArray(list))throw Error('formato de catálogo não reconhecido');
 const found=new Map<string,ModelInfo>();
 for(const item of list.slice(0,2000)){
  const x=obj(item);let id=x.id,text:boolean|null=null,vision:boolean|null=null,priceClass:ModelInfo['priceClass']='UNKNOWN';
  if(provider==='gemini'){
   if(!arr(x.supportedGenerationMethods).includes('generateContent'))continue;
   id=typeof x.name==='string'?x.name.replace(/^models\//,''):null;
   if(typeof id!=='string'||!id.startsWith('gemini-'))continue;
   // Listing is not a billing entitlement or a proof of image support.
   text=true;vision=has(x.inputModalities,'IMAGE');priceClass='ACCOUNT_DEPENDENT';
  }else if(provider==='openrouter'){
   const arch=obj(x.architecture),pricing=obj(x.pricing);
   text=has(arch.input_modalities,'text');vision=has(arch.input_modalities,'image');
   if(has(arch.output_modalities,'text')!==true)continue;
   const extras=Object.entries(pricing).filter(([k])=>!['prompt','completion'].includes(k));
   if(typeof id==='string'&&id.endsWith(':free')&&zero(pricing.prompt)&&zero(pricing.completion)&&extras.every(([,v])=>zero(v)))priceClass='FREE_MODEL';
  }else if(provider==='mistral'){
   const caps=obj(x.capabilities);
   text=typeof caps.completion_chat==='boolean'?caps.completion_chat:null;
   vision=typeof caps.vision==='boolean'?caps.vision:null;
   if(text===false)continue;priceClass='ACCOUNT_DEPENDENT';
  }else if(provider==='huggingface'){
   const arch=obj(x.architecture);text=has(arch.input_modalities,'text');vision=has(arch.input_modalities,'image');priceClass='ACCOUNT_DEPENDENT';
   if(has(arch.output_modalities,'text')===false)continue;
  }else{
   id=x.name;const task=obj(x.task).name;
   if(task!=='Text Generation'&&task!=='Image-to-Text')continue;
   text=task==='Text Generation'?true:null;
   // Native image-to-text tasks do not prove chat endpoint support.
   vision=null;priceClass='ACCOUNT_DEPENDENT';
  }
  const parsed=modelInfoSchema.safeParse({id,text,vision,priceClass});if(parsed.success)found.set(parsed.data.id,parsed.data);
 }
 return [...found.values()].sort((a,b)=>Number(b.priceClass==='FREE_MODEL')-Number(a.priceClass==='FREE_MODEL')||Number(b.vision===true)-Number(a.vision===true)||a.id.localeCompare(b.id)).slice(0,500);
}
async function readBoundedJson(res:Response):Promise<unknown>{
 if(!res.body)throw Error('corpo ausente');
 const reader=res.body.getReader();let n=0;const chunks:Uint8Array[]=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>4*1024*1024){await reader.cancel();throw Error('catálogo excede limite');}chunks.push(value);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
 finally{reader.releaseLock();}
}
export async function discoverModels(entry:Credential,fetcher:typeof fetch=fetch):Promise<CatalogResult>{
 const start=Date.now(),result=(status:CatalogResult['status'],models:ModelInfo[]=[]):CatalogResult=>({status,models,latencyMs:Date.now()-start});
 const endpoints={gemini:'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',openrouter:'https://openrouter.ai/api/v1/models',mistral:'https://api.mistral.ai/v1/models',huggingface:'https://router.huggingface.co/v1/models',cloudflare:'https://api.cloudflare.com/client/v4/accounts/'+entry.cloudAccount+'/ai/models/search?per_page=100'};
 if(entry.provider==='cloudflare'&&!/^[a-fA-F0-9]{32}$/.test(entry.cloudAccount??''))return result('INVALID');
 try{
  const response=await fetcher(endpoints[entry.provider],{method:'GET',redirect:'error',headers:entry.provider==='gemini'?{'x-goog-api-key':entry.apiKey}:{authorization:'Bearer '+entry.apiKey},signal:AbortSignal.timeout(8000)});
  if(!response.ok){await response.body?.cancel().catch(()=>{});return result(response.status===401||response.status===403?'AUTH_ERROR':response.status===429?'RATE_LIMIT':'HTTP_ERROR');}
  let json:unknown;try{json=await readBoundedJson(response);}catch{return result('INVALID');}
  try{return result('OK',parseModelCatalog(entry.provider,json));}catch{return result('INVALID');}
 }catch{return result('NETWORK');}
}
