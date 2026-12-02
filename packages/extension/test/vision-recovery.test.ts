import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const worker=readFileSync(new URL('../service-worker.js',import.meta.url),'utf8');
const cut=(a:string,b:string)=>worker.slice(worker.indexOf(a),worker.indexOf(b,worker.indexOf(a)));
const code=cut('async function automaticVisualDiagnosis(','async function learnCapturedRoute(');
const source={tabId:1,windowId:1,accountId:'store-a',origin:'https://vendedores.mercadolivre.com.br',url:'https://vendedores.mercadolivre.com.br/anuncios',pageKind:'seller_listings',layoutHash:'a'.repeat(64),filterSignature:'',revision:'revision-a',automatic:true,apiFallback:true,layout:[]};
function setup(mode='ok'){
 const calls:string[]=[],store:Record<string,any>={},payloads:any[]=[];let changed=false;
 const context=vm.createContext({URL,Date,ctx:{...source},visionRunning:false,GEMINI_VISION_URL:'https://gemini.google.com/app',
  setTimeout:(fn:()=>void)=>fn(),visualContext:async()=>({...source,...(changed?{accountId:'other'}:{})}),
  geminiLayoutPng:async()=>[10,20],waitForTabComplete:async()=>{},geminiWebPrepare:function prepare(){},geminiWebSend:function send(){},geminiWebRead:function read(){},
  parseGeminiVisionAnswer:(v:unknown)=>v==='TABLE_LAYOUT_CHANGED'?v:null,
  chrome:{permissions:{contains:async()=>true},storage:{local:{get:async(k:string|null)=>k?{[k]:store[k]}:{...store},set:async(o:object)=>Object.assign(store,o),remove:async(keys:string|string[])=>{for(const k of Array.isArray(keys)?keys:[keys])delete store[k];}}},
   tabs:{get:async()=>({active:false,url:'https://gemini.google.com/app'}),create:async()=>({id:9}),remove:async()=>calls.push('close')},
   scripting:{executeScript:async({func,args}:{func:Function,args:unknown[]})=>{
    calls.push(func.name);if(func.name==='prepare'){payloads.push(args);return [{result:mode==='preflight-fail'?{ok:false}:mode==='known-no-upload'?{ok:false,noUpload:true}:{ok:true}}];}
    if(func.name==='send'){if(mode==='send-throws')throw Error('lost worker response');if(mode==='changed-source')changed=true;return [{result:{sent:true}}];}
    return [{result:mode==='uncertain'?null:'TABLE_LAYOUT_CHANGED'}];
   }}},callService:async(method:string,payload:unknown)=>{calls.push(method);payloads.push(payload);return {ok:true,result:{enabled:true,automatic:true,screenshotAutomatic:true,revision:mode==='revoked'?'new-revision':source.revision}};},
   callHttp:async(_method:string,payload:unknown)=>{calls.push('API');payloads.push(payload);return {ok:true,result:{ok:true,diagnosis:'TABLE_LAYOUT_CHANGED'}};}});
 vm.runInContext(code,context);
 return {context,calls,store,payloads,run:()=>vm.runInContext('automaticVisualDiagnosis(ctx)',context)};
}
describe('recuperação visual automática',()=>{
 it('prefere Web, envia os bytes da imagem e não os persiste',async()=>{
  const h=setup();vm.runInContext('automaticDiagnosisImage=async()=>({bytes:[42,43],base64:"image-secret"})',h.context);
  expect(await h.run()).toMatchObject({diagnosis:'TABLE_LAYOUT_CHANGED'});
  expect(h.payloads).toContainEqual([[42,43]]);expect(h.calls).not.toContain('API');
  expect(h.payloads).toContainEqual(expect.objectContaining({screenshot:true,expectedRevision:source.revision}));
  expect(JSON.stringify(h.store)).not.toContain('image-secret');expect(Object.keys(h.store).some(k=>k.startsWith('mi.vision.pending:'))).toBe(false);
 });
 it('não repete a imagem na API se a transferência do anexo for incerta',async()=>{
  const h=setup('preflight-fail');vm.runInContext('automaticDiagnosisImage=async()=>({bytes:[42],base64:"image-secret"})',h.context);
  expect((await h.run()).diagnosis).toBeUndefined();
  expect(h.calls).not.toContain('API');expect(h.calls).not.toContain('send');
  expect(Object.keys(h.store).some(k=>k.startsWith('mi.vision.pending:'))).toBe(true);
 });
 it('permite fallback somente quando a preparação comprova que nenhum upload ocorreu',async()=>{
  const h=setup('known-no-upload');vm.runInContext('automaticDiagnosisImage=async()=>({bytes:[42],base64:"image-secret"})',h.context);
  expect((await h.run()).diagnosis).toBe('TABLE_LAYOUT_CHANGED');expect(h.calls).toContain('API');expect(h.calls).not.toContain('send');
 });
 for(const mode of ['uncertain','send-throws'])it('não repete envio incerto após reinício: '+mode,async()=>{
  const h=setup(mode);expect((await h.run()).diagnosis).toBeUndefined();expect(h.calls).not.toContain('API');
  const sent=h.calls.filter(x=>x==='send').length;delete h.store['mi.vision.auto.attempts'];
  vm.runInContext('visionRunning=false',h.context);expect((await h.run()).automaticResult).toContain('nenhum reenvio');
  expect(h.calls.filter(x=>x==='send')).toHaveLength(sent);
 });
 it('não aprende resposta de uma conta que mudou durante a consulta',async()=>{
  const h=setup('changed-source');expect((await h.run()).diagnosis).toBeUndefined();expect(h.calls).not.toContain('capture.vision.remember');expect(h.calls).not.toContain('API');
 });
 it('confere a autorização antes de colar o anexo que pode ser enviado imediatamente',async()=>{
  const h=setup('revoked');h.context.ctx.apiFallback=false;
  expect((await h.run()).diagnosis).toBeUndefined();expect(h.calls).not.toContain('prepare');expect(h.calls).not.toContain('send');
 });
 it('não captura imagem de aba em segundo plano ou com consentimento desligado',async()=>{
  const h=setup();let shots=0;(h.context.chrome.tabs as any).captureVisibleTab=async()=>{shots++;throw Error('unexpected');};
  expect(await vm.runInContext('automaticDiagnosisImage({...ctx,screenshotAutomatic:false})',h.context)).toBeNull();
  expect(await vm.runInContext('automaticDiagnosisImage({...ctx,screenshotAutomatic:true})',h.context)).toBeNull();expect(shots).toBe(0);
 });
 it('descarta imagem quando a identidade muda durante captureVisibleTab',async()=>{
  const h=setup();let reads=0;
  h.context.visualContext=async()=>({...source,...(++reads>1?{accountId:'other'}:{})});
  (h.context.chrome.tabs as any).get=async()=>({active:true,windowId:1});
  (h.context.chrome.tabs as any).captureVisibleTab=async()=>'data:image/png;base64,aGVsbG8=';
  await expect(vm.runInContext('automaticDiagnosisImage({...ctx,screenshotAutomatic:true})',h.context)).rejects.toThrow('mudou durante');
 });
});

