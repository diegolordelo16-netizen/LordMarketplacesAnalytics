import {describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../panel/src/prestart.js',import.meta.url),'utf8');
function harness(fetcher:typeof fetch){
 const values=new Map<string,string>();
 const context={fetch:fetcher,document:{addEventListener:vi.fn()},sessionStorage:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v)},test:{} as {state:{token:string};api:(path:string,options?:unknown)=>Promise<unknown>}};
 const code=source.replace("document.addEventListener('DOMContentLoaded', boot);","Object.assign(test,{state,api});");
 runInNewContext(code,context);
 context.test.state.token='old-session';
 return {...context.test,values};
}
describe('prestart stale session regression',()=>{
 it('recovers same-origin current token after 401 and retries once',async()=>{
  const requests:string[]=[];
  const f=vi.fn(async(path:string,options?:RequestInit)=>{
   requests.push(path);
   if(path==='/api/token')return new Response(JSON.stringify({ok:true,result:{token:'new-session'}}));
   const auth=(options?.headers as Record<string,string>).authorization;
   return new Response(JSON.stringify(auth==='Bearer new-session'?{ok:true,result:{connected:true}}:{ok:false,error:{message:'invalid'}}),{status:auth==='Bearer new-session'?200:401});
  });
  const h=harness(f as unknown as typeof fetch);
  expect(await h.api('/api/prestart/extension')).toEqual({connected:true});
  expect(requests).toEqual(['/api/prestart/extension','/api/token','/api/prestart/extension']);
  expect(h.state.token).toBe('new-session');expect(h.values.get('mi.token')).toBe('new-session');
 });
 it('does not retry a forbidden request or loop with same token',async()=>{
  const f=vi.fn(async(path:string)=>new Response(JSON.stringify(path==='/api/token'?{ok:true,result:{token:'old-session'}}:{ok:false,error:{message:'forbidden'}}),{status:path==='/api/token'?200:401}));
  const h=harness(f as unknown as typeof fetch);
  await expect(h.api('/api/prestart')).rejects.toThrow('forbidden');expect(f).toHaveBeenCalledTimes(2);
  const denied=vi.fn(async()=>new Response(JSON.stringify({ok:false,error:{message:'forbidden'}}),{status:403}));
  await expect(harness(denied as unknown as typeof fetch).api('/api/prestart')).rejects.toThrow('forbidden');expect(denied).toHaveBeenCalledTimes(1);
 });
});
