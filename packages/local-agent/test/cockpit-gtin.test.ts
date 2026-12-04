import { mkdtempSync,rmSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { it,expect } from 'vitest';
import { LocalDatabase } from '../src/db/database';
import { normalizeBenchmarkGtin,runCockpitBenchmark } from '../src/competitive/cockpit-benchmark';

const code='7891234567895',wrong='7891234567888';
const base='https://produto.mercadolivre.com.br/MLB-';
const ownUrl=base+'550000001-capacete-_JM';
const matched=base+'550000002-capacete-_JM', without=base+'550000003-capacete-_JM', other=base+'550000004-capacete-_JM';
const titleUrl='https://lista.mercadolivre.com.br/capacete-norisk';
const eanUrl='https://lista.mercadolivre.com.br/'+code;
const detail=(gtin:string|null)=>({title:'Capacete Norisk',brand:'Norisk',description:null,words:null,photos:null,clip:null,fields:[],photoHints:[],
 seller:'Moto Teste',soldBadge:null,offer:{variant:{model:'Razor',color:'Preto Fosco',size:'58',finish:null,gtin},promotion:false,variantSelectionUnclear:false,
 regularCents:65990,pixCents:null,stars:null,reviews:null}});
const candidate=(url:string,gtin:string|null,origin:'gtin'|'title')=>({url,title:'Capacete Norisk',position:1,soldLabel:null,sponsored:null,origin,detail:{url,...detail(gtin)}});

it('valida dígito, conserva zeros, recusa SKU e mantém o EAN e as origens distintos no SQLite',()=>{
 expect(normalizeBenchmarkGtin('0'+code)).toBe('0'+code);
 expect(normalizeBenchmarkGtin(wrong)).toBe(wrong);
 for(const x of ['00000000','100ABCD','7891234567890','https://example.com'])expect(normalizeBenchmarkGtin(x)).toBeUndefined();
 const dir=mkdtempSync(join(tmpdir(),'cockpit-gtin-')),db=new LocalDatabase({file:join(dir,'evidence.db')});
 const date='2026-12-04T15:00:00.000Z';
 try{
  db.migrate();
  db.db.prepare('INSERT INTO users(id,email,display_name,role,password_hash,password_salt,created_at) VALUES(?,?,?,?,?,?,?)').run('u','owner@test.invalid','Owner','super_admin','unused','unused',date);
  const call=(x:unknown)=>runCockpitBenchmark(db,'u',x,date);
  expect(()=>call({action:'request',product:'capacete',brand:'Norisk',gtin:'7891234567890'})).toThrow('GTIN inválido');
  call({action:'request',product:'capacete',brand:'Norisk',gtin:'789 1234567895',ownUrl});
  const job=call({action:'claim'}) as {id:string;lease:string;gtin:string;searchUrl:string};
  expect(job).toMatchObject({gtin:code,searchUrl:titleUrl});
  const result={observed:1,brandMismatch:0,brandUnverified:0,gtinSearch:{code,status:'read',observed:1},
   candidates:[candidate(matched,code,'gtin'),candidate(without,null,'title')],own:null};
  const finish=(r:unknown)=>call({action:'finish',id:job.id,lease:job.lease,result:r});
  expect(()=>finish({...result,candidates:[candidate(matched,wrong,'gtin')]})).toThrow('EAN da ficha não confirmado');
  expect(()=>finish({...result,gtinSearch:{...result.gtinSearch,code:wrong}})).toThrow('Origem do EAN não confirmada');
  expect(finish(result)).toEqual({status:'completed'});
  expect(call({action:'latest'})).toMatchObject({gtin:code,result});
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

const source=readFileSync(new URL('../../extension/service-worker.js',import.meta.url),'utf8');
const worker=source.slice(source.indexOf('function cockpitListingKey'),source.indexOf('let dashboardCompetitorBusy='));
async function runWorker(ownCode:string|null,eanReadable:boolean){
 const order:string[]=[],tabs=new Map<number,string>(),closed:number[]=[];let id=0,written:any=null;
 const cards=(urls:string[])=>({marketplace:'mercado_livre',candidates:urls.map((url,i)=>({url,observedOrder:i+1,sponsored:null,soldEvidence:null,title:'Capacete Norisk'}))});
 const values:Record<string,unknown>={[ownUrl]:detail(ownCode),[matched]:detail(code),[other]:detail(wrong),[without]:detail(null),
  [eanUrl]:eanReadable?cards([matched,other]):null,[titleUrl]:cards([matched,without])};
 await runInNewContext(worker+'\ncockpitBenchmarkTick()',{
  URL,publicPlanBusy:false,dashboardCompetitorBusy:false,catalogTickBusy:false,
  collectPublicCompetitorCards:()=>{},collectCockpitBenchmarkDetail:()=>{},waitForTabComplete:async()=>{},
  callService:async(_key:string,payload:any)=>{
   if(payload.action==='claim')return {ok:true,result:{claimed:true,id:'job',lease:'lease',brand:'Norisk',product:'Capacete',gtin:code,ownUrl,searchUrl:titleUrl}};
   written=payload;return {ok:true};
  },
  chrome:{tabs:{create:async()=>({id:++id}),update:async(i:number,x:{url:string})=>{tabs.set(i,x.url);order.push(x.url);},
   get:async(i:number)=>({url:tabs.get(i)}),remove:async(i:number)=>{closed.push(i);}},scripting:{
    executeScript:async(x:{target:{tabId:number}})=>[{result:values[tabs.get(x.target.tabId)!]}]}}
 });
 expect(closed).toHaveLength(order.length);
 return {written,order};
}
it('consulta EAN antes do título, rejeita EAN divergente e não repete o anúncio',async()=>{
 const {written,order}=await runWorker(code,true);
 expect(order).toEqual([ownUrl,eanUrl,matched,other,titleUrl,without]);
 expect(written.result.candidates.map((x:{origin:string;url:string})=>[x.origin,x.url])).toEqual([['gtin',matched],['title',without]]);
});
it('mantém a pesquisa por título com EAN indisponível ou conflitante',async()=>{
 const bad=await runWorker(code,false);
 expect(bad.written.result.gtinSearch.status).toBe('unavailable');
 expect(bad.written.result.candidates.map((x:{origin:string})=>x.origin)).toEqual(['title','title']);
 const conflict=await runWorker(wrong,true);
 expect(conflict.order).not.toContain(eanUrl);
 expect(conflict.written.result.gtinSearch.status).toBe('conflict');
 expect(conflict.written.result.candidates).toHaveLength(2);
});
