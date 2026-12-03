import { describe, expect, test } from 'vitest';
import {
  buildCompetitiveAuditReport, renderCompetitiveAuditReportCsv, renderCompetitiveAuditReportHtml, competitiveAuditCsvHeader, csvCell, withoutUnverifiedAuditRows,
  type AuditSnapshot, type AuditFact, type AuditVariant,
} from '../src/competitive/competitive-audit-report';

const now='2026-12-03T17:30:00Z';
const start='2026-12-03T16:00:00Z';
const end='2026-12-03T17:00:00Z';
const volt: AuditVariant={brand:'Race Tech',model:'Volt',color:'Preto',size:'56',finish:'Fosco',generation:'Padrão'};
const ml='https://produto.mercadolivre.com.br/MLB-';
function listing(id:string, input:Partial<AuditSnapshot>={}):AuditSnapshot {
  return {marketplace:'mercado_livre',id,scope:'seller_offer',sellerName:id, title:'Volt '+id,url:ml+id+'-volt-_JM',observedAt:now,...input};
}
function fact<T>(s:AuditSnapshot,value:T, observedAt=now, access:'public_page'|'official_public'|'own_authorized'='public_page'):AuditFact<T>{
  return {value,source:{url:s.url,observedAt,scope:s.scope,access}};
}
function withVariant(s:AuditSnapshot, v:AuditVariant):AuditSnapshot { return {...s,variant:fact(s,v)}; }
const coverage=[{marketplace:'mercado_livre',status:'complete',observed:7},{marketplace:'shopee',status:'blocked',note:'Login requerido'},{marketplace:'tiktok_shop',status:'not_run'}] as const;
const price=(s:AuditSnapshot,n:number,payment:'pix'|'other'='pix',promotion:'none'|'public'|'conditional'='none')=>fact(s,{amountCents:n,currency:'BRL',payment,promotion,appliesToVariant:true} as const);
const bucks=(s:AuditSnapshot,p:string,n:number)=>fact(s,{postalCode:p,freightCents:n,currency:'BRL'} as const);

