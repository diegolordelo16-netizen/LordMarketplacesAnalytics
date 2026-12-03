const day = 86400000;
const known = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const scalar = v => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 100) : '';
const ageOk = (stamp, now, days = 7) => {
  const at = Date.parse(stamp);
  return Number.isFinite(at) && at <= now && at >= now - days * day;
};
const isoDate = stamp => new Date(stamp).toLocaleDateString('pt-BR', {timeZone:'UTC'});
const money = cents => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
const labels = { all:'Prioridades da loja', stock:'Estoque', ads:'Publicidade', finance:'Financeiro', collection:'Coletas' };

export function priorityCommand(command) {
  if (/^(?:prioridades(?: da loja| de hoje)?|(?:quais sao )?as prioridades(?: de hoje)?|o que (?:precisa da minha atencao|devo olhar|devo fazer|merece atencao)(?: hoje)?)$/.test(command)) return 'all';
  if (/^(?:como esta (?:o )?estoque|prioridades d[eo] estoque|risco de ruptura|o que vai faltar)$/.test(command)) return 'stock';
  if (/^(?:como esta (?:o )?financeiro|prioridades d[eo] financeiro|como esta a margem|tem prejuizo)$/.test(command)) return 'finance';
  if (/^(?:como estao (?:os )?anuncios patrocinados|prioridades (?:de ads|da publicidade)|tem ads sem estoque)$/.test(command)) return 'ads';
  if (/^(?:como estao (?:as )?coletas|o que falta coletar|prioridades (?:da coleta|de coletas))$/.test(command)) return 'collection';
  return null;
}

export function prioritizeStore({ accountId, accountName, inventory, finance, extension, alerts, now=Date.now(), scope='all' }={}) {
  if(!accountId || !Object.hasOwn(labels, scope)) return null;
  const ranked=[], gaps=[], observed={};
  const add=(group, score, title, evidence, view, id='')=>ranked.push({group,score,title,evidence,view,id});
  const wants=group=>scope==='all'||scope===group;
  const items=Array.isArray(inventory?.items) ? inventory.items.filter(r=>r&&ageOk(r.capturedAt,now)) : [];
  const stock=items.filter(r=>known(r.stock));
  if(wants('stock')||wants('ads')){
    if(!stock.length)gaps.push('Não há captura recente de estoque para confirmar disponibilidade.');
    observed.stock=stock.length;
    let adsObserved=0;
    for(const r of stock){
      const id=scalar(r.id)||scalar(r.external_id); if(!id)continue;
      const product=scalar(r.title)||scalar(r.external_id)||'Anúncio';
      const capture='Captura de '+isoDate(r.capturedAt)+' (UTC).';
      const zero=r.stock===0;
      if(known(r.adSpend))adsObserved++;
      if(wants('ads')&&zero&&known(r.adSpend)&&r.adSpend>0){
        add('ads',95,product+' apareceu sem estoque e com gasto de Ads observado',
          capture+' Foram observados '+money(Math.round(r.adSpend*100))+' em Ads. Isso não comprova que a campanha ainda está ativa.','inventory',id);
      }else if(wants('stock')&&zero){
        add('stock',90,product+' apareceu sem estoque',capture+' Estoque observado: zero.','inventory',id);
      }else if(wants('stock')&&r.stock>0&&known(r.coverageDays)&&r.coverageDays<=7&&r.window?.from&&r.window?.to){
        add('stock',75-r.coverageDays,product+' tem até '+Math.max(1,Math.ceil(r.coverageDays))+' dias de cobertura estimada',
          capture+' A estimativa usa vendas do período '+scalar(r.window.from)+' a '+scalar(r.window.to)+'.','inventory',id);
      }
    }
    if(wants('ads')&&!adsObserved)gaps.push('Não há captura recente que relacione gasto de Ads e estoque.');
  }
  if(wants('finance')){
    if(finance?.accountId===accountId&&finance?.confidence==='CONFLICTING_RECORDS')gaps.push('Há registros financeiros conflitantes; não calculei prejuízo a partir deles.');
    else if(finance?.accountId!==accountId||!Number.isSafeInteger(finance?.records)||finance.records<1||!Number.isSafeInteger(finance?.realizedProfitCents)){
      gaps.push('Não há lucro realizado conciliado na janela de 30 dias.');
    }else{
      observed.finance=finance.records;
      if(finance.realizedProfitCents<0)add('finance',88,'Resultado negativo nos registros conciliados',
        'Prejuízo de '+money(-finance.realizedProfitCents)+' em '+finance.records+' registro(s) disponíveis da janela de 30 dias. O período não tem cobertura integral garantida.','profitability');
    }
  }
  if(wants('collection')){
    if(extension?.connected===false)add('collection',82,'A extensão está sem sinal no serviço local',
      'Não dá para confirmar novas coletas sem a extensão. Isso não confirma que a sessão da loja expirou.','browserSync');
    else if(extension?.connected!==true)gaps.push('Não consegui verificar a conexão local da extensão.');
    else observed.extension=true;
  }
  if(scope==='all'){
    if(!Array.isArray(alerts))gaps.push('Não consegui consultar os alertas registrados da loja.');
    else for(const a of alerts){
      const title=scalar(a?.title);
      if(!title||a.account_id!==accountId||a.acknowledged_at||a.false_positive||!ageOk(a.created_at,now)||
        (a.muted_until&&Date.parse(a.muted_until)>now)||!['CRITICAL','WARN'].includes(a.severity))continue;
      add('alerts',a.severity==='CRITICAL'?100:70,title,'Alerta da loja registrado em '+isoDate(a.created_at)+' (UTC).','exec',scalar(a.id));
    }
  }
  const seen=new Set(), priorities=[];
  for(const row of ranked.sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title,'pt-BR')||a.id.localeCompare(b.id))){
    const key=row.view==='inventory'&&row.id?'listing:'+row.id:row.title.toLocaleLowerCase('pt-BR');
    if(seen.has(key))continue;
    seen.add(key);priorities.push(row);if(priorities.length===3)break;
  }
  return {scope,title:labels[scope],accountName:scalar(accountName)||'Loja ativa',priorities,gaps,observed,
    summary:priorities.length?priorities.length+' prioridade(s) nos dados disponíveis.':('Nenhuma prioridade identificada nos dados disponíveis.'+(gaps.length?' Confira as lacunas abaixo.':''))};
}

export function spokenPriorities(result){
  if(!result)return 'Selecione uma loja ativa para consultar prioridades.';
  const list=result.priorities.map((r,i)=>'Prioridade '+(i+1)+'. '+r.title+'. '+r.evidence);
  return [result.title+' de '+result.accountName+'.',result.summary,...list,
    result.gaps.length?'Atenção: '+result.gaps.join(' '):''].filter(Boolean).join(' ');
}
