import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

function browserFile(path: string, extra={}) {
  const module={exports:{} as Record<string,any>};
  runInNewContext(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{module,URL,Intl,...extra});
  return module.exports;
}
const parse=browserFile('content/public-radar.js');
const panel=browserFile('panel/public-radar.js');
describe('radar público: evidência dos vendidos, identidade e segurança',()=>{
  it('preserva mínimo, arredondamento e janela informada; não inventa uma janela para o selo avulso',()=>{
    expect(parse.soldLabel('Novo. Mais de 1.000 vendidos')).toMatchObject({kind:'LOWER_BOUND',n:1000,period:'UNDISCLOSED'});
    expect(parse.soldLabel('+1,5 mil vendidos nos últimos 30 dias')).toMatchObject({kind:'LOWER_BOUND',n:1500,period:'LAST_30_DAYS'});
    expect(parse.soldLabel('| +100 vendidos')).toMatchObject({kind:'LOWER_BOUND',n:100});
    expect(parse.soldLabel('1 mil+ vendidos')).toMatchObject({kind:'LOWER_BOUND',n:1000,period:'UNDISCLOSED'});
    expect(parse.soldLabel('1,5 mil vendidos')).toMatchObject({kind:'ROUNDED',n:1500,period:'UNDISCLOSED'});
    expect(parse.soldLabel('12 vendidos no mês passado')).toMatchObject({kind:'REPORTED',n:12,period:'LAST_MONTH'});
    expect(parse.soldLabel('0 vendidos')).toMatchObject({n:0,kind:'REPORTED'});
    for(const text of ['Entre 100 e 500 vendidos','R$ 123 de vendas','sem dados','6 estrelas','1.000 mil estimados','1,5 vendidos','20 vendidos nas últimas 48 h'])expect(parse.soldLabel(text)).toBeNull();
  });
  it('não confunde avaliações, nota e faixa de preço',()=>{
    expect(parse.ratingLabel('Avaliação 4.9 de 5. 631 opiniões.')).toBe(4.9);
    expect(parse.ratingLabel('12 avaliações')).toBeNull();
    expect(parse.brlLabel('R$ 1.200,99')).toBe(120099);
    expect(parse.brlLabel('R$ 100,00 - R$ 200,00')).toBeNull();
  });
  it('não aceita hosts de vendedores, redirecionadores, lookalikes ou URL com credenciais',()=>{
    const kind=(s:string)=>parse.pageType(parse.parseUrl(s));
    expect(kind('https://produto.mercadolivre.com.br/MLB-123456-capacete-_JM')?.detail).toEqual({id:'MLB123456',scope:'LISTING'});
    expect(kind('https://www.mercadolivre.com.br/capacete/p/MLB111111#wid=MLB123456')?.detail).toEqual({id:'MLB111111',scope:'CATALOG'});
    expect(kind('https://www.mercadolivre.com.br/capacete/up/MLBU111111#wid=MLB123456')?.detail).toEqual({id:'MLBU111111',scope:'CATALOG'});
    expect(kind('https://lista.mercadolivre.com.br/loja/race-tech/')?.kind).toBe('STORE');
    expect(kind('https://lista.mercadolivre.com.br/capacete')?.kind).toBe('SEARCH');
    expect(kind('https://shopee.com.br/product/100/200')?.detail).toEqual({id:'100.200',scope:'LISTING'});
    for(const url of ['https://vendedores.mercadolivre.com.br/resumo','https://mercadolivre.com.br.example.org/x','https://x@y@lista.mercadolivre.com.br/capacete','https://lista.mercadolivre.com.br:8043/capacete','http://lista.mercadolivre.com.br/capacete','https://seller.shopee.com.br/product/100/200','https://shopee.com.br/login'])expect(kind(url)).toBeNull();
  });
  it('retém a URL da aba para conferir atualidade e remove parâmetros somente do link salvo',()=>{
    const reader=browserFile('content/public-radar.js',{window:{}});
    const heading={
      innerText:'Capacete Volt',
      getClientRects:()=>[{}],
      closest:()=>null,
      getAttribute:()=>null,
    };
    const document={querySelectorAll:(selector:string)=>selector==='.ui-pdp-title'?[heading]:[]};
    const url='https://produto.mercadolivre.com.br/MLB-123456-capacete-_JM?attributes=HELMET_SIZE%3ANTY%3D#galeria';
    const r=reader.read(document,url,()=>({visibility:'visible',display:'block',opacity:'1'}));
    expect(r.sourceUrl).toBe(url);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({url:url.split('?')[0],offerMayDependOnSelection:true});
  });
  it('o leitor só responde ao painel interno no frame principal',()=>{
    let handler:any;
    const window:any={};window.top=window;
    const chrome={runtime:{id:'synthetic',getURL:(p:string)=>'chrome-extension://synthetic/'+p,onMessage:{addListener(fn:unknown){handler=fn;}}}};
    browserFile('content/public-radar.js',{chrome,window});
    for(const s of [{id:'otro',url:chrome.runtime.getURL('panel/panel.html')},{id:'synthetic',url:'https://lista.mercadolivre.com.br/capacete'},{id:'synthetic',url:chrome.runtime.getURL('panel/other.html')}])
      expect(handler({type:'MI_PUBLIC_RADAR_READ'},s,()=>{throw Error('should not respond');})).toBe(false);
  });
  it('o histórico preserva preço zero, ausências, diferenças de escopo/variante e limites',()=>{
    const row={market:'mercado_livre',scope:'LISTING',id:'MLB123456',title:'Capacete',priceCents:0,video:null,sold:[]};
    expect(panel.formatPrice(null)).toBe('Não exibido');
    expect(panel.formatPrice(0)).toMatch(/0,00/);
    expect(panel.videoText(row)).toBe('Não confirmado');
    expect(panel.labelSold(row)).toBe('Não exibido');
    expect(panel.rowKey({...row,scope:'CATALOG'})).not.toBe(panel.rowKey(row));
    expect(panel.rowKey({...row,variant:['56']})).not.toBe(panel.rowKey({...row,variant:['58']}));
    let store=panel.appendSnapshot({},row,'2026-12-03T00:01:10Z');
    store=panel.appendSnapshot(store,row,'2026-12-03T00:01:30Z');
    expect(store[panel.rowKey(row)].history).toHaveLength(1);
    for(let i=1;i<=40;i++)store=panel.appendSnapshot(store,{...row,priceCents:i},'2026-12-03T01:00:00Z');
    expect(store[panel.rowKey(row)].history).toHaveLength(30);
    expect(store[panel.rowKey(row)].history[0].priceCents).toBe(40);
    for(let i=0;i<105;i++)store=panel.appendSnapshot(store,{...row,id:'MLB'+i},new Date(Date.UTC(2026,11,4,0,i)).toISOString());
    expect(Object.keys(store)).toHaveLength(100);
  });
});