describe('cross-market competitive audit report',()=>{
  test('Volt compares exact observed variant only and leaves Shopee blocked, TikTok Shop not run',()=>{
    const own=withVariant(listing('3789127495',{sellerName:'Race Tech'}),volt);
    own.price=price(own,50589); own.delivery=bucks(own,'01000000',1200);
    const apex=withVariant(listing('3796635669',{sellerName:'APEX'}),volt);
    apex.price=price(apex,43900); apex.delivery=bucks(apex,'01000000',800);
    apex.photos=fact(apex,['real_context']);
    const anotherSize=withVariant(listing('9876543'),{...volt,size:'62'});
    const incomplete=withVariant(listing('1234567'),{brand:'Race Tech',model:'Volt',size:'56'});
    const sameShop=withVariant(listing('1111123',{sellerName:' race tech '}),volt);
    const sho=withVariant(listing('1300.2300',{marketplace:'shopee',url:'https://shopee.com.br/Volt-i.1300.2300'}),volt);
    sho.price=price(sho,40000,'other');sho.delivery=bucks(sho,'02000000',500);
    const tt=withVariant(listing('3333',{marketplace:'tiktok_shop',url:'https://shop.tiktok.com/view/product/3333'}),volt);
    tt.price=price(tt,40500,'pix','conditional');
    const r=buildCompetitiveAuditReport({listings:[{own,candidates:[apex,anotherSize,incomplete,sameShop,sho,tt]}],coverage:[...coverage]});
    expect(r.status).toBe('partial');
    expect(r.coverage.map(c=>c.status)).toEqual(['complete','blocked','not_run']);
    const item=r.listings[0]!;
    expect(item.rivals).toHaveLength(3);
    expect(item.rivals.find(x=>x.snapshot.id===apex.id)).toMatchObject({match:'verified',priceDeltaCents:-6689,freightDeltaCents:-400});
    expect(item.rivals.find(x=>x.snapshot.id===sho.id)?.priceDeltaCents).toBeUndefined();
    expect(item.rivals.find(x=>x.snapshot.id===sho.id)?.freightDeltaCents).toBeUndefined();
    expect(item.rivals.find(x=>x.snapshot.id===tt.id)?.priceDeltaCents).toBeUndefined();
    expect(item.otherCandidates.map(a=>[a.snapshot.id,a.match])).toEqual(expect.arrayContaining([[anotherSize.id,'different'],[incomplete.id,'candidate']]));
    expect(item.otherCandidates.some(x=>x.snapshot.id===sameShop.id)).toBe(false);
  });

  test('GTIN checksum cannot override Signal size conflict; fallback needs complete attributes',()=>{
    const own=withVariant(listing('4888373192'),{...volt, model:'Signal',size:'62',gtin:'4006381333931'});
    own.listingStatus=fact(own,'paused');
    const incorrect=withVariant(listing('5555551'),{...volt,model:'Signal',size:'55/56',gtin:'4006381333931'});
    const confirmed=withVariant(listing('5555552'),{size:'62',color:'Preto',gtin:'04006381333931'});
    const sameWrongGtin1=withVariant(listing('5555553'),{gtin:'4006381333932'});
    const r=buildCompetitiveAuditReport({listings:[{own,candidates:[incorrect,confirmed,sameWrongGtin1]}],coverage:[]});
    expect(r.listings[0]!.rivals.map(x=>x.reason)).toEqual(['gtin']);
    expect(r.listings[0]!.otherCandidates.map(x=>x.reason)).toEqual(['conflicting_variant','missing_identity']);
    expect(r.listings[0]!.recommendations[0]).toContain('pausado');
    const badOwn=withVariant(own,{gtin:'4006381333932'});
    expect(buildCompetitiveAuditReport({listings:[{own:badOwn,candidates:[sameWrongGtin1]}],coverage:[]}).listings[0]!.rivals).toHaveLength(0);
  });

  test('Play shared catalog stays out of seller ranks and metrics never inherit the winning seller',()=>{
    const play={...volt,model:'Play',size:'62'};
    const own=withVariant(listing('63315935',{scope:'catalog_product',sellerName:'APEX',url:'https://www.mercadolivre.com.br/play/p/MLB63315935'}),play);
    own.sales=fact(own,{count:500,certainty:'lower_bound',window:{period:'undisclosed'}});
    const alsoCatalog=withVariant(listing('63315936',{scope:'catalog_product',sellerName:'Outro',url:'https://www.mercadolivre.com.br/play/p/MLB63315936'}),play);
    const peer=withVariant(listing('5555554'),play);
    peer.stars=fact(peer,4.8);
    peer.sales=fact(own,{count:500,certainty:'exact_displayed',window:{period:'lifetime'}});
    peer.visits=fact(peer,{count:100,certainty:'exact_displayed',window:{period:'lifetime'}},now,'own_authorized');
    const r=buildCompetitiveAuditReport({listings:[{own,candidates:[alsoCatalog,peer]}],coverage:[]});
    const item=r.listings[0]!;
    expect(item.own.sellerName).toBeUndefined();
    expect(item.rivals[0]?.snapshot).toMatchObject({sales:undefined,visits:undefined});
    expect(item.otherCandidates[0]?.reason).toBe('catalog_only');
    expect(renderCompetitiveAuditReportHtml(r)).toContain('mínimo publicado');
    expect(renderCompetitiveAuditReportHtml(r)).not.toContain('APEX');
  });

  test('caps distinct confirmed shops at five without replacing a confirmed variant with a newer wrong size',()=>{
    const own=withVariant(listing('8111110'),volt);
    const peers=Array.from({length:8},(_,i)=>withVariant(listing('811111'+(i+1),{sellerName:'Rival '+i}),volt));
    const wrong=withVariant(listing('8111111',{observedAt:'2026-12-03T18:30:00Z',sellerName:'Rival 0'}),{...volt,size:'62'});
    const dup=withVariant(listing('8311114',{sellerName:'Rival 3'}),volt);
    const r=buildCompetitiveAuditReport({listings:[{own,candidates:[...peers,wrong,dup]}],coverage:[]});
    expect(r.listings[0]?.rivals).toHaveLength(5);
    expect(r.listings[0]?.omittedVerified).toBe(3);
    expect(r.listings[0]?.rivals.some(x=>x.snapshot.id==='8111111')).toBe(true);
    expect(r.listings[0]?.otherCandidates[0]?.match).toBe('different');
  });

  test('mismatched variants appear only as references and never drive a delta',()=>{
    const fully:AuditVariant={...volt,gtin:'4006381333931',graphics:'Tech volt',kitContents:[{item:'viseira clara',quantity:1},{item:'adesivo',quantity:2}]};
    const own=withVariant(listing('8211100'),fully);
    own.price=price(own,52000);
    const peers=[
      withVariant(listing('8211101',{title:'KR vermelho diferente'}),{...fully,color:'Vermelho'}),
      withVariant(listing('8211102',{title:'KR grafismo diferente'}),{...fully,graphics:'Outro grafismo'}),
      withVariant(listing('8211103',{title:'KR kit diferente'}),{...fully,kitContents:[{item:'adesivo',quantity:1}]}),
      withVariant(listing('8211104',{title:'KR sem confirmar cor'}),{...fully,color:undefined}),
      withVariant(listing('8211105',{title:'KR sem confirmar kit'}),{...fully,kitContents:undefined}),
      withVariant(listing('8211106',{title:'KR equivalente'}),{...fully,graphics:' TECH VÓLT ',kitContents:[{item:'ADESIVO',quantity:1},{item:'viseira clara',quantity:1},{item:'adesivo',quantity:1}]}),
    ];
    peers.forEach((r,i)=>{r.price=price(r,41901+i);r.displayedPriceCents=fact(r,991001+i);});
    const report=buildCompetitiveAuditReport({listings:[{own,candidates:peers}],coverage:[...coverage]});
    expect(report.listings[0]!.rivals.map(x=>x.snapshot.title)).toEqual(['KR equivalente']);
    expect(report.listings[0]!.otherCandidates).toHaveLength(5);
    const csv=renderCompetitiveAuditReportCsv(report),html=renderCompetitiveAuditReportHtml(report);
    for(const unverified of peers.slice(0,-1)){
      expect(csv.split('\r\n').filter(x=>x.includes(unverified.title)).every(x=>x.includes('"referencia_nao_comparada"')&&!x.includes('diferenca_preco_centavos'))).toBe(true);
      expect(html.split('Referências não comparadas')[0]).not.toContain(unverified.title);
      expect(html).toContain(unverified.title);
      expect(csv).toContain(String(unverified.displayedPriceCents?.value));
      expect(csv).not.toContain(String(unverified.price?.value.amountCents));
    }
    expect(csv).toContain('"diferentes_excluidos";"3"');
    expect(csv).toContain('"sem_equivalencia_comprovada";"2"');
    expect(html).toContain('2 ainda sem equivalência comprovada');
    expect(csv).toContain('KR equivalente');
    expect(report.listings[0]!.actions).toEqual([expect.objectContaining({code:'preco_equivalente',url:peers[5]!.url,priority:'agir'})]);
    expect(html).toContain('KR equivalente');
  });

  test('historical download removes candidate rows by CSV role, not by content or physical newline',()=>{
    const row=(role:string,title:string)=>competitiveAuditCsvHeader.map((x,i)=>csvCell(i===2?role:i===7?title:'')).join(';')+'\r\n';
    const head=competitiveAuditCsvHeader.map(csvCell).join(';')+'\r\n';
    const own=row('proprio','Produto "candidato_nao_comparado"\r\nsegunda linha');
    const raw=row('candidato_nao_comparado','Rival "privado"\r\nesta linha também');
    expect(withoutUnverifiedAuditRows('\uFEFF'+head+own+raw)).toBe('\uFEFF'+head+own);
    expect(withoutUnverifiedAuditRows('\uFEFF'+head+own+raw.slice(0,-1))).toBeNull();
  });

  test('renders escaped offline HTML and formula-safe CSV with honest, source-based hourly numbers only',()=>{
    const own=withVariant(listing('8211111',{title:' =WEBSERVICE("x") <img src=x onerror=alert(1)>',sellerName:'@evil',
      url:ml+'8211111-volt-_JM?token=secret&attributes=HELMET_SIZE%3ANTY%3D'}),volt);
    own.hourly=[
      {metric:'sales',observation:fact(own,{count:0,certainty:'exact_displayed',window:{period:'range',start,end}},now,'own_authorized')},
      {metric:'visits',observation:fact(own,{count:9,certainty:'exact_displayed',window:{period:'last_30_days'}})},
    ];
    own.photos=fact(own,['studio_three_quarter']);
    const evil=withVariant(listing('8211112',{url:'https://produto.mercadolivre.com.br.evil.com/MLB-8211112-a-_JM'}),volt);
    const r=buildCompetitiveAuditReport({listings:[{own,candidates:[evil]}],coverage:[...coverage]});
    const html=renderCompetitiveAuditReportHtml(r),csv=renderCompetitiveAuditReportCsv(r);
    expect(html).toContain('Estúdio 3/4');
    expect(html).toContain('Vídeo (sinal de clipe)</dt><dd>Não verificado');
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('token=secret');
    expect(html).not.toContain('evil.com');
    expect(html).toContain('attributes=HELMET_SIZE%3ANTY%3D');
    expect(csv.startsWith('\uFEFF"tipo_registro";')).toBe(true);
    expect(csv).toContain('"\'=WEBSERVICE(""x"")');
    expect(csv).toContain('"\'@evil"');
    expect(csv).toContain('"vendas_por_hora";"0";"exact_displayed";"range";"'+start+'";"'+end+'"');
    expect(csv).not.toContain('visitas_por_hora');
    expect(csv).toContain('"vendas";"";"nao_verificado"');
    expect(csv).not.toContain('token=secret');
  });
});
