import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const worker=readFileSync(new URL('../../extension/service-worker.js',import.meta.url),'utf8');
const app=readFileSync(new URL('../panel/src/app.js',import.meta.url),'utf8');
const slice=(s:string,from:string,to:string)=>s.slice(s.indexOf('function '+from+'('),s.indexOf('function '+to+'(')).replace(/async\s*$/,'');
const collectCode=slice(worker,'collectCockpitBenchmarkDetail','chooseCockpitBenchmarkCandidates');
const compareCode=slice(app,'cockpitOfferComparison','printCockpitBenchmark');
type Node={innerText:string;getClientRects:()=>number[];querySelectorAll:(s:string)=>Node[];querySelector:(s:string)=>Node|null;getAttribute:(s:string)=>string|null};
const node=(innerText:string,children:Node[]=[],attrs:Record<string,string>={}):Node=>({
 innerText,getClientRects:()=>[1],querySelectorAll:()=>children,querySelector:()=>children[0]??null,getAttribute:s=>attrs[s]??null
});
function collect(overrides:{ color?:string; pix?:string; other?:string; sellers?:string[]; selectable?:boolean; graphic?:string|null; packageType?:string|null; title?:string }={}){
 const other=node(overrides.other??'R$ 649,90'),pix=node(overrides.pix??'R$ 589,90 no Pix');
 const price=node(other.innerText+'\n'+pix.innerText,[other,pix]);
 const all=(s:string)=>s.includes(' tr')?Object.entries({Marca:'Norisk',Modelo:'Razor Monocolor',Cor:overrides.color??'Preto Fosco',Tamanho:'58',Acabamento:'Fosco',Grafismo:overrides.graphic===null?'':overrides.graphic??'Monocolor','Formato de venda':overrides.packageType===null?'':overrides.packageType??'Unidade'}).map(([k,v])=>node('',[node(k),node(v)])):
  s.startsWith('.ui-pdp-seller')?(overrides.sellers??['Vendido por Moto Exemplo']).map(n=>node(n)):
  s.startsWith('.ui-pdp-review__amount')?[node('(1.234)')]:
  s.startsWith('.ui-pdp-variations')&&overrides.selectable?[node('58',[node('60')])]:[];
 const one=(s:string)=>({
  'h1.ui-pdp-title':node(overrides.title??'Capacete Norisk Razor Monocolor Preto Fosco 58'),
  '.ui-pdp-main-container,#root-app .ui-pdp-header':node(''),'.ui-pdp-price':price,
  '.ui-pdp-review__rating':node('4,8'),'.ui-pdp-subtitle':node('Novo | +100 vendidos no mês passado')
 } as Record<string,Node>)[s]??null;
 return runInNewContext(collectCode+'\ncollectCockpitBenchmarkDetail()',{
  document:{querySelectorAll:all,querySelector:one},getComputedStyle:()=>({visibility:'visible'})
 });
}
const ownUrl='https://produto.mercadolivre.com.br/MLB-123456-norisk-_JM';
const rivalUrl=ownUrl.replace('123456','123457');
const compare=(own:unknown,rival:unknown,r=rivalUrl)=>runInNewContext(compareCode+'\ncockpitOfferComparison(own,rival,ownUrl,rivalUrl)',{own,rival,ownUrl,rivalUrl:r});
describe('Evidências da oferta no Cockpit',()=>{
 it('preserva nome do vendedor, variante, Pix, preço anunciado, estrelas, avaliações e janela de vendas',()=>{
  expect(collect()).toMatchObject({seller:'Moto Exemplo',soldBadge:'+100 vendidos no mês passado',offer:{
   variant:{model:'Razor Monocolor',color:'Preto Fosco',size:'58'},regularCents:64990,pixCents:58990,stars:4.8,reviews:1234
  }});
 });
 it('não atribui vendedor ambíguo, parcela ou múltiplos valores Pix a uma oferta',()=>{
  expect(collect({sellers:['Moto Loja','Outra Loja'],other:'12x R$ 54,16',pix:'R$ 589,90 no Pix ou R$ 599,90 no Pix'}))
   .toMatchObject({seller:null,offer:{regularCents:null,pixCents:null}});
 });
 it('diferencia vantagem só no Pix de preço anunciado realmente menor',()=>{
  expect(compare(collect(),collect({pix:'R$ 579,90 no Pix'}))).toMatchObject({state:'matched',regular:0,pix:-1000});
  expect(compare(collect(),collect({other:'R$ 639,90'}))).toMatchObject({state:'matched',regular:-1000,pix:0});
 });
 it('mantém referência sem usar preço em outra cor, em catálogo ou com seleção incerta',()=>{
  expect(compare(collect(),collect({color:'Preto Brilhante'}))).toMatchObject({state:'different',regular:null,pix:null});
  expect(compare(collect(),collect(),'https://www.mercadolivre.com.br/norisk/p/MLB123456')).toMatchObject({state:'unconfirmed'});
  expect(compare(collect(),collect({selectable:true}))).toMatchObject({state:'unconfirmed'});
  expect(compare(collect(),collect({pix:'R$ 579,90 no Pix com cupom'}))).toMatchObject({state:'conditional'});
 });
 it('rejeita grafismos distintos mesmo sem GTIN e mantém grafismo incerto como referência',()=>{
  const a=collect({graphic:null,title:'Norisk Razor | Grafismo A | Preto Fosco 58'});
  const b=collect({graphic:null,title:'Norisk Razor | Grafismo B | Preto Fosco 58',other:'R$ 599,90'});
  expect(compare(a,b)).toMatchObject({state:'different',regular:null,pix:null});
  expect(compare(a,collect({graphic:null}))).toMatchObject({state:'unconfirmed'});
  expect(compare(a,collect({graphic:null,title:'Norisk Razor | Grafismo A | Preto Fosco 58',other:'R$ 599,90'})))
   .toMatchObject({state:'matched',regular:-5000});
 });
 it('não usa kit com viseira como equivalente nem confia em dígito inválido',()=>{
  const a=collect({graphic:null,packageType:null});
  const b=collect({graphic:null,packageType:null,other:'R$ 599,90'});
  a.offer.variant.gtin=b.offer.variant.gtin='7891234567895';
  expect(compare(a,b)).toMatchObject({state:'matched',regular:-5000});
  expect(compare(a,{...b,title:b.title+' + viseira'})).toMatchObject({state:'different'});
  expect(compare({...a,title:a.title+' kit'},{...b,title:b.title+' kit'})).toMatchObject({state:'unconfirmed'});
  a.offer.variant.gtin=b.offer.variant.gtin='7891234567890';
  expect(compare(a,b)).toMatchObject({state:'unconfirmed'});
 });
 it('não permite alerta com versão antiga da extensão ou se não conhece a condição do pagamento',()=>{
  expect(compare(collect(),{brand:'Norisk',seller:'Loja'})).toMatchObject({state:'unconfirmed',pix:null});
  expect(compare(collect(),collect({pix:'Consulte as formas de pagamento'}))).toMatchObject({state:'matched',regular:0,pix:null});
 });
});

