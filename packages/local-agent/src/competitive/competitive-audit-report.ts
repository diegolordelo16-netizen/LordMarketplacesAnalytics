import { findJoomPulseEstimates, normalizeJoomPulseEstimate, type JoomPulseEstimate } from './joompulse-estimates';

/**
 * Pure report layer: it consumes verified, normalized snapshots, never visits a marketplace,
 * approves a match, estimates traffic, or modifies the existing competitor history.
 */
export type AuditMarketplace = 'mercado_livre' | 'shopee' | 'tiktok_shop';
export type AuditScope = 'seller_offer' | 'catalog_product';
export type AuditCoverage = {
  marketplace: AuditMarketplace;
  status: 'complete' | 'partial' | 'blocked' | 'not_run';
  observed?: number;
  /** State what was attempted; incomplete pages are never interpreted as an entire catalogue. */
  note?: string;
};
export type AuditEvidence = {
  url: string;
  observedAt: string;
  scope: AuditScope;
  access: 'public_page' | 'official_public' | 'own_authorized';
};
export type AuditFact<T> = { value: T; source: AuditEvidence };
export type AuditWindow = { period: 'lifetime' | 'last_30_days' | 'undisclosed' } |
  { period: 'range'; start: string; end: string };
export type AuditCount = {
  count: number;
  certainty: 'exact_displayed' | 'lower_bound' | 'rounded' | 'estimate';
  window: AuditWindow;
};
export type AuditPrice = {
  amountCents: number;
  currency: 'BRL';
  payment: 'pix' | 'other';
  promotion: 'none' | 'public' | 'conditional';
  /** Explicit observation that this offer price refers to the identified variant. */
  appliesToVariant: true;
};
export type AuditDelivery = { postalCode: string; freightCents: number; currency: 'BRL'; businessDays?: number };
export type AuditVariant = {
  brand?: string; model?: string; color?: string; size?: string; finish?: string; generation?: string;
  /** Variant graphics from an explicit model/variant field, not inferred from photo styling or SEO title. */
  graphics?: string;
  /** Canonical part identifiers and quantities actually included. Missing is unknown; [] explicitly means no supplemental kit content. */
  kitContents?: { item: string; quantity: number }[];
  /** Code read from the identified variant, not a candidate code or a family-level identifier. */
  gtin?: string;
};
export type AuditPhotoStyle = 'studio_three_quarter' | 'profile' | 'front' | 'close' |
  'real_context' | 'worn_by_person' | 'size_guide';
export type AuditSnapshot = {
  marketplace: AuditMarketplace;
  id: string;
  scope: AuditScope;
  sellerId?: string;
  sellerName?: string;
  title: string;
  url: string;
  observedAt: string;
  variant?: AuditFact<AuditVariant>;
  sales?: AuditFact<AuditCount>;
  visits?: AuditFact<AuditCount>;
  /** Explicit one-hour buckets from the source. Never derived from sold badges or longer windows. */
  hourly?: { metric: 'sales' | 'visits'; observation: AuditFact<AuditCount> }[];
  stars?: AuditFact<number>;
  reviews?: AuditFact<AuditCount>;
  price?: AuditFact<AuditPrice>;
  /** Public card price without verified payment or variant terms; never used for a price delta. */
  displayedPriceCents?: AuditFact<number>;
  listingStatus?: AuditFact<'active' | 'paused' | 'unavailable'>;
  delivery?: AuditFact<AuditDelivery>;
  buyBox?: AuditFact<'won' | 'lost' | 'listed' | 'not_applicable'>;
  position?: AuditFact<{ order: number; sponsorship: 'organic' | 'sponsored' | 'unknown' }>;
  description?: AuditFact<string>;
  sizeGuide?: AuditFact<'observed' | 'not_seen_in_checked_section'>;
  contents?: AuditFact<string>;
  fitInstructions?: AuditFact<string>;
  photos?: AuditFact<AuditPhotoStyle[]>;
  /** Positive signal only. Missing evidence means unknown, not that the listing has no video. */
  clip?: AuditFact<'observed'>;
};
export type AuditListingInput = { own: AuditSnapshot; candidates: AuditSnapshot[]; joomPulse?: JoomPulseEstimate[] };
export type AuditReportInput = { listings: AuditListingInput[]; coverage: AuditCoverage[] };
type MatchReason = 'gtin' | 'attributes' | 'missing_identity' | 'conflicting_variant' | 'catalog_only' | 'seller_unverified';
type Rival = { snapshot: AuditSnapshot; match: 'verified' | 'candidate' | 'different'; reason: MatchReason; priceDeltaCents?: number; freightDeltaCents?: number };
type AuditAction={code:string; market:AuditMarketplace; priority:'agir'|'confirmar'; label:string; next:string; url:string; at:string};
type AuditListing = { actions:AuditAction[]; joomPulse:(JoomPulseEstimate&{ title:string })[]; own: AuditSnapshot; rivals: Rival[]; otherCandidates: Rival[]; omittedVerified: number; recommendations: string[] };
export type CompetitiveAuditReport = {
  schemaVersion: 1;
  status: 'generated' | 'partial' | 'blocked';
  coverage: AuditCoverage[];
  listings: AuditListing[];
  omittedInvalidListings: number;
};
const markets: AuditMarketplace[] = ['mercado_livre','shopee','tiktok_shop'];
const hosts: Record<AuditMarketplace, Set<string>> = {
  mercado_livre: new Set(['mercadolivre.com.br','www.mercadolivre.com.br','produto.mercadolivre.com.br','lista.mercadolivre.com.br','api.mercadolibre.com']),
  shopee: new Set(['shopee.com.br','www.shopee.com.br','seller.shopee.com.br','partner.shopeemobile.com','openplatform.shopee.com.br']),
  tiktok_shop: new Set(['shop.tiktok.com','www.tiktok.com','tiktokshop.com','www.tiktokshop.com','shop.tiktok.com.br','seller-br.tiktok.com','open-api.tiktokglobalshop.com']),
};
const normalize = (s = '') => s.normalize('NFKD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/\s+/g,' ');
const positiveInt = (v: number) => Number.isSafeInteger(v) && v >= 0;
const iso = (s: string) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s));
const maxMetricLag = 24*60*60*1000;

