/** Lord Profit: estimates per sold item, not reconciled accounting. Money is in cents,
 * percentages in basis points, and the fee base is the item price after seller discounts. */
export const REVIEWED = '03/12/2026';
export const policies = Object.freeze({
  shopee: { label: 'Shopee', source: 'https://seller.shopee.com.br/edu/article/26839',
    note: 'Tabela CNPJ de referência do anexo, de 01/10/2026, corroborada por aviso público de reajuste. Confira na Central do Vendedor antes de usar. Abaixo de R$ 9, CPF e regras especiais: informe as taxas da loja. Subsídio Pix não reduz taxa do vendedor.' },
  mercado: { label: 'Mercado Livre', source: 'https://developers.mercadolivre.com.br/pt_br/comissao-por-vender',
    note: 'Use a comissão e a tarifa fixa do anúncio/categoria e modalidade logística. Não se presume 19%, frete mínimo nem tarifa fixa universal. No cálculo inverso, confirme as tarifas na nova faixa de preço.' },
  tiktok: { label: 'TikTok Shop', source: 'https://seller-br.tiktok.com/university/essay?knowledge_id=24428156307201',
    shippingSource: 'https://seller-br.tiktok.com/university/essay?knowledge_id=5665577566734097',
    note: 'Desde 15/07/2026: abaixo de R$ 50, 10% + R$ 4; a partir de R$ 50, 6% + R$ 6. Programa de envio: 6% até R$ 50/item. Use o modo manual para incentivos efetivamente confirmados na conta.' },
  shein: { label: 'SHEIN', source: 'https://br.shein.com/SHEIN-Commission-Policy-a-1420.html',
    note: 'A política registra ajustes para 18% e 20%. Não use 16% como padrão. Informe a comissão da categoria e os custos da conta.' },
  temu: { label: 'Temu', source: 'https://br.seller.temu.com/login.html?login_scene=302',
    note: 'O portal brasileiro anuncia 0% de comissão para vendedores locais; selecione a referência somente se ela se aplicar à sua conta. Não há comprovação pública dos 16% gerais do anexo.' },
});
const MAX = 10_000_000; // R$ 100 mil por item: limita entradas e mantém aritmética exata.
const segments = {
  shopee: [[900,7999,2000,450],[8000,9999,1400,1600],[10000,19999,1400,2000],[20000,MAX,1400,2600]],
  tiktok: [[1,4999,1000,400,600],[5000,83333,600,600,600],[83334,MAX,600,600,0,5000]],
  temu: [[1,MAX,0,0]],
};
const labels = { price:'Preço após descontos do vendedor', commission:'Comissão', fixed:'Taxa fixa', program:'Programa / taxa adicional', programCap:'Teto da taxa adicional', materials:'Matéria-prima', labor:'Mão de obra', overhead:'Outros custos de fabricação', packaging:'Embalagem', freight:'Frete pago pelo vendedor', tax:'Imposto estimado', affiliate:'Comissão de afiliados', ads:'Ads por item', target:'Margem alvo', volume:'Volume mensal', monthly:'Custos fixos mensais' };
function int(value, field, max=MAX, min=0) {
  if (!Number.isSafeInteger(value)||value<min||value>max) throw Error('Informe '+labels[field]+' válido, mesmo se for zero.');
  return value;
}
const roundPct = (value, bps) => Math.floor((value*bps+5000)/10000);
function bands(s) {
  if (!Object.hasOwn(policies,s.platform)) throw Error('Selecione uma plataforma.');
  if (s.mode==='official') {
    const q=s.quote;
    if(s.platform!=='mercado'||q?.source!=='OFFICIAL_LISTING_QUOTE'||q.itemId!==s.itemId||q.priceCents!==s.price||
       !Number.isSafeInteger(q.saleFeeCents)||!Number.isSafeInteger(q.fixedFeeCents)||q.fixedFeeCents<0||q.saleFeeCents<q.fixedFeeCents||q.saleFeeCents>s.price)
      throw Error('Tarifa não confirmada para este anúncio e preço.');
    return [[s.price,s.price,0,q.fixedFeeCents,0,0,0,q.saleFeeCents-q.fixedFeeCents]];
  }
  if (s.mode==='manual') return [[1,MAX,int(s.commission,'commission',10000),int(s.fixed,'fixed'),int(s.program,'program',10000),0,int(s.programCap,'programCap')]];
  if (s.mode!=='reference'||!Object.hasOwn(segments,s.platform)) throw Error('Informe a tarifa da sua loja no modo manual.');
  return segments[s.platform];
}
function inputs(s) {
  const unitCost = ['materials','labor','overhead','packaging','freight'].reduce((sum,k)=>sum+int(s[k],k),0);
  return {...s, unitCost, tax:int(s.tax,'tax',10000), affiliate:int(s.affiliate,'affiliate',10000), ads:int(s.ads,'ads'), target:int(s.target,'target',9999), volume:int(s.volume,'volume',1000000), monthly:int(s.monthly,'monthly')};
}
function line(price, s, [, , rate, fixed, program=0, included=0, cap=0, quotedCommission=null]) {
  const commission=quotedCommission??roundPct(price,rate), programFee=included+(cap?Math.min(cap,roundPct(price,program)):roundPct(price,program));
  const platformFees=commission+fixed+programFee, tax=roundPct(price,s.tax), affiliate=roundPct(price,s.affiliate);
  const beforeAds=price-s.unitCost-platformFees-tax-affiliate;
  const contribution=beforeAds-s.ads;
  return {price, unitCost:s.unitCost, rate, commission, fixed, programFee, platformFees, tax, affiliate, ads:s.ads,
    beforeAds, contribution, margin:contribution*100/price, monthlyProfit:contribution*s.volume-s.monthly,
    maxAds:Math.max(0,beforeAds), breakEvenRoas:beforeAds>0?price/beforeAds:null,
    breakEvenVolume:contribution>0?Math.ceil(s.monthly/contribution):null};
}
export function simulate(s) {
  const p=int(s.price,'price',MAX,1), brackets=bands(s), basis=inputs(s);
  const band=brackets.find(([lo,hi])=>p>=lo&&p<=hi);
  if (!band) throw Error('Preço fora das faixas confirmadas. Use o modo manual para este item.');
  return line(p,basis,band);
}
/** Solve separately across fee bands; a higher price may pay a different fixed fee.
 * Use unrounded fees to bracket the search. Each rounded fee moves the result by <1 cent.
 * At very small slopes the finite bounded fallback still checks the exact cent result. */
