import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import type {SecretStore} from '../security/secrets';
import type {GeminiTransport} from './gemini-client';

export const providerSchema=z.enum(['gemini','openrouter','mistral','huggingface','cloudflare']);
export const credentialInputSchema=z.object({
 provider:providerSchema,label:z.string().trim().min(1).max(80),
 apiKey:z.string().trim().min(12).max(2000).regex(/^[\x21-\x7e]+$/),
 model:z.string().trim().max(180).regex(/^[A-Za-z0-9@._:/-]*$/).default(''),
 quotaGroup:z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9_.:-]+$/).default('default'),
 cloudAccount:z.string().regex(/^[a-fA-F0-9]{32}$/).optional(),
 priority:z.number().int().min(1).max(1000000).default(100),
 text:z.boolean().default(false),vision:z.boolean().default(true),
 inputPrice:z.number().finite().min(0).max(1000),outputPrice:z.number().finite().min(0).max(1000),
 enabled:z.boolean().default(true),
}).strict().superRefine((i,ctx)=>{
 if(!i.text&&!i.vision)ctx.addIssue({code:'custom',message:'selecione texto ou visão'});
 if(i.provider!=='gemini'&&!i.model)ctx.addIssue({code:'custom',message:'modelo obrigatório'});
 if(i.provider==='gemini'&&i.model&&!/^gemini-[A-Za-z0-9.-]+$/.test(i.model))ctx.addIssue({code:'custom',message:'modelo Gemini inválido'});
 if(i.provider==='cloudflare'&&(!i.cloudAccount||!i.model.startsWith('@cf/')))ctx.addIssue({code:'custom',message:'conta e modelo Workers AI obrigatórios'});
 if(i.provider!=='cloudflare'&&i.cloudAccount)ctx.addIssue({code:'custom',message:'conta Cloudflare não aplicável'});
 if(i.provider==='openrouter'&&(i.inputPrice===0||i.outputPrice===0)&&!i.model.endsWith(':free'))ctx.addIssue({code:'custom',message:'modelo OpenRouter gratuito deve terminar em :free; para outros informe estimativas de preço'});
});
export type CredentialInput=z.infer<typeof credentialInputSchema>;
export type Credential=CredentialInput&{id:string};
const PREFIX='ai.provider.';
const QUOTA='lord_control:ai_quota:';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export class ProviderPool{
 constructor(private db:LocalDatabase,private secrets:SecretStore){}
 entries():Credential[]{
  return this.db.rows<{key:string}>('SELECT key FROM secrets WHERE substr(key,1,?)=? ORDER BY key',PREFIX.length,PREFIX).flatMap(({key})=>{
   const plain=this.secrets.get(key);if(!plain)return [];
   try{return [{...credentialInputSchema.parse(JSON.parse(plain)),id:key.slice(PREFIX.length)}];}catch{return [];}
  }).sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id));
 }
 add(input:unknown):string{
  const i=credentialInputSchema.parse(input);
  if(this.entries().some(x=>x.provider===i.provider&&x.apiKey===i.apiKey)||i.provider==='gemini'&&this.secrets.get('gemini.apiKey')===i.apiKey)throw Error('chave já cadastrada');
  const id=randomUUID();this.secrets.set(PREFIX+id,JSON.stringify(i));return id;
 }
 remove(id:string){if(!this.entries().some(x=>x.id===id))throw Error('credencial inexistente');this.secrets.delete(PREFIX+id);}
 toggle(id:string,enabled:boolean){const x=this.entries().find(e=>e.id===id);if(!x)throw Error('credencial inexistente');const {id:_,...i}=x;this.secrets.set(PREFIX+id,JSON.stringify({...i,enabled}));}
 private group(x:Credential){return x.provider+':'+(x.provider==='cloudflare'?x.cloudAccount:x.quotaGroup);}
 private cooldownKey(x:Credential,group:boolean){return QUOTA+hash(group?this.group(x):x.id);}
 private until(key:string){const r=this.db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',key);if(!r)return 0;const v=Number(JSON.parse(r.value_json));return Number.isFinite(v)?v:0;}
 pausedUntil(x:Credential){return Math.max(this.until(this.cooldownKey(x,true)),this.until(this.cooldownKey(x,false)));}
 pause(x:Credential,group:boolean,ms:number){const key=this.cooldownKey(x,group),until=Math.max(this.until(key),Date.now()+ms);this.db.db.prepare('INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(key,JSON.stringify(until),new Date().toISOString());}
 publicList(){return this.entries().map(({apiKey,...x})=>({...x,hint:'••••'+apiKey.slice(-4),pausedUntil:this.pausedUntil({...x,apiKey})}));}
}
export function retryAfterDelay(raw:string|null,now=Date.now()):number|undefined{
 if(!raw?.trim())return undefined;
 const seconds=/^\d+$/.test(raw.trim())?Number(raw)*1000:Date.parse(raw)-now;
 return Number.isFinite(seconds)&&seconds>0?Math.min(seconds,30*86400000):undefined;
}
/** Fixed provider origins only; never forward credentials to user-supplied URLs or redirects. */
export async function chatProviderTransport(entry:Credential,req:Parameters<GeminiTransport>[0],fetcher:typeof fetch=fetch):ReturnType<GeminiTransport>{
 const endpoints={openrouter:'https://openrouter.ai/api/v1/chat/completions',mistral:'https://api.mistral.ai/v1/chat/completions',huggingface:'https://router.huggingface.co/v1/chat/completions',cloudflare:'https://api.cloudflare.com/client/v4/accounts/'+entry.cloudAccount+'/ai/v1/chat/completions'};
 if(entry.provider==='gemini')throw Error('transporte incorreto');
 const body=req.body as {systemInstruction:{parts:{text:string}[]};contents:{parts:({text:string}|{inlineData:{mimeType:string;data:string}})[]}[];generationConfig:{temperature:number;maxOutputTokens:number}};
 const user=body.contents[0]!.parts.map(p=>'text'in p?{type:'text',text:p.text}:{type:'image_url',image_url:{url:'data:image/png;base64,'+p.inlineData.data}});
 const response=await fetcher(endpoints[entry.provider],{method:'POST',redirect:'error',headers:{authorization:'Bearer '+entry.apiKey,'content-type':'application/json'},signal:req.signal,body:JSON.stringify({model:entry.model,messages:[{role:'system',content:body.systemInstruction.parts[0]!.text},{role:'user',content:user.length===1&&user[0]?.type==='text'?user[0].text:user}],max_tokens:body.generationConfig.maxOutputTokens,temperature:body.generationConfig.temperature,stream:false})});
 let parsed:{choices?:{message?:{content?:string};finish_reason?:string}[];usage?:{prompt_tokens?:number;completion_tokens?:number};error?:{code?:number}}|null=null;
 try{parsed=await response.json() as typeof parsed;}catch{}
 const p=parsed as {choices?:{message?:{content?:string};finish_reason?:string}[];usage?:{prompt_tokens?:number;completion_tokens?:number};error?:{code?:number}}|null;
 const code=p?.error?.code,status=response.ok&&typeof code==='number'&&code>=400&&code<=599?code:response.status;
 const retry=retryAfterDelay(response.headers.get('retry-after'));
 return {ok:response.ok&&!p?.error,status,retryAfterMs:retry,json:{candidates:[{content:{parts:[{text:typeof p?.choices?.[0]?.message?.content==='string'?p.choices[0].message.content:''}]},finishReason:p?.choices?.[0]?.finish_reason}],usageMetadata:{promptTokenCount:p?.usage?.prompt_tokens,candidatesTokenCount:p?.usage?.completion_tokens}}};
}