function cleanUrl(value: string, market: AuditMarketplace, offerLink = false): string | undefined {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !hosts[market]?.has(u.hostname)) return;
    const attrs = offerLink && market==='mercado_livre' ? u.searchParams.get('attributes') : null;
    const term = u.pathname.replace(/\/$/,'')==='/search' && market==='shopee' ? u.searchParams.get('keyword') : null;
    u.search = '';
    u.hash = '';
    if (term && term.length<=120 && /^[\p{L}\p{N} +().,_-]+$/u.test(term)) u.searchParams.set('keyword',term);
    if (attrs && attrs.length < 300 && /^(?:[A-Z_]+:[A-Za-z\d+/=]+)(?:,[A-Z_]+:[A-Za-z\d+/=]+)*$/.test(attrs)) u.searchParams.set('attributes', attrs);
    return u.toString();
  } catch { return undefined; }
}

function validityWindow(w: AuditWindow): boolean {
  return w.period==='range' ? iso(w.start) && iso(w.end) && Date.parse(w.end) > Date.parse(w.start) :
    ['lifetime','last_30_days','undisclosed'].includes(w.period);
}
const validCount = (v: AuditCount) => positiveInt(v.count) && ['exact_displayed','lower_bound','rounded','estimate'].includes(v.certainty) && validityWindow(v.window);
const validPrice = (v: AuditPrice) => positiveInt(v.amountCents) && v.amountCents > 0 && v.currency==='BRL' && ['pix','other'].includes(v.payment) &&
  ['none','public','conditional'].includes(v.promotion) && v.appliesToVariant===true;
const validDelivery = (v: AuditDelivery) => /^\d{8}$/.test(v.postalCode) && positiveInt(v.freightCents) && v.currency==='BRL' && (v.businessDays===undefined || positiveInt(v.businessDays));

function cleanSnapshot(s: AuditSnapshot, ours: boolean): AuditSnapshot | undefined {
  const url = cleanUrl(s.url,s.marketplace,true);
  if(!url || !s.title?.trim() || !s.id?.trim() || !iso(s.observedAt) || !['seller_offer','catalog_product'].includes(s.scope)) return;
  const fact = <T>(f: AuditFact<T>|undefined, good: (v: T)=>boolean): AuditFact<T>|undefined => {
    if(!f || !f.source || f.source.scope!==s.scope || !iso(f.source.observedAt) || !good(f.value) ||
      !['public_page','official_public','own_authorized'].includes(f.source.access) ||
      (!ours && f.source.access==='own_authorized')) return;
    const evidence = cleanUrl(f.source.url,s.marketplace);
    return evidence ? {value:f.value,source:{url:evidence,scope:f.source.scope,observedAt:f.source.observedAt,access:f.source.access}} : undefined;
  };
  const hourly: NonNullable<AuditSnapshot['hourly']> = [];
  const seenHours = new Set<string>();
  for (const row of s.hourly ?? []) {
    if(row.metric!=='visits' && row.metric!=='sales') continue;
    const observation = fact(row.observation,c=>validCount(c) && c.window.period==='range' && Date.parse(c.window.end)-Date.parse(c.window.start)===3600000);
    if (observation && observation.value.window.period==='range') {
      const key = row.metric+'|'+Date.parse(observation.value.window.start);
      if (!seenHours.has(key)) { seenHours.add(key); hourly.push({metric:row.metric,observation}); }
    }
  }
  return {
    marketplace:s.marketplace,id:s.id.trim(),scope:s.scope,sellerId:s.scope==='seller_offer'?s.sellerId?.trim():undefined,
    sellerName:s.scope==='seller_offer'?s.sellerName?.trim():undefined,title:s.title.trim(),url,observedAt:s.observedAt,
    variant:fact(s.variant,validVariant),
    sales:fact(s.sales,validCount), visits:fact(s.visits,validCount),hourly,
    stars:fact(s.stars,v=>Number.isFinite(v)&&v>=0&&v<=5),reviews:fact(s.reviews,validCount),
    price:fact(s.price,validPrice),displayedPriceCents:fact(s.displayedPriceCents,positiveInt),delivery:fact(s.delivery,validDelivery),
    listingStatus:fact(s.listingStatus,v=>['active','paused','unavailable'].includes(v)),
    buyBox:fact(s.buyBox,v=>['won','lost','listed','not_applicable'].includes(v)),
    position:fact(s.position,v=>Number.isSafeInteger(v.order)&&v.order>0&&['organic','sponsored','unknown'].includes(v.sponsorship)),
    description:fact(s.description,v=>typeof v==='string'&&v.trim().length>0),
    contents:fact(s.contents,v=>typeof v==='string'&&v.trim().length>0),
    fitInstructions:fact(s.fitInstructions,v=>typeof v==='string'&&v.trim().length>0),
    sizeGuide:fact(s.sizeGuide,v=>v==='observed'||v==='not_seen_in_checked_section'),
    photos:fact(s.photos,v=>Array.isArray(v)&&v.length>0&&v.every(x=>Object.hasOwn(photoLabels,x))),
    clip:fact(s.clip,v=>v==='observed')
  };
}

