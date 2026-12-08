type Offer = { regularCents: number|null; pixCents: number|null; stars: number|null; reviews: number|null;
  variant: { model: string|null; color: string|null; size: string|null; finish: string|null; gtin: string|null };
  promotion: boolean; variantSelectionUnclear: boolean };
type Detail = { url: string; title: string; brand: string|null; seller: string|null; description: string|null;
  fields: string[]; words: number|null; photos: number|null; photoHints: string[]; clip: 'observed'|null;
  soldBadge: string|null; offer?: Offer };
type Candidate = { url: string; title: string; position: number; soldLabel: string|null; sponsored: boolean|null; detail: Detail|null };
type Source = { observed: number; brandMismatch: number; brandUnverified: number; candidates: Candidate[]; own: Detail|null };
const key=(s: string)=>s.normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const words=(s: string)=>[...new Set(key(s).split(' ').filter(x=>x.length>2))];
const skuFields=['model','color','size'] as const;
const equivalent=(a: Detail,b: Detail)=>{
  const x=a.offer,y=b.offer;
  if(!x||!y||!a.brand||!b.brand||key(a.brand)!==key(b.brand)||x.variantSelectionUnclear||y.variantSelectionUnclear)return false;
  return skuFields.every(k=>{
    const p=x.variant[k],q=y.variant[k];
    return !!p&&!!q&&key(p)===key(q)&&! /^(?:unico|unica|sortido|na|n a|nao informado)$/.test(key(p));
  })&&(!x.variant.finish&&!y.variant.finish||!!x.variant.finish&&!!y.variant.finish&&key(x.variant.finish)===key(y.variant.finish))
    &&(!x.variant.gtin||!y.variant.gtin||x.variant.gtin===y.variant.gtin);
};
const improvements=[
  ['medidas','Acrescente as medidas reais e a tabela em centímetros, após conferir a ficha técnica.'],
  ['como medir','Explique como medir antes de escolher a variação.'],
  ['compatibilidade','Indique modelos e gerações compatíveis e as exceções confirmadas.'],
  ['conteúdo da caixa','Liste o que acompanha o produto e diferencie itens vendidos à parte.'],
  ['material','Confirme o material de fabricação na ficha técnica e informe no anúncio.'],
  ['peso','Se confirmado pela ficha técnica, informe o peso do produto, sem confundir com o peso de envio.'],
  ['garantia','Informe prazo e condições de garantia que a loja realmente oferece.']
] as const;
export function buildCockpitReport(input: {product: string; brand: string; ownUrl: string|null}, source: Source, at: string) {
  const sorted=[...source.candidates].sort((a,b)=>a.position-b.position);
  const own=source.own;
  const terms=words(input.product+' '+input.brand);
  const summary={ 'Cartões observados':source.observed, 'Referências analisadas':sorted.length,
    'Outra marca':source.brandMismatch, 'Marca não verificada':source.brandUnverified,
    'Anúncio próprio':own?'Ficha observada':input.ownUrl?'Ficha não confirmada':'Link não informado' };
  const advice: { priority: string; action: string; evidence: string; url: string }[]=[];
  const peers=own?sorted.filter(c=>c.detail&&equivalent(own,c.detail)):[];
  if(own){
    const missing=terms.filter(t=>!words(own.title).includes(t));
    const titlePeer=peers.find(c=>missing.some(t=>words(c.detail!.title).includes(t)));
    if(titlePeer)advice.push({priority:'Média',action:'Revise os termos relevantes no título sem repetir palavras nem mudar a variante.',
      evidence:'Termos presentes no título da referência e não no seu: '+missing.filter(t=>words(titlePeer.detail!.title).includes(t)).join(', ')+'. Não é prova de ganho de posição.',url:titlePeer.url});
    if(own.description)for(const [field,action] of improvements){
      if(own.fields.includes(field))continue;
      const ref=peers.find(c=>c.detail!.fields.includes(field));
      if(ref)advice.push({priority:field==='medidas'||field==='como medir'||field==='compatibilidade'||field==='conteúdo da caixa'?'Alta':'Média',
        action,evidence:'“'+field+'” não foi identificado no texto observado do seu anúncio; aparece na referência de mesma variante.',url:ref.url});
    }
    const media=peers.find(c=>c.detail!.clip==='observed');
    if(!own.clip&&media)advice.push({priority:'Média',action:'Confira seu cadastro de vídeo. Se não houver clipe, teste um que demonstre encaixe e uso.',
      evidence:'Clipe detectado na referência; clipe não confirmado no seu anúncio. Isso não prova ausência.',url:media.url});
  }
  advice.sort((a,b)=>Number(b.priority==='Alta')-Number(a.priority==='Alta'));
  const delta=(c: Candidate|undefined,d: Detail|null,k: 'regularCents'|'pixCents')=>{
    if(!c||!own||!d||!d.seller||!equivalent(own,d)||!own.offer||!d.offer||own.offer.promotion||d.offer.promotion)return null;
    if([own.url,d.url].some(url=>new URL(url).hostname!=='produto.mercadolivre.com.br'))return null;
    const a=own.offer[k],b=d.offer[k];return a!==null&&b!==null?(b-a)/100:null;
  };
  const row=(kind: string,url: string,title: string,d: Detail|null,c?: Candidate)=>({
    'Tipo':kind,'URL da fonte':url,'Título':d?.title||title,'Loja exibida':d?.seller??'Não confirmada',
    'Posição observada':c?.position??null,'Patrocinado':c?.sponsored===true?'Sim':c?.sponsored===false?'Não':'Não confirmado',
    'Vendas exibidas':d?.soldBadge||c?.soldLabel||'Não exibidas',
    'Origem das vendas':d?.soldBadge?'Ficha pública':c?.soldLabel?'Cartão da busca':'Não exibida',
    'Escopo de vendas':new URL(url).hostname==='www.mercadolivre.com.br'?'Catálogo; pode reunir ofertas':'Anúncio individual',
    'Variante confirmada para comparação':c&&own&&d?equivalent(own,d)?'Sim':'Não':'Não se aplica',
    'Marca':d?.brand??null,'Modelo':d?.offer?.variant.model??null,'Cor':d?.offer?.variant.color??null,'Tamanho':d?.offer?.variant.size??null,'Acabamento':d?.offer?.variant.finish??null,
    'Preço anunciado R$':d?.offer?.regularCents?d.offer.regularCents/100:null,
    'Preço Pix R$':d?.offer?.pixCents?d.offer.pixCents/100:null,
    'Preço anunciado vs próprio (R$)':delta(c,d,'regularCents'),'Pix vs próprio (R$)':delta(c,d,'pixCents'),'Promoção adicional':d?.offer?d.offer.promotion?'Detectada':'Não detectada':'Não confirmada',
    'Estrelas':d?.offer?.stars??null,'Avaliações':d?.offer?.reviews??null,'Fotos observadas':d?.photos??null,'Rótulos de fotos':d?.photoHints.join(', ')||null,
    'Clipe':d?.clip?'Observado':'Não confirmado','Termos da busca no título':d?terms.filter(t=>words(d.title).includes(t)).join(', '):null,
    'Campos vistos na descrição':d?.fields.join(', ')||null,'Densidade (campos por 100 palavras)':d?.words&&d.words>=30?Number((d.fields.length*100/d.words).toFixed(1)):null,
    'Descrição observada':d?.description??null
  });
  return { version:1, generatedAt:at, type:'Concorrência | Mercado Livre',scope:input.product+' · '+input.brand,
    filters:{produto:input.product,marca:input.brand,anuncioProprio:input.ownUrl},offset:0,nextOffset:null,
    note:'Dados públicos deste recorte. Dado não exibido não é zero. Selos, catálogo e posição observada não comprovam vendas totais, tráfego ou ranking geral. Sugestões não são previsão de vendas.',
    summary,advice,rows:[...(input.ownUrl?[row('Próprio',input.ownUrl,own?.title??'Ficha não confirmada',own)]:[]),
      ...sorted.map(c=>row('Referência',c.url,c.title,c.detail,c))] };
}