export function minimumPrice(s, target=s.target) {
  if(s.mode==='official') return null; // Quote is scoped to one exact price, not a schedule.
  const basis=inputs({...s,target});
  for (const band of bands(s)) {
    const [lo,hi,rate,fixed,program=0,included=0,cap=0]=band;
    const need=basis.unitCost+fixed+included+basis.ads;
    const ranges=cap&&program
      ? [[lo,Math.min(hi,Math.floor(cap*10000/program)),program,0],
        [Math.max(lo,Math.floor(cap*10000/program)+1),hi,0,cap]]
      : [[lo,hi,program,0]];
    for (const [start,end,active,extra] of ranges) {
      if (start>end) continue;
      const slope=10000-rate-active-basis.tax-basis.affiliate-target;
      const required=(need+extra)*10000;
      // At most four separately rounded deductions; continuous vs exact differs by <= 2 cents.
      let from=start, to=end;
      if (slope>0) {
        from=Math.max(start,Math.ceil((required-20000)/slope));
        to=Math.min(end,Math.ceil((required+20000)/slope));
      } else if (slope<0) {
        to=Math.min(end,Math.floor((required-20000)/slope));
      } else {
        if (required>20000) continue;
        to=Math.min(end,start+9999); // Rounded percentage errors repeat every R$ 100.
      }
      for (let p=from;p<=to;p++) {
        if (line(p,basis,band).contribution*10000>=target*p) return p;
      }
    }
  }
  return null;
}
const format = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const money = n=>n===null?'—':format.format(n/100);
const decimal = (n,digits=1)=>n===null?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:digits});
const defaults={price:'199.90', materials:'',labor:'0',overhead:'0',packaging:'0',freight:'',tax:'',affiliate:'0',ads:'0',target:'15',volume:'100',monthly:'0',commission:'',fixed:'',program:'0',programCap:'0'};
const field = (k, suffix='R$', hint='')=>`<label>${labels[k]} (${suffix})<input name="${k}" type="number" min="0" step="${k==='volume'?'1':'0.01'}" value="${defaults[k]}" ${hint}></label>`;
const results = [
 ['Preço líquido do desconto',r=>money(r.price)],['Custo unitário total',r=>money(r.unitCost)],
 ['Comissão da plataforma',r=>money(r.commission)],['Taxa fixa',r=>money(r.fixed)],
 ['Programa / taxa adicional',r=>money(r.programFee)],['Imposto estimado',r=>money(r.tax)],
 ['Afiliado',r=>money(r.affiliate)],['Lucro unitário sem afiliado',r=>money(r.contribution+r.affiliate)],
 ['Lucro unitário com afiliado e Ads',r=>money(r.contribution)],['Margem',r=>decimal(r.margin,2)+'%'],
 ['Preço mínimo sem prejuízo unitário',r=>money(r.minimum)],['Preço para a margem alvo',r=>money(r.targetPrice)],
 ['CPA máximo de Ads antes do prejuízo unitário',r=>money(r.maxAds)],['ROAS de equilíbrio',r=>decimal(r.breakEvenRoas,2)],
 ['Unidades para cobrir fixos mensais',r=>decimal(r.breakEvenVolume,0)],['Projeção de lucro mensal',r=>money(r.monthlyProfit)]
];
if (typeof customElements!=='undefined') customElements.define('lord-profit',class extends HTMLElement {
  connectedCallback() {
    if (this.querySelector('form')) return;
    this.innerHTML=`<p class="muted small">Simulação por unidade; não publica preços e não registra lucro realizado. Use 0 somente quando o custo não se aplicar.</p>
      <form novalidate>
        <div class="form-grid"><label>Plataforma<select name="platform">${Object.entries(policies).map(([key,p])=>`<option value="${key}">${p.label}</option>`).join('')}</select></label>
        <label>Origem das tarifas<select name="mode"><option value="manual">Tarifas da minha conta (manual)</option><option value="reference">Tabela de referência</option><option value="official">Automática · cotação oficial do anúncio</option></select></label>
        ${field('price')}</div>
        <p class="muted small" data-profit-source></p>
        <div class="form-grid" data-profit-official hidden><label>Anúncio da loja ativa<input name="item" list="lord-profit-items" maxlength="21" placeholder="Selecione ou informe MLB…"></label></div>
        <div class="form-grid" data-profit-manual>${field('commission','%')}${field('fixed')}${field('program','%')}${field('programCap','R$','title="0 para não aplicar teto"')}</div>
        <details open><summary>Custos de produção, operação e metas</summary><div class="form-grid">
        ${['materials','labor','overhead','packaging','freight'].map(k=>field(k)).join('')}
        ${field('tax','%')}${field('affiliate','%')}${field('ads')}${field('target','%')}${field('volume','unidades')}${field('monthly')}</div></details>
        <div class="actions"><button class="btn primary" type="submit">Simular precificação</button> <button class="btn" type="button" data-profit-export disabled>Exportar relatório CSV</button>
        <button class="btn" type="button" data-profit-save>Guardar cenário</button> <button class="btn" type="button" data-profit-load>Carregar cenário</button><input type="file" accept=".json,application/json" hidden data-profit-file></div>
        <div class="out" data-profit-status role="status"></div>
        <div data-profit-output hidden><dl></dl></div>
      </form>`;
    const form=this.querySelector('form'), get=k=>form.elements.namedItem(k);
    const source=this.querySelector('[data-profit-source]'), manual=this.querySelector('[data-profit-manual]');
    const official=this.querySelector('[data-profit-official]');
    const status=this.querySelector('[data-profit-status]'), output=this.querySelector('[data-profit-output]');
    const exportBtn=this.querySelector('[data-profit-export]'), savedFile=this.querySelector('[data-profit-file]');
    let current=null, provenance='', revision=0, pending=false, previousPlatform='';
    const notify=s=>{status.textContent=s;};
    const refresh=()=>{
      const key=get('platform').value, p=policies[key];
      const opt=get('mode').options[1];
      opt.disabled=!Object.hasOwn(segments,key);
      const live=get('mode').options[2];
      live.disabled=key!=='mercado'||!this.dataset.account;
      if(previousPlatform!==key){
        previousPlatform=key;
        get('mode').value=key==='tiktok'?'reference':!live.disabled?'official':'manual';
      }
      if(get('mode').selectedOptions[0]?.disabled)get('mode').value='manual';
      manual.hidden=get('mode').value!=='manual';
      official.hidden=get('mode').value!=='official';
      source.textContent=p.note+' Consulta: '+REVIEWED+' · ';
      const link=(url,name)=>{
        const el=document.createElement('a'); el.href=url;el.target='_blank';el.rel='noopener noreferrer';el.textContent=name;source.append(el);
      };
      link(p.source,'Fonte oficial');
      if(p.shippingSource){source.append(' · ');link(p.shippingSource,'Programa de envio');}
    };
    const invalidate=()=>{revision++;current=null;provenance='';output.hidden=true;exportBtn.disabled=true;notify('');};
    form.addEventListener('input',()=>{invalidate();refresh();});
    form.addEventListener('change',()=>{invalidate();refresh();});
    const collect=()=>Object.fromEntries(new FormData(form));
    const parse=k=>{
      const raw=get(k).value;
      if(!/^\d+(?:\.\d{1,2})?$/.test(raw)) return NaN;
      return Math.round(Number(raw)*(k==='volume'?1:100));
    };
    form.addEventListener('submit',async event=>{
      event.preventDefault(); if(pending)return; invalidate();
      const expected=revision;
      const s={platform:get('platform').value,mode:get('mode').value,...Object.fromEntries(Object.keys(defaults).map(k=>[k,parse(k)]))};
      try {
        if(s.mode==='official'){
          s.itemId=get('item').value.trim().toUpperCase().replace(/^MLB-/,'MLB');
          if(!/^MLB\d{5,17}$/.test(s.itemId))throw Error('Selecione um anúncio da loja ou informe o ID MLB.');
          int(s.price,'price',MAX,1);inputs(s);
          let promise;
          pending=true;notify('Consultando a tarifa do anúncio no Mercado Livre…');
          this.dispatchEvent(new CustomEvent('lord-profit-quote',{bubbles:true,detail:{itemId:s.itemId,priceCents:s.price,respond:value=>{promise=value;}}}));
          if(!promise)throw Error('Selecione a loja vinculada ao conector oficial.');
          try{s.quote=await promise;}catch{throw Error('Tarifa indisponível. Confira se a loja está conectada, se o anúncio pertence a ela e se a logística é compatível. Nenhum valor foi estimado.');}
          if(expected!==revision||!this.isConnected)return;
          provenance='Mercado Livre · cotação oficial para '+s.itemId+' em '+new Date(s.quote.observedAt).toLocaleString('pt-BR')+'. Não inclui frete; um novo preço exige nova consulta.';
        }
        const value=simulate(s);
        current={...value, minimum:minimumPrice(s,0),targetPrice:minimumPrice(s)};
        const dl=output.querySelector('dl');
        dl.replaceChildren(...results.flatMap(([k,value])=>{
          const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=k;dd.textContent=value(current);return [dt,dd];
        }));
        output.hidden=false;exportBtn.disabled=false;
        notify(provenance||'Estimativa calculada. Confirme as tarifas no anúncio ou extrato; não é orientação fiscal.');
      } catch(e) { if(expected===revision&&this.isConnected)notify(e.message); }
      finally{pending=false;}
    });
    const save=(content,type,name)=>{
      const url=URL.createObjectURL(new Blob([content],{type}));
      const anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    exportBtn.addEventListener('click',()=>{
      if(!current) return;
      const rows=[['Plataforma',policies[get('platform').value].label],['Origem',get('mode').selectedOptions[0].textContent],['Revisão',REVIEWED],['Evidência',provenance],...results.map(([k,f])=>[k,f(current)])];
      const csv=rows.map(r=>r.map(x=>'"'+x.replaceAll('"','""')+'"').join(';')).join('\r\n');
      save('\uFEFF'+csv,'text/csv;charset=utf-8','lord-profit-relatorio.csv');
    });
    this.querySelector('[data-profit-save]').addEventListener('click',()=>save(JSON.stringify({version:1,values:collect()},null,2),'application/json','lord-profit-cenario.json'));
    this.querySelector('[data-profit-load]').addEventListener('click',()=>savedFile.click());
    savedFile.addEventListener('change',async()=>{
      const file=savedFile.files[0];if(!file)return;
      try{
        if(file.size>16000) throw Error();
        const data=JSON.parse(await file.text()),v=data?.values;
        if(data?.version!==1||!v||!Object.hasOwn(policies,v.platform)||!['manual','reference','official'].includes(v.mode))throw Error();
        for(const k of Object.keys(defaults)) if(typeof v[k]!=='string'||(v[k]&&!/^\d{1,8}(?:\.\d{1,2})?$/.test(v[k])))throw Error();
        get('platform').value=v.platform;
        refresh(); get('mode').value=v.mode;
        for(const k of Object.keys(defaults))get(k).value=v[k];
        get('item').value=typeof v.item==='string'&&/^MLB-?\d{5,17}$/i.test(v.item)?v.item:'';
        invalidate();refresh();notify('Cenário carregado. Simule para recalcular com as regras desta versão.');
      }catch{notify('Arquivo de cenário inválido.');}
      finally{savedFile.value='';}
    });
    if(Object.hasOwn(policies,this.dataset.platform||''))get('platform').value=this.dataset.platform;
    refresh();
  }
});