/** Only GTIN lengths used by GS1; checksum protects the fallback from malformed exact matches. */
function validGtin(code?: string): string | undefined {
  if (!code || !/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code) || /^0+$/.test(code)) return;
  const digits = [...code].reverse().map(Number);
  const total = digits.slice(1).reduce((a,d,i)=>a+d*(i%2===0?3:1),0);
  if((10-total%10)%10===digits[0]) return code.padStart(14,'0');
}
const variantKeys = ['brand','model','color','size','finish','generation'] as const;
const explicitlyKnown = [...variantKeys,'graphics'] as const;
const validText=(v:unknown)=>typeof v==='string'&&!!normalize(v)&&v.length<=160;
function validVariant(v:AuditVariant):boolean{
  return !!v&&typeof v==='object'&&explicitlyKnown.every(k=>v[k]===undefined||validText(v[k]))&&
    (v.gtin===undefined||typeof v.gtin==='string')&&
    (v.kitContents===undefined||Array.isArray(v.kitContents)&&v.kitContents.length<=60&&v.kitContents.every(x=>
      !!x&&validText(x.item)&&Number.isSafeInteger(x.quantity)&&x.quantity>0&&x.quantity<=1000));
}
function kitKey(v:AuditVariant):string|undefined{
  if(!v.kitContents)return;
  const counts=new Map<string,number>();
  for(const item of v.kitContents){
    const id=normalize(item.item);
    counts.set(id,(counts.get(id)??0)+item.quantity);
  }
  return JSON.stringify([...counts.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0));
}
const kitText=(v:AuditVariant)=>v.kitContents?.length?v.kitContents.map(x=>x.item+' × '+x.quantity).join(' | '):'Sem itens adicionais';
const sameProductCaveat='Variante, oferta ou loja sem equivalência comprovada não entra na comparação; ausência de comprovação não significa ausência de concorrentes.';

function compareVariant(own: AuditSnapshot, other: AuditSnapshot): Pick<Rival,'match'|'reason'> {
  const a=own.variant?.value,b=other.variant?.value;
  if(!a||!b) return {match:'candidate',reason:'missing_identity'};
  const ak=kitKey(a),bk=kitKey(b);
  const conflict = explicitlyKnown.some(k=>a[k] && b[k] && normalize(a[k])!==normalize(b[k])) ||
    (ak!==undefined&&bk!==undefined&&ak!==bk);
  const ga=validGtin(a.gtin),gb=validGtin(b.gtin);
  if(conflict || (ga&&gb&&ga!==gb)) return {match:'different',reason:'conflicting_variant'};
  // Matching a catalogue product does not establish a distinct seller's offer.
  if(other.scope==='catalog_product') return {match:'candidate',reason:'catalog_only'};
  if(!other.sellerId && !other.sellerName) return {match:'candidate',reason:'seller_unverified'};
  // The user needs the actual color, not a guess from shared marketplace UPCs.
  // Structured "não aplicável" is accepted by the same equality test.
  if(!normalize(a.color)||!normalize(b.color)||(ak===undefined)!==(bk===undefined)||!!a.graphics!==!!b.graphics)
    return {match:'candidate',reason:'missing_identity'};
  if(ga&&gb&&ga===gb) return {match:'verified',reason:'gtin'};
  // No inferred N/A: explicitly use the same canonical attribute (e.g. "não aplicável"), or use a validated GTIN.
  if(variantKeys.every(k=>normalize(a[k])&&normalize(a[k])===normalize(b[k]))) return {match:'verified',reason:'attributes'};
  return {match:'candidate',reason:'missing_identity'};
}

function sameTime(a:string,b:string):boolean { return Math.abs(Date.parse(a)-Date.parse(b)) <= maxMetricLag; }
function equalPriceConditions(a: AuditSnapshot, b: AuditSnapshot): boolean {
  const aa=a.price,bb=b.price;
  return a.scope==='seller_offer' && b.scope==='seller_offer' && !!aa && !!bb &&
    aa.value.payment===bb.value.payment && aa.value.currency===bb.value.currency &&
    aa.value.promotion===bb.value.promotion && aa.value.promotion==='none' &&
    sameTime(aa.source.observedAt,bb.source.observedAt);
}
function equalDeliveryConditions(a:AuditSnapshot,b:AuditSnapshot):boolean {
  const aa=a.delivery,bb=b.delivery;
  return a.scope==='seller_offer' && b.scope==='seller_offer' && !!aa && !!bb &&
    aa.value.currency===bb.value.currency && aa.value.postalCode===bb.value.postalCode &&
    sameTime(aa.source.observedAt,bb.source.observedAt);
}

