/* TikTok Shop Brasil pilot. Public standardized Product metadata + visible confirmation only. */
(() => {
  'use strict';
  const MARKET='tiktok_shop';
  const HOST='shop.tiktok.com';
  const clean=value=>typeof value==='string'?value.replace(/\s+/g,' ').trim():'';
  const array=value=>Array.isArray(value)?value:value==null?[]:[value];
  const typed=(value,type)=>array(value?.['@type']).some(tag=>tag===type||tag==='https://schema.org/'+type||tag==='http://schema.org/'+type);
  const allowedContext=value=>array(value).some(x=>typeof x==='string'&&/^https?:\/\/schema\.org\/?$/.test(x));
  function shape(raw){
    try{
      const url=new URL(raw);
      if(url.protocol!=='https:'||url.hostname!==HOST||url.port||url.username||url.password)return null;
      const id=url.pathname.match(/^\/br\/pdp\/(?:[\p{L}\p{N}%._~-]{1,220}\/)?([0-9]{14,24})\/?$/u)?.[1];
      if(!id||url.pathname.includes('%2f')||url.pathname.includes('%2F'))return null;
      return {id,url};
    }catch{return null;}
  }
  function sameProduct(raw,id){
    const candidate=shape(raw);return !!candidate&&candidate.id===id;
  }
  function structuredPrice(raw){
    const s=typeof raw==='string'||typeof raw==='number'?String(raw):'';
    if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(s))return null;
    const [major,minor='']=s.split('.');
    return Number(major)*100+Number(minor.padEnd(2,'0'));
  }
  function displayedPrice(raw){
    const m=clean(raw).match(/^R\$\s*(\d{1,3}(?:\.\d{3})+|\d{1,8})(?:,(\d{2}))?$/);
    return m?structuredPrice(m[1].replace(/\./g,'')+(m[2]?'.'+m[2]:'')):null;
  }
  function rating(raw){
    const s=typeof raw==='string'||typeof raw==='number'?String(raw).trim():'';
    if(!/^[0-5](?:[,.]\d{1,2})?$/.test(s))return null;
    const n=Number(s.replace(',','.'));return n<=5?n:null;
  }
  function productNodes(text){
    if(typeof text!=='string'||text.length>64_000)return [];
    try{
      const decoded=JSON.parse(text);
      return array(decoded).slice(0,12).flatMap(root=>{
        if(!root||typeof root!=='object'||!allowedContext(root['@context']))return [];
        return typed(root,'Product')?[root]:array(root['@graph']).slice(0,32).filter(x=>typed(x,'Product')&&(!x['@context']||allowedContext(x['@context'])));
      });
    }catch{return [];}
  }
  function matchesProduct(node,id,name){
    if(!typed(node,'Product')||!name||clean(node.name)!==name)return false;
    const urls=[node.url,...array(node.offers).map(o=>o?.url)].filter(value=>value!=null);
    return urls.length>0&&urls.every(link=>typeof link==='string'&&sameProduct(link,id));
  }
  function agreement(values){
    const unique=[...new Set(values)];
    return unique.length===1?unique[0]:null;
  }
  const error=(reason)=>({kind:null,market:MARKET,rows:[],reason});
  function read(document,rawUrl,style){
    const route=shape(rawUrl);
    if(!route)return error('TIKTOK_UNSUPPORTED_ROUTE');
    const visible=e=>!!e?.getClientRects().length&&style(e).visibility==='visible'&&style(e).display!=='none'&&style(e).opacity!=='0'&&!e.closest('[aria-hidden="true"], [hidden]');
    const text=e=>visible(e)?clean(e.innerText||e.textContent):'';
    const shown=(root,selector)=>Array.from(root.querySelectorAll(selector)).slice(0,80).map(text).filter(Boolean);
    const boundary=/\b(?:security check|verify (?:that )?you are human|captcha|faça login para continuar|verificação de segurança|verifique se você é humano)\b/i;
    if((typeof window!=='undefined'&&window.MI_DOM?.hasChallenge(document))||Array.from(document.querySelectorAll('input[type="password"]')).some(visible)||boundary.test(text(document.body).slice(0,1200)))return error('TIKTOK_ACCESS_RESTRICTED');
    const titles=shown(document,'h1');
    if(titles.length!==1||titles[0].length<2||titles[0].length>300)return error('TIKTOK_UNVERIFIED_MARKUP');
    const schemas=Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0,12)
      .flatMap(el=>productNodes(el.textContent)).filter(node=>matchesProduct(node,route.id,titles[0]));
    if(schemas.length!==1)return error('TIKTOK_UNVERIFIED_MARKUP');
    const product=schemas[0],offers=array(product.offers);
    const offer=offers.length===1&&typed(offers[0],'Offer')?offers[0]:null;
    const anyCurrency=offers.flatMap(o=>[o?.priceCurrency,...array(o?.priceSpecification).map(p=>p?.priceCurrency)]).filter(v=>v!=null);
    if(anyCurrency.some(v=>v!=='BRL'))return error('TIKTOK_MARKET_MISMATCH');
    // Do not rely on a standardized monetary claim without BRL and visible exact agreement.
    // Multiple offers / ranges and hidden, ambiguous or conflicting DOM are withheld.
    const rootMarked=Array.from(document.querySelectorAll('[itemscope][itemtype]')).filter(e=>
      /^(?:https?:\/\/schema\.org\/)?Product$/.test(e.getAttribute('itemtype')||'')&&visible(e)&&shown(e,'h1').includes(titles[0]));
    const root=rootMarked.length===1?rootMarked[0]:null;
    const publicPrice=root?agreement(shown(root,'[itemprop~="price"]').map(displayedPrice).filter(n=>n!=null)):null;
    const priceHint=offer?.priceCurrency==='BRL'?structuredPrice(offer.price):null;
    const priceCents=priceHint!=null&&priceHint===publicPrice?priceHint:null;
    const publicRating=root?agreement(shown(root,'[itemprop~="ratingValue"]').map(rating).filter(n=>n!=null)):null;
    const avg=product.aggregateRating;
    const hintRating=typed(avg,'AggregateRating')&&(avg.bestRating===undefined||String(avg.bestRating)==='5')?rating(avg.ratingValue):null;
    const sellerHint=typed(offer?.seller,'Organization')?clean(offer.seller.name):'';
    const publicSeller=root?agreement(shown(root,'[itemprop~="seller"], [itemprop~="seller"] [itemprop~="name"]').map(x=>x.replace(/^vendido por\s*/i,'')).filter(Boolean)):null;
    const seller=sellerHint&&sellerHint===publicSeller&&sellerHint.length<=160?sellerHint:null;
    // TikTok videos/live are discovery surfaces, not automatically a listing gallery clip.
    // No BR visible sales field is homologated; neither sales nor video is inferred.
    const cleanUrl=route.url.origin+route.url.pathname;
    return {kind:'DETAIL',market:MARKET,sourceUrl:route.url.href,rows:[{
      id:route.id,scope:'LISTING',market:MARKET,title:titles[0],url:cleanUrl,seller,sold:[],priceCents,
      rating:hintRating!=null&&hintRating===publicRating?hintRating:null,variant:[],offerMayDependOnSelection:true,video:null,experimental:true
    }]};
  }
  if(typeof chrome!=='undefined'&&chrome.runtime?.onMessage)chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(message?.type!=='MI_PUBLIC_RADAR_READ'||sender.id!==chrome.runtime.id||
       sender.url!==chrome.runtime.getURL('panel/panel.html')||window.top!==window)return false;
    respond(read(document,location.href,getComputedStyle));return false;
  });
  if(typeof module!=='undefined'&&module.exports)module.exports={shape,structuredPrice,displayedPrice,rating,productNodes,matchesProduct,read};
})();
