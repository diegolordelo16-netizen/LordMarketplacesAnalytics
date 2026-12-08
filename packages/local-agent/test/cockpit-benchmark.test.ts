import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe,it,expect } from 'vitest';
import { LocalDatabase } from '../src/db/database';
import { mlBenchmarkUrl,runCockpitBenchmark } from '../src/competitive/cockpit-benchmark';
const at='2026-12-03T19:30:00.000Z',own='https://produto.mercadolivre.com.br/MLB-5500001234-capacete-norisk-_JM';
describe('Busca de mercado no Cockpit',()=>{
 it('aceita somente links de detalhe públicos e descarta rastreio',()=>{
  expect(mlBenchmarkUrl(own+'?x=tracking')).toBe(own);
  expect(mlBenchmarkUrl(own+'?attributes=HELMET_SIZE%3ANTY%3D&token=no')).toBe(own+'?attributes=HELMET_SIZE%3ANTY%3D');
  for(const u of ['http://produto.mercadolivre.com.br/MLB-5500001234-capacete-norisk-_JM','https://produto.mercadolivre.com.br.evil.test/MLB-5500001234-a-_JM','https://www.mercadolivre.com.br/loja/norisk','https://user@produto.mercadolivre.com.br/MLB-5500001234-a-_JM'])expect(mlBenchmarkUrl(u)).toBeUndefined();
 });
 it('reserva uma busca por usuário, permite menos de 10 e mantém o resultado local',()=>{
   const dir=mkdtempSync(join(tmpdir(),'cockpit-bench-')),db=new LocalDatabase({file:join(dir,'test.db')});
   try{
    db.migrate();
    for(const id of ['a','b'])db.db.prepare('INSERT INTO users(id,email,display_name,role,password_hash,password_salt,created_at) VALUES(?,?,?,?,?,?,?)').run(id,id+'@test.invalid',id,'super_admin','unused','unused',at);
    const call=(p:unknown,u='a')=>runCockpitBenchmark(db,u,p,at);
    const request=call({action:'request',product:'capacete',brand:'Norisk',ownUrl:own}) as {id:string};
    expect(call({action:'latest'},'b')).toBeNull();
    expect(call({action:'claim'},'b')).toEqual({claimed:false});
    expect(()=>call({action:'request',product:'capacete',brand:'Norisk'})).toThrow('em andamento');
    const j=call({action:'claim'}) as {id:string;lease:string;searchUrl:string};
    expect(j).toMatchObject({id:request.id,searchUrl:'https://lista.mercadolivre.com.br/capacete-norisk'});
    const rival=own.replace('5500001234','5500001235');
    const candidate={url:rival,title:'Capacete Razor',position:2,soldLabel:null,sponsored:null,detail:{url:rival,title:'Capacete Razor',brand:'Norisk',description:null,words:null,photos:null,clip:null,fields:[],photoHints:[],seller:null,soldBadge:null}};
    const completed={action:'finish',id:j.id,lease:j.lease,result:{observed:4,brandMismatch:1,brandUnverified:0,candidates:[candidate],own:null}};
    expect(()=>call(completed,'b')).toThrow('Reserva');
    const alias=(item: typeof candidate, url:string, position=2)=>({...item,url,position,detail:{...item.detail,url}});
    const ownAlias=own.replace('capacete-norisk','titulo-alterado')+'?attributes=HELMET_SIZE%3ANTY%3D';
    const aliasRival=rival.replace('capacete-norisk','novo-titulo');
    expect(()=>call({...completed,result:{...completed.result,candidates:[alias(candidate,ownAlias)]}})).toThrow('Vínculo');
    expect(()=>call({...completed,result:{...completed.result,candidates:[candidate,alias(candidate,aliasRival,3)]}})).toThrow('Vínculo');

    expect(()=>call({...completed,result:{...completed.result,candidates:[candidate,candidate]}})).toThrow('Vínculo');
    expect(()=>call({...completed,result:{...completed.result,candidates:[{...candidate,title:'Capacete Norisk',detail:{...candidate.detail,brand:'LS2'}}]}})).toThrow('marca solicitada');
    expect(()=>call({...completed,result:{...completed.result,candidates:[{...candidate,detail:{...candidate.detail,brand:null}}]}})).toThrow('marca solicitada');
    const offer={variant:{model:'Razor Monocolor',color:'Preto Fosco',size:'58',finish:'Fosco',gtin:null},regularCents:64990,pixCents:58990,promotion:false,variantSelectionUnclear:false,stars:4.8,reviews:1234};
    const enriched={...candidate,detail:{...candidate.detail,seller:'Moto Exemplo',offer}};
    const finish=(detail:unknown)=>({...completed,result:{...completed.result,candidates:[{...enriched,detail}]}});
    expect(()=>call(finish({...enriched.detail,offer:{...offer,pixCents:-1}}))).toThrow();
    expect(()=>call(finish({...enriched.detail,offer:{...offer,stars:6}}))).toThrow();
    expect(call(finish(enriched.detail))).toEqual({status:'completed'});
    expect(call({action:'latest'})).toMatchObject({brand:'Norisk',ownUrl:own,status:'completed',result:{candidates:[enriched],own:null}});
    expect(()=>call(completed)).toThrow('Reserva');
   } finally {db.close();rmSync(dir,{recursive:true,force:true});}
 });
});