const key = (s:AuditSnapshot) => [s.marketplace,s.scope,s.id].join('|');
function variantKey(s:AuditSnapshot):string {
  const identity=s.variant?.value;
  return key(s)+'|'+JSON.stringify(identity?[validGtin(identity.gtin)??'',...explicitlyKnown.map(k=>normalize(identity[k])),kitKey(identity)]:[]);
}
function sameSeller(a:AuditSnapshot,b:AuditSnapshot):boolean {
  if(a.marketplace!==b.marketplace || a.scope!=='seller_offer'||b.scope!=='seller_offer') return false;
  if (a.sellerId && b.sellerId) return normalize(a.sellerId)===normalize(b.sellerId);
  return !!a.sellerName && !!b.sellerName && normalize(a.sellerName)===normalize(b.sellerName);
}
function recommend(own:AuditSnapshot,rivals:Rival[]):string[] {
  const text:string[]=[];
  if(own.listingStatus?.value==='paused') text.push('Anúncio pausado no recorte. Localizar a oferta ativa correspondente antes de comparar desempenho.');
  if (!rivals.length) text.push('Validar os identificadores da variante antes de tirar conclusões sobre concorrentes.');
  if(own.sizeGuide?.value==='not_seen_in_checked_section') text.push('Conferir se a galeria e a descrição mostram medidas em cm e como medir.');
  if(own.photos && !own.photos.value.includes('worn_by_person') && rivals.some(r=>r.snapshot.photos?.value.includes('worn_by_person')))
    text.push('Avaliar uma foto em pessoa como complemento de escala; não é prova de ajuste nem de mais vendas.');
  if(!own.clip && rivals.some(r=>r.snapshot.clip?.value==='observed'))
    text.push('Verificar se a sua galeria já tem clipe antes de considerar um vídeo demonstrativo.');
  if(rivals.some(r=>r.priceDeltaCents!==undefined && r.priceDeltaCents<0))
    text.push('Checar o preço e o frete totais nas mesmas condições. A diferença observada não prova perda de vendas.');
  if(!text.length)text.push('Revisar a cobertura e repetir o levantamento com a mesma variante antes de mudar o anúncio.');
  return text;
}
function opportunities(own:AuditSnapshot,rivals:Rival[],references:Rival[]):AuditAction[]{
  const result:AuditAction[]=[];
  const add=(code:string,priority:AuditAction['priority'],label:string,next:string,source:{url:string;observedAt:string}=own,market=own.marketplace)=>
    result.push({code,market,priority,label,next,url:source.url,at:source.observedAt});
  const lower=rivals.filter(r=>(r.priceDeltaCents??0)<0).sort((a,b)=>a.priceDeltaCents!-b.priceDeltaCents!)[0];
  if(lower) add('preco_equivalente','agir','Rival '+(lower.snapshot.sellerName||'verificado')+' cobra '+mny(-lower.priceDeltaCents!)+' a menos ('+(lower.snapshot.price!.value.payment==='pix'?'Pix':'outro pagamento')+').','Confira frete e margem total antes de alterar o preço.',lower.snapshot.price!.source,lower.snapshot.marketplace);
  if(own.listingStatus?.value==='paused') add('anuncio_pausado','agir','O anúncio apareceu pausado no recorte.','Verifique estoque e condições antes de reativar.',own.listingStatus.source);
  if(own.sizeGuide?.value==='not_seen_in_checked_section') add('guia_medidas','agir','Guia de medidas não visto no trecho conferido.','Conferir a galeria e explicitar medidas e como medir.',own.sizeGuide.source);
  const photo=rivals.find(r=>r.snapshot.photos?.value.includes('worn_by_person'));
  if(photo && own.photos && !own.photos.value.includes('worn_by_person'))
    add('foto_escala','agir','Um rival equivalente mostra o produto em uso; a amostra própria não.','Teste uma foto em pessoa para explicar escala e encaixe.',photo.snapshot.photos!.source,photo.snapshot.marketplace);
  const clip=rivals.find(r=>r.snapshot.clip?.value==='observed');
  if(clip && !own.clip) add('verificar_video','confirmar','Um rival equivalente tem sinal de clipe. O anúncio próprio não teve clipe confirmado.','Conferir a galeria e, se faltar, testar vídeo demonstrativo.',clip.snapshot.clip!.source,clip.snapshot.marketplace);
  if(!rivals.length && references.length) add('confirmar_variante','confirmar','Há referências públicas, mas nenhum equivalente confirmado.','Abra as referências e confira loja, cor/grafismo, tamanho e conteúdo do kit antes de comparar.',references.find(r=>r.match==='candidate')?.snapshot??references[0]!.snapshot,(references.find(r=>r.match==='candidate')??references[0]!).snapshot.marketplace);
  if(!rivals.length && !references.length) add('ampliar_coleta','confirmar','Nenhum concorrente válido foi observado neste recorte.','Amplie a busca; não interprete o recorte como ausência de concorrentes.');
  return result;
}
export function buildCompetitiveAuditReport(input:AuditReportInput):CompetitiveAuditReport {
  const coverage:AuditCoverage[]=markets.map(marketplace=>{
    const entries=input.coverage.filter(x=>x.marketplace===marketplace);
    return entries.length===1 && ['complete','partial','blocked','not_run'].includes(entries[0]!.status)
      ? {marketplace,status:entries[0]!.status,observed:positiveInt(entries[0]!.observed??-1)?entries[0]!.observed:undefined,note:entries[0]!.note}
      : {marketplace,status:'not_run',note:entries.length>1?'Cobertura conflitante.':undefined};
  });
  let omittedInvalidListings=0;
  const listings:AuditListing[]=[];
  for(const item of input.listings){
    const own=cleanSnapshot(item.own,true);
    if(!own){omittedInvalidListings++;continue;}
    const distinct=new Map<string,AuditSnapshot>();
    for(const raw of item.candidates){
      const s=cleanSnapshot(raw,false);
      if(!s||key(s)===key(own)||sameSeller(s,own))continue;
      const k=variantKey(s),prior=distinct.get(k);
      if(!prior || Date.parse(s.observedAt)>Date.parse(prior.observedAt)) distinct.set(k,s);
    }
    const pairs=[...distinct.values()].map((snapshot):Rival=>{
      const match=compareVariant(own,snapshot);
      return {snapshot,...match,
        priceDeltaCents:match.match==='verified'&&equalPriceConditions(own,snapshot)?snapshot.price!.value.amountCents-own.price!.value.amountCents:undefined,
        freightDeltaCents:match.match==='verified'&&equalDeliveryConditions(own,snapshot)?snapshot.delivery!.value.freightCents-own.delivery!.value.freightCents:undefined};
    });
    // No sales-based rank: published counts may have different time windows and scopes.
    pairs.sort((a,b)=>Date.parse(b.snapshot.observedAt)-Date.parse(a.snapshot.observedAt)||key(a.snapshot).localeCompare(key(b.snapshot)));
    const verified=pairs.filter(p=>p.match==='verified').filter((p,i,all)=>!all.slice(0,i).some(prior=>sameSeller(p.snapshot,prior.snapshot)||key(p.snapshot)===key(prior.snapshot)));
    const rivals=verified.slice(0,5);
    const otherCandidates=pairs.filter(p=>p.match!=='verified');
    // A provider hint never creates or verifies a rival and never affects business recommendations.
    const byOffer=new Map(pairs.filter(r=>r.snapshot.scope==='seller_offer').map(r=>[r.snapshot.marketplace+'|'+r.snapshot.id,r.snapshot]));
    const joomPulse=findJoomPulseEstimates(item.joomPulse??[]).flatMap(x=>{
      const offer=byOffer.get(x.marketplace+'|'+x.listingId);
      return offer&&normalizeJoomPulseEstimate({...x,listingUrl:offer.url})?[{...x,title:offer.title}]:[];
    });
    listings.push({own,rivals,otherCandidates,joomPulse,actions:opportunities(own,rivals,otherCandidates),omittedVerified:Math.max(0,verified.length-5),recommendations:recommend(own,rivals)});
  }
  const status=!listings.length && coverage.some(c=>c.status==='blocked')?'blocked':
    !listings.length||omittedInvalidListings>0||listings.some(l=>!l.rivals.length)||coverage.some(c=>c.status!=='complete')?'partial':'generated';
  return {schemaVersion:1,status,coverage,listings,omittedInvalidListings};
}

