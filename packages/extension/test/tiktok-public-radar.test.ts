import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const file=readFileSync(new URL('../content/tiktok-public-radar.js',import.meta.url),'utf8');
const id='1729767192911705263',otherId='1729767192911705270';
const page='https://shop.tiktok.com/br/pdp/capacete-ci/'+id;
const title='Capacete CI Brasil';
const market={visibility:'visible',display:'block',opacity:'1'};

function boot(extra={}){
  const module={exports:{} as Record<string,any>};
  runInNewContext(file,{module,URL,...extra});
  return module.exports;
}
const adapter=boot();
const node=(label:string,attrs:Record<string,string>={},children:Record<string,any[]>={})=>({
  innerText:label,textContent:label,getClientRects:()=>[{}],
  getAttribute:(key:string)=>attrs[key]||null,closest:()=>null,
  querySelectorAll:(sel:string)=>children[sel]||[],
});
const product=(offer:Record<string,unknown>={})=>({
  '@context':'https://schema.org','@type':'Product',name:title,url:page,
  offers:{'@type':'Offer',url:page,price:'349.90',priceCurrency:'BRL',
    seller:{'@type':'Organization',name:'Loja CI'},...offer},
  aggregateRating:{'@type':'AggregateRating',ratingValue:4.9,bestRating:5},
});
function fixture(options:{h?:string[],price?:string[],visibleRating?:string[],seller?:string[],docText?:string,password?:boolean,schema?:unknown[]}={}){
  const headings=(options.h??[title]).map(x=>node(x));
  const root=node('',{itemtype:'https://schema.org/Product'},{
    h1:headings,'[itemprop~="price"]':(options.price??['R$ 349,90']).map(x=>node(x)),
    '[itemprop~="ratingValue"]':(options.visibleRating??['4,9']).map(x=>node(x)),
    '[itemprop~="seller"], [itemprop~="seller"] [itemprop~="name"]':(options.seller??['Vendido por Loja CI']).map(x=>node(x))
  });
  const d=node('',{},{
    h1:headings,'[itemscope][itemtype]':[root],
    'input[type="password"]':options.password?[node('')]:[],
    'script[type="application/ld+json"]':(options.schema??[product()]).map(x=>node(JSON.stringify(x))),
  });
  return {...d,body:node(options.docText??title)};
}

describe('TikTok Shop BR public-only experimental adapter',()=>{
  it('limits scope to official Brazil product detail and never strips the exact textual ID precision',()=>{
    expect(adapter.shape(page+'?use_case=track')?.id).toBe(id);
    expect(adapter.shape('https://shop.tiktok.com/br/pdp/'+id)?.id).toBe(id);
    for(const u of [
      page.replace('/br/','/us/'), page.replace('/br/','/mx/'), page.replace('shop.','seller-br.'),
      page.replace('shop.','www.'),page.replace('tiktok.com/','tiktok.com.example.org/'),
      page.replace('https:','http:'),page.replace('tiktok.com/','tiktok.com:8443/'),
      page.replace('https://','https://person@'),page.replace('capacete-ci','x%2Fy'),page+'/edit',
      'https://www.tiktok.com/@loja/video/'+id,'https://www.tiktok.com/shop/pdp/'+id,
    ])expect(adapter.shape(u),u).toBeNull();
  });
  it('reads only match-bound visible price, stars and seller from the Brazilian product',()=>{
    const r=adapter.read(fixture(),page+'?tracking=never-saved#tracking',()=>market);
    expect(r.rows).toEqual([{
      id,market:'tiktok_shop',scope:'LISTING',title,url:page,seller:'Loja CI',sold:[],priceCents:34990,rating:4.9,
      variant:[],offerMayDependOnSelection:true,video:null,experimental:true,
    }]);
  });
  it('withholds invisible or conflicting fields and does not interpret ranges or feed videos',()=>{
    const r=adapter.read(fixture({price:['R$ 349,90','R$ 359,90'],visibleRating:['4,4'],seller:['Outra Loja'],docText:'10 mil vendidos, ver vídeo'}),page,()=>market);
    expect(r.rows[0]).toMatchObject({priceCents:null,rating:null,seller:null,sold:[],video:null});
    const noNumber=adapter.read(fixture({schema:[product({'@type':'AggregateOffer',lowPrice:299.90,highPrice:399.90})]}),page,()=>market);
    expect(noNumber.rows[0].priceCents).toBeNull();
  });
  it('rejects another market or currency and refuses access walls, ambiguous identity and wrong IDs',()=>{
    expect(adapter.read(fixture({schema:[product({priceCurrency:'USD'})]}),page,()=>market)).toMatchObject({reason:'TIKTOK_MARKET_MISMATCH',rows:[]});
    expect(adapter.read(fixture({docText:'Security Check — verify you are human'}),page,()=>market)).toMatchObject({reason:'TIKTOK_ACCESS_RESTRICTED',rows:[]});
    expect(adapter.read(fixture({password:true}),page,()=>market)).toMatchObject({reason:'TIKTOK_ACCESS_RESTRICTED',rows:[]});
    for(const d of [
      fixture({h:[title,'Outra ficha']}),
      fixture({schema:[{...product(),url:page.replace(id,otherId)}]}),
      fixture({schema:[product({url:page.replace(id,otherId)})]}),
      fixture({schema:[{...product(),name:'Produto diferente'}]}),
      fixture({schema:[{...product(),'@context':'https://example.org/semantics'}]}),
      fixture({schema:[product(),product()]}),
      fixture({schema:[]}),
    ])expect(adapter.read(d,page,()=>market)).toMatchObject({reason:'TIKTOK_UNVERIFIED_MARKUP',rows:[]});
  });
  it('rejects hidden field values and only responds to the extension radar panel, never arbitrary frames',()=>{
    const mixed=fixture(),hidden=mixed.querySelectorAll('[itemscope][itemtype]')[0].querySelectorAll('[itemprop~="price"]')[0];
    expect(adapter.read(mixed,page,(e:unknown)=>e===hidden?{...market,display:'none'}:market).rows[0].priceCents).toBeNull();
    let listener: any;
    const chrome={runtime:{id:'ci',getURL:(p:string)=>'chrome-extension://ci/'+p,onMessage:{addListener(fn:unknown){listener=fn;}}}};
    boot({chrome,window:{top:{}}});
    const respond=()=>{throw Error('sensitive read performed outside top frame');};
    expect(listener({type:'MI_PUBLIC_RADAR_READ'},{id:'ci',url:'chrome-extension://ci/panel/panel.html'},respond)).toBe(false);
    expect(listener({type:'MI_PUBLIC_RADAR_READ'},{id:'ci',url:'https://shop.tiktok.com/br'},respond)).toBe(false);
  });
});