it('salva o plano fundamentado no SQLite e mantém desconhecidos vazios ao reabrir',()=>{
 const dir=mkdtempSync(join(tmpdir(),'cockpit-report-')),file=join(dir,'test.db');
 let db=new LocalDatabase({file});
 try{
  db.migrate();
  db.db.prepare('INSERT INTO users(id,email,display_name,role,password_hash,password_salt,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('a','a@test.invalid','A','super_admin','unused','unused',at);
  const call=(input:unknown)=>runCockpitBenchmark(db,'a',input,at);
  call({action:'request',product:'Capacete Norisk Razor',brand:'Norisk',ownUrl:own});
  const job=call({action:'claim'}) as {id:string;lease:string};
  const detail={url:own,title:'Capacete Norisk',brand:'Norisk',description:'Descrição observada',words:2,photos:2,clip:null,
    fields:[],photoHints:[],seller:'Loja oficial',soldBadge:null,offer:{variant:{model:'Razor',color:'Preto',size:'58',finish:'Fosco',gtin:null},
      regularCents:64990,pixCents:null,promotion:false,variantSelectionUnclear:false,stars:null,reviews:null}};
  const item=(id:string, color:string, fields:string[],pos:number)=>{
    const url=own.replace('5500001234',id);
    return {url,title:'Capacete Norisk Razor',position:pos,soldLabel:'+100 vendidos',sponsored:false,detail:{...detail,url,title:'Capacete Norisk Razor',seller:'Loja '+id,fields,
      offer:{...detail.offer,regularCents:62990,variant:{...detail.offer.variant,color}}}};
  };
  const black=item('5500001235','Preto',['medidas','conteúdo da caixa'],1),white=item('5500001236','Branco',['compatibilidade'],2);
  expect(call({action:'finish',id:job.id,lease:job.lease,result:{observed:2,brandMismatch:0,brandUnverified:0,own:detail,candidates:[white,black]}})).toMatchObject({status:'completed'});
  db.close();db=new LocalDatabase({file});db.migrate();
  const result=call({action:'latest'}) as {report:{generatedAt:string;advice:Array<{priority:string;url:string}>;rows:Array<Record<string,unknown>>}};
  expect(result.report.generatedAt).toBe(at);
  expect(result.report.advice.map(x=>x.priority)).toEqual(['Alta','Alta','Média']);
  expect(result.report.advice.every(x=>x.url===black.url)).toBe(true);
  expect(result.report.rows.map(x=>x['Preço anunciado vs próprio (R$)'])).toEqual([null,-20,null]);
  expect(result.report.rows[0]).toMatchObject({'Avaliações':null,'Vendas exibidas':'Não exibidas'});
  expect(result.report.rows[1]).toMatchObject({'Vendas exibidas':'+100 vendidos','Origem das vendas':'Cartão da busca','Preço Pix R$':null});
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