describe('radar Shopee BR: descoberta pública em /list e indícios de mídia',()=>{
  const listing='https://shopee.com.br/Capacete-Race-Tech-Hit-Monocolor-Tit%C3%A2nio-Fosco-i.399729312.22498462448';
  const url='https://shopee.com.br/list/Capacete/Race%20Tech/Titanium%20Fosco';
  const parseDom=browserFile('content/public-radar.js',{window:{MI_DOM:{hasChallenge:()=>false}}});
  const style=()=>({visibility:'visible',display:'block',opacity:'1'});
  function element(label:string,extra={}) {
    return {innerText:label,getClientRects:()=>[1],closest:()=>null,getAttribute:()=>null,...extra};
  }
  it('extrai candidato em cartão da página indexada sem atribuir preço Pix ou nota ambígua ao item',()=>{
    const anchor=element('Capacete Race Tech Hit Monocolor Titânio Fosco R$270,67 no Pix-10%4.8',{href:listing+'?extraParams=%7B%22display_model_id%22%3A239421358202%7D'});
    const duplicate=element('1. Capacete Race Tech Hit Monocolor Titânio Fosco R$284,91',{href:listing});
    const external=element('Outro capacete R$99,90',{href:'https://shopee.com.br.example.org/Outro-i.42.123'});
    const doc={querySelectorAll:(q:string)=>q.includes('a[href')?[anchor,duplicate,external]:[]};
    const r=parseDom.read(doc,url,style);
    expect(r.kind).toBe('SEARCH');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({id:'399729312.22498462448',title:'Capacete Race Tech Hit Monocolor Titânio Fosco',priceCents:null,rating:null,seller:null,sold:[],offerMayDependOnSelection:true,url:listing});
    expect(parseDom.shopeeIndexedOffer('Produto completo R$ 329,90')).toEqual({title:'Produto completo',priceCents:32990});
    expect(parseDom.shopeeIndexedOffer('Produto completo R$ 229,90 a R$ 399,90')?.priceCents).toBeNull();
    expect(parseDom.pageType(parseDom.parseUrl('https://shopee.com.br/verify/traffic/Outro-i.42.123'))).toBeNull();
  });
  it('reconhece ícone positivo anterior ao título, sem puxar nota ou contagem da loja',()=>{
    const heading=element('Capacete Race Tech Hit Monocolor Titânio Fosco');
    const clip=element('',{compareDocumentPosition:()=>4});
    const after=element('',{compareDocumentPosition:()=>2});
    for(const [icon,expected] of [[clip,'OBSERVED'],[after,null]] as const) {
      const doc={querySelectorAll:(q:string)=>q.includes('h1')?[heading]:q.startsWith('img[')?[icon]:[]};
      expect(parseDom.read(doc,listing,style).rows[0]).toMatchObject({video:expected,sold:[],rating:null,seller:null});
    }
    const signIn={querySelectorAll:(q:string)=>q.includes('h1')?[element('Login Necessário')]:[]};
    expect(parseDom.read(signIn,listing,style)).toMatchObject({rows:[],kind:null});
  });
});