const photoLabels:Record<AuditPhotoStyle,string>={studio_three_quarter:'Estúdio 3/4',profile:'Perfil',front:'Frente',close:'Close',
  real_context:'Contexto de uso',worn_by_person:'Em pessoa',size_guide:'Guia de medidas'};
const marketLabel:Record<AuditMarketplace,string>={mercado_livre:'Mercado Livre',shopee:'Shopee',tiktok_shop:'TikTok Shop'};
const scopeLabel:Record<AuditScope,string>={seller_offer:'Oferta do lojista',catalog_product:'Catálogo (não atribuir ao lojista)'};
const coverLabel:Record<AuditCoverage['status'],string>={complete:'Completo no recorte',partial:'Parcial',blocked:'Bloqueado',not_run:'Não executado'};
const reportLabel:Record<CompetitiveAuditReport['status'],string>={generated:'Gerado',partial:'Parcial',blocked:'Bloqueado'};
const matchLabel:Record<MatchReason,string>={gtin:'GTIN da variante',attributes:'Atributos da variante',catalog_only:'Ficha de catálogo, sem oferta confirmada',
  missing_identity:'Variante não confirmada',conflicting_variant:'Atributos ou GTIN diferentes',seller_unverified:'Lojista não identificado'};
const certaintyLabel:Record<AuditCount['certainty'],string>={exact_displayed:'contagem exibida',lower_bound:'mínimo publicado',rounded:'arredondado',estimate:'estimativa informada'};
const windowText=(w:AuditWindow)=>w.period==='range'?w.start+' a '+w.end:
  ({lifetime:'acumulado',last_30_days:'últimos 30 dias',undisclosed:'período não informado'})[w.period];
const countText=(v:AuditCount)=>v.count.toLocaleString('pt-BR')+' · '+certaintyLabel[v.certainty]+' · '+windowText(v.window);
const mny=(n:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
const absent='Não verificado';
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);
const urlHtml=(u:string,label:string,market:AuditMarketplace,keepVariant=false)=>{const clean=cleanUrl(u,market,keepVariant);return clean?`<a rel="noopener noreferrer" href="${esc(clean)}">${esc(label)}</a>`:esc(label);};

