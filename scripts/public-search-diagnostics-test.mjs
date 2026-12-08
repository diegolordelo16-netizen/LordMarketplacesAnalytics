import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const code=readFileSync(new URL('../packages/extension/service-worker.js',import.meta.url),'utf8');
const extractor=code.slice(code.indexOf('function collectPublicCompetitorCards('),code.indexOf('/** Ponte para o painel lateral'));
const url='https://lista.mercadolivre.com.br/capacete-norisk-razor';
const textNode=innerText=>({innerText,getClientRects:()=>[{}]});
const title=textNode('Capacete Norisk Razor');
const anchor={...textNode('Capacete'),href:'https://produto.mercadolivre.com.br/MLB-123456789-capacete_JM?foo=1'};
const card={...textNode(''),querySelector:s=>s.includes('title')?title:null,querySelectorAll:s=>s==='a[href]'?[anchor]:[]};
function scan(heading,cards=[],href=url) {
  return runInNewContext(extractor+'\ncollectPublicCompetitorCards()',{
    URL, location:{href},window:{getComputedStyle:()=>({display:'block',visibility:'visible'})},
    document:{title:heading,querySelectorAll:q=>q==='h1'?[textNode(heading)]:cards}
  });
}
assert.match(scan('Verifique se você é humano',[card]).error,/verificação de acesso/);
assert.equal(scan('Nenhum resultado para esta busca').emptyResult,true);
assert.match(scan('Capacete Norisk Razor').emptyReason,/sem cartões/);
assert.match(scan('Capacete Norisk Razor',[{...card,querySelectorAll:()=>[]}]).emptyReason,/nenhum título e link/);
const ok=scan('Capacete Norisk Razor',[card]);
assert.equal(ok.candidates.length,1);
assert.equal(ok.candidates[0].externalId,'MLB123456789');
assert.equal(ok.candidates[0].url,'https://produto.mercadolivre.com.br/MLB-123456789-capacete_JM');
assert.equal(Object.hasOwn(ok,'emptyReason'),false);
assert.match(scan('Página qualquer',[],'https://www.mercadolivre.com.br/').error,/não é uma busca pública/);
console.log('9 asserções de regressão passaram.');

const start=code.indexOf('async function executePublicCompetitorPlan(');
const end=code.indexOf('// A bounded catalogue queue',start);
const planExecutor=code.slice(start,end);
async function runPlan({scans,redirect=false}){
  let readCount=0;
  let captures=0;
  let closed=0;
  const observed={marketplace:'mercado_livre',sourceUrl:url,candidates:[{externalId:'MLB123456789'}]};
  const result=await runInNewContext('let publicPlanBusy=false;\n'+planExecutor+
    '\nexecutePublicCompetitorPlan({confirmed:true,marketplaces:["mercado_livre"],kind:"TITLE",accountId:"synthetic-account",ownProductId:"synthetic-product"})',{
      URL,
      setTimeout:(resolve)=>queueMicrotask(resolve),
      collectPublicCompetitorCards:()=>{},
      waitForTabComplete:async()=>{},
      callService:async method=>{
        if(method==='competitor.searchPlan')return {ok:true,result:{links:[{marketplace:'mercado_livre',kind:'TITLE',url}]}};
        assert.equal(method,'competitor.capturePublicSearch');
        captures++;
        return {ok:true,result:{observedCards:1}};
      },
      chrome:{
        tabs:{create:async()=>({id:7}),update:async()=>{},get:async()=>({url:redirect?'https://www.mercadolivre.com.br/':url}),remove:async()=>{closed++;}},
        scripting:{executeScript:async()=>[{result:scans[readCount++]==='observed'?observed:scans[readCount-1]}]}
      }
    });
  return {...result.outcomes[0],readCount,captures,closed};
}
const empty={candidates:[],emptyReason:'A página terminou de carregar sem cartões de produto reconhecidos.'};
const delayed=await runPlan({scans:[empty,empty,'observed']});
assert.equal(delayed.status,'OBSERVED');
assert.equal(delayed.readCount,3);
assert.equal(delayed.captures,1);
assert.equal(delayed.closed,1);

const gated=await runPlan({scans:[{error:'Verificação de acesso.'}]});
assert.equal(gated.status,'NOT_VERIFIED');
assert.equal(gated.readCount,1);
assert.equal(gated.captures,0);
assert.equal(gated.closed,1);

const moved=await runPlan({scans:['observed'],redirect:true});
assert.equal(moved.status,'NOT_VERIFIED');
assert.match(moved.reason,/endereço da busca mudou/);
assert.equal(moved.captures,0);
assert.equal(moved.closed,1);

console.log('Fluxo simulado: 12 asserções passaram; aba limpa e sem gravação de resultado inválido.');
