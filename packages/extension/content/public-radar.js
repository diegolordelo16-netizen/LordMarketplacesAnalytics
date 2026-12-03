/* Public competitor signals. Read only rendered storefront fields; no fetch, account or private data. */
(() => {
  'use strict';
  const ml = new Set(['www.mercadolivre.com.br','produto.mercadolivre.com.br','lista.mercadolivre.com.br']);
  const shp = new Set(['shopee.com.br','www.shopee.com.br']);
  const normalize = value => String(value ?? '').replace(/\s+/g,' ').trim();
  function parseUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.port && !url.username && !url.password ? url : null;
    } catch { return null; }
  }
  function identity(url, market) {
    if (!url || !(market === 'mercado_livre' ? ml : shp).has(url.hostname)) return null;
    const p = url.pathname;
    if (market === 'mercado_livre') {
      const catalog = p.match(/\/p\/(MLB\d{5,17})\/?$/i);
      const product = p.match(/\/up\/(MLBU\d{5,17})\/?$/i);
      const offer = p.match(/^\/MLB-(\d{5,17})-[^/]+_JM\/?$/i);
      if(catalog || product) return {id:(catalog || product)[1].toUpperCase(),scope:'CATALOG'};
      if (offer && url.hostname === 'produto.mercadolivre.com.br') return {id:'MLB'+offer[1],scope:'LISTING'};
    } else {
      const x = p.match(/^\/product\/(\d{1,17})\/(\d{1,17})\/?$/) || p.match(/^\/[^/]+-i\.(\d{1,17})\.(\d{1,17})\/?$/);
      if (x) return {id:x[1]+'.'+x[2],scope:'LISTING'};
    }
    return null;
  }
  function pageType(url){
    if(!url) return null;
    const market=ml.has(url.hostname)?'mercado_livre':shp.has(url.hostname)?'shopee':null;
    if(!market) return null;
    const detail=identity(url,market);
    if(detail) return {market,kind:'DETAIL',detail};
    if(market==='mercado_livre'){
      if (/^\/loja\/[a-z0-9-]+(?:\/|$)/i.test(url.pathname)) return {market,kind:'STORE'};
      if(url.hostname==='lista.mercadolivre.com.br' && url.pathname.length>1) return {market,kind:'SEARCH'};
    } else {
      if(url.pathname==='/search' && url.searchParams.get('keyword')?.trim()) return {market,kind:'SEARCH'};
      if(/^\/list(?:\/[^/]+){1,5}\/?$/.test(url.pathname)) return {market,kind:'SEARCH',indexedList:true};
      if(/^\/shop\/\d+\/?$/.test(url.pathname)) return {market,kind:'STORE'};
    }
    return null;
  }
  function soldLabel(raw) {
    const label=normalize(raw).replace(/^(?:novo|usado)\s*(?:[|.]\s*)/i,'').replace(/^\|\s*/,'');
    const m=label.match(/^(mais de\s+|\+\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(,\d+)?\s*(mil)?\s*\+?\s+(?:venda(?:s)?|vendid[oa]s?|comprad[oa]s?)(?:\s+(nos últimos 30 dias|no mês passado))?$/i)
      || label.match(/^(mais de\s+|\+\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(,\d+)?\s*(mil)?\+(?=\s*(?:vendid[oa]s?|comprad[oa]s?))\s*(?:vendid[oa]s?|comprad[oa]s?)(?:\s+(nos últimos 30 dias|no mês passado))?$/i);
    if(!m || (m[3]&&!m[4])) return null;
    const n=Number(m[2].replace(/\./g,'')+(m[3]||'').replace(',','.'))*(m[4]?1000:1);
    if(!Number.isSafeInteger(n)||n<0||n>1e9)return null;
    return {
      kind: m[1]||label.includes('+')?'LOWER_BOUND':m[4]?'ROUNDED':'REPORTED',
      n,label, period: m[5]?.toLowerCase()==='nos últimos 30 dias'?'LAST_30_DAYS':m[5]?'LAST_MONTH':'UNDISCLOSED'
    };
  }
  function ratingLabel(raw, bare=false) {
    const s=normalize(raw);
    const m=s.match(/^(?:avaliação\s*[:\-]?\s*)?([0-5](?:[,.]\d{1,2})?)\s*(?:de 5(?:[.!]?(?:\s+\d[\d.]*\s+(?:opiniões|avaliações)\.?)?)?|estrelas)$/i)
      || (bare?s.match(/^([0-5](?:[,.]\d{1,2})?)$/):null);
    const n=m ? Number(m[1].replace(',','.')) : NaN;
    return n>=0&&n<=5?n:null;
  }
  function brlLabel(raw) {
    const m=normalize(raw).match(/^R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?$/);
    const n=m ? Number(m[1].replace(/\./g,''))*100+Number(m[2]||0) : NaN;
    return Number.isSafeInteger(n)&&n>=0&&n<=1e10?n:null;
  }
  // Indexed Shopee BR product anchors mix title, offer/payment and a bare score. The score may
  // be store reputation; only an explicitly product-scoped selector can populate rating.
  function shopeeIndexedOffer(raw) {
    const label=normalize(raw);
    const m=label.match(/^(.{2,300}?)\s*(R\$\s*(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})(.*)$/);
    if(!m || /^\d+\.\s/.test(m[1]))return null; // skip the duplicate, numbered SEO summary
    const tail=normalize(m[3]);
    // This is a candidate link, not comparable delivered price. Withhold mixed offers,
    // ranges, or advertised Pix conditions when the schema has no payment discriminator.
    const priceCents= !tail||/^(?:[0-5][.,]\d{1,2})$/.test(tail) ? brlLabel(m[2]):null;
    return {title:m[1].trim(),priceCents};
  }
  function read(document, rawUrl, style) {
    const url=parseUrl(rawUrl),ctx=pageType(url);
    if(!ctx) return {rows:[],kind:null};
    const visible = e => !!e?.getClientRects().length && style(e).visibility==='visible' && style(e).display!=='none' && style(e).opacity!=='0' && !e.closest('[aria-hidden="true"], [hidden]');
    if (window.MI_DOM?.hasChallenge(document) || Array.from(document.querySelectorAll('input[type="password"]')).some(visible)) return {rows:[],kind:null};
    const clean = (e,max=200) => visible(e)?normalize(e.innerText||e.textContent).slice(0,max):'';
    const els=(root,sel)=>Array.from(root.querySelectorAll(sel)).filter(visible);
    const first=(root,sel)=>els(root,sel)[0];
    const get=(root,sel,max)=>clean(first(root,sel),max);
    const one=values=>[...new Set(values.filter(v=>v!==null))].length===1?values.find(v=>v!==null):null;
    const isMl=ctx.market==='mercado_livre';
    if(!isMl && els(document,'h1, h2, [role="heading"]').some(e=>/^login necessário$/i.test(clean(e,80)))) return {rows:[],kind:null};
    function price(root,isDetail){
      const source=isMl?(isDetail?'.ui-pdp-price__second-line .andes-money-amount:not(.andes-money-amount--previous)':'.poly-price__current .andes-money-amount:not(.andes-money-amount--previous)'):'[data-sqe="price"], [data-testid="product-price"]';
      return one(els(root,source).slice(0,8).map(e=>{
        const fraction = isMl && get(e,'.andes-money-amount__fraction');
        const cents = isMl && get(e,'.andes-money-amount__cents');
        if(fraction && (!cents || /^\d{2}$/.test(cents))) return brlLabel('R$ '+fraction+(cents?','+cents:''));
        const aria = isMl && normalize(e.getAttribute('aria-label')).match(/^(\d[\d.]*) rea(?:is|l)(?: com (\d{1,2}) centavos?)?$/i);
        if(aria) return brlLabel('R$ '+aria[1]+(aria[2]?','+aria[2].padStart(2,'0'):''));
        return brlLabel(clean(e,50));
      }));
    }
    function extract(root,detail){
      const titleEl=first(root,isMl?(detail?'.ui-pdp-title':'a.poly-component__title, a.ui-search-link'):(detail?'h1, [data-testid="product-title"]':'[data-sqe="name"], [data-testid="product-title"]'));
      const title=clean(titleEl,300);
      if(title.length<2)return null;
      const item=detail?url:parseUrl((titleEl.href||titleEl.closest('a[href]')?.href||first(root,'a[href*="-i."],a[href*="/product/"]')?.href));
      const id=identity(item,ctx.market);
      if(!id)return null;
      const soldNodes= isMl ? (detail?'.ui-pdp-subtitle, .ui-pdp-header [aria-label]':'.poly-component__sold, .poly-component__reviews span, .poly-component__reviews [aria-label], .poly-component__review-compacted .polylabel-label, .poly-component__reputation span, .poly-component__reputation small, .poly-component__reputation [aria-label]') : '[data-testid="product-sold"], [data-sqe="sold"], [data-testid="sold-count"]';
      const list=els(root,soldNodes).slice(0,30).flatMap(e=>[clean(e,95), e.getAttribute('aria-label')||'']).map(soldLabel).filter(Boolean);
      // An accessibility label and visible label may describe one observation. Conflicting claims for one period are withheld.
      const periods=new Map();
      for(const s of list){
        const p=periods.get(s.period)||new Map();
        p.set(s.kind+'|'+s.n,s);periods.set(s.period,p);
      }
      const sold=[...periods.values()].filter(p=>p.size===1).map(p=>[...p.values()][0]);
      const ratingNodes=isMl?(detail?'.ui-pdp-review__rating, .ui-pdp-header .ui-pdp-review__ratings, .ui-pdp-header a[aria-label^="Avaliação"]':'.poly-reviews__rating, .poly-component__review-compacted .polylabel-label, .poly-component__reviews [aria-label], .poly-component__reputation [aria-label]'):'[data-testid="product-rating"], [data-sqe="rating"]';
      const rating=one(els(root,ratingNodes).slice(0,15).flatMap(e=>[ratingLabel(clean(e,90),true),ratingLabel(e.getAttribute('aria-label'))]));
      const seller=id.scope==='CATALOG'?null:get(root,isMl?(detail?'.ui-pdp-seller-summary__link, .ui-pdp-seller__header__title, .ui-pdp-seller__link-trigger, [class*="ui-pdp-seller"] a[href*="/loja/"], [class*="ui-seller-data"] a[href*="/loja/"]':'.poly-component__seller'):'[data-testid="shop-name"], [data-sqe="shop-name"]',160).replace(/^por\s+/i,'')||null;
      const variant=detail&&isMl?els(root,'.ui-pdp-variations [aria-pressed="true"], .ui-pdp-variations [aria-checked="true"], .ui-pdp-outside_variations__thumbnails__item--SELECTED').map(e=>normalize(e.getAttribute('aria-label')||clean(e,80)).replace(/^.*?,\s*selecionado,\s*/i,'').slice(0,80)).filter(Boolean).slice(0,5):[];
      // Shopee's indexed BR page shows an explicit play icon before the product heading.
      const mlClip=detail&&isMl&&els(root,'.ui-pdp-gallery [class*="clip-icon"], .ui-pdp-gallery [aria-label^="Vídeo"], .ui-pdp-gallery [aria-label^="Reproduzir vídeo"]').length;
      const shpClip=detail&&!isMl&&els(root,'img[alt="icon video play" i]').some(e=>Boolean(e.compareDocumentPosition(titleEl)&4));
      const video=mlClip||shpClip?'OBSERVED':null;
      // Never save navigation/session parameters. Variation-specific prices stay in the profile's snapshots.
      const offerMayDependOnSelection = variant.length>0 || item.searchParams.has('attributes') || item.searchParams.has('variationId') || (!isMl && item.searchParams.has('extraParams'));
      const savedUrl=new URL(item.href);
      savedUrl.search='';savedUrl.hash='';
      return {...id,market:ctx.market,title,seller,url:savedUrl.href,sold,priceCents:price(root,detail),rating,variant,offerMayDependOnSelection,video};
    }
    function indexedShopee(anchor) {
      const item=parseUrl(anchor.href);
      const id=identity(item,'shopee');
      const offer=shopeeIndexedOffer(clean(anchor,500));
      if(!id||!offer)return null;
      const offerMayDependOnSelection=item.searchParams.has('extraParams')||item.searchParams.has('variationId');
      item.search='';item.hash='';
      return {...id,market:'shopee',title:offer.title,seller:null,url:item.href,sold:[],priceCents:offer.priceCents,rating:null,variant:[],offerMayDependOnSelection,video:null};
    }
    const roots=ctx.kind==='DETAIL'?[document]:ctx.indexedList?els(document,'a[href*="-i."], a[href^="/product/"]'):els(document,isMl?'.poly-card, .ui-search-result':'.shopee-search-item-result__item, [data-sqe="item"]');
    const seen=new Set(),rows=[];
    for(const root of roots.slice(0,120)){
      const row=ctx.indexedList?indexedShopee(root):extract(root,ctx.kind==='DETAIL');
      if(!row||seen.has(row.id+'|'+row.scope))continue;
      seen.add(row.id+'|'+row.scope); rows.push(row);
      if(rows.length>=20)break;
    }
    return {kind:ctx.kind,market:ctx.market,rows,sourceUrl:url.href};
  }
  if(typeof chrome!=='undefined' && chrome.runtime?.onMessage) chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(message?.type!=='MI_PUBLIC_RADAR_READ' || sender.id!==chrome.runtime.id ||
       sender.url!==chrome.runtime.getURL('panel/panel.html') || window.top!==window) return false;
    respond(read(document,location.href,getComputedStyle));
    return false;
  });
  if(typeof module!=='undefined' && module.exports)module.exports={soldLabel,ratingLabel,brlLabel,identity,parseUrl,pageType,read,shopeeIndexedOffer};
})();
