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
