/* The extension's local radar history remains in this Chrome profile. */
(() => {
  'use strict';
  const KEY='mi.competitor.radar.v1';
  const missing='Não exibido';
  const marketName={mercado_livre:'Mercado Livre',shopee:'Shopee (experimental)',tiktok_shop:'TikTok Shop Brasil (experimental)'};
  const periodName={LAST_30_DAYS:'últimos 30 dias',LAST_MONTH:'mês passado',UNDISCLOSED:'período não informado'};
  const kindName={LOWER_BOUND:'mínimo público',ROUNDED:'número arredondado',REPORTED:'contagem pública'};
  const formatPrice=n=>n==null?missing:new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
  const labelSold=row=>(row.sold||[]).map(s=>s.label+' ('+kindName[s.kind]+', '+periodName[s.period]+')').join(' · ')||missing;
  const videoText=row=>row.video==='OBSERVED'?'Sinalizado na galeria':'Não confirmado';
  const rowKey=row=>[row.market,row.scope,row.id,...(row.variant||[])].join('|');
  const signature=row=>JSON.stringify([row.title,row.seller,row.sold,row.priceCents,row.rating,row.video,row.offerMayDependOnSelection]);
  function appendSnapshot(store,row,at) {
    const key=rowKey(row),history=store[key]?.history||[];
    const observed={...row,at};
    const duplicate=history[0]&&at.slice(0,16)===history[0].at.slice(0,16)&&signature(history[0])===signature(row);
    const next={...store,[key]:{history:duplicate?history:[observed,...history].slice(0,30)}};
    return Object.fromEntries(Object.entries(next).sort((a,b)=>b[1].history[0].at.localeCompare(a[1].history[0].at)).slice(0,100));
  }
  function install($,call){
    const root=$('public-radar'),list=$('public-radar-current'),historyHost=$('public-radar-history');
    const status=$('public-radar-status'),reload=$('public-radar-read'),comparison=$('public-radar-comparison');
    let generation=0, active=null;
    const node=(tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
    const action=(title,fn)=>{const b=node('button',title);b.type='button';b.addEventListener('click',fn);return b;};
    const line=(label,value)=>{const p=node('p');p.className='hint';p.append(node('strong',label+': '),document.createTextNode(value));return p;};
    const readStorage=async()=> (await chrome.storage.local.get(KEY))[KEY]||{};
    function guarded(message,work){
      return async e=>{
        const b=e.currentTarget;b.disabled=true;
        try{await work();}catch{status.textContent=message;}
        finally{b.disabled=false;}
      };
    }
    async function revalidate(capture,row){
      if(!active || active!==capture || !capture.rows.includes(row))throw Error('stale view');
      const [current]=await chrome.tabs.query({active:true,currentWindow:true});
      if(!current||current.id!==capture.tabId||current.url!==capture.sourceUrl)throw Error('stale tab');
      const fresh=await chrome.tabs.sendMessage(current.id,{type:'MI_PUBLIC_RADAR_READ'},{frameId:0});
      const match=fresh?.sourceUrl===capture.sourceUrl&&fresh.rows?.find(r=>rowKey(r)===rowKey(row)&&r.url===row.url&&signature(r)===signature(row));
      const [confirmed]=await chrome.tabs.query({active:true,currentWindow:true});
      if(!match||confirmed?.id!==current.id||confirmed.url!==current.url||active!==capture)throw Error('stale data');
      return match;
    }
    async function refreshHistory(){
      const store=await readStorage();
      const views=Object.values(store).map(({history})=>{
        const latest=history[0];
        const details=node('details'),summary=node('summary',latest.title+' · '+new Date(latest.at).toLocaleString('pt-BR'));
        details.append(summary,line('Origem',marketName[latest.market]+' · '+(latest.scope==='CATALOG'?'Catálogo, não lojista':'Anúncio')));
        for(const row of history)details.append(line(new Date(row.at).toLocaleString('pt-BR'),formatPrice(row.priceCents)+' · '+labelSold(row)+' · estrelas: '+(row.rating??missing)+' · vídeo: '+videoText(row)));
        const clear=action('Parar de acompanhar',guarded('Não foi possível remover o histórico.',async()=>{
          await navigator.locks.request(KEY,async()=>{const current=await readStorage();delete current[rowKey(latest)];await chrome.storage.local.set({[KEY]:current});});
          status.textContent='Histórico deste anúncio removido deste perfil do Chrome.';
          await refreshHistory();
        }));
        details.append(clear);return details;
      });
      historyHost.replaceChildren(...(views.length?views:[node('p','Nenhum anúncio acompanhado neste perfil.')]));
    }
    function card(row,capture){
      const box=node('article');box.className='radar-public-item';
      const link=node('a',row.title);link.href=row.url;link.target='_blank';link.rel='noopener noreferrer';
      if(row.experimental)link.title='Abre a ficha pública; variante não homologada.';
      else if(row.offerMayDependOnSelection)link.title='O link abre a variante padrão; confira a seleção na página.';
      box.append(link,line('Escopo',row.scope==='CATALOG'?'Catálogo; não atribuir vendas ao lojista da oferta principal':'Anúncio individual'),line('Loja',row.seller||missing),line('Vendidos',labelSold(row)),
        line('Preço exibido',formatPrice(row.priceCents)),line('Estrelas',row.rating===null?missing:String(row.rating).replace('.',',')),line('Vídeo',videoText(row)));
      if(row.variant?.length)box.append(line('Seleção visível',row.variant.join(' · ')));
      const watch=action('Acompanhar',guarded('A aba ou os dados mudaram, ou não foi possível salvar. Leia novamente.',async()=>{
        const fresh=await revalidate(capture,row);
        await navigator.locks.request(KEY,async()=>{
          const store=await readStorage();
          await chrome.storage.local.set({[KEY]:appendSnapshot(store,fresh,new Date().toISOString())});
        });
        status.textContent='Observação salva. Use Acompanhar novamente em outra visita para atualizar o histórico.';
        await refreshHistory();
      }));
      const comp=action('Comparar com o meu',()=>{
        const account=$('comp-account'),product=$('comp-product');
        if(!account?.value||!product?.value){
          status.textContent='Escolha a loja e o produto próprio abaixo, em Concorrentes — busca pública. Se necessário, atualize a lista.';
          $('comp-account')?.focus();return;
        }
        const ownId=product.value, accountId=account.value, ownTitle=product.selectedOptions[0]?.textContent||'Produto próprio';
        const ownPriceRaw=product.selectedOptions[0]?.dataset.radarPrice;
        const ownPrice=ownPriceRaw==null?null:Number(ownPriceRaw);
        comparison.hidden=false;
        comparison.replaceChildren(line('Seu produto selecionado',ownTitle),line('Preço no cadastro próprio (pode estar desatualizado)',formatPrice(ownPrice)),line('Concorrente',row.title),line('Preço concorrente observado',formatPrice(row.priceCents)),line('Equivalência e preço entregue','Não verificados. Revise modelo, cor e tamanho, e compare frete no mesmo CEP no painel.'),
          ...(row.offerMayDependOnSelection?[line('Variante selecionada','O preço observado não será enviado ao cadastro do anúncio sem vínculo com essa variante.')]:[]),
          action('Enviar como candidato pendente',guarded('Comparação não enviada. Confira a aba, a loja selecionada e a conexão.',async()=>{
            if($('comp-product').value!==ownId||$('comp-account').value!==accountId)throw Error('selection changed');
            const fresh=await revalidate(capture,row);
            if($('comp-product').value!==ownId||$('comp-account').value!==accountId)throw Error('selection changed');
            const r=await call('competitor.search',{ownProductId:ownId,marketplaces:[fresh.market],sourceClass:'A_PRIMARY_UI',discoveryMethod:capture.kind==='STORE'?'LISTA_DO_VENDEDOR':capture.kind==='DETAIL'?'LINK_INFORMADO':'BUSCA_ASSISTIDA',
              candidates:[{marketplace:fresh.market,externalId:fresh.id,title:fresh.title,url:fresh.url,priceCents:fresh.offerMayDependOnSelection?null:fresh.priceCents,rating:fresh.rating,seller:fresh.seller}]});
            status.textContent=r?.ok?'Candidato encaminhado. Abra Concorrência no painel principal para revisar a relação; nenhuma aprovação foi feita aqui.':r?.error?.message||'O painel não confirmou o envio.';
            if(r?.ok)comparison.hidden=true;
          })));
        comparison.scrollIntoView({block:'nearest'});
      });
      comp.disabled=row.scope!=='LISTING'||row.experimental===true;
      if(comp.disabled)comp.title=row.experimental?'Envio ao painel indisponível até homologar a leitura deste marketplace.':'Abra o anúncio individual do lojista antes de comparar.';
      box.append(watch,comp);return box;
    }
    async function refresh(){
      const turn=++generation; active=null;list.replaceChildren();comparison.hidden=true;
      status.textContent='Lendo somente a página visível…';
      try {
        const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
        if(!tab?.id)throw Error('missing tab');
        const r=await chrome.tabs.sendMessage(tab.id,{type:'MI_PUBLIC_RADAR_READ'},{frameId:0});
        const [next]=await chrome.tabs.query({active:true,currentWindow:true});
        if(turn!==generation)return;
        const tiktokReasons={
          TIKTOK_ACCESS_RESTRICTED:'TikTok Shop pediu login ou verificação. Nenhum dado foi coletado.',
          TIKTOK_MARKET_MISMATCH:'TikTok Shop exibiu uma moeda diferente de BRL. Nenhum dado foi coletado.',
          TIKTOK_UNVERIFIED_MARKUP:'TikTok Shop Brasil experimental: não foi possível verificar a identidade pública do anúncio.'
        };
        if(next?.id===tab.id&&next?.url===tab.url&&Object.hasOwn(tiktokReasons,r?.reason)){
          status.textContent=tiktokReasons[r.reason];return;
        }
        if(!r?.rows?.length||next?.id!==tab.id||next?.url!==r.sourceUrl)throw Error('no verified rows');
        const capture={...r,tabId:tab.id};active=capture;
        list.replaceChildren(...capture.rows.map(row=>card(row,capture)));
        status.textContent=marketName[r.market]+' · '+r.rows.length+' anúncio(s) reconhecido(s) na parte carregada. Não é um ranking completo.';
      } catch {
        if(turn===generation)status.textContent='Nenhum anúncio público reconhecido. Abra uma busca, loja ou anúncio e clique em Ler esta página.';
      }
    }
    reload.addEventListener('click',()=>void refresh());
    function invalidate(tabId){
      if(active&&(!tabId||tabId===active.tabId)){++generation;active=null;list.replaceChildren();comparison.hidden=true;status.textContent='A aba mudou. Clique em Ler esta página.';}
    }
    chrome.tabs.onActivated.addListener(()=>invalidate());
    chrome.tabs.onUpdated.addListener((id,change)=>{if(change.url||change.status==='loading')invalidate(id);});
    void refreshHistory().catch(()=>{status.textContent='Não foi possível ler o histórico local.';});
    if(root.dataset.autoRead==='true')void refresh();
  }
  globalThis.MI_PUBLIC_RADAR_PANEL={install};
  if(typeof module!=='undefined'&&module.exports)module.exports={appendSnapshot,formatPrice,labelSold,rowKey,videoText};
})();