describe('Relatório do recorte',()=>{
 it('mostra fontes, loja, diferença de preço e selo da ficha',()=>{
  const rival=collect({other:'R$ 629,90'});
  const r={product:'Capacete Razor',brand:'Norisk',status:'completed',ownUrl,createdAt:'2026-12-04T13:00:00Z',result:{observed:2,brandMismatch:0,brandUnverified:0,own:collect(),candidates:[
   {url:rivalUrl,title:'Oferta <em>Razor</em>',detail:rival,position:1,soldLabel:'+50 vendidos',sponsored:false}
  ]}};
  const esc=(s:unknown)=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const rendered=runInNewContext(compareCode+'\n'+slice(app,'cockpitBenchmarkMarkup','viewExec')+'\ncockpitBenchmarkMarkup(r)',{r,URL,esc,num:(n:number)=>String(n)});
  expect(rendered).toContain('data-cockpit-report');
  expect(rendered).toContain(ownUrl);
  expect(rendered).toContain(rivalUrl);
  expect(rendered).toContain('Moto Exemplo');
  expect(rendered).toContain('cockpit-offer-alert');
  expect(rendered).toContain('+100 vendidos no mês passado');
  expect(rendered).not.toContain('+50 vendidos');
  expect(rendered).not.toContain('<em>');
 });
 it('imprime só o recorte na janela de relatório, abrindo detalhes antes de imprimir',()=>{
  const items=[{open:false},{open:false}];
  const fragment={querySelectorAll:()=>items};
  let prints=0;
  const out:unknown[]=[];
  const document={documentElement:{lang:''},title:'',createElement:()=>({textContent:''}),head:{append:()=>{}},body:{append:(...args:unknown[])=>out.push(...args)}};
  const popup={document,opener:{},requestAnimationFrame:(fn:()=>void)=>fn(),focus:()=>{},print:()=>{prints++;}};
  runInNewContext(slice(app,'printCockpitBenchmark','cockpitBenchmarkMarkup')+'\nprintCockpitBenchmark(host)',{
   host:{querySelector:(s:string)=>s==='[data-cockpit-report]'?{cloneNode:()=>fragment}:null},window:{open:()=>popup}
  });
  expect(popup.opener).toBeNull();
  expect(out).toEqual([{textContent:'Relatório de concorrência · Mercado Livre'},fragment]);
  expect(items.every(x=>x.open)).toBe(true);
  expect(prints).toBe(1);
 });
});