it('diagnóstico manual só recaptura a mesma aba, conta, página e estrutura',async()=>{
 let captures=0;
 const block=cut("      if (message.method === 'capture.activeTab')", "      if (message.method === 'capture.scanAuthorizedAreas')");
 const h=vm.createContext({message:{method:'capture.activeTab',payload:{expectedVisionContext:{...source}}},chrome:{tabs:{query:async()=>[{id:1}]}},visualContext:async()=>({...source,accountId:'different'}),captureTab:async()=>{captures++;return {ok:false};},sendResponse:()=>{}});
 vm.runInContext(cut('function sameVisionContext(','async function untouchedGeminiTab(')+'async function run(){'+block+'}',h);
 await expect(vm.runInContext('run()',h)).rejects.toThrow('mesma página e conta');expect(captures).toBe(0);
 h.visualContext=async()=>source;await vm.runInContext('run()',h);expect(captures).toBe(1);
});

it('grounds visual detections in one visible same-origin navigation link and rejects invalid or ambiguous boxes',()=>{
 const code=cut('function matchLocalVisualRoutes(','async function automaticVisualDiagnosis(');
 const url='https://vendedores.mercadolivre.com.br/resumo';
 const link=(href:string)=>({href,textContent:'Relatórios',getBoundingClientRect:()=>({x:10,y:10,right:110,bottom:50,width:100,height:40}),hasAttribute:()=>false,closest:()=>null,getAttribute:()=>null});
 let links=[link('https://vendedores.mercadolivre.com.br/reports')];
 const context=vm.createContext({URL,location:new URL(url),innerWidth:200,innerHeight:100,getComputedStyle:()=>({visibility:'visible',display:'block'}),document:{querySelector:()=>null,querySelectorAll:()=>links},regions:[]});
 vm.runInContext(code,context);
 const detect=(regions:any[])=>{context.regions=regions;return vm.runInContext('matchLocalVisualRoutes('+JSON.stringify(url)+',regions)',context);};
 const region={box:[.05,.1,.55,.5],confidence:.9};
 expect(detect([region])).toEqual([links[0]!.href]);
 for(const confidence of [NaN,Infinity,undefined,-1,1.1,.49])expect(detect([{...region,confidence}])).toEqual([]);
 expect(detect([{box:[.55,.5,.05,.1],confidence:.9}])).toEqual([]);
 links.push(link('https://vendedores.mercadolivre.com.br/sales'));
 expect(detect([region])).toEqual([]);
 links=[link('https://other.example/reports')];expect(detect([region])).toEqual([]);
});