function htmlFact<T>(market:AuditMarketplace, f:AuditFact<T>|undefined, fmt:(v:T)=>string):string {
  if(!f) return absent;
  return esc(fmt(f.value))+' <small>('+urlHtml(f.source.url,'fonte',market)+' · '+esc(f.source.observedAt)+')</small>';
}
function htmlSnapshot(s:AuditSnapshot, label:string):string {
  const desc=htmlFact(s.marketplace,s.description,v=>v.slice(0,500));
  const field=<T>(title:string,f:AuditFact<T>|undefined,fmt:(v:T)=>string)=>
    '<dt>'+esc(title)+'</dt><dd>'+htmlFact(s.marketplace,f,fmt)+'</dd>';
  const optionalHours=(s.hourly??[]).map(h=>field(h.metric==='sales'?'Vendas por hora':'Visitas por hora',h.observation,countText)).join('');
  return '<section class="offer"><h3>'+esc(label)+': '+urlHtml(s.url,s.title,s.marketplace,true)+'</h3>'+
    '<p>'+esc(marketLabel[s.marketplace])+' · '+esc(scopeLabel[s.scope])+(s.sellerName?' · '+esc(s.sellerName):'')+' · '+esc(s.observedAt)+'</p><dl>'+
    field('Variante',s.variant,v=>variantKeys.map(k=>v[k]).filter(Boolean).join(' · ') + (v.gtin?' · GTIN '+v.gtin:''))+
    field('Grafismo da variante',s.variant?.value.graphics?s.variant:undefined,v=>v.graphics!)+
    field('Itens do kit identificados',s.variant?.value.kitContents!==undefined?s.variant:undefined,kitText)+
    field('Estado do anúncio',s.listingStatus,v=>({active:'Ativo',paused:'Pausado',unavailable:'Indisponível'})[v])+
    field('Preço',s.price,v=>mny(v.amountCents)+' · '+(v.payment==='pix'?'Pix':'outro pagamento')+' · '+({none:'sem condição promocional',public:'promoção pública',conditional:'promoção condicional'}[v.promotion]))+
    field('Preço de vitrine (condições não verificadas)',s.displayedPriceCents,mny)+
    field('Frete no CEP consultado',s.delivery,v=>mny(v.freightCents)+(v.businessDays===undefined?'':' · '+v.businessDays+' dias úteis'))+
    field('Vendas',s.sales,countText)+field('Visitas',s.visits,countText)+field('Estrelas',s.stars,v=>v.toLocaleString('pt-BR'))+field('Avaliações',s.reviews,countText)+
    field('Posição observada',s.position,v=>v.order+' · '+({organic:'orgânico',sponsored:'patrocinado',unknown:'patrocínio não verificado'}[v.sponsorship]))+
    field('Oferta principal (Buy Box)',s.buyBox,v=>({won:'vencedora',lost:'não vencedora',listed:'listada',not_applicable:'não se aplica'})[v])+
    '<dt>Descrição (trecho)</dt><dd>'+desc+'</dd>'+
    field('Conteúdo da caixa',s.contents,v=>v.slice(0,500))+field('Como medir / ajuste',s.fitInstructions,v=>v.slice(0,500))+
    field('Guia de medidas',s.sizeGuide,v=>v==='observed'?'Observado':'Não visto no trecho conferido')+
    field('Estilos das fotos',s.photos,v=>v.map(p=>photoLabels[p]).join(', '))+
    field('Vídeo (sinal de clipe)',s.clip,()=> 'Sinal observado')+optionalHours+'</dl></section>';
}

export function renderCompetitiveAuditReportHtml(report:CompetitiveAuditReport):string {
  const cover=report.coverage.map(c=>'<li>'+esc(marketLabel[c.marketplace])+': <b>'+esc(coverLabel[c.status])+'</b>'+
    (c.observed===undefined?'':' ('+esc(c.observed)+' observações)')+(c.note?' · '+esc(c.note):'')+'</li>').join('');
  const listings=report.listings.map(({own,rivals,otherCandidates,omittedVerified,recommendations,actions,joomPulse})=>{
    const matches=rivals.map(r=>'<li><p><b>'+esc(matchLabel[r.reason])+'</b>'+
      (r.priceDeltaCents===undefined?' · Preço não comparado em condições equivalentes.':' · Diferença de preço (rival menos próprio): '+esc(mny(r.priceDeltaCents)))+
      (r.freightDeltaCents===undefined?'':' · Diferença de frete, mesmo CEP: '+esc(mny(r.freightDeltaCents)))+'</p>'+
      htmlSnapshot(r.snapshot,'Concorrente verificado')+'</li>').join('');
    const different=otherCandidates.filter(c=>c.match==='different').length;
    const unconfirmed=otherCandidates.length-different;
    return '<article>'+htmlSnapshot(own,'Nosso anúncio')+
      '<h3>Concorrentes equivalentes</h3>'+(matches?'<ul class="rivals">'+matches+'</ul>':'<p>Nenhum concorrente equivalente verificado no recorte.</p>')+
      (omittedVerified?'<p>Mais '+omittedVerified+' concorrentes verificados não exibidos (limite de cinco).</p>':'')+
      '<p>'+esc(sameProductCaveat)+(different||unconfirmed?' '+different+' referência(s) incompatível(is); '+unconfirmed+' ainda sem equivalência comprovada.':'')+'</p>'+
      (actions.length?'<h3>Onde agir primeiro</h3><ol>'+actions.map(a=>'<li><b>'+esc(a.label)+'</b> '+esc(a.next)+' '+urlHtml(a.url,'Fonte',a.market,true)+'</li>').join('')+'</ol>':'')+
      (otherCandidates.length?'<h3>Referências não comparadas</h3><ul>'+otherCandidates.map(r=>'<li>'+urlHtml(r.snapshot.url,r.snapshot.title,r.snapshot.marketplace,true)+' · '+esc(r.snapshot.sellerName||'Loja não confirmada')+' · '+esc(matchLabel[r.reason])+'</li>').join('')+'</ul>':'')+
      (joomPulse.length?'<h3>JoomPulse: estimativas externas</h3><p>Não são pedidos reais nem receita perdida. As janelas dos marketplaces não são somadas.</p><ul>'+
        joomPulse.map(x=>'<li>'+esc(marketLabel[x.marketplace])+' · '+urlHtml(x.listingUrl,x.title,x.marketplace)+' · '+esc(x.start+' a '+x.end)+
          (x.estimatedUnits===undefined?'':' · '+esc(x.estimatedUnits)+' unidades estimadas')+
          (x.estimatedRevenueCents===undefined?'':' · '+esc(mny(x.estimatedRevenueCents))+' de receita estimada')+
          ' · consultado em '+esc(x.observedAt)+'</li>').join('')+'</ul>':'')+
      '<h3>Recomendações</h3><ul>'+recommendations.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></article>';
  }).join('');
  return '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>Relatório de concorrência</title><style>'+
    'body{font:15px/1.5 system-ui,sans-serif;color:#12233a;max-width:1120px;margin:2rem auto;padding:0 1rem;background:#f5f7fb}article{background:#fff;padding:1rem 1.4rem;margin:1rem 0;border:1px solid #dee6ef;border-radius:12px}.offer{padding:.5rem 1rem;border-left:3px solid #27778a;background:#f4f8fb;margin-bottom:1rem}a{color:#0d6680}dt{font-weight:700}dd{margin:0 0 .4rem;overflow-wrap:anywhere}dl{display:grid;grid-template-columns:minmax(8rem,18rem) minmax(0,1fr);gap:.2rem .8rem}.rivals{padding-left:1rem}small{color:#345}.coverage{background:#e6f1f7;padding:1rem 2rem}h3{margin-bottom:.35rem}@media(max-width:620px){dl{display:block}}@media print{body{background:white}article+article{break-before:page}.offer{break-inside:avoid}}'+
    '</style><body><header><h1>Relatório de concorrência</h1><p><b>'+esc(reportLabel[report.status])+'</b> · '+report.listings.length+' anúncios próprios.</p>'+
    '<p>Contagem publicada, mínimo e estimativa são sinais distintos. Catálogo não é vendedor. Ausência de dado não significa zero. A ordem observada não garante ranking permanente.</p></header>'+
    '<div class="coverage"><h2>Cobertura por marketplace</h2><ul>'+cover+'</ul>'+
    (report.omittedInvalidListings?'<p>'+report.omittedInvalidListings+' anúncio(s) próprio(s) sem dados básicos válidos.</p>':'')+'</div>'+
    listings+'</body></html>';
}

