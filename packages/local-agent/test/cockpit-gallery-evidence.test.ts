import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe,expect,it } from 'vitest';
const worker=readFileSync(new URL('../../extension/service-worker.js',import.meta.url),'utf8');
const start=worker.indexOf('function collectCockpitBenchmarkDetail');
const end=worker.indexOf('function chooseCockpitBenchmarkCandidates',start);
const source=worker.slice(start,end);
const fixture=(urls:{src:string;w:number;h:number}[])=>{
 const node=(values:Record<string,unknown>={})=>({getClientRects:()=>[{}],innerText:'',...values});
 const images=urls.map(e=>node({currentSrc:e.src,naturalWidth:e.w,naturalHeight:e.h}));
 const gallery=node({querySelectorAll:(s:string)=>s==='img'?images:[]});
 return runInNewContext(source+';collectCockpitBenchmarkDetail()',{
  URL,getComputedStyle:()=>({visibility:'visible'}),
  document:{
   querySelector:(s:string)=>s==='h1.ui-pdp-title'?node({innerText:'Capacete Norisk'}):s==='.ui-pdp-gallery'?gallery:s.includes('main-container')?node():null,
   querySelectorAll:()=>[]
  }
 });
};
describe('Evidência de dimensões da galeria',()=>{
 it('seleciona maior imagem realmente carregada, deduplica URL e não expõe rastreio',()=>{
  const small='https://http2.mlstatic.com/D_NQ_NP_123_BR.webp',large='https://http2.mlstatic.com/D_NQ_NP_456_BR.webp';
  const r=fixture([{src:small,w:400,h:400},{src:small+'?tracking=1',w:400,h:400},{src:large,w:800,h:900},{src:'https://evil.invalid/D_BIG.png',w:1800,h:1800},{src:'https://http2.mlstatic.com/D_TINY.webp',w:100,h:100}]);
  expect(r.galleryEvidence).toEqual({largest:{url:large,width:800,height:900},distinctLoaded:2});
  expect(JSON.stringify(r)).not.toMatch(/tracking|evil|D_TINY/);
 });
 it('não extrapola quando só há imagem sem resolução adequada ou não carregada',()=>{
  expect(fixture([{src:'https://http2.mlstatic.com/D_PENDING.webp',w:0,h:0}]).galleryEvidence).toBeUndefined();
 });
});