type CsvCell = string | number;
export const csvCell=(v:CsvCell)=> {
  const raw=String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
  // CSV quotes alone do not disable spreadsheet formulas. Numeric values produced by our
  // own arithmetic may remain numeric; user/marketplace text must be neutralized.
  const safe=typeof v==='string' && (/^[\s\uFEFF]*[=+\-@]/u.test(raw)||/^[\t\r\n]/.test(raw))?"'"+raw:raw;
  return '"'+safe.replace(/"/g,'""')+'"';
};

export const competitiveAuditCsvHeader=['tipo_registro','id_proprio','papel','plataforma','escopo','id','loja','titulo','anuncio_url','observado_em',
  'situacao','fundamento','metrica','valor','qualificador','periodo','inicio','fim','fonte_url','fonte_observada_em','observacao'] as const;

/**
 * Spreadsheet-friendly, stable long-form format (UTF-8 BOM, semicolon, CRLF).
 * Each metric, each explicit hourly bucket, and each marketplace coverage status get their own row.
 */
export function renderCompetitiveAuditReportCsv(report:CompetitiveAuditReport):string {
  const lines:CsvCell[][]=[[...competitiveAuditCsvHeader]];
  for (const c of report.coverage) lines.push(['cobertura','','',marketLabel[c.marketplace],'','','','','','',c.status,'','observacoes',c.observed??'','','','','','','',c.note??'']);
  for(const listing of report.listings){
    const emit=(s:AuditSnapshot, role:string, status:string, reason:string, r?:Rival)=>{
      const prefix:CsvCell[]=['dado',listing.own.id,role,marketLabel[s.marketplace],s.scope,s.id,s.sellerName??'',s.title,s.url,s.observedAt,status,reason];
      const add=<T>(metric:string,f:AuditFact<T>|undefined,fmt:(v:T)=>CsvCell,qualifier='',period='',start='',end='',note='')=>
        lines.push([...prefix,metric,f?fmt(f.value):'',f?qualifier:'nao_verificado',period,start,end,f?.source.url??'',f?.source.observedAt??'',note]);
      const count=(name:string,f:AuditFact<AuditCount>|undefined)=>{
        const w=f?.value.window;
        add(name,f,x=>x.count,f?.value.certainty,w?.period,w?.period==='range'?w.start:undefined,w?.period==='range'?w.end:undefined);
      };

      add('variante',s.variant,v=>[...variantKeys.map(k=>v[k]),v.gtin].filter(Boolean).join(' · '));
      add('grafismo_variante',s.variant?.value.graphics?s.variant:undefined,v=>v.graphics!);
      add('itens_identificados_kit',s.variant?.value.kitContents!==undefined?s.variant:undefined,kitText);
      add('estado_anuncio',s.listingStatus,v=>v);
      add('preco_centavos',s.price,v=>v.amountCents,s.price?('BRL|'+s.price.value.payment+'|'+s.price.value.promotion):'');
      add('preco_vitrine_centavos',s.displayedPriceCents,v=>v,'condicoes_nao_verificadas');
      add('frete_centavos',s.delivery,v=>v.freightCents,s.delivery?.value.currency);
      add('prazo_dias_uteis',s.delivery?.value.businessDays!==undefined?s.delivery:undefined,v=>v.businessDays!);
      count('vendas',s.sales);
      count('visitas',s.visits);
      add('estrelas',s.stars,v=>v.toLocaleString('pt-BR'));
      count('avaliacoes',s.reviews);
      add('posicao',s.position,v=>v.order,s.position?.value.sponsorship);
      add('buy_box',s.buyBox,v=>v);
      add('descricao',s.description,v=>v.slice(0,500));
      add('guia_medidas',s.sizeGuide,v=>v);
      add('conteudo_caixa',s.contents,v=>v.slice(0,500));
      add('como_medir',s.fitInstructions,v=>v.slice(0,500));
      add('estilos_foto',s.photos,v=>v.join('|'));
      add('sinal_video',s.clip,v=>v);
      for(const h of s.hourly??[]) count(h.metric==='sales'?'vendas_por_hora':'visitas_por_hora',h.observation);
      if (r?.priceDeltaCents!==undefined)
        lines.push([...prefix,'diferenca_preco_centavos',r.priceDeltaCents,'mesmas_condicoes','','','',s.price!.source.url,s.price!.source.observedAt,'Preço do rival menos o preço próprio']);
      if (r?.freightDeltaCents!==undefined)
        lines.push([...prefix,'diferenca_frete_centavos',r.freightDeltaCents,'mesmo_cep','','','',s.delivery!.source.url,s.delivery!.source.observedAt,'Frete do rival menos o frete próprio']);
    };
    emit(listing.own,'proprio','observado','');
    for(const r of listing.rivals)emit(r.snapshot,'concorrente',r.match,r.reason,r);
    const different=listing.otherCandidates.filter(c=>c.match==='different').length;
    const unconfirmed=listing.otherCandidates.length-different;
    const coverPrefix:CsvCell[]=['cobertura_variante',listing.own.id,'proprio',marketLabel[listing.own.marketplace],'',listing.own.id,'',listing.own.title,
      listing.own.url,listing.own.observedAt,listing.rivals.length?'equivalencia_confirmada':'sem_equivalente_verificado',''];
    for(const [metric,count] of [['diferentes_excluidos',different],['sem_equivalencia_comprovada',unconfirmed]] as const)
      lines.push([...coverPrefix,metric,count,'referencias_no_recorte','','','','','',sameProductCaveat]);
    for(const r of listing.otherCandidates){
      const s=r.snapshot,f=s.displayedPriceCents;
      lines.push(['referencia',listing.own.id,'referencia_nao_comparada',marketLabel[s.marketplace],s.scope,s.id,s.sellerName??'',s.title,s.url,s.observedAt,r.match,r.reason,
        'preco_vitrine_centavos',f?.value??'',f?'condicoes_nao_verificadas':'nao_verificado','','','',f?.source.url??'',f?.source.observedAt??'',matchLabel[r.reason]]);
    }
    for(const a of listing.actions) lines.push(['lacuna_acao',listing.own.id,'proprio',marketLabel[listing.own.marketplace],listing.own.scope,listing.own.id,'',listing.own.title,listing.own.url,listing.own.observedAt,
      a.priority,a.code,'acao',a.label,'','','', '',a.url,a.at,a.next]);
    for(const x of listing.joomPulse){
      const row=['estimativa_externa',listing.own.id,'referencia_externa',marketLabel[x.marketplace],'seller_offer',x.listingId,'',x.title,x.listingUrl,x.observedAt,'estimativa','joompulse'];
      for (const [metric,value] of [['vendas_estimadas',x.estimatedUnits],['receita_estimada_centavos',x.estimatedRevenueCents]] as const) {
        if(value!==undefined)lines.push([...row,metric,value,'estimativa',x.period,x.start,x.end,x.listingUrl,x.observedAt,'Dados fornecidos pelo JoomPulse; o link identifica o anúncio no marketplace, não é um recibo de vendas.']);
      }
    }
    for(const recommendation of listing.recommendations) lines.push(['recomendacao',listing.own.id,'proprio',marketLabel[listing.own.marketplace],'',listing.own.id,'',listing.own.title,listing.own.url,listing.own.observedAt,'','','orientacao','','','','','','','',recommendation]);
  }
  return '\uFEFF'+lines.map(line=>line.map(csvCell).join(';')).join('\r\n')+'\r\n';
}

/**
 * User-facing barrier for previously saved exports, whose raw candidate rows are
 * retained in SQLite but not released as product comparisons.
 */
export function withoutUnverifiedAuditRows(csv:string, kinds?:ReadonlySet<string>):string|null {
  const ownHeader='\uFEFF'+competitiveAuditCsvHeader.map(csvCell).join(';')+'\r\n';
  const batchHeader='\uFEFF'+['lote','rodada','chave_produto',...competitiveAuditCsvHeader].map(csvCell).join(';')+'\r\n';
  const header=csv.startsWith(ownHeader)?ownHeader:csv.startsWith(batchHeader)?batchHeader:null;
  if(!header)return null;
  const skip=header===batchHeader?5:2; // Zero-based index of "papel".
  const kept=[header];
  const kindIndex=header===batchHeader?3:0;
  const expected=competitiveAuditCsvHeader.length-1+kindIndex;
  let inQuotes=false,start=header.length,field=0,role='',kind='',fieldStart=start,lastSep=-1;
  for(let pos=start;pos<csv.length;pos++){
    if(csv[pos]==='"')inQuotes=!inQuotes;
    if(!inQuotes&&csv[pos]===';'){
      if(field===skip)role=csv.slice(fieldStart,pos);
      if(field===kindIndex)kind=csv.slice(fieldStart,pos);
      field++;fieldStart=pos+1;lastSep=pos;
    }
    if(!inQuotes&&csv[pos]==='\r'&&csv[pos+1]==='\n'){
      // Old renderer omitted a blank source-observed column only on coverage.
      const oldCoverage=(kind==='"cobertura"'||kind==='"cobertura_lote"')&&field===expected-1;
      if(field!==expected&&!oldCoverage)return null;
      if(role!=='"candidato_nao_comparado"'&&(!kinds||kinds.has(kind.slice(1,-1))))kept.push(oldCoverage?csv.slice(start,lastSep)+';""'+csv.slice(lastSep,pos+2):csv.slice(start,pos+2));
      start=pos+2;fieldStart=start;field=0;role='';kind='';lastSep=-1;pos++;
    }
  }
  return !inQuotes&&start===csv.length?kept.join(''):null;
}
