/**
 * Marketplace Intelligence — Console local
 * Cobre todos os métodos IPC do serviço local. Nenhum botão decorativo:
 * cada ação chama uma rota real e mostra o resultado ou o erro real.
 */
'use strict';

// ------------------------------------------------------------------ estado
let activeImportJobId = '';
let activeImportAccountId = '';
let reportPaging = null;

const state = {
  token: new URLSearchParams(location.search).get('token') || sessionStorage.getItem('mi.token') || '',
  accountId: '',
  ownProductId: '',
  view: 'exec',
  relationsStatus: 'PENDENTE',
  historyPoints: [],
  execFilters:{marketplace:'',days:30,listingId:'',skuId:'',comparisonDays:7},
};

if (state.token) {
  sessionStorage.setItem('mi.token', state.token);
  if (location.search.includes('token=')) history.replaceState(null, '', location.pathname);
}

/** Token recuperado do serviço local quando a URL não traz mais o «?token=». */
async function recoverToken() {
  try {
    const res = await fetch('/api/token');
    const body = await res.json();
    const token = body?.result?.token;
    if (token) sessionStorage.setItem('mi.token', token);
    return token ?? '';
  } catch {
    return '';
  }
}

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function brl(cents) {
  if (cents == null || Number.isNaN(Number(cents))) return '—';
  return (Number(cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function num(v, digits = 0) {
  if (v == null || v === '' || Number.isNaN(Number(v))) return '—';
  return Number(v).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function pct(v) {
  return v == null ? '—' : `${num(v, 1)}%`;
}

function historyMetricConfig(){
  return {
    gmvCents: { label: 'Faturamento bruto', format: (v) => brl(v), color: '#4868dd' },
    netRevenueCents: { label: 'Receita líquida', format: (v) => brl(v), color: '#16a085' },
    orders: { label: 'Pedidos', format: (v) => num(v), color: '#a66dd4' },
    visits: { label: 'Visitas', format: (v) => num(v), color: '#d18b2c' },
    adSpendCents: { label: 'Investimento Ads', format: (v) => brl(v), color: '#d15f71' },
    adAttributedRevenueCents: { label: 'Receita atribuída Ads', format: (v) => brl(v), color: '#2696a6' },
    commissionCents: { label: 'Comissões observadas', format: (v) => brl(v), color: '#9b7bd3' },
    fixedFeeCents: { label: 'Tarifas fixas observadas', format: (v) => brl(v), color: '#be8b51' },
    units: { label: "Unidades", format: (v) => num(v,2), color: '#5b8def' },
    stockAvailable: { label: "Estoque disponível", format: (v) => num(v,2), color: '#5b8def' },
    returnsCount: { label: "Devoluções", format: (v) => num(v,2), color: '#5b8def' },
    cancellations: { label: "Cancelamentos", format: (v) => num(v,2), color: '#5b8def' },
    adClicks: { label: "Cliques Ads", format: (v) => num(v,2), color: '#5b8def' },
    adAttributedOrders: { label: "Pedidos atribuídos Ads", format: (v) => num(v,2), color: '#5b8def' },
    paidImpressions: { label: "Impressões pagas", format: (v) => num(v,2), color: '#5b8def' },
    organicImpressions: { label: "Impressões orgânicas", format: (v) => num(v,2), color: '#5b8def' },
    questionsPending: { label: "Perguntas pendentes", format: (v) => num(v,2), color: '#5b8def' },
    questionsAnswered: { label: "Perguntas respondidas", format: (v) => num(v,2), color: '#5b8def' },
    reviewCount: { label: "Avaliações", format: (v) => num(v,2), color: '#5b8def' },
    reviewRating: { label: "Nota observada", format: (v) => num(v,2), color: '#5b8def' },
    organicClicks: { label: "Cliques orgânicos", format: (v) => num(v,2), color: '#5b8def' },
    favorites: { label: "Favoritos", format: (v) => num(v,2), color: '#5b8def' },
    addToCart: { label: "Adições ao carrinho", format: (v) => num(v,2), color: '#5b8def' },
    newCustomers: { label: "Novos clientes", format: (v) => num(v,2), color: '#5b8def' },
    returningCustomers: { label: "Clientes recorrentes", format: (v) => num(v,2), color: '#5b8def' },
    shippingFeeCents: { label: "Frete", format: (v) => brl(v), color: '#5b8def' },
    taxCents: { label: "Tributos", format: (v) => brl(v), color: '#5b8def' },
    marketplaceFeeCents: { label: "Tarifas marketplace", format: (v) => brl(v), color: '#5b8def' },
    returnsValue: { label: "Valor das devoluções", format: (v) => brl(v*100), color: '#5b8def' },
    cancellationValue: { label: "Valor dos cancelamentos", format: (v) => brl(v*100), color: '#5b8def' },
    discounts: { label: "Descontos observados", format: (v) => brl(v*100), color: '#5b8def' },
    cvr: { label: "Conversão observada", format: (v) => pct(v), color: '#5b8def' },
    aovCents: { label: "Ticket médio observado", format: (v) => brl(v), color: '#5b8def' },
    acosPct: { label: "ACoS observado", format: (v) => pct(v), color: '#5b8def' },
    roas: { label: "ROAS observado", format: (v) => num(v,2), color: '#5b8def' },
    returnRatePct: { label: "Taxa de devolução observada", format: (v) => pct(v), color: '#5b8def' },
  };
}
function validHistoryPoints(points, metric) {
  return (Array.isArray(points) ? points : []).filter(p => p && typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && Number.isFinite(Date.parse(p.date+'T00:00:00Z')) && new Date(p.date+'T00:00:00Z').toISOString().slice(0,10)===p.date && typeof p[metric] === 'number' && Number.isFinite(p[metric])).sort((a,b)=>a.date.localeCompare(b.date));
}
function sliceHistoryPoints(points, days) {
  if(!Array.isArray(points))return [];
  const n=Number(days);
  if(![7,14,30].includes(n))return points;
  const dateValue=p=>{const s=p?.date;if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN;const ms=Date.parse(s+'T00:00:00Z');return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===s?ms:NaN;};
  const dates=points.map(dateValue).filter(Number.isFinite);
  if(!dates.length)return [];
  const from=dates.reduce((max,date)=>Math.max(max,date),-Infinity)-(n-1)*86400000;
  return points.filter(p=>dateValue(p)>=from);
}
function renderHistoryHeatmap(valid,metric,meta){
  const day=86400000,observed=new Map(valid.map(p=>[p.date,p[metric]]));
  const start=Date.parse(valid[0].date+'T00:00:00Z'),end=Date.parse(valid.at(-1).date+'T00:00:00Z');
  const from=Math.max(start,end-365*day),scale=valid.reduce((max,p)=>Math.max(max,Math.abs(p[metric])),1);
  const cells=[];
  for(let ms=from;ms<=end;ms+=day){const date=new Date(ms).toISOString().slice(0,10),v=observed.get(date);
    const label=date+' · '+(v===undefined?'Sem observação':meta.format(v));
    const level=v===undefined?0:Math.min(5,Math.ceil(Math.abs(v)/scale*5));
    cells.push('<span tabindex="0" class="lord-heat-cell '+(v===undefined?'missing':v<0?'negative':'positive')+' level-'+level+'" aria-label="'+esc(label)+'" title="'+esc(label)+'">'+esc(date.slice(8,10))+'</span>');
  }
  return '<p class="muted small">Mapa diário de observações; intensidade relativa ao maior valor absoluto, negativos em vermelho, ausentes hachurados. Não agrega dias.</p><div class="lord-heatmap" role="group" aria-label="'+esc(meta.label)+'">'+cells.join('')+'</div><details><summary>Valores observados</summary><div class="table-wrap"><table><thead><tr><th>Data UTC</th><th>Valor</th></tr></thead><tbody>'+valid.map(p=>'<tr><td>'+esc(p.date)+'</td><td>'+esc(meta.format(p[metric]))+'</td></tr>').join('')+'</tbody></table></div></details>';
}
function renderHistorySparkline(valid,metric,meta){
  const dates=valid.map(p=>Date.parse(p.date+'T00:00:00Z')),values=valid.map(p=>p[metric]),lo=Math.min(...values),hi=Math.max(...values),span=Math.max(1,hi-lo);
  const x=i=>5+(dates[i]-dates[0])/Math.max(86400000,dates.at(-1)-dates[0])*230,y=v=>35-(v-lo)/span*30;
  const path=valid.map((p,i)=>(i&&dates[i]-dates[i-1]===86400000?'L':'M')+' '+x(i)+' '+y(p[metric])).join(' ');
  return '<div class="lord-spark"><strong>'+esc(meta.format(values.at(-1)))+'</strong><svg viewBox="0 0 240 42" role="img" aria-label="'+esc(meta.label+' de '+valid[0].date+' a '+valid.at(-1).date)+'"><path class="trend-path" stroke="currentColor" d="'+path+'"/>'+valid.map((p,i)=>'<circle cx="'+x(i)+'" cy="'+y(p[metric])+'" r="2" fill="currentColor"><title>'+esc(p.date+' · '+meta.format(p[metric]))+'</title></circle>').join('')+'</svg><p class="muted small">Última observação · '+esc(valid.at(-1).date)+' · '+valid.length+' datas observadas</p></div>';
}
function renderHistoryChart(points, metric = 'gmvCents', mode = 'line', days = 'all') {
  const config=historyMetricConfig();
  const selected = Object.hasOwn(config,metric) ? metric : 'gmvCents';
  const meta = config[selected];
  const valid = validHistoryPoints(sliceHistoryPoints(points,days),selected);
  if(mode==='heatmap'&&valid.length)return renderHistoryHeatmap(valid,selected,meta);
  if(mode==='sparkline'&&valid.length)return renderHistorySparkline(valid,selected,meta);
  if (mode === 'table' && valid.length) return `<div class="table-wrap lord-history-table"><table><thead><tr><th>Data (UTC)</th><th>${esc(meta.label)}</th></tr></thead><tbody>${valid.map(p=>`<tr><td>${esc(p.date)}</td><td>${esc(meta.format(p[selected]))}</td></tr>`).join('')}</tbody></table></div>`;
  if (valid.length < 2) return `<div class="exec-history-empty"><span class="exec-metric-icon blue" aria-hidden="true"><span class="icon-trend">→</span></span>
    <strong>${valid.length ? esc(meta.format(valid[0][selected])) : 'Sem série para este recorte'}</strong>
    <p>${valid.length ? `Observação de ${esc(valid[0].date)}. O gráfico aparece a partir de duas datas.` : `Selecione outra métrica ou amplie a recência das capturas para consultar ${esc(meta.label.toLowerCase())}.`}</p>
  </div>`;
  const compact = typeof window !== 'undefined' && window.matchMedia('(max-width: 600px)').matches;
  const width = compact ? 360 : 720;
  const height = compact ? 185 : 235;
  const right = 18, top = 16, bottom = 30;
  const values = valid.map((p) => p[selected]);
  const min = Math.min(0, ...values), span = Math.max(1, Math.max(0, ...values) - min);
  const tickValues = [0, .25, .5, .75, 1].map(fraction => meta.format(min + span * fraction));
  const left = 16 + Math.max(...tickValues.map(tick => tick.length)) * 6.5;
  const dates = valid.map(p => Date.parse(p.date + 'T00:00:00Z'));
  const start = dates[0], end = dates.at(-1);
  const x = index => left + (dates[index] - start) / Math.max(86400000, end - start) * (width - left - right);
  const y = value => top + (1 - (value - min) / span) * (height - top - bottom);
  const path = valid.map((p, index) => `${index && dates[index] - dates[index - 1] === 86400000 ? 'L' : 'M'} ${x(index).toFixed(2)} ${y(p[selected]).toFixed(2)}`).join(' ');
  const ticks = tickValues.map((label, index) => {
    const yy = top + (height - top - bottom) * (1 - index / 4);
    return `<g><line class="trend-grid" x1="${left}" y1="${yy}" x2="${width-right}" y2="${yy}"/><text class="trend-axis" x="${left-10}" y="${yy+4}" text-anchor="end">${esc(label)}</text></g>`;
  }).join('');
  const dots = valid.map((p,index) => `<circle class="trend-dot" cx="${x(index)}" cy="${y(p[selected])}" r="4" stroke="${meta.color}"><title>${esc(p.date)} · ${esc(meta.format(p[selected]))}</title></circle>`).join('');
  const baseline = y(0);
  const barWidth = Math.max(1,Math.min(20,(width-left-right)/Math.max(1,(end-start)/86400000+1)*.7));
  const bars = valid.map((p,index) => `<rect class="trend-bar" x="${x(index)-barWidth/2}" y="${Math.min(baseline,y(p[selected]))}" width="${barWidth}" height="${Math.max(1,Math.abs(baseline-y(p[selected])))}" fill="${meta.color}"><title>${esc(p.date)} · ${esc(meta.format(p[selected]))}</title></rect>`).join('');
  const areas = valid.slice(1).map((p,i) => dates[i+1]-dates[i]===86400000 ? `<path d="M ${x(i)} ${baseline} L ${x(i)} ${y(valid[i][selected])} L ${x(i+1)} ${y(p[selected])} L ${x(i+1)} ${baseline} Z" fill="${meta.color}" opacity=".16"/>` : '').join('');
  const series = mode === 'bar' ? bars : (mode === 'area' ? areas : '') + `<path class="trend-path" d="${path}" stroke="${meta.color}"/>${dots}`;
  const first = valid[0].date, last = valid[valid.length-1].date;
  const dateLabel = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7);
  return `<div class="trend-chart-wrap"><svg class="trend-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Evolução de ${esc(meta.label)} de ${esc(first)} a ${esc(last)}">${ticks}${series}<text class="trend-axis" x="${left}" y="${height-8}">${dateLabel(first)}</text><text class="trend-axis" x="${width-right}" y="${height-8}" text-anchor="end">${dateLabel(last)}</text></svg></div>
    <div class="exec-chart-legend"><span class="exec-legend-marker" style="--series: ${meta.color}"></span>${esc(meta.label)} <span>·</span> ${valid.length} dias com dados</div><details class="lord-chart-detail"><summary>Explorar observações por data</summary><div class="table-wrap lord-history-table"><table><thead><tr><th>Data (UTC)</th><th>${esc(meta.label)}</th></tr></thead><tbody>${valid.map(p=>`<tr><td>${esc(p.date)}</td><td>${esc(meta.format(p[selected]))}</td></tr>`).join('')}</tbody></table></div></details>`;
}

function renderComparisonVisual(rows,metric,format){
  const visible=rows.filter(r=>[r.current?.metrics?.[metric],r.previous?.metrics?.[metric]].some(v=>typeof v==='number'&&Number.isFinite(v))).slice(0,12);
  if(!visible.length)return '';
  const scale=visible.reduce((max,r)=>Math.max(max,...[r.current?.metrics?.[metric],r.previous?.metrics?.[metric]].filter(Number.isFinite).map(Math.abs)),1);
  const bar=(v,label)=>typeof v==='number'&&Number.isFinite(v)?'<div class="lord-compare-track" aria-label="'+esc(label+': '+format(v))+'"><span class="'+(v<0?'negative':'positive')+'" style="width:'+Math.abs(v)/scale*100+'%"></span><small>'+esc(label+': '+format(v))+'</small></div>':'<small>'+esc(label)+': sem observação</small>';
  return '<details open><summary>Comparativo visual — até 12 linhas</summary><p class="muted small">Magnitude das observações. O sinal aparece no valor e na cor; comparabilidade deve ser verificada na tabela.</p>'+visible.map(r=>'<div class="lord-compare-row"><strong>'+esc(r.label||r.id)+'</strong>'+bar(r.current?.metrics?.[metric],'Atual')+bar(r.previous?.metrics?.[metric],'Anterior')+'</div>').join('')+'</details>';
}
function renderParticipationTreemap(rows,metric,format){
  if(!['gmv','netRevenue','orders','visits'].includes(metric))return '';
  const valid=rows.filter(r=>typeof r.current?.metrics?.[metric]==='number'&&Number.isFinite(r.current.metrics[metric])&&r.current.metrics[metric]>0);
  const total=valid.reduce((sum,r)=>sum+r.current.metrics[metric],0);
  if(!Number.isFinite(total)||total<=0)return '';
  let offset=0;
  const rects=valid.map((r,i)=>{const width=r.current.metrics[metric]/total*1000,x=offset;offset+=width;return '<rect x="'+x+'" y="0" width="'+width+'" height="110" fill="currentColor" opacity="'+(0.35+(i%4)*0.15)+'" stroke="var(--surface)" stroke-width="1"><title>'+esc((r.label||r.id)+': '+format(r.current.metrics[metric]))+'</title></rect>';}).join('');
  return '<details><summary>Treemap de participação observada</summary><p class="muted small">Somente valores positivos das linhas retornadas; não representa a participação total da loja. Sem dados ausentes ou negativos no denominador.</p><svg class="lord-treemap" viewBox="0 0 1000 110" role="img" aria-label="Área proporcional ao valor observado">'+rects+'</svg><p>'+valid.map(r=>esc(r.label||r.id)+': '+esc(num(r.current.metrics[metric]/total*100,1))+'%').join(' · ')+'</p></details>';
}
function renderObservedFunnel(row){
  const f=row?.growthOpportunity?.funnel||{},d=row?.funnelDetails||{};
  const stages=[['Impressões totais',d.totalImpressions],['Visitas',f.visits],['Carrinho',d.addToCart],['Checkout',d.checkout],['Pedidos',f.orders]];
  const scale=stages.reduce((max,[,v])=>typeof v==='number'&&Number.isFinite(v)&&v>=0?Math.max(max,v):max,1);
  return '<details><summary>Visualizar etapas: '+esc(row.label||row.id)+'</summary><p class="muted small">Contagens observadas por etapa, não usuários únicos nem coorte comprovada. Não calcula perdas quando as origens são incompatíveis.</p>'+stages.map(([label,v])=>'<div class="lord-funnel-row"><span>'+esc(label)+'</span>'+(typeof v==='number'&&Number.isFinite(v)&&v>=0?'<div class="lord-funnel-track"><span style="width:'+v/scale*100+'%"></span><strong>'+num(v)+'</strong></div>':'<span>Sem observação</span>')+'</div>').join('')+'</details>';
}
function renderForecastVisual(points){
  const valid=(Array.isArray(points)?points:[]).filter(p=>[p.value,p.low,p.high].every(Number.isFinite)&&p.low<=p.value&&p.value<=p.high);
  if(!valid.length)return '';
  const lo=Math.min(...valid.map(p=>p.low)),hi=Math.max(...valid.map(p=>p.high)),span=Math.max(1,hi-lo);
  return '<div class="lord-forecast-visual"><p class="muted small">Estimativa futura e faixa heurística; escala de '+num(lo,2)+' a '+num(hi,2)+'.</p>'+valid.map(p=>'<div class="lord-compare-row"><strong>Semana '+esc(p.week)+'</strong><div class="lord-range-track"><span style="left:'+(p.low-lo)/span*100+'%;width:'+(p.high-p.low)/span*100+'%"></span><i style="left:'+(p.value-lo)/span*100+'%"></i></div><small>'+num(p.low,2)+' – '+num(p.high,2)+' · '+num(p.value,2)+'</small></div>').join('')+'</div>';
}
function dt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR');
}

// ------------------------------------------------------------------ API
async function api(method, payload = {}) {
  if (!state.token) state.token = await recoverToken();
  const call = (token) =>
    fetch('/api/ipc', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: `ui-${Date.now()}`, method, protocolVersion: 1, token, payload }),
    });
  let res = await call(state.token);
  if (res.status === 401) {
    // O serviço gera um token novo a cada início: a aba pode ser de antes.
    const fresh = await recoverToken();
    if (fresh && fresh !== state.token) {
      state.token = fresh;
      // Never replay a personal preference write under a different session.
      dashboardPrefs = normalizeDashboardPrefs(null);
      dashboardPrefsAvailable = false; dashboardPrefsDirty = false; recentViews = []; state.allowedMethods=null;
      applyDashboardTheme();
      if ((['ui.preferences.set','agent.opportunity.classify','agent.feedback'].includes(method)||method.startsWith('director.'))) throw Error('Sessão mudou. Recarregue o painel antes de repetir a ação.');
      res = await call(fresh);
    }
  }
  if (res.status === 401) {
    toast('Sessão expirada. Reabra o painel pelo atalho do menu Iniciar.', 'bad');
    throw new Error('UNAUTHORIZED');
  }
  const body = await res.json();
  if (!body.ok) {
    const err = new Error(body.error?.message || 'falha na chamada');
    err.code = body.error?.code;
    throw err;
  }
  return body.result;
}

async function prestartRoute(path) {
  if (!state.token) state.token = await recoverToken();
  const request = () => fetch(path, { headers: { authorization: `Bearer ${state.token}` } });
  let response = await request();
  if (response.status === 401) {
    state.token = await recoverToken();
    if (state.token) response = await request();
  }
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(body.error?.message ?? 'Falha ao consultar a conexão local.');
  return body.result;
}

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'bad' ? 9000 : 4500);
}

async function run(fn, okMsg) {
  const out = await fn();
  if (okMsg) toast(okMsg);
  return out;
}

// ------------------------------------------------------------------ helpers de UI
function card(title, body, extra = '') {
  return `<section class="card"><header><h2>${esc(title)}</h2>${extra}</header><div class="card-body">${body}</div></section>`;
}

let tableSequence = 0;
function table(headers, rows, empty = 'Nenhum registro.') {
  if (!rows || !rows.length) return `<div class="empty">${esc(empty)}</div>`;
  const id = `mi-table-${++tableSequence}`;
  return `<div class="table-wrap" data-table-id="${id}" data-page="0" data-sort-column="-1" data-sort-direction="asc">
    <div class="table-tools"><input type="search" data-table-search placeholder="Pesquisar nesta tabela…" aria-label="Pesquisar nesta tabela"><span class="muted small" data-table-count></span><div class="table-page-tools"><button type="button" class="btn tiny ghost" data-table-action="prev" disabled>Anterior</button><button type="button" class="btn tiny ghost" data-table-action="next">Próxima</button></div></div>
    <table id="${id}"><thead><tr>${headers.map((h, index) => `<th><button type="button" class="table-sort" data-table-sort="${index}" aria-label="Ordenar por ${esc(h)}">${esc(h)} <span aria-hidden="true">↕</span></button></th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`;
}

function compareTableCells(left, right, direction = 1) {
  const a = String(left ?? '').trim(), b = String(right ?? '').trim();
  const missing = v => !v || /^(?:—|–|não informado|não comprovada|indisponível)$/i.test(v);
  if (missing(a) || missing(b)) return missing(a) === missing(b) ? 0 : missing(a) ? 1 : -1;
  const numeric = v => {
    const match = v.match(/^(R\$\s*)?(-?\d+(?:\.\d{3})*(?:,\d+)?)(?:\s*(%|d))?$/);
    if (!match) return null;
    const value = Number(match[2].replaceAll('.', '').replace(',', '.'));
    return Number.isFinite(value) ? { value, unit: match[1] ? 'BRL' : match[3] || '' } : null;
  };
  const date = v => {
    const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!m) return null;
    const value = Date.UTC(+m[3], +m[2]-1, +m[1], +(m[4]||0), +(m[5]||0), +(m[6]||0));
    const parsed = new Date(value);
    return parsed.getUTCDate() === +m[1] && parsed.getUTCMonth() === +m[2]-1 && parsed.getUTCFullYear() === +m[3] ? value : null;
  };
  const an=numeric(a), bn=numeric(b), ad=date(a), bd=date(b);
  if (an && bn && an.unit === bn.unit) return Math.sign(an.value-bn.value)*direction;
  if (ad !== null && bd !== null) return Math.sign(ad-bd)*direction;
  return a.localeCompare(b, 'pt-BR', {numeric:true,sensitivity:'base'})*direction;
}

function updateTableView(wrapper) {
  if (!wrapper) return;
  const body = wrapper.querySelector('tbody');
  const rows = Array.from(body?.rows || []);
  const query = (wrapper.querySelector('[data-table-search]')?.value || '').trim().toLocaleLowerCase('pt-BR');
  const column = Number(wrapper.dataset.sortColumn ?? -1);
  const direction = wrapper.dataset.sortDirection === 'desc' ? -1 : 1;
  if (column >= 0) {
    rows.sort((a, b) => compareTableCells(a.cells[column]?.textContent, b.cells[column]?.textContent, direction));
    for (const row of rows) body.appendChild(row);
  }
  const filtered = rows.filter((row) => !query || row.textContent.toLocaleLowerCase('pt-BR').includes(query));
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(0, Number(wrapper.dataset.page || 0)), pageCount - 1);
  wrapper.dataset.page = String(page);
  const visible = new Set(filtered.slice(page * pageSize, (page + 1) * pageSize));
  rows.forEach((row) => { row.hidden = !visible.has(row); });
  const count = wrapper.querySelector('[data-table-count]');
  if (count) count.textContent = `${filtered.length ? page * pageSize + 1 : 0}–${Math.min((page + 1) * pageSize, filtered.length)} de ${filtered.length}`;
  const prev = wrapper.querySelector('[data-table-action="prev"]');
  const next = wrapper.querySelector('[data-table-action="next"]');
  if (prev) prev.disabled = page <= 0;
  if (next) next.disabled = page >= pageCount - 1;
}

function initializeTables(root = document) {
  root.querySelectorAll('[data-table-id]').forEach(updateTableView);
}

function badge(text, kind = 'neutral') {
  return `<span class="badge ${kind}">${esc(text)}</span>`;
}

function qualityBadge(q) {
  const map = { VERIFIED: 'ok', CALCULATED: 'info', ESTIMATED: 'warn', ZERO: 'info', UNKNOWN: 'neutral', NOT_COLLECTED: 'neutral', UNAVAILABLE: 'bad' };
  return badge(q || '—', map[q] || 'neutral');
}

// ------------------------------------------------------------------ VISÃO EXECUTIVA
const COCKPIT_PATHS = {
  core:'m12 2 9 5v10l-9 5-9-5V7z M8 12h8m-4-4v8',
  coletas:'M4 5h16v13H4z M8 21h8m-4-3v3m-5-8 3-3 3 2 4-4',
  cash:'M3 7h18v12H3z m2-3h14 M8 13a4 4 0 0 0 8 0 M3 11a4 4 0 0 0 4-4m10 0a4 4 0 0 0 4 4',
  ads:'m3 13 5-2 11-6v14l-11-5-5-1zm5 1 2 6h3m7-8h2',
  stock:'m3 7 9-4 9 4v10l-9 4-9-4z m0 0 9 4 9-4m-9 4v10M7 5l9 4',
  ai:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3m4-13h3m-3 6h3M2 9h3m-3 6h3',
  radar:'M3 3v18h18M6 16l4-5 4 2 6-7m-4 0h4v4',
  compare:'M4 4v16h16M8 16v-5m4 5V7m4 9v-7m4 7V5',
};
const COCKPIT_VIEW_ICONS = {exec:'core',browserSync:'coletas',finance:'cash',ads:'ads',inventory:'stock',agents:'ai',regionalIntelligence:'radar',compare:'compare'};
function cockpitIcon(key){
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${COCKPIT_PATHS[key]||COCKPIT_PATHS.core}"/></svg>`;
}
const COCKPIT_ALIASES = {
  exec:'home inicial cockpit painel indicadores', browserSync:'extensao coletas captura navegador sincronizar ocr',
  finance:'lord profit lucro margem comissao taxas custos producao simulador precificacao cupom afiliado roas acos breakeven equilibrio',
  pricing:'precos ofertas promocoes cupom', inventory:'estoque ruptura reposicao inventario',
  ads:'anuncios patrocinados campanha roas tacos publicidade', agents:'ia gemini modelos inteligencia artificial copiloto',
  controlCenter:'autonomia automacao controles automacoes', observedLearning:'aprendizado memoria',
  systemHealth:'diagnostico conexao logs saude', connectors:'api integracao conectar credencial',
  accounts:'loja conta vendedor marketplace cadastro', growthOpportunities:'crescimento recomendacoes oportunidades',
  tasks:'fila jobs execucoes tarefas', listings:'anuncio produto captura sku', compare:'comparacao lojas periodos',
};

async function viewExec() {
  const generation = viewRenderSequence;
  const selectedAccount = state.accountId;
  const filters = { ...state.execFilters };
  const accountScope = selectedAccount ? { accountId: selectedAccount } : {};
  const entityScope = {
    ...accountScope,
    marketplace: filters.marketplace || undefined,
    listingId: filters.listingId || undefined,
    skuId: filters.skuId || undefined,
  };
  const scope = { ...entityScope, days: filters.days };
  const [primaryFrom, primaryTo, comparisonFrom, comparisonTo] = comparisonPreset(String(filters.comparisonDays||7));
  const diagnosticScope = { ...entityScope, primaryFrom, primaryTo, comparisonFrom, comparisonTo, groupBy: 'listing' };
  const showRealized = selectedAccount && !filters.listingId && !filters.skuId && !filters.marketplace;
  const read = (method, payload) => api(method, payload).catch(error => ({ error: error.message }));
  const [kpis, missions, alerts, history, diagnostic, realized, profitRows, regional, session] = await Promise.all([
    read('kpi.dashboard', scope),
    read('missions.today', accountScope),
    read('alerts.list', { ...accountScope, includeGlobal: Boolean(selectedAccount), limit: 200 }),
    read('kpi.history', scope),
    read('kpi.compare.detail', diagnosticScope),
    showRealized ? read('finance.realized.summary', accountScope) : null,
    showRealized ? read('finance.realized.list', { ...accountScope, limit: 100 }) : null,
    selectedAccount ? read('growth.regional.get', accountScope) : null,
    state.token ? api('auth.session', { token: state.token }).catch(() => null) : null,
  ]);

  const historyPoints = Array.isArray(history?.points) ? history.points : [];
  if (generation === viewRenderSequence) state.historyPoints = historyPoints;
  const historyMetric = state.historyMetric || 'gmvCents';
  const historyMode = state.historyChartMode || 'line';
  const marketNames = { mercado_livre: 'Mercado Livre', shopee: 'Shopee', amazon: 'Amazon' };
  const k = kpis?.totals;
  const stockCoverage = k && typeof k.stockCoverageDays === 'number' && Number.isFinite(k.stockCoverageDays)
    ? `${num(k.stockCoverageDays, 1)} d` : '—';
  const coverage = kpis?.coverage;
  const account = state.activeAccounts?.find(a => a.id === selectedAccount);
  const pendingAlerts = Array.isArray(alerts) ? alerts.filter(a => !a.acknowledged_at).length : null;
  const missionCount = Array.isArray(missions) ? missions.length : null;
  const signals = (diagnostic?.rows || []).flatMap(row => (row.diagnostics || []).map(d => ({ label: row.label, ...d })));
  const failures = [
    ['Indicadores', kpis], ['Missões', missions], ['Alertas', alerts], ['Histórico', history],
    ['Diagnósticos', diagnostic], ['Registros de lucro', profitRows], ['Resumo do lucro realizado', realized],
    ['Inteligência regional', regional],
  ].filter(([, value]) => value?.error);

  const kpi = (label, value, { metric, icon, tone = 'blue', view, anchor } = {}) => {
    const subtitle = metric ? 'Comparar '+(filters.comparisonDays||7)+' dias' : view || anchor ? 'Abrir detalhes' : '';
    const content = `${icon ? `<span class="exec-metric-icon ${tone}" aria-hidden="true">${icon === '↗' ? '<span class="icon-trend">→</span>' : icon}</span>` : ''}
      <span class="l">${esc(label)}</span><span class="v">${esc(value)}</span>
      ${subtitle ? `<span class="kpi-hint">${subtitle} <span aria-hidden="true">→</span></span>` : ''}`;
    if (metric) return `<button type="button" class="kpi kpi-drill" data-act="kpi-drilldown" data-metric="${metric}" aria-label="Detalhar ${esc(label)}" aria-description="${esc(value === '—' ? 'Dado indisponível' : value)}">${content}</button>`;
    if (view) return `<button type="button" class="kpi kpi-drill" data-act="nav" data-view="${view}">${content}</button>`;
    if (anchor) return `<a class="kpi kpi-drill" href="#${anchor}">${content}</a>`;
    return `<div class="kpi">${content}</div>`;
  };
  const shortcuts = [
    ['↗', 'Inteligência regional', regional?.error ? 'Status indisponível' : regional?.policy?.enabled ? 'Ativa nesta loja' : selectedAccount ? 'Desativada nesta loja' : 'Requer uma loja ativa', 'regionalIntelligence'],
    ['▥', 'Comparativo', 'Cruze lojas e períodos', 'compare'],
    ['$', 'Financeiro', 'Consulte registros de lucro', 'finance'],
    ['▦', 'Estoque', 'Acompanhe disponibilidade', 'inventory'],
    ['◇', 'Publicidade', 'Analise campanhas', 'ads'],
    ['⇄', 'Conectores', 'Gerencie fontes de dados', 'connectors'],
  ];
  const missionLabels = {
    CRITICAL_ALERT: 'Alerta crítico', QUICK_WIN: 'Oportunidade rápida', NORMAL: 'Acompanhar', ZOMBIE: 'Revisar baixo desempenho',
  };
  const listingLabels = new Map((kpis?.listings || []).map(item => [item.id, item.title || item.external_id || item.id]));
  const missionRows = (Array.isArray(missions) ? missions : []).map(m => `<div class="mission">
    <div class="mission-head"><strong>${esc(listingLabels.get(m.listingId) || m.listingId)}</strong>${badge(missionLabels[m.missionClass] || m.missionClass, m.missionClass === 'CRITICAL_ALERT' ? 'bad' : 'info')}</div>
    <div class="muted small">Prioridade ${num(m.score, 1)}/100${m.evidence?.length ? ` · ${esc(m.evidence.join(' · '))}` : ''}</div>
  </div>`).join('');
  const captureState = !coverage ? 'Cobertura indisponível' : coverage.capturedListings || coverage.accountsWithSnapshots ? 'Capturas no recorte' : 'Aguardando primeira captura';
  const actionView = selectedAccount ? 'browserSync' : 'accounts';
  const actionText = selectedAccount ? 'Abrir coletas' : 'Cadastrar conta';

  return `
    <div class="executive">
      <section class="exec-hero" aria-labelledby="exec-heading">
        <div class="exec-hero-content">
          <div class="lord-hero-eyebrow">${cockpitIcon('core')} Lord Analytics / Operação</div>
          <h2 id="exec-heading">Cockpit de operação</h2>
          <p>Vendas, estoque, campanhas e IA no mesmo painel.</p>
          <div class="exec-scope"><span aria-hidden="true"></span>${esc(account?.display_name || (selectedAccount ? 'Conta selecionada' : 'Nenhuma conta ativa'))}${account?.marketplace ? ' · ' + esc(marketNames[account.marketplace] || account.marketplace) : ''}</div>
          <div class="exec-hero-actions">
            <button type="button" class="btn exec-hero-button" data-act="nav" data-view="${actionView}">${actionText} <span aria-hidden="true">→</span></button>
            <a class="btn exec-hero-button" href="#workspace-directory-title">Explorar módulos</a>
          </div>
        </div>
        <div class="exec-hero-art" aria-hidden="true"><img src="cockpit-core.svg" alt="" width="630" height="325"></div>
      </section>
      <nav class="lord-cockpit-links" aria-label="Atalhos do cockpit">
        ${[['finance','Financeiro','Margem, custos e precificação'],['inventory','Estoque','Disponibilidade e ruptura'],['ads','Publicidade','Campanhas e resultados'],['agents','IA operacional','Execuções, decisões e modelos']].map(([view,title,desc])=>`
          <button type="button" class="lord-cockpit-link" data-act="nav" data-view="${view}"><span>${cockpitIcon(COCKPIT_VIEW_ICONS[view])}</span><span><strong>${title}</strong><small>${desc}</small></span><span aria-hidden="true">↗</span></button>`).join('')}
      </nav>

      ${failures.length ? `<details class="exec-failures"><summary>${failures.length} ${failures.length === 1 ? 'fonte indisponível' : 'fontes indisponíveis'}</summary><ul>${failures.map(([name, value]) => `<li>${esc(name)} · ${esc(value.error)}</li>`).join('')}</ul></details>` : ''}

      <section class="card exec-filters" aria-label="Filtros do painel">
        <div class="exec-filter-head"><h3>Filtros dos indicadores</h3><span>Recência das capturas</span></div>
        <div class="exec-filter-fields">
          <label>Marketplace<select id="exec-market"><option value="">Todos</option>${Object.entries(marketNames).map(([key, label]) => `<option value="${key}" ${filters.marketplace === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          <label>Última captura<select id="exec-days">${[1, 7, 30, 90, 365].map(days => `<option value="${days}" ${filters.days === days ? 'selected' : ''}>${days} ${days === 1 ? 'dia' : 'dias'}</option>`).join('')}</select></label>
          <label>Comparação<select id="exec-compare-days">${[7,30].map(days=>`<option value="${days}" ${(filters.comparisonDays||7)===days?'selected':''}>${days} dias completos</option>`).join('')}</select></label><label>ID do anúncio<input id="exec-listing" maxlength="200" value="${esc(filters.listingId)}" placeholder="Todos os anúncios"></label>
          <label>ID do SKU<input id="exec-sku" maxlength="200" value="${esc(filters.skuId)}" placeholder="Todos os SKUs"></label>
          <div class="exec-filter-actions">
            <button type="button" class="btn primary" data-act="exec-filter">Aplicar filtros</button>
            <button type="button" class="btn ghost" data-act="exec-reset" ${filters.marketplace || filters.days !== 30 || (filters.comparisonDays||7)!==7 || filters.listingId || filters.skuId ? '' : 'disabled'}>Limpar</button>
          </div>
        </div>
      </section>

      <section aria-labelledby="exec-kpi-title">
        <div class="exec-section-head"><h3 id="exec-kpi-title">Indicadores principais</h3><span>— indica dado indisponível</span></div>
        <div class="exec-kpi-grid">
          ${kpi('Faturamento bruto', brl(k?.gmvCents), { metric: 'gmv', icon: '$' })}
          ${kpi('Receita líquida', brl(k?.netRevenueCents), { metric: 'netRevenue', icon: '↗', tone: 'violet' })}
          ${kpi('Pedidos', num(k?.orders), { metric: 'orders', icon: '▤', tone: 'cyan' })}
          ${kpi('Conversão', pct(k?.cvr), { metric: 'cvr', icon: '%', tone: 'green' })}
        </div>
      </section>
      <div id="kpi-drilldown-out" class="out exec-anchor" aria-live="polite"></div>

      <div class="exec-columns">
        <section class="card exec-history">
          <header>
            <div><h2>Evolução dos indicadores</h2><p>Últimos ${filters.days} dias de captura</p></div>
            <label><span class="sr-only">Métrica do gráfico</span><select id="history-metric" ${history?.error ? 'disabled' : ''}>${Object.entries(historyMetricConfig()).map(([key, metric]) => `<option value="${esc(key)}" ${key === historyMetric ? 'selected' : ''}>${esc(metric.label)}</option>`).join('')}</select></label>
          </header>
          <div class="card-body">
            <div class="lord-chart-tools"><label>Visualização<select id="history-chart-mode" ${history?.error ? 'disabled' : ''}>${[['line','Linha'],['area','Área'],['bar','Barras'],['heatmap','Mapa de calor'],['sparkline','Sparkline'],['table','Tabela']].map(([key,label])=>`<option value="${key}" ${historyMode===key?'selected':''}>${label}</option>`).join('')}</select></label><label>Recorte visual<select id="history-zoom" ${history?.error?'disabled':''}>${[['all','Todo o período'],['7','Últimos 7 dias do recorte'],['14','Últimos 14 dias'],['30','Últimos 30 dias']].map(([key,label])=>`<option value="${key}" ${String(state.historyZoom||'all')===key?'selected':''}>${label}</option>`).join('')}</select></label><button type="button" class="btn" data-act="history-csv" ${history?.error?'disabled':''}>CSV</button><button type="button" class="btn" data-act="history-export" ${history?.error?'disabled':''}>Exportar série JSON</button></div>
            <div id="history-chart" aria-live="polite">${history?.error ? '<div class="empty bad-text">Falha ao carregar o histórico.</div>' : renderHistoryChart(historyPoints, historyMetric, historyMode,state.historyZoom||'all')}</div>
            <p class="exec-chart-caption">Cada ponto é a última observação do dia (UTC). Lacunas indicam dias sem dados.</p>
          </div>
        </section>
        <section class="card exec-coverage">
          <header><div><h2>Dados e prioridades</h2><p>${captureState}</p></div></header>
          <div class="exec-coverage-body">
            <div class="exec-coverage-stat"><span>Anúncios com captura</span><strong>${coverage ? num(coverage.capturedListings) + '/' + num(coverage.totalListings) : '—'}</strong></div>
            ${coverage?.totalListings ? `<progress value="${coverage.capturedListings}" max="${coverage.totalListings}" aria-label="Anúncios com captura"></progress>` : ''}
            <div class="exec-coverage-stat"><span>Lojas com capturas gerais</span><strong>${num(coverage?.accountsWithSnapshots)}</strong></div>
            <div class="exec-priorities">
              <a href="#exec-missions"><span>Missões do dia</span><strong>${num(missionCount)} <span aria-hidden="true">→</span></strong></a>
              <a href="#exec-alerts"><span>Alertas pendentes</span><strong>${num(pendingAlerts)} <span aria-hidden="true">→</span></strong></a>
            </div>
            <button type="button" class="btn" data-act="nav" data-view="${actionView}">${actionText}</button>
          </div>
        </section>
      </div>

      <section aria-labelledby="exec-workspace-title">
        <div class="exec-section-head"><h3 id="exec-workspace-title">Explorar operação</h3></div>
        <div class="exec-shortcuts">${shortcuts.map(([icon, label, caption, view]) => `<button type="button" class="exec-shortcut" data-act="nav" data-view="${view}">
          <span class="exec-metric-icon blue" aria-hidden="true">${icon === '↗' ? '<span class="icon-trend">→</span>' : icon}</span><span><strong>${label}</strong><small>${caption}</small></span><span class="exec-shortcut-arrow" aria-hidden="true">→</span>
        </button>`).join('')}</div>
      </section>

      ${renderWorkspaceDirectory()}

      <details class="card exec-details">
        <summary>Mais indicadores <span>Lucro, estoque, Ads e pós-venda</span></summary>
        <div class="exec-kpi-grid exec-kpi-extra">
          ${kpi('Unidades vendidas', num(k?.units))}
          ${kpi('Visitas', num(k?.visits), { metric: 'visits' })}
          ${kpi('Ticket médio', brl(k?.aovCents), { metric: 'aov' })}
          ${kpi('Lucro realizado registrado', brl(realized?.realizedProfitCents), { anchor: 'exec-financial' })}
          ${kpi('Lucro de contribuição', brl(k?.contributionCents), { view: 'profitability' })}
          ${kpi('Margem de contribuição', pct(k?.contributionMarginPct), { view: 'profitability' })}
          ${kpi('ACoS', pct(k?.acosPct), { metric: 'acos' })}
          ${kpi('ROAS', num(k?.roas, 2), { metric: 'roas' })}
          ${kpi('Taxa de devolução', pct(k?.returnRatePct), { metric: 'returnRate' })}
          ${kpi('Cobertura estimada de estoque', stockCoverage, { view: 'inventory' })}
        </div>
      </details>

      <div id="exec-missions" class="exec-anchor">
        ${card('Missões do dia', '<p class="muted small">Prioridades da loja ativa calculadas a partir dos sinais coletados.</p>' + (missionRows || `<div class="empty">${missions?.error ? 'Missões indisponíveis.' : 'Nenhuma missão calculada para este escopo.'}</div>`))}
      </div>
      <div id="exec-alerts" class="exec-anchor">
        ${card('Alertas', '<p class="muted small">Últimos 200 registros do escopo; globais identificados separadamente. Reconhecer um alerta não altera o marketplace.</p>'+table(['Escopo','Severidade','Regra','Mensagem','Quando','Estado','Ações'],
      (Array.isArray(alerts) ? alerts : []).map((a) => `<tr>
        <td>${esc(a.account_id||'Global')}</td>
        <td>${badge(a.severity || '—', ['CRITICO','CRITICAL'].includes(a.severity) ? 'bad' : a.severity==='INFO'?'info':'warn')}</td>
        <td>${esc(a.rule || a.kind || '—')}</td><td>${esc(a.title || a.message || '—')}${a.recommendation?'<div class="muted small">'+esc(a.recommendation)+'</div>':''}</td><td>${dt(a.created_at)}</td>
        <td>${a.acknowledged_at?(a.false_positive?'Falso positivo':'Reconhecido'):'Pendente'}</td>
        <td>${!a.acknowledged_at&&session?.ok&&session.role==='super_admin'?`<button type="button" class="btn tiny" data-act="alert-ack" data-id="${esc(a.id)}" data-account="${esc(a.account_id||'')}">Reconhecer</button> <button type="button" class="btn tiny ghost" data-act="alert-ack" data-id="${esc(a.id)}" data-account="${esc(a.account_id||'')}" data-false="true">Falso positivo</button>`:'—'}</td></tr>`),
      alerts?.error ? 'Falha ao consultar alertas.' : 'Nenhum alerta registrado no escopo.'))}
      </div>
      <div data-exec-widget="diagnostics">${card('Diagnósticos automáticos — '+(filters.comparisonDays||7)+' dias completos', '<p class="muted small">'+esc(diagnostic?.diagnosticPolicy||'Comparação de snapshots; não comprova causalidade.')+' · '+esc(primaryFrom)+' a '+esc(primaryTo)+' versus '+esc(comparisonFrom)+' a '+esc(comparisonTo)+' (UTC).</p>'+table(['Anúncio','Indicador','Atual','Anterior','Sinal observado'],signals.slice(0,100).map(d=>'<tr><td>'+esc(d.label)+'</td><td>'+esc(d.metric)+'</td><td>'+num(d.current,2)+'</td><td>'+num(d.previous,2)+'</td><td>'+esc(d.note)+'</td></tr>'),diagnostic?.error?'Falha ao consultar diagnósticos.':'Nenhum sinal com evidência suficiente.')+table(['Campanha','Investimento','Receita atribuída'],(diagnostic?.campaigns||[]).slice(0,100).map(d=>'<tr><td>'+esc(d.label||d.campaignId)+'</td><td>'+brl(d.spend*100)+'</td><td>'+brl(d.attributedRevenue*100)+'</td></tr>'),'Nenhuma campanha com evidência suficiente para revisão.')+'<button class="btn" data-act="nav" data-view="compare">Abrir comparações detalhadas</button>')}</div>
      <div id="exec-financial" class="exec-anchor exec-financial">
        ${card('Lucro realizado — evidências', !selectedAccount||filters.listingId||filters.skuId||filters.marketplace?'<p class="muted">Selecione uma loja sem filtros adicionais para consultar registros de lucro.</p>':realized?.error?'<p class="bad-text">'+esc(realized.error)+'</p>':realized?.confidence==='CONFLICTING_RECORDS'?'<p class="bad-text">Registros conflitantes: intervalos sobrepostos ou escopos misturados. Corrija a conciliação antes de somar.</p>':realized?.records?'<p>Registros: '+num(realized.records)+' · Escopo: '+esc(realized.scope)+' · Origens: '+esc(realized.sourceClasses.join(', '))+'</p><p class="muted small">Histórico de registros disponíveis, sem cobertura integral comprovada. Não é o lucro dos últimos 30 dias.</p>':'<p class="muted">Nenhum registro de lucro realizado. Dado ausente não é zero.</p>')}
        ${card('Histórico do lucro registrado',table(['Período inicial','Período final','Escopo','Lucro registrado','Origem'],(Array.isArray(profitRows)?profitRows:[]).map(r=>'<tr><td>'+dt(r.period_start)+'</td><td>'+dt(r.period_end)+'</td><td>'+esc(r.listing_id||'Loja')+'</td><td>'+brl(r.realizedProfitCents)+'</td><td>'+esc(r.source_class)+'</td></tr>'),profitRows?.error?'Falha ao carregar registros.':'Selecione uma loja com registros de lucro.')+'<p class="muted small">Registros individuais; períodos sobrepostos não são somados.</p>')}
      </div>
      <div data-exec-widget="forecast">${card('Previsão de tendência local', `
      <div class="form-row">
        <label>Métrica <select id="fcst-metric"><option value="gmv">GMV</option><option value="orders">Pedidos</option><option value="visits">Visitas</option><option value="units">Unidades</option><option value="adSpend">Investimento em Ads</option><option value="adAttributedRevenue">Receita atribuída a Ads</option><option value="stockAvailable">Estoque disponível</option></select></label>
        <label>Horizonte <select id="fcst-horizon"><option value="7">7 dias</option><option value="14">14 dias</option><option value="28" selected>28 dias</option><option value="56">56 dias</option></select></label>
        <button class="btn" data-act="forecast-run" ${selectedAccount ? '' : 'disabled'}>Calcular previsão</button>
      </div>
      <p class="muted small">Usa o histórico da loja ativa e exige 8 semanas distintas de capturas. Projeção linear local com intervalo heurístico; não é promessa de venda nem inferência causal.</p>
      <div id="forecast-out" class="out"></div>`)}</div>
      ${card('Como os indicadores são calculados', '<p class="muted small">GMV: faturamento bruto observado. Ticket médio: GMV ÷ pedidos. CVR: pedidos ÷ visitas × 100. ACoS: investimento Ads ÷ receita atribuída × 100. ROAS: receita atribuída ÷ investimento Ads. Taxa de devolução: devoluções ÷ pedidos × 100. Cobertura de estoque: estoque disponível ÷ média diária de vendas, quando ambas as entradas estão disponíveis. Lucro de contribuição e margem de contribuição não são calculados pelo agregado de snapshots sem custos conciliados. Lucro realizado exige registros financeiros conciliados e não equivale ao lucro estimado. Sem denominador positivo ou com dados ausentes, o resultado fica indisponível. Estes totais refletem snapshots; não comprovam automaticamente um período de vendas.</p>')}
    </div>
  `;
}

// ------------------------------------------------------------------ ANÚNCIOS / CAPTURA
async function viewListings() {
  const snaps = await api('capture.snapshot', state.accountId ? { accountId: state.accountId } : {});
  const accountSnaps = state.accountId ? await api('capture.accountSnapshots',{accountId:state.accountId,limit:30}) : [];
  const details=state.accountId?await api('capture.details',{accountId:state.accountId,limit:100}):[];
  const chartPoints=state.accountId?await api('capture.chartPoints',{accountId:state.accountId,limit:100}):[];
  const listings = new Map();
  for (const snapshot of snaps) if (!listings.has(snapshot.listing_id)) listings.set(snapshot.listing_id, snapshot);
  return card('Snapshots capturados', table(
    ['Marketplace', 'Anúncio', 'Preço capturado', 'Promoção observada', 'Conversão observada', 'Quando', 'Origem', 'Qualidade'],
    (snaps || []).slice(0, 100).map((s) => `<tr>
      <td>${esc(s.marketplace || '—')}</td>
      <td>${esc(s.external_id || s.listing_id || '—')}${s.title ? `<div class="muted small">${esc(s.title)}</div>` : ''}</td>
      <td>${typeof s.metrics?.price === 'number' ? brl(Math.round(s.metrics.price * 100)) : '—'}</td>
      <td>${typeof s.metrics?.originalPrice==='number'?brl(Math.round(s.metrics.originalPrice*100)):'—'}${typeof s.metrics?.promotionDiscountPct==='number'?` · ${num(s.metrics.promotionDiscountPct)}%` : ''}</td>
      <td>${typeof s.metrics?.conversionRatePct==='number'?`${num(s.metrics.conversionRatePct)}%`:'—'}</td>
      <td>${dt(s.captured_at || s.created_at)}</td>
      <td>${esc(s.source_class || '—')}</td>
      <td>${qualityBadge(s.quality || s.status)}</td></tr>`),
    'Nenhum snapshot. Use a extensão na página do anúncio para capturar.')
    + '<div class="actions"><button class="btn" data-act="nav" data-view="browserSync">Abrir Extensão & Coletas</button></div>')
  + card('Indicadores observados da loja',table(['Área','Vendas brutas','Pedidos','Conversão exibida','Conversão Ads exibida','Cliques orgânicos','Período/filtros observados','Capturado em'],(accountSnaps||[]).map(s=>`<tr><td>${esc(s.page_kind)}</td><td>${typeof s.metrics?.gmv==='number'?brl(Math.round(s.metrics.gmv*100)):'—'}<div class="small muted">${esc(s.evidence?.gmv||'')}</div></td><td>${typeof s.metrics?.orders==='number'?num(s.metrics.orders):'—'}</td><td>${typeof s.metrics?.conversionRatePct==='number'?num(s.metrics.conversionRatePct)+'%':'—'}</td><td>${typeof s.metrics?.adConversionRatePct==='number'?num(s.metrics.adConversionRatePct)+'%':'—'}</td><td>${typeof s.metrics?.organicClicks==='number'?num(s.metrics.organicClicks):'—'}</td><td>${esc(s.evidence?.filtersAndPeriod||'não informado')}</td><td>${dt(s.captured_at)}</td></tr>`),'Selecione uma loja com capturas. Valores ausentes não são zeros.')+'<p class="muted small">Taxas exibidas na origem; não substituem KPIs calculados nem comprovam períodos compatíveis.</p>')
  + card('Reputação observada da loja',table(['Indicador','Valor','Evidência','Data'],(accountSnaps||[]).filter(s=>s.page_kind==='seller_reputation').flatMap(s=>Object.entries({"sellerCancellationRatePct":"Cancelamento pelo vendedor","complaintRatePct":"Reclamações","onTimeShippingRatePct":"Envio no prazo","responseRatePct":"Resposta","orderDefectRatePct":"Pedidos com defeito","lateShipmentRatePct":"Envios atrasados","validTrackingRatePct":"Rastreio válido","nonFulfillmentRatePct":"Não cumprimento","chatResponseRatePct":"Resposta do chat","mediatedComplaintRatePct":"Reclamações mediadas"}).filter(([key])=>typeof s.metrics?.[key]==='number').map(([key,label])=>`<tr><td>${esc(label)}</td><td>${num(s.metrics[key])}%</td><td>${esc(s.evidence?.[key]||'—')}</td><td>${dt(s.captured_at)}</td></tr>`)),'Nenhum indicador explícito de reputação capturado.'))
  + card('Campanhas, anúncios Ads, variações e armazéns capturados',table(['Tipo','Identificador','Entidade pai','Indicadores observados','Origem / filtros','Capturado em'],(details||[]).map(s=>`<tr><td>${esc(s.kind)}</td><td>${esc(s.external_id)}${s.label?`<div class="muted small">${esc(s.label)}</div>`:''}</td><td>${esc(s.parent_external_id||'—')}</td><td>${Object.entries(s.metrics||{}).map(([key,value])=>`${esc(key)}: ${esc(value)}`).join('<br>')}</td><td>${esc(s.context?.filtersAndPeriod||'período não informado')}</td><td>${dt(s.captured_at)}</td></tr>`),'Nenhum detalhe com identidade e dados reconhecidos. Abra uma página correspondente do vendedor.')+'<p class="muted small">Dados capturados por entidade; não são somados aos totais da loja.</p>')
  + card('Dados textuais de gráficos',table(['Gráfico','Série','Dimensão','Valor observado','Unidade','Filtros','Capturado em'],(chartPoints||[]).map(p=>`<tr><td>${esc(p.chart_title)}</td><td>${esc(p.series)}</td><td>${esc(p.dimension)}</td><td>${esc(p.raw_text)}</td><td>${esc(p.unit==='UNSPECIFIED'?'Não especificada':p.unit)}</td><td>${esc(p.filter_signature||'—')}</td><td>${dt(p.captured_at)}</td></tr>`),'Nenhuma série textual reconhecida. Gráficos somente visuais não são estimados.')+'<p class="muted small">Pontos observados em tabelas visíveis associadas aos gráficos, sem soma automática aos KPIs.</p>')
  + card('Detalhe de KPI por anúncio', `
    <div class="form-row">
      <label class="grow">Anúncio <select id="kpi-listing-id">${listings.size ? [...listings.values()].map((item) =>
        `<option value="${esc(item.listing_id)}">${esc(item.external_id ?? item.listing_id)}${item.title ? ` · ${esc(item.title)}` : ''}</option>`).join('') : '<option value="">Nenhum snapshot</option>'}</select></label>
      <button class="btn" data-act="kpi-listing" ${listings.size ? '' : 'disabled'}>Calcular KPIs</button>
    </div>
    <div id="kpi-listing-out" class="out"></div>`);
}

// ------------------------------------------------------------------ FINANCEIRO
const REALIZED_FIELDS=[["netRevenueCents","Receita líquida"],["productCostCents","Custo dos produtos"],["packagingCents","Embalagens"],["shippingCents","Frete"],["marketplaceFeesCents","Taxas marketplace"],["taxesCents","Impostos"],["adSpendCents","Publicidade"],["refundsCents","Reembolsos"],["returnLogisticsCents","Logística reversa"],["cancellationLossCents","Perdas em cancelamentos"],["otherCostsCents","Outros custos"]];
function realizedPayload(read,accountId){
  if(!accountId)throw new Error('Selecione uma loja.');
  const from=read('rp-from'),to=read('rp-to'),evidence=read('rp-evidence').trim();
  const validDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
  if(!validDate(from)||!validDate(to)||from>to||!evidence)throw new Error('Informe período válido e evidência da conciliação.');
  const payload={accountId,listingId:read('rp-listing').trim()||undefined,periodStart:from+'T00:00:00.000Z',periodEnd:to+'T23:59:59.999Z',sourceClass:'F_USER_INPUT',evidence:{source:evidence}};
  for(const [key,label] of REALIZED_FIELDS){
    const raw=read('rp-'+key).trim();
    if(!/^\d+(?:[.,]\d{1,2})?$/.test(raw))throw new Error('Informe '+label+'; use 0 somente se confirmado.');
    const cents=Math.round(Number(raw.replace(',','.'))*100);
    if(!Number.isSafeInteger(cents)||cents<0)throw new Error('Valor inválido: '+label);
    payload[key]=cents;
  }
  return payload;
}
async function viewFinance() {
  return card('Lord Profit — precificação e margem', globalThis.LordProfit.markup())
  + card('Registrar lucro realizado', state.accountId?`
    <p class="muted small">Informe valores efetivamente conciliados. Nenhum campo financeiro é preenchido automaticamente com zero. Não desconte duas vezes valores já incluídos na receita líquida.</p>
    <div class="form-grid"><label>Anúncio (ID interno, opcional)<input id="rp-listing" maxlength="200"></label><label>Início (UTC)<input type="date" id="rp-from"></label><label>Fim (UTC)<input type="date" id="rp-to"></label>
    ${REALIZED_FIELDS.map(([key,label])=>`<label>${esc(label)} (R$)<input id="rp-${key}" inputmode="decimal" placeholder="0,00"></label>`).join('')}</div>
    <label>Referência da conciliação (relatório, data, origem)<textarea id="rp-evidence" maxlength="500" rows="2"></textarea></label>
    <button class="btn primary" data-act="finance-realized-save">Registrar valores conciliados</button><div id="rp-out" class="out" aria-live="polite"></div>
  `:'<p class="muted">Selecione uma loja para registrar lucro.</p>')
  + card('Simulador de margem e cenários', `
    <div class="form-grid">
      <label>Preço de venda (R$) <input id="fs-price" type="number" step="0.01" value="199.90"></label>
      <label>Custo do produto (R$) <input id="fs-cost" type="number" step="0.01" value="89.00"></label>
      <label>Comissão (%) <input id="fs-commission" type="number" step="0.01" value="16"></label>
      <label>Taxa fixa (R$) <input id="fs-fixed" type="number" step="0.01" value="5.00"></label>
      <label>Frete (R$) <input id="fs-shipping" type="number" step="0.01" value="0"></label>
      <label>Imposto (%) <input id="fs-tax" type="number" step="0.01" value="6"></label>
      <label>Desconto (%) <input id="fs-discount" type="number" step="0.01" value="0"></label>
      <label>Orçamento de Ads (R$) <input id="fs-ads" type="number" step="0.01" value="20.00"></label>
      <label>Devoluções (%) <input id="fs-returns" type="number" step="0.01" value="3"></label>
      <label>Embalagem (R$) <input id="fs-packaging" type="number" step="0.01" value="2.50"></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="finance-simulate">Simular</button></div>
    <div id="finance-out" class="out"></div>`)
  + card('Simulador de kits e combos', `
    <label>Componentes em JSON <textarea id="bundle-json" rows="8">[
  {"name":"Produto A","priceCents":15990,"quantity":1,"unitCostCents":7000,"commissionPct":16,"fixedFeeCents":500,"taxPct":6,"shippingCents":0,"packagingCents":250},
  {"name":"Produto B","priceCents":8990,"quantity":1,"unitCostCents":3500,"commissionPct":16,"fixedFeeCents":0,"taxPct":6,"shippingCents":0,"packagingCents":150}
]</textarea></label>
    <div class="form-row"><label>Desconto do kit (%) <input id="bundle-discount" type="number" min="0" max="100" step="0.1" value="5"></label><label>Ads alocado (R$) <input id="bundle-ads" type="number" min="0" step="0.01" value="0"></label><button class="btn primary" data-act="bundle-simulate">Simular kit</button></div>
    <p class="muted small">Informe valores em centavos no JSON. Tarifas e custos devem refletir o cenário pretendido. A simulação não cria nem publica ofertas.</p><div id="bundle-out" class="out"></div>`)
  + card('Custos por SKU', `
    <div class="form-row">
      <label>SKU <input id="fc-sku" placeholder="SKU-001"></label>
      <label>Custo (R$) <input id="fc-cost" type="number" step="0.01" placeholder="89.00"></label>
      <button class="btn" data-act="finance-cost">Registrar custo</button>
    </div>
    <p class="muted small">Cada alteração é versionada: o histórico de custos é preservado.</p>`);
}

// ------------------------------------------------------------------ SEO & KEYWORDS
async function viewKeywords() {
  const accountId=state.accountId;
  const [kws, gaps, seoHistory, seoWatches, seoConfig] = await Promise.all([
    api('keyword.list', {}).catch(() => []),
    api('keyword.gap', { accountId: state.accountId || 'local:default' }).catch(() => []),
    accountId?api('seo.external.history',{accountId}).catch(()=>[]):[],
    accountId?api('seo.watch.list',{accountId}).catch(()=>[]):[],
    api('seo.config.status').catch(()=>({configured:false,schedulesEnabled:false})),
  ]);
  return card('Adicionar palavra-chave', `
    <div class="form-grid">
      <label>Termo <input id="kw-term" placeholder="capacete norisk ff302"></label>
      <label>Intenção <select id="kw-intent">
        <option value="PRODUTO_DIRETO">Produto direto</option><option value="MARCA">Marca</option>
        <option value="MODELO_COMPATIBILIDADE">Modelo/compatibilidade</option>
        <option value="BENEFICIO_USO">Benefício/uso</option><option value="KIT_ATACADO">Kit/atacado</option>
        <option value="SAZONAL">Sazonal</option></select></label>
      <label>Marketplace <input id="kw-mp" value="mercado_livre"></label>
      <label>Origem <select id="kw-src">
        <option value="AUTOCOMPLETE">Autocomplete</option><option value="TITULO_CONCORRENTE">Título de concorrente</option>
        <option value="PERGUNTA">Pergunta de comprador</option><option value="ADS_REPORT">Relatório de Ads</option>
        <option value="IMPORTACAO">Importação</option></select></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="kw-add">Adicionar termo</button></div>`)
  + card('Conexão SEO externa — DataForSEO',`<p class="muted small">${seoConfig.configured?'Credencial disponível · '+esc(seoConfig.source):'Não configurado'} · Agendamento ${seoConfig.schedulesEnabled?'habilitado':'desabilitado'}. Nenhum teste pago automático. ${num(seoConfig.usage?.requests??0)}/20 consultas em 24h · custo conhecido USD ${seoConfig.usage?.knownCostUsd==null?'—':esc(seoConfig.usage.knownCostUsd)} · ${num(seoConfig.usage?.unknownCosts??0)} custos desconhecidos. Bloqueia novas consultas após USD 5 conhecidos; não é teto garantido de cobrança.</p><div class="form-grid"><label>Login da API<input id="seo-config-login" autocomplete="off" maxlength="254"></label><label>Senha da API<input id="seo-config-password" type="password" autocomplete="off" maxlength="256"></label><label><input id="seo-config-schedules" type="checkbox" ${seoConfig.schedulesEnabled?'checked':''}> Permitir agendamentos tarifados autorizados individualmente</label></div><button class="btn" data-act="seo-config-save">Salvar conexão local</button> <button class="btn ghost" data-act="seo-config-clear">Desconectar</button>`)
  + (accountId?card('Pesquisa SEO externa — OpenSEO / DataForSEO', `
    <p class="muted small">Google Brasil em português; ChatGPT externo EUA/en; backlinks da web global. Selecione outra localização canônica somente para SERP. Não representa volume ou posição no Mercado Livre, Shopee ou Amazon. Cada consulta pode ser cobrada pela DataForSEO, inclusive falhas. Configure a conexão acima; as consultas ficam no histórico da loja.</p>
    <div class="form-grid"><label>Pesquisa<select id="seo-external-mode"><option value="suggestions">Sugestões de palavras-chave</option><option value="googleVolume">Volume Google Ads (até 20 termos, um por linha)</option><option value="related">Termos relacionados</option><option value="ideas">Ideias de palavras-chave</option><option value="serp">Resultados Google (SERP)</option><option value="ranked">Palavras-chave de domínio concorrente</option><option value="domain">Visibilidade de domínio</option><option value="backlinks">Resumo de backlinks</option><option value="overview">Visão geral da palavra-chave</option><option value="competitors">Concorrentes na SERP</option><option value="pages">Páginas orgânicas de domínio</option><option value="backlinkRows">Backlinks individuais</option><option value="referringDomains">Domínios de referência</option><option value="backlinkPages">Páginas com backlinks</option><option value="lighthouse">Auditoria técnica Lighthouse (URL HTTPS)</option><option value="aiGoogle">Menções em IA Google (BR/pt)</option><option value="aiChatGPT">Menções ChatGPT (EUA/en)</option></select></label>
    <label>Termo, domínio ou termos Google Ads<textarea id="seo-external-query" maxlength="1620" rows="2" placeholder="capacete ou exemplo.com.br"></textarea></label><label>Limite<input id="seo-external-limit" type="number" min="1" max="100" value="25"></label><label>Dispositivo (SERP)<select id="seo-external-device"><option value="desktop">Desktop</option><option value="mobile">Mobile</option></select></label><label>Localização canônica (somente SERP, opcional)<input id="seo-external-location" maxlength="160" placeholder="Sao Paulo,State of Sao Paulo,Brazil"></label></div>
    <button class="btn" data-act="seo-external-research">Consultar fonte externa</button><div id="seo-external-out" class="out" aria-live="polite"></div>`):card("SEO externo","Selecione uma conta para guardar o histórico."))
  + (accountId?card('Histórico SEO externo da loja',table(['Data','Consulta','Modo','Escopo','Status','Custo USD','Ações'],seoHistory.map(r=>'<tr><td>'+dt(r.requested_at)+'</td><td>'+esc(r.query)+'</td><td>'+esc(r.mode)+'</td><td>'+esc(r.scope)+'</td><td>'+esc(r.status)+'</td><td>'+esc(r.cost_usd??'—')+'</td><td><button class="btn tiny" data-act="seo-run-show" data-id="'+esc(r.id)+'">Abrir</button> '+(['suggestions','related','ideas','overview','ranked','googleVolume'].includes(r.mode)&&r.status==='OK'?'<button class="btn tiny" data-act="seo-run-groups" data-id="'+esc(r.id)+'">Agrupar</button>':'')+'</td></tr>'),'Nenhuma consulta.')+
    '<div class="form-grid"><label>Amostra do domínio próprio<select id="seo-gap-own"><option value="">Selecione</option>'+seoHistory.filter(r=>r.mode==='ranked'&&r.status==='OK').map(r=>'<option value="'+esc(r.id)+'">'+esc(r.query)+' · '+dt(r.requested_at)+'</option>').join('')+'</select></label><label>Amostra concorrente<select id="seo-gap-other"><option value="">Selecione</option>'+seoHistory.filter(r=>r.mode==='ranked'&&r.status==='OK').map(r=>'<option value="'+esc(r.id)+'">'+esc(r.query)+' · '+dt(r.requested_at)+'</option>').join('')+'</select></label></div><button class="btn" data-act="seo-gap">Comparar Keyword Gap</button><div class="form-grid"><label>Pesquisa de termos<select id="seo-opportunities-run"><option value="">Selecione</option>'+seoHistory.filter(r=>['suggestions','related','ideas','overview','ranked','googleVolume'].includes(r.mode)&&r.status==='OK').map(r=>'<option value="'+esc(r.id)+'">'+esc(r.query)+' · '+dt(r.requested_at)+'</option>').join('')+'</select></label><label>Início do período financeiro (UTC)<input id="seo-opportunities-from" type="date"></label><label>Fim do período financeiro (UTC)<input id="seo-opportunities-to" type="date"></label></div><button class="btn" data-act="seo-opportunities">Cruzar com margem, estoque, vendas e Ads</button><div id="seo-history-out" class="out" aria-live="polite"></div>')+
    card('Monitoramento Google — opt-in',`
    <p class="muted small">Desativado por padrão. Habilite os agendamentos na conexão SEO acima e autorize cada monitoramento. Cada execução pode ser tarifada; limite finito de consultas, não de dólares. Falhas suspendem o monitoramento; sem retry.</p>
    <div class="form-grid"><label>Palavra-chave<input id="seo-watch-keyword" maxlength="200"></label><label>Domínio próprio<input id="seo-watch-domain" maxlength="200"></label><label>Dispositivo<select id="seo-watch-device"><option value="desktop">Desktop</option><option value="mobile">Mobile</option></select></label><label>Localização canônica opcional<input id="seo-watch-location" maxlength="160"></label><label>Intervalo (dias)<input id="seo-watch-interval" type="number" value="7" min="1" max="30"></label><label>Máximo de consultas<input id="seo-watch-max" type="number" value="4" min="1" max="30"></label></div>
    <button class="btn" data-act="seo-watch-create">Autorizar monitoramento</button>`+
    table(['Termo','Domínio','Dispositivo','Próxima','Restantes','Estado','Ações'],seoWatches.map(r=>'<tr><td>'+esc(r.keyword)+'</td><td>'+esc(r.domain)+'</td><td>'+esc(r.device)+'</td><td>'+dt(r.next_run_at)+'</td><td>'+num(r.remaining)+'</td><td>'+esc(r.enabled?'Ativo · '+(r.last_status||'Aguardando'):'Desativado · '+(r.last_status||'—'))+'</td><td><button class="btn tiny" data-act="seo-watch-history" data-id="'+esc(r.id)+'">Histórico</button> '+(r.enabled?'<button class="btn tiny" data-act="seo-watch-disable" data-id="'+esc(r.id)+'">Desativar</button>':'')+'</td></tr>'),'Nenhum monitoramento.')+'<div id="seo-watch-out" class="out" aria-live="polite"></div>'):'')
  + card('Banco de palavras-chave', table(['Termo', 'Intenção', 'Marketplace', 'Origem', 'Sinal', 'Confiança'],
    (kws || []).slice(0, 200).map((k) => `<tr>
      <td>${esc(k.term)}</td><td>${esc(k.intent || '—')}</td><td>${esc(k.marketplace || '—')}</td>
      <td>${esc(k.source || '—')}</td><td>${esc(k.demand_signal || '—')}</td><td>${esc(k.confidence || '—')}</td></tr>`),
    'Nenhuma palavra-chave registrada.'))
  + card('Lacunas (keyword gap)', `<pre class="json">${esc(JSON.stringify(gaps, null, 2))}</pre>`)
  + card('Inteligência local de palavras-chave', `
    <div class="form-row"><button class="btn" data-act="kw-suggest">Sugerir termos pelos títulos</button><button class="btn" data-act="kw-cluster">Agrupar termos</button><button class="btn" data-act="kw-visibility">Calcular visibilidade</button><button class="btn" data-act="kw-cannibal">Detectar canibalização</button></div>
    <p class="muted small">Sugestões são extraídas do catálogo local, sem estimar volume de busca. Visibilidade usa apenas SERPs capturadas e não representa participação de mercado.</p>
    <div id="kw-intelligence-out" class="out"></div>`)
  + card('Rank tracker', `
    <div class="form-row">
      <label class="grow">Anúncio (MLB...) <input id="rk-listing" placeholder="MLB1234567890"></label>
      <label>Posição <input id="rk-pos" type="number" min="1" placeholder="7"></label>
      <button class="btn" data-act="rk-add">Registrar posição</button>
      <button class="btn ghost" data-act="rk-hist">Ver histórico</button>
    </div>
    <div id="rk-out" class="out"></div>`);
}

// ------------------------------------------------------------------ RADAR DE MERCADO
async function viewMarket() {
  if(!state.accountId)return card('Radar de mercado','<p>Selecione uma loja ativa para registrar observações.</p>');
  return card('Snapshot de categoria', `
    <div class="form-grid">
      <label>Marketplace da loja <input id="mk-mp" value="${esc(state.activeAccounts?.find(a=>a.id===state.accountId)?.marketplace||'')}" readonly></label>
      <label>Categoria <input id="mk-cat" placeholder="Capacetes"></label>
      <label>Preço mínimo (R$) <input id="mk-min" type="number" step="0.01"></label>
      <label>Preço mediano (R$) <input id="mk-med" type="number" step="0.01"></label>
      <label>Preço máximo (R$) <input id="mk-max" type="number" step="0.01"></label>
      <label>Anúncios observados <input id="mk-count" type="number"></label>
    </div>
    <label>Referência da evidência <input id="mk-evidence" maxlength="500" placeholder="Relatório, data ou origem"></label><div class="actions"><button class="btn primary" data-act="mk-snapshot">Registrar snapshot</button></div><div id="mk-result" aria-live="polite"></div>`)
  + card('Oportunidades de produto', `
    <div class="form-grid">
      <label>Termo/nicho <input id="op-term" placeholder="capacete infantil"></label>
      <label>Demanda (0-100) <input id="op-demand" type="number" min="0" max="100"></label>
      <label>Concorrência (0-100) <input id="op-comp" type="number" min="0" max="100"></label>
      <label>Margem projetada (%) <input id="op-margin" type="number" step="0.1"></label>
    </div>
    <label>Referência da evidência <input id="op-evidence" maxlength="500" placeholder="Relatório, data ou origem"></label><div class="actions"><button class="btn primary" data-act="op-add">Registrar oportunidade</button></div><div id="op-result" aria-live="polite"></div>
    <p class="muted small">Premissas manuais não verificadas: não geram score comprovado nem alteram o marketplace.</p>`);
}

// ------------------------------------------------------------------ CONCORRÊNCIA (núcleo)
async function localImageFingerprint(file){
  if(!['image/jpeg','image/png','image/webp','image/gif','image/bmp'].includes(file.type)||file.size>8*1024*1024)throw Error('Use imagens JPEG, PNG, WebP, GIF ou BMP de até 8 MiB.');
  const bitmap=await createImageBitmap(file);
  try{
    if(bitmap.width*bitmap.height>40000000)throw Error('Imagem excede 40 megapixels.');
    const canvas=document.createElement('canvas');canvas.width=9;canvas.height=8;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('Canvas indisponível.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,9,8);ctx.drawImage(bitmap,0,0,9,8);
    const data=ctx.getImageData(0,0,9,8).data;
    const gray=i=>data[4*i]*299+data[4*i+1]*587+data[4*i+2]*114;
    let hash='';
    for(let y=0;y<8;y++)for(let x=0;x<8;x+=4){
      let nibble=0;for(let k=0;k<4;k++)nibble=(nibble<<1)|Number(gray(y*9+x+k)>gray(y*9+x+k+1));
      hash+=nibble.toString(16);
    }
    const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    return {label:file.name.slice(0,200),sha256:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join(''),dhash64:hash};
  }finally{bitmap.close();}
}
function contentEvidenceView(content,relationId){
  const desc=content?.description?.comparison,promo=content?.promotions?.comparison,images=content?.images?.comparison;
  const origin=v=>v?esc(v.sourceClass)+' · '+dt(v.capturedAt):'—';
  const rows=[
    ['Descrição: similaridade lexical',desc?.lexicalSimilarityPct==null?'—':num(desc.lexicalSimilarityPct)+'%'],
    ['Descrição: termos exclusivos concorrente',desc?.rivalOnlyTerms?.join(', ')||'—'],
    ['Descrição: termos exclusivos próprios',desc?.ownOnlyTerms?.join(', ')||'—'],
    ['Promoções comuns',promo?.common?.join(' | ')||'—'],
    ['Promoções exclusivas concorrente',promo?.rivalOnly?.join(' | ')||'—'],
    ['Promoções exclusivas próprias',promo?.ownOnly?.join(' | ')||'—'],
    ['Imagens: pares comparáveis',images?.comparableVisualPairs??'—'],
    ['Imagens: arquivos idênticos',images?.identicalPairs??'—'],
    ['Imagens: melhor correspondência por concorrente',images?.bestMatches?.map((p,i)=>'Imagem '+(i+1)+': '+(p?p.visualSimilarityPct+'% (própria '+(p.ownIndex+1)+')':'não comparável')).join(' | ')||'—']
  ];
  const origins=['description','promotions','images'].map(k=>'<tr><td>'+esc({description:'Descrição',promotions:'Promoções',images:'Imagens'}[k])+'</td><td>'+origin(content?.[k]?.own)+'</td><td>'+origin(content?.[k]?.rival)+'</td></tr>');
  return '<h3>Descrição, promoções e similaridade visual</h3>'+table(['Comparação','Resultado'],rows.map(([k,v])=>'<tr><td>'+esc(k)+'</td><td>'+esc(v)+'</td></tr>'),'Sem dados')+
    table(['Evidência','Produto próprio','Concorrente'],origins,'Sem evidências')+
    '<p class="muted small">'+esc(content?.note||'Sem amostras comparáveis.')+' · '+esc(images?.note||'dHash estima semelhança estrutural.')+'</p>'+
    '<div class="form-grid"><label>Origem do registro manual<select data-content-side><option value="OWN">Produto próprio</option><option value="RIVAL">Concorrente</option></select></label>'+
    '<label class="wide">Descrição observada<textarea data-content-description maxlength="30000"></textarea></label>'+
    '<label><input type="checkbox" data-content-promo-known> Promoções verificadas (lista vazia = nenhuma observada)</label>'+
    '<label class="wide">Promoções (uma por linha)<textarea data-content-promotions maxlength="40000"></textarea></label>'+
    '<label class="wide">Imagens locais (até 20; somente hashes são armazenados)<input data-content-files type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"></label></div>'+
    '<button class="btn" data-act="content-save" data-id="'+esc(relationId)+'">Registrar evidência manual</button>';
}
async function viewCompetition() {
  const generation = viewRenderSequence;
  const accountId = state.accountId;
  const products = accountId ? await api('competitor.ownProduct.list', { accountId }) : [];
  const ownProductId = products.some((product) => product.id === state.ownProductId) ? state.ownProductId : products[0]?.id || '';
  const stats = accountId ? await api('competitor.stats', { accountId, ...(ownProductId ? { ownProductId } : {}) }) : null;
  if (generation === viewRenderSequence && accountId === state.accountId) state.ownProductId = ownProductId;
  const s = stats || {};
  const rules = s.learningRules || [];
  const legacy=accountId?await api('competitor.list',{accountId}).catch(error=>({error:error.message})):null;

  const ranking=Array.isArray(s.publicRanking)?s.publicRanking:[];
  const rankGroups=new Map();
  for(const row of ranking){
    const period=row.sold_lower_bound==null?'Sem volume informado':/no mês passado$/i.test(row.sold_evidence||'')?'Mês passado':'Período não declarado';
    const key=row.marketplace+' · '+period;
    if(!rankGroups.has(key))rankGroups.set(key,[]);
    rankGroups.get(key).push(row);
  }
  const rankingCard=card('Ranking competitivo — evidências públicas',
    '<p class="muted small">Selecione um produto ou referência de pesquisa. Os grupos separam marketplace e período informado. Ordenação por quantidade mínima vendida visível; quando ausente, por posição observada na busca. Não representa faturamento, participação de mercado ou ranking absoluto.</p>'+
    ([...rankGroups].map(([group,rows])=>'<h3>'+esc(group)+'</h3>'+table(['Ordem','Produto','Vendas exibidas','Preço','Avaliação','Avaliações','Posição observada','Patrocinado','Similaridade','Captura'],rows.map((r,index)=>'<tr><td>'+num(index+1)+'</td><td>'+esc(r.title)+(r.url?'<div class="small muted">'+esc(r.url)+'</div>':'')+'</td><td>'+esc(r.sold_evidence||'Não informado')+'</td><td>'+(r.price_cents==null?'—':brl(r.price_cents))+'</td><td>'+(r.rating==null?'—':num(r.rating,2))+'</td><td>'+(r.reviews==null?'—':num(r.reviews))+'</td><td>'+num(r.observed_order)+'</td><td>'+(r.sponsored===1?'Sim':'Não identificado')+'</td><td>'+(r.similarity_pct==null?'—':num(r.similarity_pct,1)+'%')+'</td><td>'+dt(r.observed_at)+'</td></tr>'),'Sem resultados.')).join('')||'<p>Nenhuma evidência pública coletada. Use a pesquisa de produto e marca ou a varredura do catálogo na extensão.</p>'));
  const jobs=accountId?await api('competitor.autonomous',{action:'list',accountId}).catch(()=>[]):[];
  const autonomousCard=card('Pesquisa e monitoramento autônomos', `
    <div class="form-grid">
      <label>Produto para pesquisa livre<input id="autocomp-title" maxlength="200"></label>
      <label>Marca (opcional)<input id="autocomp-brand" maxlength="200"></label>
      <label>Limite de produtos do catálogo<input id="autocomp-limit" type="number" min="1" max="500" value="50"></label>
      <label>Ciclos de monitoramento<input id="autocomp-cycles" type="number" min="1" max="30" value="1"></label>
      <label>Intervalo (minutos)<input id="autocomp-interval" type="number" min="15" max="43200" value="1440"></label>
      <div><span class="small muted">Marketplaces</span>${['mercado_livre','shopee','amazon'].map(m=>'<label class="chk"><input class="autocomp-mp" type="checkbox" value="'+m+'" '+(m==='mercado_livre'?'checked':'')+'> '+m+'</label>').join('')}</div>
    </div><div class="actions">
      <button class="btn primary" data-act="autocomp-research" ${accountId?'':'disabled'}>Pesquisar produto e marca</button>
      <button class="btn" data-act="autocomp-selected" ${ownProductId?'':'disabled'}>Pesquisar produto selecionado</button>
      <button class="btn" data-act="autocomp-catalog" ${accountId?'':'disabled'}>Varrer catálogo capturado</button>
      <button class="btn ghost" data-act="autocomp-refresh">Atualizar resultados</button>
    </div><p class="muted small">A extensão executa as tarefas com o navegador aberto. A pesquisa não altera anúncios. Amazon exige permissão pública concedida na extensão. Ciclos falhos ficam disponíveis para revisão.</p>`
    +table(['Produto','Estado','Ciclos restantes','Próxima execução','Resultado','Ações'],(Array.isArray(jobs)?jobs:[]).map(j=>'<tr><td>'+esc(products.find(p=>p.id===j.own_product_id)?.title||j.own_product_id)+'</td><td>'+esc(j.status)+'</td><td>'+num(j.cycles_remaining)+'</td><td>'+dt(j.due_at)+'</td><td>'+esc(j.result_json||'—')+'</td><td>'+(['QUEUED','NOT_VERIFIED','PAUSED'].includes(j.status)&&j.cycles_remaining>0?(j.status==='QUEUED'?'<button class="btn tiny" data-act="autocomp-pause" data-id="'+esc(j.id)+'">Pausar</button>':'<button class="btn tiny" data-act="autocomp-resume" data-id="'+esc(j.id)+'">Retomar</button>'):'')+'</td></tr>'),'Nenhuma tarefa registrada.'));
  return autonomousCard + rankingCard + card('Meu produto', `
    <div class="form-grid">
      <label>Título <input id="op-title" placeholder="Capacete Norisk FF302 Fechado Fosco Preto"></label>
      <label>Marca <input id="op-brand" placeholder="Norisk"></label>
      <label>Modelo <input id="op-model" placeholder="FF302"></label>
      <label>Categoria <input id="op-category" placeholder="Capacetes"></label>
      <label>Preço (R$) <input id="op-price" type="number" step="0.01"></label>
      <label>Marketplace <input id="op-mp" value="mercado_livre"></label>
      <label class="wide">Link do anúncio <input id="op-url" placeholder="https://produto.mercadolivre.com.br/..."></label>
      <label class="wide">Atributos (chave=valor; chave=valor) <input id="op-attrs" placeholder="tipo=fechado; certificacao=NBR 7471"></label>
      <label class="wide">Variações (separadas por vírgula) <input id="op-vars" placeholder="Preto, Cinza"></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="own-add">Cadastrar produto próprio</button></div>
    <p class="muted small">Informe o link e a extensão preenche os dados ao capturar a página; o cadastro manual continua válido.</p>`)
  + card('Produtos cadastrados', table(['Produto', 'Marketplace', 'Preço', 'Ações'],
    (products || []).map((p) => `<tr>
      <td>${p.research_only?'<span class="small muted">Referência de pesquisa · </span>':''}${esc(p.title)}</td><td>${esc(p.marketplace)}</td><td>${p.price_cents==null?'—':brl(p.price_cents)}</td>
      <td><button class="btn tiny ${ownProductId === p.id ? 'primary' : ''}" data-act="own-select" data-id="${p.id}">Selecionar</button></td></tr>`),
    'Nenhum produto próprio cadastrado.'))
  + card('Busca assistida de concorrentes', `
    <div class="form-row">
      <div class="grow">
        <div class="tiny muted">Marketplaces</div>
        <span class="checks">
          ${['mercado_livre', 'shopee', 'amazon']
            .map((m) => `<label class="chk"><input type="checkbox" class="mp-chk" value="${m}" ${m === 'mercado_livre' ? 'checked' : ''}> ${esc(m)}</label>`).join('')}
        </span>
      </div>
    </div>
    <div class="form-row">
      <label class="grow">Candidatos capturados (JSON da extensão) <textarea id="search-candidates" rows="4" placeholder='[{"marketplace":"mercado_livre","title":"...","brand":"...","priceCents":43900}]'></textarea></label>
    </div>
    <div class="actions">
      <button class="btn" data-act="search-plan">Preparar buscas por título, SKU e atributos</button>
      <button class="btn primary" data-act="search">Analisar candidatos informados</button>
      <button class="btn ghost" data-act="search-demo">Carregar exemplo (MODO DEMONSTRATIVO)</button>
    </div>
    <p class="muted small">Candidatos colados manualmente são identificados como entrada do operador; a demonstração não é salva.</p><div id="search-plan-out" class="out"></div><div id="search-out" class="out"></div>`)
  + `<div class="kpi-grid">
      <div class="kpi pend"><div class="l">Pendentes</div><div class="v">${num(s.pending)}</div></div>
      <div class="kpi ok"><div class="l">Aprovados</div><div class="v">${num(s.approved)}</div></div>
      <div class="kpi bad"><div class="l">Rejeitados</div><div class="v">${num(s.rejected)}</div></div>
      <div class="kpi"><div class="l">Precisão</div><div class="v">${s.precisionPct == null ? '—' : pct(s.precisionPct)}</div></div>
      <div class="kpi"><div class="l">Em monitoramento</div><div class="v">${num(s.monitoringActive)}</div></div>
      <div class="kpi"><div class="l">Eventos de feedback</div><div class="v">${num(s.feedbackEvents)}</div></div>
    </div>`
  + `<div class="note">${esc(s.precisionNote || 'Precisão calculada apenas sobre decisões humanas.')}</div>`
  + card('Central de revisão', `
    <div class="tabs">
      ${['PENDENTE', 'APROVADO', 'REJEITADO'].map((st) => `<button class="tab ${state.relationsStatus === st ? 'active' : ''}" data-act="tab" data-status="${st}">
        ${st === 'PENDENTE' ? 'Pendentes de revisão' : st === 'APROVADO' ? 'Aprovados' : 'Rejeitados'}</button>`).join('')}
    </div>
    <div id="relations-list"><div class="empty">Carregando…</div></div>`)
  + card('Regras aprendidas (explícitas e auditáveis)', `
    <div class="actions"><button class="btn ghost" data-act="rebuild-rules">Recalcular regras do feedback</button></div>
    ${table(['Escopo', 'Valor', 'Direção', 'Suporte', 'Contra', 'Peso'],
      rules.map((r) => `<tr><td>${esc(r.scope)}</td><td>${esc(r.value)}</td>
        <td>${badge(r.direction, r.direction === 'PREFERIR' ? 'ok' : 'bad')}</td>
        <td>${num(r.support)}</td><td>${num(r.counter_support)}</td><td>${num(r.weight, 2)}</td></tr>`),
      'Nenhuma regra ainda — são derivadas de 2+ decisões no mesmo sentido.')}
    <p class="muted small">Isto não é um modelo treinado: são regras com suporte e contraprova, aplicadas na próxima busca.</p>`)
  + card('Cadastro e histórico de concorrentes',accountId?`<p class="muted small">Cadastro por marca, vendedor, categoria ou produto. Não equivale à aprovação de um anúncio correspondente nem inicia coleta automática.</p>
    <div class="form-grid" id="lord-competitor-register" data-account="${esc(accountId)}"><label>Nome<input id="lord-competitor-name" maxlength="300"></label><label>Identificador público (opcional)<input id="lord-competitor-handle" maxlength="300"></label><label>Marketplace<select id="lord-competitor-marketplace"><option value="mercado_livre">Mercado Livre</option><option value="shopee">Shopee</option><option value="amazon">Amazon</option><option value="tiktok_shop">TikTok Shop</option></select></label><label>Grupo<select id="lord-competitor-kind"><option value="BRAND">Marca</option><option value="SELLER">Vendedor</option><option value="CATEGORY">Categoria</option><option value="EQUIVALENT">Equivalente</option><option value="SUBSTITUTE">Substituto</option></select></label></div>
    <div class="actions"><button class="btn primary" data-act="lord-competitor-add">Cadastrar concorrente</button></div>
    ${Array.isArray(legacy)?table(['Nome','Marketplace','Grupo','Histórico'],legacy.map(row=>`<tr><td>${esc(row.name)}</td><td>${esc(row.marketplace)}</td><td>${esc(row.group_kind)}</td><td><button class="btn tiny" data-act="lord-competitor-history" data-id="${esc(row.id)}" data-account="${esc(accountId)}">Ver histórico</button></td></tr>`),'Nenhum cadastro nesta conta.'):`<p role="status">${esc(legacy?.error||'Consulta indisponível')}</p>`}
    <div id="lord-competitor-history" class="out" aria-live="polite"></div>`:'<p>Selecione uma conta ativa.</p>');
}

let relationsRequestSequence = 0;
async function loadRelations() {
  const el = $('#relations-list');
  if (!el) return;
  const generation = ++relationsRequestSequence;
  const accountId = state.accountId;
  const ownProductId = state.ownProductId;
  const status = state.relationsStatus;
  const isCurrent = () => generation === relationsRequestSequence && el.isConnected && accountId === state.accountId && ownProductId === state.ownProductId && status === state.relationsStatus;
  if (!accountId) { el.innerHTML = '<div class="empty">Selecione uma loja.</div>'; return; }
  let rows;
  try {
    rows = await api('competitor.relations', { accountId, ...(ownProductId ? { ownProductId } : {}), ...(status ? { status } : {}) });
  } catch (err) {
    if (isCurrent()) el.innerHTML = `<div class="empty bad-text">${esc(err.message)}</div>`;
    return;
  }
  if (!isCurrent()) return;

  if (!rows.length) {
    el.innerHTML = `<div class="empty">Nenhum item nesta aba.</div>`;
    return;
  }
  el.innerHTML = rows.map((r) => {
    let rationale = { summary: '', factors: [] };
    try { rationale = JSON.parse(r.rationale_json); } catch { /* ignora */ }
    const factors = (rationale.factors || []).slice(0, 8)
      .map((f) => `<li>${esc(f.detail)} ${f.points ? `<b>(${f.points > 0 ? '+' : ''}${f.points})</b>` : ''}</li>`).join('');
    const actions = state.relationsStatus === 'PENDENTE'
      ? `<button class="btn tiny primary" data-act="approve" data-id="${r.id}">Aprovar</button>
         <button class="btn tiny" data-act="reject" data-id="${r.id}">Rejeitar</button>
         <button class="btn tiny" data-act="edit" data-id="${r.id}">Editar</button>
         <button class="btn tiny" data-act="change" data-id="${r.id}">Trocar produto</button>
         <button class="btn tiny" data-act="recat" data-id="${r.id}">Recategorizar</button>
         <button class="btn tiny ghost" data-act="reanalyze" data-id="${r.id}">Nova análise</button>`
      : state.relationsStatus === 'APROVADO'
        ? `<button class="btn tiny" data-act="monitor" data-id="${r.id}" data-state="${r.monitoring_state}">${r.monitoring_state === 'ATIVO' ? 'Pausar' : 'Retomar'}</button>
           <button class="btn tiny" data-act="history" data-id="${r.id}">Histórico</button>
           <button class="btn tiny ghost" data-act="reanalyze" data-id="${r.id}">Nova análise</button>`
        : `<button class="btn tiny" data-act="reanalyze" data-id="${r.id}">Reconsiderar</button>`;
    return `<div class="rel-card">
      <div class="rel-head">
        <div>
          <strong>${esc(r.candidate_title)}</strong>
          <div class="muted small">${esc(r.marketplace)} · ${esc(r.seller || 'vendedor não informado')} · ${brl(r.price_cents)}
            ${r.rating != null ? ` · ★ ${num(r.rating, 1)} (${num(r.reviews)})` : ''}</div>
          <div class="muted small">Meu produto: ${esc(r.own_title)} · ${brl(r.own_price_cents)}</div>
        </div>
        <div class="rel-score">
          <div class="score ${r.similarity_pct >= 70 ? 'hi' : r.similarity_pct >= 45 ? 'mid' : 'lo'}">${Math.round(r.similarity_pct)}%</div>
          ${badge(r.relation_kind, r.relation_kind === 'DIRETO' ? 'ok' : r.relation_kind === 'SIMILAR' ? 'warn' : 'neutral')}
          ${r.monitoring_state ? badge(r.monitoring_state, r.monitoring_state === 'ATIVO' ? 'ok' : 'neutral') : ''}
        </div>
      </div>
      <div class="rationale">${esc(rationale.summary || 'sem justificativa registrada')}<ul>${factors}</ul></div>
      ${r.rejection_reason ? `<div class="small bad-text">Motivo da rejeição: ${esc(r.rejection_reason)}</div>` : ''}
      ${r.url ? `<a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">abrir anúncio</a>` : ''}
      <div class="actions">${actions}</div>
      <div class="rel-out" data-out="${r.id}"></div>
    </div>`;
  }).join('');
}

// ------------------------------------------------------------------ PREÇO & OFERTAS
async function viewPricing() {
  return card('Corredor de preço e cenários', `
    <div class="form-grid">
      <label>Custo total (R$) <input id="pr-cost" type="number" step="0.01"></label>
      <label>Margem mínima (%) <input id="pr-min" type="number" step="0.1" value="15"></label>
      <label>Comissão (%) <input id="pr-comm" type="number" step="0.01" value="16"></label>
      <label>Taxa fixa (R$) <input id="pr-fixed" type="number" step="0.01" value="5"></label>
      <label>Imposto (%) <input id="pr-tax" type="number" step="0.01" value="6"></label>
      <label>Frete (R$) <input id="pr-ship" type="number" step="0.01" value="0"></label>
      <label>Preço do concorrente (R$) <input id="pr-comp" type="number" step="0.01"></label>
      <label>Preço atual (R$) <input id="pr-cur" type="number" step="0.01"></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="price-calc">Calcular piso, teto e cenários</button></div>
    <div id="price-out" class="out"></div>
    <p class="muted small">Nenhuma alteração de preço é aplicada automaticamente: exige limites, guard e aprovação.</p>`);
}

// ------------------------------------------------------------------ VOZ DO CLIENTE
async function viewVoc() {
  const accountId=state.accountId;
  const [topics,items,overview,insights]=accountId?await Promise.all([
    api('voc.topics',{accountId}),api('voc.items',{accountId,limit:100}),api('voc.overview',{accountId,days:30}),api('voc.insights',{accountId,days:30}),
  ]):[[],[],null,null];
  const kinds={REVIEW:'Avaliação',QUESTION:'Pergunta',COMPLAINT:'Reclamação',RETURN_REASON:'Devolução',MESSAGE:'Mensagem'};
  const sources={A_PRIMARY_UI:'Marketplace',B_PLATFORM_EXPORT:'Exportação',F_USER_INPUT:'Registro manual'};
  return card('Registrar item da voz do cliente', `
    <div class="form-grid">
      <label>Tipo <select id="voc-type">
        <option value="REVIEW">Avaliação</option><option value="QUESTION">Pergunta</option>
        <option value="COMPLAINT">Reclamação</option><option value="RETURN_REASON">Motivo de devolução</option></select></label>
      <label>Nota (1-5) <input id="voc-rating" type="number" min="1" max="5"></label>
      <label class="wide">Texto <textarea id="voc-text" rows="3" placeholder="Texto público, sem dados pessoais"></textarea></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="voc-add">Registrar</button></div>
    <p class="muted small">Dados pessoais são removidos antes do armazenamento.</p>`)
  + (state.accountId ? '' : '<div class="note warn">Selecione uma conta no topo para ver os temas detectados.</div>')
  + (overview?card('Pós-venda nos últimos 30 dias',table(['Tipo','Fonte','Registros','Com nota','Nota média'],overview.summary.map(row=>`<tr><td>${esc(kinds[row.kind]||row.kind)}</td><td>${esc(sources[row.source_class]||row.source_class)}</td><td>${num(row.count)}</td><td>${row.kind==='REVIEW'?num(row.rated):'—'}</td><td>${row.average_rating==null?'—':num(row.average_rating,2)}</td></tr>`),'Nenhum registro no período.')):'')
  + (overview?card('Histórico de reputação',table(['Captura','Nota','Avaliações','Cobertura'],overview.reputation.map(row=>`<tr><td>${dt(row.capturedAt)}</td><td>${row.rating==null?'—':num(row.rating,2)}</td><td>${row.reviewCount==null?'—':num(row.reviewCount)}</td><td>${row.partial?'Parcial':'Sem alerta na captura'}</td></tr>`),'Nenhuma captura no período.')+(overview.reputationTruncated?'<p class="muted">Exibindo as 100 capturas mais recentes.</p>':'')):'')
  + (overview?card('Motivos de devolução recorrentes',table(['Motivo informado','Fonte','Registros'],overview.returnReasons.map(row=>`<tr><td>${esc(row.reason)}</td><td>${esc(sources[row.source_class]||row.source_class)}</td><td>${num(row.count)}</td></tr>`),'Nenhum motivo com texto idêntico em dois ou mais registros.')+(overview.returnReasonsTruncated?'<p class="muted">Exibindo os 20 motivos mais frequentes.</p>':'')):'')
  + (insights?card('Objeções, qualidade e oportunidades de pós-venda',`<p class="muted small">${esc(insights.note)} · ${num(insights.analyzed)} registros analisados${insights.truncated?' (amostra limitada)':''}</p>`+table(['Tema','Tipo','Fonte','Menções','Anúncios','Revisão sugerida'],insights.groups.map(r=>`<tr><td>${esc(r.label)}</td><td>${esc(kinds[r.kind]||r.kind)}</td><td>${esc(sources[r.source]||r.source)}</td><td>${num(r.count)}${r.recurring?' · recorrente':''}</td><td>${num(r.listingCount)}</td><td>${esc(r.action)}</td></tr>`),'Nenhuma menção identificada.')):'')
  + card('Feedback capturado por anúncio',table(['Tipo','Anúncio','Vínculo','Nota','Texto','Data'],items.map(item=>`<tr><td>${esc(item.kind)}</td><td>${esc(item.linked_external_id||item.external_listing_id||'—')}${item.listing_title?`<div class="muted small">${esc(item.listing_title)}</div>`:''}</td><td>${item.listing_id?'Vinculado':item.external_listing_id?'Aguardando anúncio':'Sem identificação'}</td><td>${esc(item.rating??'—')}</td><td>${esc(item.text_redacted)}</td><td>${dt(item.observed_at)}</td></tr>`),'Nenhum feedback capturado.'))
  + card('Temas detectados', table(['Tema', 'Ocorrências', 'Sentimento', 'Impacto'],
    (topics || []).map((t) => `<tr><td>${esc(t.label)}</td><td>${num(t.frequency)}</td>
      <td>${t.sentiment==null?'—':num(t.sentiment,2)}</td><td>${t.financial_impact_cents==null?'—':brl(t.financial_impact_cents)}</td></tr>`),
    'Nenhum tema ainda.'));
}

// ------------------------------------------------------------------ GROWTH LAB
async function viewGrowth() {
  const [inits, exps] = await Promise.all([
    api('growth.initiatives').catch(() => []),
    api('experiment.list', {}).catch(() => []),
  ]);
  return card('North Star e árvore de métricas', `
    <div class="actions"><button class="btn" data-act="metric-tree">Ver árvore de métricas</button></div>
    <div id="tree-out" class="out"></div>`)
  + card('Portfólio de iniciativas (RICE/ICE)', `
    <div class="form-grid">
      <label>Título <input id="gi-title" placeholder="Melhorar capa dos 10 anúncios com mais visitas"></label>
      <label>Reach <input id="gi-reach" type="number" min="0"></label>
      <label>Impacto <input id="gi-impact" type="number" min="0" max="3" step="0.1"></label>
      <label>Confiança <input id="gi-conf" type="number" min="0" max="1" step="0.05"></label>
      <label>Esforço <input id="gi-effort" type="number" min="0.5" step="0.5"></label>
      <label>Hipótese <input id="gi-hyp"></label>
    </div>
    <div class="actions"><button class="btn" data-act="gi-add">Gravar iniciativa</button></div>
    <p class="muted small">Prioridade calculada por RICE/ICE, com risco, esforço e urgência registrados.</p>`)
  + card('Iniciativas', table(['Título', 'Score', 'Status','Atualizar'],
    (inits || []).map((i) => `<tr><td>${esc(i.title)}</td><td>${num(i.priority_score ?? i.rice_score, 1)}</td><td>${esc(i.status || '—')}</td><td><select data-act="initiative-status" data-id="${esc(i.id)}"><option value="BACKLOG" ${i.status==='BACKLOG'?'selected':''}>Backlog</option><option value="PLANNED" ${i.status==='PLANNED'?'selected':''}>Planejada</option><option value="IN_PROGRESS" ${i.status==='IN_PROGRESS'?'selected':''}>Em andamento</option><option value="BLOCKED" ${i.status==='BLOCKED'?'selected':''}>Bloqueada</option><option value="DONE" ${i.status==='DONE'?'selected':''}>Concluída</option><option value="CANCELLED" ${i.status==='CANCELLED'?'selected':''}>Cancelada</option></select></td></tr>`),
    'Nenhuma iniciativa.'))
  + card('Experimentos', `
    <div class="form-grid">
      <label>Hipótese <input id="ex-hyp" placeholder="Capa com medidas reduz devoluções"></label>
      <label>Variável <select id="ex-var"><option value="CAPA">Capa</option><option value="TITULO">Título</option>
        <option value="PRECO">Preço</option><option value="DESCRICAO">Descrição</option><option value="ADS">Ads</option></select></label>
      <label>Desenho <select id="ex-design"><option value="AB_RANDOMIZADO">A/B randomizado</option>
        <option value="ANTES_DEPOIS">Antes/depois</option><option value="SEQUENCIAL">Sequencial</option>
        <option value="SKU_PAREAADO">SKU pareado</option></select></label>
      <label>Métrica primária <input id="ex-metric" value="CVR"></label>
      <label>Taxa base (%) <input id="ex-baseline" type="number" step="0.01" value="2"></label>
      <label>Duração (dias) <input id="ex-days" type="number" value="14"></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="ex-add">Criar experimento</button></div>`)
  + card('Experimentos registrados', table(['Hipótese', 'Variável', 'Desenho', 'Status', 'Resultado'],
    (exps || []).map((e) => `<tr><td>${esc(e.hypothesis)}</td><td>${esc(e.variable || '—')}</td>
      <td>${esc(e.design || '—')}</td><td>${esc(e.status || '—')}</td>
      <td><button class="btn tiny" data-act="ex-result" data-id="${e.id}">Calcular</button></td></tr>`),
    'Nenhum experimento.'));
}

// ------------------------------------------------------------------ AGENTES DE IA
const LEARNING_FIELDS=[['days','Janela em dias'],['minObservations','Mínimo de recomendações medidas'],['minSampleSize','Amostra mínima por observação'],['warnBelowPct','Alerta até (%)'],['positiveAtPct','Padrão positivo a partir de (%)']];
const LEARNING_SOURCES=['A_PRIMARY_UI','B_PLATFORM_EXPORT','F_USER_INPUT'];
async function viewObservedLearning(){
 const accountId=state.accountId;
 if(!accountId)return card('Aprendizado observacional','<p>Selecione uma loja.</p>');
 const config=await api('control.learning.get',{accountId});
 const report=await api('control.learning.report',{accountId,limit:100});
 const p=config.policy;
 return card('Aprendizado observacional por loja','<p>Resultados informados e medidos; não demonstram causalidade nem autorizam alterações. Quando habilitado, o Director suspende a sugestão final se houver histórico desfavorável suficiente da mesma ação.</p><div id="learning-editor" data-account="'+esc(accountId)+'" data-revision="'+esc(config.revision||'')+'"><label><input id="learning-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar aprendizado observacional</label><div class="form-grid">'+LEARNING_FIELDS.map(([k,t])=>'<label>'+esc(t)+'<input type="number" id="learning-'+k+'" value="'+esc(p[k])+'"></label>').join('')+'</div>'+LEARNING_SOURCES.map(s=>'<label><input type="checkbox" data-learning-source="'+s+'" '+(p.sources.includes(s)?'checked':'')+'> '+esc(s)+'</label>').join('')+'<button class="btn" data-act="learning-save">Salvar política</button></div><p>Estado: '+esc(report.status)+' · Grupos: '+num(report.totalGroups)+' · Observações excluídas: '+num(report.excluded)+'</p>'+table(['Agente','Estratégia','Observações','Positivas','Desfavoráveis','% observado','Classificação'],report.groups.map(g=>'<tr><td>'+esc(g.agentKey)+'</td><td>'+esc(g.action)+'</td><td>'+num(g.observations)+'</td><td>'+num(g.successes)+'</td><td>'+num(g.failures)+'</td><td>'+num(g.observedSuccessPct,1)+'%</td><td>'+esc(g.status)+'</td></tr>'),'Sem observações elegíveis.')+'<p class="muted small">Até 100 grupos exibidos. Último feedback por recomendação; amostras não somadas. Taxa observada não é probabilidade de sucesso.</p>');
}
function applyAgentActionPermissions(host) {
  const actions={'autonomous-approve-suggestion':'autonomous.update','autonomous-brief':'autonomous.status','autonomous-command':'autonomous.status','autonomous-listen':'autonomous.status','autonomous-save-skill':'autonomous.update','autonomous-delete-skill':'autonomous.update','autonomous-remember':'autonomous.update','autonomous-forget':'autonomous.update','autonomous-skill':'autonomous.update','autonomous-profile':'autonomous.update','autonomous-reset':'autonomous.update','autonomous-create':'autonomous.update','autonomous-stop':'autonomous.update','autonomous-recover-browser':'autonomous.update','director-observe':'director.learning.observe','director-save':'director.policy.set','director-create':'director.plan.create','director-step':'director.plan.step','director-detail':'director.plan.get','director-cancel':'director.plan.cancel','agent-run':'analysis.run','agent-all':'analysis.run','analysis-run':'analysis.run','debate':'agent.workspace.ask','agent-feedback':'agent.feedback','opportunity-classify':'agent.opportunity.classify','agent-feedback-implemented':'agent.feedback','lord-rollback-preview':'task.rollbackPlan','lord-competitor-add':'competitor.upsert','lord-competitor-history':'competitor.timeline','task-add':'task.create','task-create-filtered':'task.createByFilter','task-run':'task.runNow','task-approve-publish':'task.approvePublish','task-rollback':'task.rollbackPrepare','task-recover-draft':'task.recoverDraft','task-pause':'task.pause','task-resume':'task.resume','task-skip':'task.skipItem','task-cancel':'task.cancel'};
  for(const button of host.querySelectorAll('[data-act]')){
    const method=actions[button.dataset.act];
    if(!method||!Array.isArray(state.allowedMethods)||state.allowedMethods.includes(method))continue;
    button.disabled=true;button.title='Ação não permitida para o usuário atual';button.setAttribute('aria-description',button.title);
  }
}
function reportedConfidence(value) {
  return typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1?pct(value*100):'—';
}
function reportedImpact(raw) {
  let data;
  try { data=typeof raw==='string'?JSON.parse(raw):raw; } catch { return '—'; }
  if(!data||data.unit!=='BRL_PER_PERIOD'||!Number.isSafeInteger(data.lowCents)||!Number.isSafeInteger(data.highCents)||data.highCents<data.lowCents)return '—';
  return brl(data.lowCents)+' a '+brl(data.highCents)+' / período (estimativa)';
}
function agentCommandSummary(runs,budget,memory,recommendations,models,learning,failures) {
  const count = value=>Array.isArray(value)?num(value.length):'—';
  const items=[
    ['Execuções recentes',count(runs),'Até 100 registros'],
    ['Recomendações recentes',count(recommendations),'Até 100 registros'],
    ['Memória operacional',count(memory),'Itens retornados pela consulta'],
    ['Modelos de texto',count(models),'Credenciais habilitadas para texto'],
    ['Chamadas Gemini',num(budget?.callsToday),'Últimas 24 h'],
    ['Aprendizado',learning?.enabled===true?'Ativo':learning?.enabled===false?'Desativado':'—','Política da loja selecionada'],
  ];
  return card('Central de inteligência artificial','<div class="lord-ai-summary">'+items.map(([label,value,detail])=>'<div class="kpi"><span class="l">'+esc(label)+'</span><span class="v">'+esc(value)+'</span><span class="muted small">'+esc(detail)+'</span></div>').join('')+'</div><div class="actions"><button class="btn" data-act="nav" data-view="admin">APIs e limites</button><button class="btn" data-act="nav" data-view="observedLearning">Aprendizado</button><button class="btn" data-act="nav" data-view="browserSync">Navegação e recuperação</button><button class="btn" data-act="nav" data-view="tasks">Fila de tarefas</button></div>'+ (failures.length?'<p class="muted small" role="status">Consultas indisponíveis: '+esc(failures.join(' · '))+'. Ausente não significa zero.</p>':''));
}
const directorGoals=[['PROFIT','Lucro'],['MARGIN','Margem'],['CONVERSION','Conversão'],['STOCK','Estoque'],['ACQUISITION','Aquisição'],['SEO','SEO'],['GROWTH','Crescimento']];
function directorMarkup(config,plans,allowed){
 if(!config)return card('Lord Director AI','<p class="muted">Selecione uma loja ativa e verificada para configurar os objetivos pessoais.</p>');
 const cfg=config.policy;
 return card('Lord Director AI',`
  <p class="muted small">Planos de análise local. Nenhuma publicação, alteração de preço ou chamada externa automática. Cada etapa usa as evidências disponíveis e os limites vigentes.</p>
  <div id="director-config" data-account="${esc(state.accountId)}" data-revision="${esc(config.revision||'')}">
   <label><input type="checkbox" id="director-enabled" ${cfg.enabled?'checked':''}> Ativar Director nesta loja</label>
   <div class="form-grid">${directorGoals.map(([goal,label])=>{const item=cfg.objectives.find(x=>x.goal===goal);return '<div><label><input type="checkbox" data-director-goal="'+goal+'" '+(item?'checked':'')+'> '+label+'</label><label>Peso '+label+' <input type="number" min="1" max="100" data-director-weight="'+goal+'" value="'+(item?.weight??50)+'"></label></div>';}).join('')}</div>
   <label><input type="checkbox" id="director-automatic" ${cfg.automatic?'checked':''}> Permitir análise automática local</label>
   <label><input type="checkbox" id="director-collect" ${cfg.collectEvidence?'checked':''}> Coletar evidências faltantes em rotas já confirmadas (extensão autorizada)</label>
   <label><input type="checkbox" id="director-official-api" ${cfg.officialApiEvidence?'checked':''}> Conferir campos também na API oficial vinculada (somente leitura; sujeito a cotas; sem IA externa)</label>
   <label>Máximo de especialistas <input type="number" id="director-max" min="1" max="14" value="${cfg.maxSpecialists}"></label>
   <div class="actions"><button type="button" class="btn primary" data-act="director-save">Salvar política</button></div>
   <div class="form-row"><label>IDs internos de anúncios (até 10, separados por vírgula)<input id="director-listings"></label><label>Janela em dias<input type="number" id="director-days" min="1" max="365" value="30"></label><label><input type="checkbox" id="director-plan-automatic" ${cfg.automatic?'':'disabled'}> Agendar etapas automaticamente</label><button type="button" class="btn" data-act="director-create" ${cfg.enabled&&config.revision?'':'disabled'}>Criar plano</button></div>
  </div>
  ${Array.isArray(plans)?table(['Plano / data','Estado','Etapas / dependências','Controle'],plans.map(plan=>{const next=plan.steps.find(step=>step.status==='PENDING');return '<tr><td>'+esc(plan.id.slice(0,8))+' · '+dt(plan.createdAt)+'</td><td>'+esc(plan.status)+(plan.collections?.length?' · coletas: '+esc(plan.collections.map(c=>c.status).join(', ')):'')+(plan.pauseReason?' · '+esc(plan.pauseReason):'')+(plan.automatic?' · automático':' · manual')+(plan.nextAt?'<br>'+dt(plan.nextAt):'')+'</td><td>'+plan.steps.map(step=>'<div>'+esc(step.listingId)+' · '+esc(step.status)+(step.dependsOn?' · após etapa '+step.position:'')+'</div>').join('')+'</td><td><div class="actions"><button type="button" class="btn tiny" data-act="director-detail" data-id="'+esc(plan.id)+'">Evidências</button>'+(plan.status==='PENDING'&&next?'<button type="button" class="btn tiny" data-act="director-step" data-id="'+esc(plan.id)+'" data-step="'+esc(next.id)+'">Executar próxima</button><button type="button" class="btn tiny" data-act="director-cancel" data-id="'+esc(plan.id)+'">Cancelar</button>':'')+'</div></td></tr>'; }),'Nenhum plano pessoal nesta loja.'):'<p>Histórico indisponível.</p>'}
  <div id="director-detail" class="out" aria-live="polite"></div>`);
}
function directorReceiptMarkup(plan){
 const labels={PENDING:'Pendente',MISSING:'Ausente — revisão necessária',INVALID:'Inválido — não utilizado',AVAILABLE:'Disponível (não comprova resultado comercial)'};
 const rows=[...(plan.steps||[]).map(s=>({id:s.id,kind:'Etapa',state:s.receiptStatus})),...(plan.collections||[]).map(c=>({id:c.id,kind:'Coleta',state:c.receiptStatus}))];
 return '<h3>Integridade dos recibos</h3>'+table(['Origem','Identificador','Situação'],rows.map(r=>'<tr><td>'+esc(r.kind)+'</td><td>'+esc(r.id)+'</td><td>'+esc(labels[r.state]||'Não inspecionado')+'</td></tr>'),'Nenhum recibo.');
}
function directorObservationMarkup(plan){
 const receipts=[...(plan.steps||[]),...(plan.collections||[])].flatMap(step=>step.result?.analyses||[]);
 const rows=receipts.flatMap(a=>(a.recommendationRefs||[]).filter(()=>a.contextEvidence?.snapshotId).map(r=>({...r,baseline:a.contextEvidence.snapshotId})));
 if(!rows.length)return '<p class="muted small">Não há recomendação com baseline confirmado para aprendizado.</p>';
 return '<div id="director-observation" data-plan="'+esc(plan.id)+'"><h3>Aprendizado por evidência</h3><p class="muted small">Ação realizada declarada pelo usuário. O serviço compara somente snapshots primários de janelas equivalentes, sem atribuir causalidade.</p><div class="form-grid"><label>Recomendação<select data-director-rec>'+rows.map(r=>'<option value="'+esc(r.id)+'" data-baseline="'+esc(r.baseline)+'">'+esc(r.agentKey+' — '+r.action)+'</option>').join('')+'</select></label><label>ID do snapshot posterior<input data-director-after></label><label>Data e hora de implementação<input type="datetime-local" data-director-applied></label><label>Métrica<select data-director-metric><option value="orders">Pedidos</option><option value="gmv">GMV</option><option value="netRevenue">Receita líquida</option><option value="cvr">Conversão</option></select></label></div><button type="button" class="btn" data-act="director-observe" data-id="'+esc(plan.id)+'">Registrar observação conciliada</button><pre data-director-observation-result class="json" aria-live="polite"></pre></div>';
}
function directorAccount(){
 const accountId=$('#director-config')?.dataset.account;
 if(!accountId||accountId!==state.accountId)throw Error('Loja mudou; recarregue.');
 return accountId;
}

function autonomousMarkup(data,director){
 if(!data||!director)return '';
 const p=data.profile.preferences,cfg=director.policy,ready=cfg.enabled&&cfg.automatic&&!cfg.officialApiEvidence&&director.revision;
 return card('Jarvis 5.0 — missões locais',`
 <p class="muted small">Experimental. Recomendações locais e coleta de leitura opcional em rotas verificadas do Director. As preferências não alteram permissões nem ativam voz. Até dois planos avançam por ciclo. O serviço instalado usa até duas threads para especialistas elegíveis; a gravação continua transacional.</p>
 <div id="autonomous-config" data-account="${esc(state.accountId)}" data-revision="${esc(data.profile.revision||'')}" data-policy="${esc(director.revision||'')}">
 <div class="form-grid"><label>Identidade<input id="autonomous-name" maxlength="40" value="${esc(p.name)}"></label><label>Estilo<select id="autonomous-tone">${['DIRECT','DETAILED','EXECUTIVE'].map(x=>'<option '+(p.tone===x?'selected':'')+'>'+x+'</option>').join('')}</select></label><label>Foco preferido<select id="autonomous-focus">${['PROFIT','STOCK','CONVERSION','GROWTH'].map(x=>'<option '+(p.focus===x?'selected':'')+'>'+x+'</option>').join('')}</select></label></div>
 <button class="btn" data-act="autonomous-profile">Salvar preferências</button> <button class="btn" data-act="autonomous-reset" ${data.profile.revision?'':'disabled'}>Restaurar padrão</button>
 <button class="btn" data-act="autonomous-brief">Ouvir briefing local</button>
 <div class="form-grid"><label>Consulta ao Jarvis<input id="autonomous-command-text" maxlength="160" placeholder="Ex.: missões, oportunidades, próximo passo"></label></div>
 <button class="btn" data-act="autonomous-command">Consultar</button> <button class="btn" data-act="autonomous-listen">Falar (somente local)</button>
 <p class="muted small">Comandos de consulta somente. Microfone ativado apenas sob demanda, sem reconhecimento remoto; se indisponível, digite.</p>
 <p id="autonomous-brief-status" role="status" class="muted small"></p>
 <h3>Consumo registrado</h3>
 <p>Etapas concluídas: ${num(data.usage?.completed??0)} · Etapas em threads: ${num(data.usage?.parallel??0)} · Consultas locais Qwen registradas: ${num(data.usage?.advisorAttempts??0)}. Hoje (UTC): ${num(data.usage?.advisorToday??0)}/${num(data.usage?.advisorDailyLimit??5)} · Inconclusivas: ${num(data.usage?.advisorInconclusive??0)} · Tempo de inferência registrado: ${num((data.usage?.advisorElapsedMs??0)/1000)} s. IA externa bloqueada nas missões; limites existentes continuam vigentes. Energia e custo do computador não medidos.</p>
 <h3>Memória contextual local</h3>
 <p class="muted small">Notas explícitas, somente para consulta. Não inclua senhas, chaves nem dados pessoais de clientes. Nenhuma nota executa comandos ou é enviada a um modelo.</p>
 <div class="form-grid"><label>Categoria<select id="autonomous-note-category"><option value="GOAL">Objetivo</option><option value="CONSTRAINT">Restrição</option><option value="OBSERVATION">Observação</option></select></label><label>Memória<textarea id="autonomous-note-body" maxlength="500"></textarea></label></div>
 <button class="btn" data-act="autonomous-remember">Registrar memória</button>
 ${table(['Tipo','Memória','Atualizada','Controle'],(data.context||[]).map(n=>'<tr><td>'+esc(n.category)+'</td><td>'+esc(n.body)+'</td><td>'+esc(n.updatedAt)+'</td><td><button class="btn tiny" data-act="autonomous-forget" data-id="'+esc(n.id)+'" data-revision="'+esc(n.revision)+'">Esquecer</button></td></tr>'),'Nenhuma memória pessoal.')}
 <h3>Habilidades predefinidas</h3>
 <div class="form-row">${(data.skills||[]).map(k=>'<button class="btn tiny" data-act="autonomous-skill" data-title="'+esc(k.title)+'" data-days="'+esc(k.days)+'" data-cadence="'+esc(k.cadenceMinutes)+'">'+esc(k.title)+'</button>').join('')}</div>
 ${table(['Habilidade pessoal','Janela','Intervalo','Controle'],(data.customSkills||[]).map(k=>'<tr><td>'+esc(k.title)+'</td><td>'+num(k.days)+' dias</td><td>'+num(k.cadenceMinutes)+' min</td><td><button class="btn tiny" data-act="autonomous-skill" data-title="'+esc(k.title)+'" data-days="'+esc(k.days)+'" data-cadence="'+esc(k.cadenceMinutes)+'">Usar</button> <button class="btn tiny" data-act="autonomous-delete-skill" data-id="'+esc(k.id)+'" data-revision="'+esc(k.revision)+'">Excluir</button></td></tr>'),'Nenhuma habilidade pessoal.')}
 <h3>Habilidades sugeridas a partir de evidências e falhas operacionais</h3>
 <div class="form-row">${(data.suggestions||[]).map(k=>'<button class="btn tiny" data-act="autonomous-skill" data-title="'+esc(k.title)+'" data-days="'+esc(k.days)+'" data-cadence="'+esc(k.cadenceMinutes)+'">'+esc(k.title)+' — '+esc(k.reason)+'</button> <button class="btn tiny" data-act="autonomous-approve-suggestion" data-id="'+esc(k.id)+'" data-fingerprint="'+esc(k.fingerprint)+'">Aprovar modelo ('+num(k.sourceCount)+' evidências)</button>').join('')||'Nenhuma sugestão atual.'}</div>
 <p class="muted small">Os modelos só preenchem o formulário; não são código executável. Modelos de recuperação são roteiros de revisão, não retomam missões suspensas. Selecione os anúncios e autorize separadamente.</p>
 <h3>Missão recorrente</h3>
 <p class="muted small">${ready?'Director automático local autorizado.':'Ative o Director automático e desative API oficial nesta política antes de criar a missão.'}</p>
 <div class="form-grid"><label>Nome da missão<input id="autonomous-title" maxlength="160"></label><label>IDs internos (até 20)<input id="autonomous-listings"></label><label>Janela (dias)<input type="number" id="autonomous-days" min="1" max="365" value="30"></label><label>Intervalo (minutos)<input type="number" id="autonomous-cadence" min="60" max="43200" value="1440"></label></div>
 <label><input type="checkbox" id="autonomous-browser-read" ${cfg.collectEvidence?'':'disabled'}> Autorizar coleta de leitura pelo navegador do Director (quando a política de coleta estiver ativa)</label>
 <button class="btn" data-act="autonomous-save-skill">Salvar formulário como habilidade pessoal</button>
 <button class="btn" data-act="autonomous-create" ${ready?'':'disabled'}>Autorizar missão recorrente</button>
 </div>
 ${table(['Missão','Situação','Último ciclo / próxima data','Planos e etapas','Controle'],data.missions.map(m=>'<tr><td>'+esc(m.title)+(m.browserRead?' · navegador':' · local')+(m.recalledContext?.length?'<details><summary>Memórias relacionadas</summary>'+m.recalledContext.map(n=>'<div>'+esc(n.category)+': '+esc(n.body)+'</div>').join('')+'</details>':'')+'</td><td>'+esc(m.status)+(m.pauseReason?' · '+esc(m.pauseReason):'')+(m.receiptIssues?.length?'<div>'+m.receiptIssues.map(x=>esc(x.listingId)+' · '+esc(x.origin)+' · '+esc(x.state)).join('<br>')+'</div>':'')+'</td><td>'+esc(m.lastSlot||'—')+' / '+esc(m.nextAt||'—')+'</td><td>'+m.plans.map(p=>esc(p.planId.slice(0,8))+' · '+esc(p.status)+' · '+num(p.completed)+'/'+num(p.steps)).join('<br>')+(m.collections||[]).map(c=>'<div>Coleta '+esc(c.status)+(c.reason?' · '+esc(c.reason):'')+'</div>').join('')+'</td><td><button class="btn tiny" data-act="autonomous-stop" data-id="'+esc(m.id)+'" '+(!m.enabled&&!m.plans.some(p=>p.status==='PENDING')?'disabled':'')+'>Encerrar</button>'+(m.pauseReason==='BROWSER_ROUTE_UNAVAILABLE'?'<button class="btn tiny" data-act="autonomous-recover-browser" data-id="'+esc(m.id)+'">Recuperar após nova rota</button>':'')+'</td></tr>'),'Nenhuma missão pessoal.')}
 <h3>Oportunidades e pendências baseadas em evidência</h3>
 ${table(['Anúncio','Prioridade','Lucro observado (R$)','Estoque (dias)','Evidência'],(data.opportunities||[]).map(o=>'<tr><td>'+esc(o.listingId)+'</td><td>'+esc(o.tier)+'</td><td>'+(o.observedProfitCents===null?'—':num(o.observedProfitCents/100))+'</td><td>'+(o.observedStockDays===null?'—':num(o.observedStockDays))+'</td><td>'+esc(o.snapshotId||'Requer revisão')+' · '+esc(o.observedAt||'—')+'</td></tr>'),'Nenhuma oportunidade ou pendência registrada.')}
 <h3>Alertas detectados durante as missões</h3>
 <p class="muted small">Histórico de detecções, não representa necessariamente risco atual. Consulte as prioridades acima para a evidência atual. Nenhuma ação comercial automática.</p>
 ${table(['Detectado em','Anúncio','Tipo','Fonte'],(data.alertHistory||[]).map(x=>'<tr><td>'+dt(x.detectedAt)+'</td><td>'+esc(x.listingId)+'</td><td>'+esc(x.tier)+'</td><td>'+esc(x.snapshotId||'Evidência insuficiente')+'</td></tr>'),'Nenhum alerta registrado pelas missões.')}
 <h3>Diagnósticos para evolução supervisionada</h3>
 <p class="muted small">Hipóteses derivadas da auditoria local. Não comprovam defeito de código. Revise o módulo, reproduza o cenário e valide um diff em CI isolada.</p>
 ${table(['Motivo / ocorrências','Módulo sugerido','Regressão proposta'],(data.engineeringBriefs||[]).map(x=>'<tr><td>'+esc(x.reason)+' · '+num(x.count)+'<br>'+esc(x.symptom)+'</td><td>'+esc(x.module)+'</td><td>'+esc(x.regression)+'</td></tr>'),'Nenhum diagnóstico de engenharia disponível.')}
 <h3>Lições operacionais de falhas registradas</h3>
 ${table(['Motivo','Ocorrências','Última','Revisão necessária'],(data.lessons||[]).map(l=>'<tr><td>'+esc(l.reason)+'</td><td>'+num(l.count)+'</td><td>'+esc(l.lastAt)+'</td><td>'+esc(l.nextReview)+'</td></tr>'),'Nenhuma falha registrada.')}
 <p class="muted small">Etapa concluída significa análise executada, não evidência comercial verificada. Valores históricos não são ganhos projetados. Atualize a tela para consultar o progresso.</p>`);
}
function autonomousAccount(){
 const host=$('#autonomous-config');
 if(!host||host.dataset.account!==state.accountId)throw Error('Loja mudou; recarregue.');
 return host;
}
// Each read is bound to the current view, account and most recent request.
function autonomousReplyContext(host){
 const accountId=host.dataset.account,request=crypto.randomUUID();
 host.dataset.replyId=request;
 return {read:()=>api('autonomous.status',{accountId}),current:()=>host.isConnected&&state.accountId===accountId&&host.dataset.replyId===request};
}
async function viewAgents() {
  const failures=[];
  const read=(name,promise)=>promise.catch(error=>{failures.push(name+': '+error.message);return null;});
  const [runs, budget, memory, recommendations,debates,aiModels,commercialLearning] = await Promise.all([
    read('Execuções',api('agent.runs', {accountId:state.accountId||undefined})),
    read('Consumo',api('agent.budget', {accountId:state.accountId||undefined})),
    read('Memória',api('agent.memory', {accountId:state.accountId||undefined})),
    read('Recomendações',api('agent.recommendations', { accountId: state.accountId || undefined, limit: 100 })),
    state.accountId?read('Debates',api('agent.workspace.history',{accountId:state.accountId})):Promise.resolve(null),
    read('Modelos',api('agent.workspace.models',{})),
    state.accountId?read('Aprendizado',api('agent.workspace.learning',{accountId:state.accountId})):Promise.resolve(null),
  ]);
  const allowed=method=>Array.isArray(state.allowedMethods)&&state.allowedMethods.includes(method);
  const [limits,providers,queue,navigation,taskRows,browserEvents]=await Promise.all([
    allowed('control.ai.get')?read('Limites efetivos',api('control.ai.get',{accountId:state.accountId||null})):null,
    allowed('ai.providers.overview')?read('Provedores',api('ai.providers.overview',{limit:20})):null,
    read('Fila',api('task.list',{accountId:state.accountId||undefined,summaryOnly:true})),
    state.accountId?read('Memória de navegação',api('navigation.summary',{accountId:state.accountId})):null,
    read('Tarefas e progresso',api('task.list',{accountId:state.accountId||undefined})),
    read('Eventos pessoais de navegação',api('browser.agent.status',{limit:50}))
  ]);
  const director=state.accountId&&allowed('director.policy.get')?await read('Política Director',api('director.policy.get',{accountId:state.accountId})):null;
  const plans=state.accountId&&allowed('director.plan.list')?await read('Planos Director',api('director.plan.list',{accountId:state.accountId})):null;
  const autonomous=state.accountId&&allowed('autonomous.status')?await read('Jarvis Autônomo',api('autonomous.status',{accountId:state.accountId})):null;
  const directorCard=directorMarkup(director,plans,allowed)+autonomousMarkup(autonomous,director);
  const aiOperations=card('Operação e disponibilidade da IA',`
    <div class="lord-ai-summary"><div class="kpi"><span class="l">Tarefas em execução</span><span class="v">${Array.isArray(queue)?num(queue.find(row=>row.status==='RUNNING')?.total??0):'—'}</span></div><div class="kpi"><span class="l">Tarefas pausadas</span><span class="v">${Array.isArray(queue)?num(queue.find(row=>row.status==='PAUSED')?.total??0):'—'}</span></div><div class="kpi"><span class="l">Rotas observadas</span><span class="v">${Array.isArray(navigation?.routes)?num(navigation.routes.length):'—'}</span></div></div>
    <p class="muted small">A fila é operacional, não um contador de execuções de IA. A disponibilidade do provedor reflete o último resultado conhecido, não uma sondagem ao vivo.</p>
    ${Array.isArray(providers?.credentials)?table(['Provedor','Modelo','Estado registrado'],providers.credentials.map(p=>`<tr><td>${esc(p.provider)}</td><td>${esc(p.model||'—')}</td><td>${esc(({DISABLED:'Desabilitado',COOLDOWN:'Em espera',LOCAL_QUOTA:'Limite local',LAST_OK:'Última chamada OK',UNCERTAIN:'Resultado incerto',LAST_ERROR:'Último erro',UNTESTED:'Não testado'})[p.availability]||'—')}</td></tr>`),'Nenhuma credencial configurada.'):'<p class="muted">Disponibilidade dos provedores não consultada para esta sessão.</p>'}
    <div class="actions"><button class="btn" data-act="nav" data-view="tasks">Pausar, retomar ou cancelar na fila</button><button class="btn" data-act="nav" data-view="browserSync">Rotas e recuperação</button></div>`);
  const taskOverview=card('Supervisão operacional de tarefas',
    '<p class="muted small">Progresso registrado por item, incluindo concluídos, falhas e ignorados. Não é progresso de inferência. Ações usam a fila existente e suas permissões.</p>'
    +'<button type="button" class="btn" data-act="task-refresh">Atualizar progresso</button>'
    +(Array.isArray(taskRows)?table(['Tarefa','Estado','Progresso','Próxima etapa / controle'],taskRows.slice(0,100).map(t=>{
      const p=t.progress||{},id=esc(t.id),terminal=['COMPLETED','FAILED','CANCELLED'].includes(t.status);
      const canPause=['RUNNING','WAITING_BROWSER','PENDING','SCHEDULED'].includes(t.status);
      const buttons='<div class="actions"><button class="btn tiny" data-act="task-pause" data-id="'+id+'" '+(canPause?'':'disabled')+'>Pausar</button><button class="btn tiny" data-act="task-resume" data-id="'+id+'" '+(t.status==='PAUSED'?'':'disabled')+'>Retomar</button><button class="btn tiny ghost" data-act="task-cancel" data-id="'+id+'" '+(terminal?'disabled':'')+'>Cancelar</button></div>';
      return '<tr><td>'+esc(t.name||t.kind||t.id)+'</td><td>'+badge(t.status||'—')+'</td><td>'+num(p.finished)+' / '+num(p.total)+(typeof p.percent==='number'?'<br><progress max="100" value="'+Math.max(0,Math.min(100,p.percent))+'" aria-label="Progresso da tarefa"></progress> '+num(p.percent)+'%':'')+'<div class="muted small">Falhas: '+num(p.failed)+' · Pendentes: '+num(p.pending)+'</div></td><td>'+buttons+'</td></tr>';
    }),'Nenhuma tarefa registrada.'):'<p class="muted">Fila detalhada indisponível.</p>'));
  const browserTimeline=card('Agente de navegação — eventos e decisões registrados',
    '<p class="muted small">Eventos pessoais do usuário autenticado, de todas as lojas; não representam um sinal ao vivo. Para comandos do agente de navegação, use o painel da extensão. Nenhum percentual é inferido.</p>'
    +(Array.isArray(browserEvents)?table(['Data','Execução','Evento','Objetivo / decisão','Resultado','Origem / quantidade'],browserEvents.map(e=>'<tr><td>'+dt(e.at)+'</td><td>'+esc(String(e.jobId||'').slice(0,8))+'</td><td>'+esc(String(e.action||'').replace('BROWSER_AGENT_',''))+'</td><td>'+esc(e.goal||'—')+' / '+esc(e.category||'—')+'</td><td>'+esc(e.result||'—')+' · '+esc(e.reason||'—')+'</td><td>'+esc(e.origin||'—')+' · '+num(e.count)+'</td></tr>'),'Nenhum evento pessoal registrado.'):'<p class="muted">Histórico indisponível.</p>')
    +'<button type="button" class="btn" data-act="nav" data-view="browserSync">Coletas e memória de navegação</button>');
  const routing=card('Decisões de roteamento e fallback',Array.isArray(providers?.history)?table(['Data','Tarefa','Credencial','Motivo'],providers.history.map(e=>'<tr><td>'+dt(e.at)+'</td><td>'+esc(e.task)+'</td><td>'+esc(providers.credentials?.find(p=>p.id===e.credential_id)?.label||'—')+'</td><td>'+esc(e.reason)+'</td></tr>'),'Nenhuma decisão registrada.'):'<p class="muted">Consulta não disponível para esta sessão.</p>');
  const b = budget || {};
  const effective=limits?.effective;
  return directorCard+aiOperations+taskOverview+browserTimeline+routing+card('Política efetiva de IA',effective?`<div class="lord-ai-summary"><div class="kpi"><span class="l">Execução</span><span class="v">${effective.enabled===true?'Habilitada':effective.enabled===false?'Bloqueada':'—'}</span></div><div class="kpi"><span class="l">Modelo fixado</span><span class="v">${esc(effective.model||'Seleção por política')}</span></div><div class="kpi"><span class="l">Teto diário estimado (USD)</span><span class="v">${num(effective.dailyCostLimitUsd,2)}</span></div><div class="kpi"><span class="l">Teto diário de tokens</span><span class="v">${num(effective.dailyTokenLimit)}</span></div></div><p class="muted small">Limites do serviço local; não confirmam a disponibilidade de provedores externos.</p><button class="btn" data-act="nav" data-view="controlCenter">Configurar limites</button>`:'<p class="muted">Política não disponível para a sessão atual.</p>')+agentCommandSummary(runs,budget,memory,recommendations,aiModels,commercialLearning,failures)+card('Orçamento e consumo do Gemini', `
    <div class="kpi-grid">
      <div class="kpi"><div class="l">Chamadas (24h)</div><div class="v">${num(b.callsToday)}</div></div>
      <div class="kpi"><div class="l">Tokens entrada</div><div class="v">${num(b.tokensIn)}</div></div>
      <div class="kpi"><div class="l">Tokens saída</div><div class="v">${num(b.tokensOut)}</div></div>
      <div class="kpi"><div class="l">Custo estimado (24h, US$)</div><div class="v">${num(b.costUsd, 4)}</div></div>
      <div class="kpi"><div class="l">Limite diário (US$)</div><div class="v">${num(b.dailyCostLimitUsd, 2)}</div></div>
    </div>`)
  + card('Executar agentes especializados', `
    <div class="form-grid">
      <label>Agente <select id="ag-key">
        <option value="seo_demand">SEO &amp; Demanda</option><option value="ads">Ads</option>
        <option value="competition">Concorrência</option><option value="conversion_cro">Conversão (CRO)</option>
        <option value="finance">Financeiro</option><option value="inventory">Estoque</option>
        <option value="content_postpurchase">Conteúdo &amp; Pós-compra</option><option value="pricing_offer">Precificação</option>
        <option value="performance_experiments">Performance &amp; Experimentação</option><option value="market_category">Mercado &amp; Categoria</option>
        <option value="keyword_rank">Keyword Intelligence</option><option value="voice_of_customer">Voz do Cliente</option>
        <option value="forecast_planning">Forecast</option><option value="growth_strategy">Growth &amp; Retenção</option></select></label>
      <label>Escopo <input value="Loja selecionada no topo" disabled></label>
      <label>Anúncio <input id="ag-listing" placeholder="MLB..."></label>
      <label>Janela (dias) <input id="ag-days" type="number" value="30"></label>
    </div>
    <div class="actions">
      <button class="btn primary" data-act="agent-run">Executar</button>
      <button class="btn ghost" data-act="agent-all">Executar todos + síntese do Director</button>
    </div>
    <div id="agent-out" class="out"></div>`)
  + card('Análises operacionais por profundidade', `
    <div class="form-row"><label>Modo <select id="analysis-mode"><option value="RAPIDA">Rápida — 4 agentes</option><option value="PADRAO" selected>Padrão — 8 agentes</option><option value="FORENSE">Detalhada / Forense — 14 agentes por anúncio</option><option value="360">360° da conta — 14 agentes em todos os anúncios</option></select></label><label>Anúncio (opcional) <input id="analysis-listing" placeholder="ID interno ou deixe vazio"></label><label>Produto (opcional) <input id="analysis-product" placeholder="ID do produto canônico"></label><label>Janela <input id="analysis-days" type="number" min="1" max="365" value="30"></label><label>Deslocamento (paginação)<input id="analysis-offset" type="number" min="0" value="0"></label><button class="btn primary" data-act="analysis-run">Executar análise</button></div>
    <div id="analysis-out" class="out"></div>
    <p class="muted small">A análise usa snapshots locais reais. Dados ausentes são explicitados; FORENSE/360 executam até 300 anúncios por página. Informe janela compatível com a captura.</p>`)
  + card('Workspace de debate com o Gemini', `
    <div class="form-row">
      <label class="grow">Pergunta <textarea id="debate-q" rows="3" placeholder="Minha margem caiu 8% e o concorrente baixou o preço. O que fazer sem destruir margem?"></textarea></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="debate">Debater com IA</button></div>
    <details><summary>Comparar 2 ou 3 IAs (opcional)</summary><div class="form-grid">${(Array.isArray(aiModels)?aiModels:[]).map(m=>'<label><input type="checkbox" data-ai-compare value="'+esc(m.id)+'"> '+esc(m.label)+' — '+esc(m.provider)+' / '+esc(m.model)+'</label>').join('')}</div><button class="btn" data-act="debate" data-compare="1">Comparar selecionadas</button><p class="muted small">Cada credencial recebe a mesma consulta, sujeita às cotas. Concordância não prova veracidade.</p></details>
    <p class="muted small">Consulta externa paga mediante confirmação. Envia métricas numéricas e referências da loja selecionada, sem textos de clientes ou credenciais. Histórico local por usuário.</p><div id="debate-out" class="out"></div>`)
  + card('Aprendizado incremental por resultados comerciais', '<p>Último feedback medido por recomendação, por loja e usuário, na janela configurada. Política de aprendizado da loja controla uso no prompt. As médias não demonstram causalidade.</p><pre class="json">'+esc(JSON.stringify(commercialLearning,null,2))+'</pre>')
  + card('Histórico de debates',table(['Data','Pergunta','Status','Resultado'],(debates||[]).map(r=>`<tr><td>${dt(r.started_at)}</td><td>${esc(r.topic)}</td><td>${esc(r.decision)}</td><td><details><summary>Ver registro</summary><pre class="json">${esc(JSON.stringify(r.context,null,2))}</pre></details></td></tr>`),'Nenhum debate nesta loja.'))
  + card('Histórico de execuções', table(['Quando', 'Agente', 'Estado / término', 'Recomendações', 'Conflitos','Modelo / consumo','Falha registrada'],
    (runs || []).slice(0, 50).map((r) => `<tr><td>${dt(r.started_at||r.created_at)}</td><td>${esc(r.agent_key || r.agent || '—')}</td>
      <td>${badge(r.status||'—')}<div class="muted small">${dt(r.finished_at)}</div></td><td>${num(r.recommendation_count ?? (r.recommendations || []).length)}</td><td>${num(r.conflict_count)}</td><td>${esc(r.model||'—')}<div class="muted small">${num(r.tokens_in)} / ${num(r.tokens_out)} tokens</div></td><td>${esc(r.error||'—')}</td></tr>`),
    'Nenhuma execução de agente.'))
  + card('Memória operacional', table(['Tipo', 'Título', 'Confiança', 'Criado'],
    (memory || []).slice(0, 50).map((m) => `<tr><td>${esc(m.scope || '—')}</td><td>${esc(m.title || m.summary || '—')}</td>
      <td>${esc(m.confidence || '—')}</td><td>${dt(m.created_at)}</td></tr>`),
    'Memória vazia.'))
  + card('Feedback e resultados das recomendações', table(['Diagnóstico','Ação sugerida','Confiança','Status','Registrar resultado'],
    (recommendations || []).map((r) => `<tr><td>${esc(r.diagnosis || '—')}</td><td>${esc(r.action_proposed || '—')}</td><td>${esc(reportedConfidence(r.confidence))}</td><td>${badge(r.status || 'PROPOSTA')}</td><td><div class="actions"><button class="btn tiny" data-act="agent-feedback" data-id="${esc(r.id)}" data-decision="ACEITO">Aceitar</button><button class="btn tiny ghost" data-act="agent-feedback" data-id="${esc(r.id)}" data-decision="REJEITADO">Rejeitar</button><button class="btn tiny" data-act="agent-feedback" data-id="${esc(r.id)}" data-decision="ADIADO">Adiar</button><button class="btn tiny" data-act="agent-feedback-implemented" data-id="${esc(r.id)}">Implementada</button><button class="btn tiny ghost" data-act="agent-feedback" data-id="${esc(r.id)}" data-decision="FALHOU">Falhou</button></div></td></tr>`),
    'Nenhuma recomendação para a conta selecionada.'));
}

/**
 * Contexto que os agentes analisam, no formato do contrato (AgentContext).
 * As métricas entram como null quando não foram coletadas: o agente então
 * declara dado ausente em vez de supor número.
 */
function agentContext(){
  if(!state.accountId)throw Error('Selecione uma loja para executar os agentes.');
  const days=Number($('#ag-days').value);
  if(!Number.isInteger(days)||days<1||days>365)throw Error('Janela deve ter 1 a 365 dias.');
  return {accountId:state.accountId,listingId:$('#ag-listing').value.trim()||undefined,days};
}

// ------------------------------------------------------------------ TAREFAS
async function viewTasks() {
  const taskResult = await api('task.list', { accountId: state.accountId || undefined });
  const tasks = Array.isArray(taskResult) ? taskResult : (taskResult?.tasks || []);
  return card('Controles da fila', `<div class="actions"><button class="btn" data-act="task-refresh">Atualizar progresso</button></div><div id="lord-rollback-preview" class="out" aria-live="polite"></div>`) + card('Criar tarefa', `
    <div class="form-grid">
      <label>Nome <input id="tk-name" placeholder="Revisar títulos dos 10 anúncios"></label>
      <label>Tipo <select id="tk-type">
        <option value="edit_title">Editar título</option><option value="edit_description">Editar descrição</option></select></label>
      <label>Marketplace <select id="tk-mp"><option value="mercado_livre">Mercado Livre</option><option value="shopee">Shopee</option></select></label>
      <label>Anúncio <input id="tk-listing" placeholder="MLB..."></label>
      <label>Modo <select id="tk-mode"><option value="DRAFT">Rascunho (revisão manual obrigatória)</option><option value="PUBLISH" disabled>Publicar (somente após rascunho e aprovação separada)</option></select></label>
      <label>Repetir <select id="tk-rec"><option value="">Não repetir</option><option value="1h">A cada hora</option><option value="6h">A cada 6 horas</option><option value="daily">Diário</option><option value="weekly">Semanal</option></select></label>
      <label>Agendar para <input id="tk-when" type="datetime-local"></label>
      <label>Intervalo entre caracteres (ms) <input id="tk-delay" type="number" min="0" max="250" step="5" value="0"></label>
      <div class="wide muted">A tarefa primeiro preenche um rascunho. Depois de concluída, um super_admin pode autorizar a publicação; cada anúncio exige confirmação final na aba ativa do marketplace. A extensão não publica em massa nem em segundo plano.</div>
      <label class="wide">Novo título (opcional) <input id="tk-title" placeholder="Título novo do anúncio"></label>
      <label class="wide">Acréscimo à descrição (opcional) <textarea id="tk-desc" rows="2" placeholder="Só acrescenta ao final: o texto original é preservado"></textarea></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="task-add">Criar</button></div>`)
  + card('Criar tarefa por desempenho', `
    <p class="muted small">Seleciona anúncios da conta atual usando o último snapshot disponível. Todos os critérios informados são obrigatórios; métricas ausentes não são tratadas como zero. Cria somente rascunhos para revisão manual.</p>
    <div class="form-grid">
      <label>Nome <input id="tkf-name" placeholder="Revisar anúncios com baixa conversão"></label>
      <label>Tipo <select id="tkf-type"><option value="edit_title">Rascunho de título</option><option value="edit_description">Rascunho de descrição</option></select></label>
      <label>GMV mínimo (R$) <input id="tkf-min-gmv" type="number" min="0" step="0.01"></label>
      <label>GMV máximo (R$) <input id="tkf-max-gmv" type="number" min="0" step="0.01"></label>
      <label>Pedidos mínimos <input id="tkf-min-orders" type="number" min="0" step="1"></label>
      <label>Visitas mínimas <input id="tkf-min-visits" type="number" min="0" step="1"></label>
      <label>Conversão máxima (%) <input id="tkf-max-cvr" type="number" min="0" max="100" step="0.01"></label>
      <label>Estoque máximo <input id="tkf-max-stock" type="number" min="0" step="1"></label>
      <label>Intervalo entre caracteres (ms) <input id="tkf-delay" type="number" min="0" max="250" step="5" value="0"></label>
      <label class="wide">Modelo de título (use {title} e {externalId}) <input id="tkf-title" placeholder="Revisado: {title}"></label>
      <label class="wide">Acréscimo de descrição <textarea id="tkf-desc" rows="2"></textarea></label>
    </div>
    <div class="actions"><button class="btn" data-act="task-create-filtered" ${state.accountId ? '' : 'disabled'}>Encontrar anúncios e criar rascunhos</button><span id="tkf-result" class="muted small"></span></div>`)
  + card('Fila de tarefas', table(['Status / progresso', 'Tipo', 'Anúncio', 'Agendada', 'Publicação', 'Ações'],
    (tasks || []).map((t) => {
      const allDraftsReady = Array.isArray(t.items) && t.items.length > 0 && t.items.length <= 10 && t.items.every((item) => item.status === 'COMPLETED');
      const approvals = Array.isArray(t.publish_approvals) ? t.publish_approvals : [];
      const published = approvals.filter((approval) => approval.status === 'PUBLISHED');
      const canApprove = t.status === 'COMPLETED' && t.mode === 'DRAFT' && allDraftsReady && approvals.length === 0;
      return `<tr>
      <td>${badge(t.status, t.status === 'COMPLETED' ? 'ok' : t.status === 'FAILED' ? 'bad' : t.status === 'RUNNING' ? 'info' : 'neutral')}<div class="muted small">${num(t.progress?.finished || 0)}/${num(t.progress?.total || t.items_count || 0)} · ${num(t.progress?.percent || 0)}%</div></td>
      <td>${esc(t.kind)}</td><td>${esc(t.listing_id || '—')} (${esc(t.items_count ?? 0)} item(ns))</td><td>${dt(t.schedule_at)}</td>
      <td>${published.length ? `${published.length}/${t.items_count} publicado(s)` : approvals.length ? approvals.map((a) => esc(a.status)).join(', ') : 'rascunho'}</td>
      <td>
        <button class="btn tiny" data-act="task-run" data-id="${t.id}" ${['PENDING','SCHEDULED','PAUSED','FAILED','WAITING_BROWSER'].includes(t.status) && t.mode === 'DRAFT' ? '' : 'disabled'}>Executar rascunho</button>
        <button class="btn tiny primary" data-act="task-approve-publish" data-id="${t.id}" data-count="${t.items_count}" ${canApprove ? '' : 'disabled'}>Autorizar publicação</button>
        <button class="btn tiny ghost" data-act="lord-rollback-preview" data-id="${esc(t.id)}" data-account="${esc(state.accountId)}" ${state.accountId?'':'disabled'}>Visualizar plano de reversão</button>
        ${published.map((approval) => `<button class="btn tiny ghost" data-act="task-rollback" data-id="${approval.id}">Preparar rollback</button>`).join('')}
        ${(t.items || []).filter((item) => item.status === 'PROCESSING').map((item) => `<button class="btn tiny" data-act="task-recover-draft" data-id="${esc(item.id)}" data-account-id="${esc(item.account_id)}">Recuperar rascunho ${esc(item.external_id)}</button>`).join('')}
        <button class="btn tiny" data-act="task-pause" data-id="${t.id}" ${['RUNNING','WAITING_BROWSER','PENDING','SCHEDULED'].includes(t.status) ? '' : 'disabled'}>Pausar</button>
        <button class="btn tiny" data-act="task-resume" data-id="${t.id}" ${t.status === 'PAUSED' ? '' : 'disabled'}>Retomar</button>
        <button class="btn tiny" data-act="task-skip" data-id="${t.id}" ${['PENDING','SCHEDULED','WAITING_BROWSER','RUNNING','PAUSED'].includes(t.status) ? '' : 'disabled'}>Pular</button>
        <button class="btn tiny ghost" data-act="task-cancel" data-id="${t.id}" ${['COMPLETED','FAILED','CANCELLED'].includes(t.status) ? 'disabled' : ''}>Cancelar</button>
      </td></tr>`;
    }), 'Nenhuma tarefa.'));
}

// ------------------------------------------------------------------ CONECTORES
function renderImportPreview(r,fileType,accountId){
    const rows = r?.previewRows || [];
    const columns = Array.from(rows.reduce((set, row) => { Object.keys(row || {}).forEach((key) => set.add(key)); return set; }, new Set()));
    const preview = rows.length ? table(columns, rows.map((row) => `<tr>${columns.map((key) => `<td>${esc(row[key] ?? '')}</td>`).join('')}</tr>`), 'Sem linhas de prévia.') : '';
    if (fileType === 'pdf'||r.status!=='PENDENTE_VALIDACAO') {
      activeImportJobId = ''; activeImportAccountId='';
      $('#import-out').innerHTML = `<p>${num(r.rowCount)} linhas de texto guardadas para conferência. Use um CSV ou XLSX com IDs de anúncios para importar métricas.</p>
        <ul>${(r.warnings ?? []).map((warning) => `<li>${esc(warning)}</li>`).join('')}</ul>${preview}`;
      initializeTables($('#import-out'));
      return;
    }
    activeImportJobId = r?.jobId || ''; activeImportAccountId=accountId;
    const options = `<option value="">— não mapear —</option>${columns.map((column) => `<option value="${esc(column)}">${esc(column)}</option>`).join('')}`;
    const metricFields = [['gmv','Faturamento bruto'],['netRevenue','Receita líquida'],['orders','Pedidos'],['units','Unidades vendidas'],['visits','Visitas'],['impressions','Impressões'],['clicks','Cliques'],['adSpend','Investimento em Ads'],['adClicks','Cliques em Ads'],['adAttributedRevenue','Receita atribuída a Ads'],['stockAvailable','Estoque disponível'],['returnsCount','Devoluções'],['cancellations','Cancelamentos'],['reviewRating','Nota de avaliação'],['reviewCount','Quantidade de avaliações']];
    const mapping = `<div class="form-grid"><label>ID externo do anúncio<select id="im-map-external"><option value="">— selecione a coluna —</option>${columns.map((column) => `<option value="${esc(column)}">${esc(column)}</option>`).join('')}</select></label><label>Data do registro (opcional)<select id="im-map-date">${options}</select></label>${metricFields.map(([key,label]) => `<label>${esc(label)}<select class="im-map-metric" data-metric="${key}">${options}</select></label>`).join('')}</div><div class="actions"><button class="btn primary" data-act="import-commit" ${state.accountId ? '' : 'disabled'}>Validar mapeamento e importar para KPIs</button></div><p class="muted small">Os anúncios precisam já existir na conta. O sistema rejeita IDs desconhecidos, datas duplicadas e valores inválidos. A origem será registrada como F_USER_INPUT.</p>`;
    $('#import-out').innerHTML = `<p>${num(r?.rowCount || 0)} linha(s) em staging · status ${esc(r?.status || '—')} · job ${esc(r?.jobId || '—')}</p><p class="muted small">${esc(r?.note || 'Os dados aguardam mapeamento e validação; ainda não alteram KPIs.')}</p>${preview}${mapping}`;
    initializeTables($('#import-out'));

}

async function viewConnectors() {
  const [registry, imports, syncs] = await Promise.all([
    api('connector.registry', {}),
    state.accountId ? api('connector.import.list', { accountId: state.accountId, limit: 30 }) : Promise.resolve([]),
    state.accountId ? api('connector.sync.history',{accountId:state.accountId,limit:30}) : Promise.resolve([]),
  ]);
  return card('Conectores opcionais', table(['Conector', 'Dados', 'Estado', 'Custo', 'Limites', 'Ação'],
    (registry || []).map((c) => `<tr><td>${esc(c.label || c.id)}</td><td>${esc(c.data_available || '—')}</td>
      <td>${badge(c.enabled ? 'HABILITADO' : (c.status || 'DESATIVADO'), c.enabled ? 'ok' : 'neutral')}
        ${c.last_test_at ? `<div class="muted small">${dt(c.last_test_at)} · ${esc(c.last_test_message)}</div>` : ''}</td>
      <td>${esc(c.cost_note || '—')}</td><td>${esc(c.limits || '—')}</td><td><div class="actions">
        <button class="btn tiny" data-act="connector-toggle" data-id="${esc(c.id)}" data-enabled="${c.enabled ? '1':'0'}" ${c.enabled || !c.requires_credentials || c.status === 'CONECTADO' ? '' : 'disabled'}>${c.enabled ? 'Desativar' : 'Habilitar'}</button>
        ${c.configured && ['google_analytics4','google_search_console','mercado_livre_official_api','shopee_official_api','amazon_sp_api'].includes(c.id) ? `<button class="btn tiny" data-act="connector-test" data-id="${esc(c.id)}">Testar</button>` : ''}
        ${c.enabled&&c.bound_account_id===state.accountId?`<button class="btn tiny" data-act="connector-sync" data-id="${esc(c.id)}">Sincronizar</button>`:''}
        <div class="small muted">${esc(c.bound_account_id||'Sem loja vinculada')} · ${num(c.requests_24h||0)}/30 chamadas · última leitura: ${c.last_sync_at?dt(c.last_sync_at):'—'}</div>
        <button class="btn tiny danger" data-act="connector-disconnect" data-id="${esc(c.id)}" data-label="${esc(c.label || c.id)}">Desconectar / limpar</button></div></td></tr>`),
    'Catálogo de conectores indisponível.'))
  + card('Configuração oficial — somente leitura', `<div class="form-grid">
    <label>Provedor <select id="co-provider"><option value="google_analytics4">GA4</option><option value="google_search_console">Search Console</option><option value="mercado_livre_official_api">Mercado Livre</option><option value="shopee_official_api">Shopee</option><option value="amazon_sp_api">Amazon SP-API</option></select></label>
    <label>Propriedade / ID do vendedor / Shop ID<input id="co-target" maxlength="500"></label>
    <label>Partner ID (somente Shopee)<input id="co-partner" maxlength="15"></label>
    <label>Access token (opcional se refresh completo)<input id="co-token" type="password" autocomplete="off" maxlength="5000"></label>
    <label>Refresh token (opcional)<input id="co-refresh" type="password" autocomplete="off" maxlength="5000"></label>
    <label>Client ID (Google, ML ou Amazon)<input id="co-client" type="password" autocomplete="off" maxlength="5000"></label>
    <label>Client secret (Google, ML ou Amazon)<input id="co-secret" type="password" autocomplete="off" maxlength="5000"></label>
    <label>Partner key (somente Shopee)<input id="co-key" type="password" autocomplete="off" maxlength="5000"></label>
    <div class="wide actions"><button class="btn" data-act="connector-configure">Vincular à loja selecionada e salvar</button></div>
    </div><p class="muted small">Credenciais autorizadas pelo titular, armazenadas cifradas. Um vínculo por provedor; salvar novamente substitui a configuração. Teste e habilite antes de sincronizar. Dados web externos não são somados aos KPIs. Limite local 30 chamadas em 24h; custos e cotas do provedor podem variar.</p>`)
  + card('Sincronização externa', `<div class="form-grid"><label>Data inicial (Google, opcional)<input id="co-from" type="date"></label><label>Data final (Google, opcional)<input id="co-to" type="date"></label></div>
    <p class="muted small">Sem datas, Google usa janela incremental; marketplaces consultam páginas limitadas, com continuação autorizada. Ausência de linha não significa zero.</p>`+
    table(['Provedor','Escopo','Status','Linhas','Última leitura','Ação'],(syncs||[]).map(r=>`<tr><td>${esc(r.connector_id)}</td><td>${esc(r.kind)} · ${esc(r.period_start||'—')} → ${esc(r.period_end||'—')}</td><td>${esc(r.status)}${r.partial?' · PARCIAL':''}</td><td>${num(r.row_count)}</td><td>${dt(r.finished_at)}</td><td><button class="btn tiny" data-act="connector-sync-get" data-id="${esc(r.id)}">Ver evidência</button>${r.has_next?` <button class="btn tiny" data-act="connector-next" data-id="${esc(r.connector_id)}" data-run-id="${esc(r.id)}">Próxima página</button>`:''}</td></tr>`),'Nenhuma leitura nesta loja.')+'<div id="co-out" class="out"></div>')
  + card('Google Trends — importação de exportação oficial',`<p class="muted small">Exporte interesse ao longo do tempo no Google Trends. A API alfa exige acesso específico; a importação local não usa API. Índices de 0 a 100 são relativos à própria exportação.</p><label class="wide">CSV de interesse ao longo do tempo<input id="trends-file" type="file" accept=".csv"></label><button class="btn" data-act="trends-import">Registrar exportação na loja</button>`)
  + card('Exportações de serviços autorizados',`<div class="form-grid"><label>Categoria<select id="ex-kind"><option value="seo_service_generic">SEO</option><option value="marketplace_service_generic">Inteligência de marketplace</option></select></label><label>Fornecedor<input id="ex-provider" maxlength="100"></label><label>Nome do relatório<input id="ex-dataset" maxlength="100"></label><label>Data de referência (opcional)<input id="ex-date" type="date"></label><label class="wide">Arquivo exportado CSV/XLSX<input id="ex-file" type="file" accept=".csv,.xlsx"></label></div><button class="btn" data-act="external-import">Registrar evidência externa</button><p class="muted small">Somente exportações permitidas pelo fornecedor. Sem API genérica nem envio do arquivo para terceiros; dados ficam separados dos KPIs.</p>`)
  + card('Histórico de importações', table(['Arquivo','Tipo','Status','Linhas','Criado em','Ação'], (imports || []).map((job) => `<tr><td>${esc(job.file_name)}</td><td>${esc(job.file_type)}</td><td>${badge(job.status, job.status === 'IMPORTADO_VALIDADO' ? 'ok' : 'neutral')}</td><td>${num(job.rows_total)}</td><td>${dt(job.created_at)}</td><td><button class="btn tiny" data-act="import-resume" data-id="${esc(job.id)}">${job.status==='PENDENTE_VALIDACAO'?'Reabrir':'Ver'}</button></td></tr>`), 'Nenhuma importação para esta conta.'))
  + card('Importar relatório', `
    <div class="form-grid">
      <label class="wide">Arquivo CSV, XLSX ou PDF digital (máximo 2 MB) <input id="im-file" type="file" accept=".csv,.xlsx,.pdf"></label>
      <label><input id="im-ocr" type="checkbox"> OCR local de PDF (Poppler + Tesseract por/eng instalados; até 8 páginas)</label>
      <label>Tipo de relatório <select id="im-kind"><option value="ADS">Ads</option><option value="VENDAS">Vendas</option>
        <option value="KEYWORDS">Palavras-chave</option><option value="AVALIACOES">Avaliações</option></select></label>
      <label class="wide">Ou cole um CSV <textarea id="im-csv" rows="4" placeholder="coluna;valor&#10;cliques;120"></textarea></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="import">Interpretar e guardar para validação</button></div>
    <div id="import-out" class="out"></div>`);
}

// ------------------------------------------------------------------ BIBLIOTECA DE MÍDIA
async function viewMedia() {
  const items = await api('media.list', { accountId: state.accountId || undefined }).catch(() => []);
  return card('Adicionar imagem à biblioteca local', `
    <div class="form-grid"><label class="wide">Arquivo (JPEG, PNG, WEBP ou GIF; até 2,5 MB) <input id="media-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label><label class="wide">Texto alternativo <input id="media-alt" placeholder="Descrição da imagem"></label></div>
    <button class="btn primary" data-act="media-add">Salvar imagem</button>
    <p class="muted small">Os arquivos ficam no SQLite local, vinculados à conta selecionada. Nada é enviado para terceiros.</p>`)
    + card('Imagens armazenadas', `<div class="media-grid">${(items || []).map(m => `<div class="media-item"><div><strong>${esc(m.filename)}</strong><div class="muted small">${esc(m.mime_type)} · ${num(m.byte_size)} bytes · ${dt(m.created_at)}</div><div class="muted small">SHA-256: ${esc(m.sha256)}</div></div><div class="actions"><button class="btn tiny" data-act="media-preview" data-id="${esc(m.id)}" data-account-id="${esc(m.account_id || '')}">Visualizar</button><button class="btn tiny ghost" data-act="media-delete" data-id="${esc(m.id)}" data-account-id="${esc(m.account_id || '')}">Excluir</button></div><div id="media-${esc(m.id)}" class="out"></div></div>`).join('') || '<div class="empty">Nenhuma imagem cadastrada.</div>'}</div>`);
}

// ------------------------------------------------------------------ CONTAS E COMPARATIVO
async function viewAccounts() {
  const [accounts, products, skus] = await Promise.all([
    api('account.list', {}).catch(() => []),
    api('catalog.product.list', { accountId: state.accountId || undefined }).catch(() => []),
    api('catalog.sku.list', { accountId: state.accountId || undefined }).catch(() => []),
  ]);
  return card('Central de lojas', `<div class="account-overview"><div><span>Lojas cadastradas</span><strong>${accounts.length}</strong></div><div><span>Ativas</span><strong>${accounts.filter(a=>a.is_active).length}</strong></div><div><span>ID de vendedor observado</span><strong>${accounts.filter(a=>a.official_seller_id).length}</strong></div></div><p>Na extensão, selecione o marketplace e use <strong>Detectar lojas</strong> ou <strong>Detectar e varrer</strong>. Não é necessário digitar ID. Atualize esta tela depois da descoberta.</p>`) + card('Cadastro manual avançado (alternativa)', `<details><summary>Mostrar cadastro manual</summary>
    <div class="form-grid">
      <label>ID da conta <input id="ac-id" placeholder="ex.: ml:minhaloja"></label>
      <label>Marketplace <select id="ac-market"><option value="mercado_livre">Mercado Livre</option><option value="shopee">Shopee</option><option value="amazon">Amazon</option></select></label>
      <label>Nome da loja <input id="ac-name" placeholder="Minha loja"></label>
      <label>Identificador / handle <input id="ac-handle" placeholder="@minhaloja"></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="account-save">Salvar conta</button></div>
    <p class="muted small">Conta cadastrada manualmente fica identificada como confirmada pelo usuário. A captura precisa ocorrer em uma página autenticada compatível.</p></details>`)
    + card('Contas cadastradas', table(['Loja','Marketplace','ID vendedor','Confiança','Status','Ação'], (accounts || []).map(a => `<tr><td>${esc(a.display_name)}</td><td>${esc(a.marketplace)}</td><td>${a.official_seller_id?esc(a.official_seller_id):'<span class="muted">Não observado</span>'}</td><td>${Math.round((a.detection_confidence || 0)*100)}%</td><td>${a.is_active ? badge(a.verified_by_user ? 'Ativa e confirmada' : 'Ativa · requer confirmação', a.verified_by_user ? 'ok' : 'warn') : badge('Inativa','bad')}</td><td>${a.is_active && !a.verified_by_user ? `<button class="btn tiny" data-act="account-confirm" data-id="${esc(a.id)}" data-name="${esc(a.display_name)}">Confirmar esta loja</button> ` : ''}<button class="btn tiny" data-act="account-toggle" data-id="${esc(a.id)}" data-enabled="${a.is_active ? '1':'0'}">${a.is_active ? 'Desativar' : 'Ativar'}</button></td></tr>`), 'Nenhuma conta cadastrada.'))
    + card('Catálogo de produtos', `
      <div class="form-grid"><label>Nome <input id="cp-name"></label><label>Marca <input id="cp-brand"></label><label>Modelo <input id="cp-model"></label><label>Categoria <input id="cp-category"></label></div>
      <button class="btn" data-act="catalog-product-add">Cadastrar produto</button>
      <div class="form-grid" style="margin-top:12px"><label>SKU <input id="sku-code" placeholder="SKU-001"></label><label>Product ID (opcional) <input id="sku-product-id" placeholder="UUID do produto"></label><label>EAN <input id="sku-ean"></label><label>GTIN <input id="sku-gtin"></label><label>UPC <input id="sku-upc"></label></div>
      <button class="btn" data-act="catalog-sku-add">Cadastrar SKU</button>
      ${table(['Produto','Marca','Modelo','Categoria'], (products || []).map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.brand || '—')}</td><td>${esc(p.model || '—')}</td><td>${esc(p.category || '—')}</td></tr>`), 'Nenhum produto cadastrado.')}`)
    + card('SKUs cadastrados', table(['SKU','EAN','GTIN','UPC'], (skus || []).map(x => `<tr><td>${esc(x.sku_code)}</td><td>${esc(x.ean || '—')}</td><td>${esc(x.gtin || '—')}</td><td>${esc(x.upc || '—')}</td></tr>`), 'Nenhum SKU cadastrado.'));
}

function comparisonPreset(preset,now=new Date()){
  const today=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()));
  const day=(offset)=>new Date(today.getTime()+offset*86400000).toISOString().slice(0,10);
  if(preset==='today')return [day(0),day(0),day(-1),day(-1)];
  if(preset==='7')return [day(-7),day(-1),day(-14),day(-8)];
  if(preset==='30')return [day(-30),day(-1),day(-60),day(-31)];
  if(preset==='month'){
    const year=today.getUTCFullYear(),month=today.getUTCMonth(),completed=today.getUTCDate()-1;
    if(completed===0)return null;
    const previousDays=new Date(Date.UTC(year,month,0)).getUTCDate();
    const count=Math.min(completed,previousDays);
    const date=(m,d)=>new Date(Date.UTC(year,m,d)).toISOString().slice(0,10);
    return [date(month,1),date(month,count),date(month-1,1),date(month-1,count)];
  }
  return null;
}
async function viewCompare() {
  const [comparison, accounts] = await Promise.all([
    api('kpi.compare', {}).catch(e => ({ error: e.message })),
    api('account.list', {}).catch(() => []),
  ]);
  if (comparison?.error) return card('Comparação indisponível', `<p>${esc(comparison.error)}</p>`);
  const [primaryFrom,primaryTo,comparisonFrom,comparisonTo]=comparisonPreset('30');
  return card('Comparação entre lojas e marketplaces', `
    <p class="muted small">Os totais ficam como indisponíveis quando existe anúncio sem captura — não tratamos dado ausente como zero.</p>
    ${table(['Loja','Marketplace','Anúncios','Capturados','GMV','Receita líquida','Comissão','Tarifa fixa','Pedidos','CVR','ROAS'], (comparison.accounts || []).map(a => `<tr><td>${esc(a.display_name)}</td><td>${esc(a.marketplace)}</td><td>${num(a.coverage.totalListings)}</td><td>${num(a.coverage.capturedListings)}</td><td>${brl(a.totals.gmvCents)}</td><td>${brl(a.totals.netRevenueCents)}</td><td>${brl(a.totals.commissionCents)}</td><td>${brl(a.totals.fixedFeeCents)}</td><td>${num(a.totals.orders)}</td><td>${pct(a.totals.cvr)}</td><td>${num(a.totals.roas,2)}</td></tr>`), 'Cadastre contas e capture anúncios para comparar.')}`)
    + card('Comparação por período, produto ou anúncio', `
      <div class="form-grid">
        <label>Conta<select id="cmp-account"><option value="">Todas as contas</option>${(accounts || []).filter(a=>a.is_active!==0).map(a=>`<option value="${esc(a.id)}" ${a.id===state.accountId?'selected':''}>${esc(a.display_name)} · ${esc(a.marketplace)}</option>`).join('')}</select></label>
        <label>Janela de captura (UTC)<select id="cmp-preset"><option value="30">30 dias completos vs anteriores</option><option value="7">7 dias completos vs anteriores</option><option value="today">Hoje vs ontem (hoje parcial)</option><option value="month">Mês até ontem vs dias equivalentes</option><option value="custom">Personalizada</option></select></label>
        <label>Marketplace<select id="cmp-marketplace"><option value="">Todos</option><option value="mercado_livre">Mercado Livre</option><option value="shopee">Shopee</option><option value="amazon">Amazon</option></select></label>
        <label>ID interno do anúncio (opcional)<input id="cmp-listing-id" maxlength="200"></label><label>ID interno do SKU (opcional)<input id="cmp-sku-id" maxlength="200"></label>
        <label>Agrupar por<select id="cmp-group"><option value="listing">Anúncio</option><option value="product">Produto</option><option value="account">Loja</option><option value="marketplace">Marketplace</option></select></label>
        <label>Período atual — início<input id="cmp-primary-from" type="date" value="${primaryFrom}"></label>
        <label>Período atual — fim<input id="cmp-primary-to" type="date" value="${primaryTo}"></label>
        <label>Período anterior — início<input id="cmp-previous-from" type="date" value="${comparisonFrom}"></label>
        <label>Período anterior — fim<input id="cmp-previous-to" type="date" value="${comparisonTo}"></label>
      </div>
      <div class="actions"><button class="btn primary" data-act="compare-detail">Comparar períodos</button></div>
      <div id="compare-detail-out"></div>
      <p class="muted small">Usa o último snapshot de cada anúncio em cada janela de captura. Variações observadas não comprovam vendas realizadas no período; a comparação com filtros compatíveis exige janelas equivalentes, anúncios idênticos e datas explícitas da origem; isso não prova a integralidade das vendas. Métricas incompletas permanecem indisponíveis. Produto sem SKU/produto canônico é separado pelo anúncio.</p>`)
    + card('Cobertura consolidada', `<div class="kpi-grid"><div class="kpi"><div class="l">Lojas</div><div class="v">${num(comparison.accounts?.length || 0)}</div></div><div class="kpi"><div class="l">Anúncios</div><div class="v">${num(comparison.coverage?.totalListings || 0)}</div></div><div class="kpi"><div class="l">Capturados</div><div class="v">${num(comparison.coverage?.capturedListings || 0)}</div></div><div class="kpi"><div class="l">Sem captura</div><div class="v">${num(comparison.coverage?.uncapturedListings || 0)}</div></div></div>`);
}

async function viewUsers() {
  const users = await api('user.list', {}).catch(e => ({ error: e.message }));
  if (users?.error) return card('Gestão de usuários', `<div class="note warn">${esc(users.error)}. Esta área exige o papel super_admin.</div>`);
  return card('Criar usuário', `
    <input id="us-id" type="hidden"><div class="form-grid"><label>Nome <input id="us-name"></label><label>E-mail <input id="us-email" type="email"></label><label>Senha nova (deixe vazia para manter) <input id="us-password" type="password"></label><label>Perfil <select id="us-role"><option value="operador">Operador</option><option value="visualizador">Visualizador</option><option value="super_admin">Super administrador</option></select></label></div>
    <button class="btn primary" data-act="user-save" id="us-save">Criar usuário</button>`)
    + card('Usuários do sistema', table(['Nome','E-mail','Papel','Status','Último acesso','Ação'], users.map(u => `<tr><td>${esc(u.display_name)}</td><td>${esc(u.email)}</td><td>${esc(u.role)}</td><td>${u.is_active ? badge('Ativo','ok') : badge('Inativo','bad')}</td><td>${dt(u.last_login_at)}</td><td><div class="actions"><button class="btn tiny" data-act="user-edit" data-id="${esc(u.id)}" data-name="${esc(u.display_name)}" data-email="${esc(u.email)}" data-role="${esc(u.role)}">Editar</button><button class="btn tiny" data-act="user-toggle" data-id="${esc(u.id)}" data-enabled="${u.is_active ? '1':'0'}">${u.is_active ? 'Desativar' : 'Ativar'}</button>${u.role!=='super_admin'?`<button class="btn tiny" data-act="control-user-load" data-id="${esc(u.id)}">Permissões</button>`:''} </div></td></tr>`), 'Nenhum usuário adicional.'))+card('Permissões individuais','<div id="control-user-permissions"><p>Escolha um operador ou visualizador.</p></div>');
}

// ------------------------------------------------------------------ ADMINISTRAÇÃO

function renderAiProviderOverview(data){
 if(!Array.isArray(data?.credentials))return card('Monitor de APIs',esc(data?.error||'Sem acesso'));
 const labels={DISABLED:'Desativada',COOLDOWN:'Em pausa de cota',LOCAL_QUOTA:'Limite local atingido',LAST_OK:'Última consulta OK',LAST_ERROR:'Última consulta falhou',UNCERTAIN:'Resultado incerto',UNTESTED:'Não testada'};
 const policy=data.policy;
 const monitor=data.monitor||{enabled:false,intervalMinutes:60};
 const scoring=data.scoring||{enabled:false,quality:60,cost:20,speed:20};
 const ops=data.adaptiveOps||{costOptimization:false,qualityFloor:90,recovery:false,degradationPoints:20,minimumSamples:5};
 const scheduleRows=(data.benchmarkSchedules||[]).map(s=>'<tr><td>'+esc(data.credentials.find(x=>x.id===s.credential_id)?.label||s.credential_id)+'</td><td>'+esc(s.model)+' / '+esc(s.task)+'</td><td>'+num(s.interval_minutes)+' min</td><td>'+esc(s.enabled?dt(s.next_at):'Desativado')+'</td><td>'+esc(s.last_status||'Pendente')+'</td><td><button class="btn" data-act="ai-benchmark-remove" data-id="'+esc(s.id)+'">Remover</button></td></tr>');
 const dropRows=(data.degradation||[]).map(s=>'<tr><td>'+esc(data.credentials.find(x=>x.id===s.credentialId)?.label||s.credentialId)+'</td><td>'+esc(s.model)+' / '+esc(s.task)+'</td><td>'+(s.recentQuality===null?'—':num(s.recentQuality,1)+'%')+'</td><td>'+(s.baselineQuality===null?'—':num(s.baselineQuality,1)+'%')+'</td><td>'+esc(s.status)+'</td></tr>');
 const rankRows=(data.rankings||[]).map(s=>'<tr><td>'+esc(s.task)+' / '+esc(s.modality)+'</td><td>'+esc(s.rank??'—')+'</td><td>'+esc(data.credentials.find(x=>x.id===s.credentialId)?.label||s.credentialId)+'</td><td>'+esc(s.model)+'</td><td>'+(s.score===null?'—':num(s.score,2))+'</td></tr>');
 const quotaRows=(data.quotaForecast||[]).flatMap(s=>[['Chamadas',s.requests],['Tokens',s.tokens],['USD estimado',s.usd]].map(([label,q])=>'<tr><td>'+esc(data.credentials.find(x=>x.id===s.credentialId)?.label||s.credentialId)+'</td><td>'+label+'</td><td>'+num(q.remaining,4)+'</td><td>'+num(q.projected24h,4)+'</td><td>'+(q.hoursAtConstantRate===null?'Sem ritmo observado':num(q.hoursAtConstantRate,1)+' h')+'</td><td>'+esc(q.warning)+'</td></tr>'));
 const benchmarks=data.credentials.filter(x=>x.enabled).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.label)+' / '+esc(x.model||'Gemini principal')+'</option>').join('');
 const reliabilityRows=(data.reliability||[]).map(r=>'<tr><td>'+esc(data.credentials.find(x=>x.id===r.credentialId)?.label||r.credentialId)+'</td><td>'+esc(r.model)+'</td><td>'+esc(r.task)+' / '+esc(r.modality)+'</td><td>'+num(r.samples)+'</td><td>'+num(r.valid)+' / '+num(r.invalid)+'</td><td>'+num(r.successes)+' / '+num(r.samples)+'</td><td>'+(r.latency===null?'—':num(r.latency)+' ms')+'</td><td>'+(r.cost===null?'—':num(r.cost,6))+'</td><td>'+(r.score===null?'Amostra insuficiente':num(r.score,2)+' / 100')+'</td></tr>');
 const checks=(data.catalogHistory||[]).map(r=>'<tr><td>'+dt(r.checked_at)+'</td><td>'+esc(data.credentials.find(x=>x.id===r.credential_id)?.label||r.credential_id)+'</td><td>'+esc(r.provider)+' / '+esc(r.model)+'</td><td>'+esc(r.status)+'</td><td>'+num(r.latency_ms??0)+' ms</td><td>'+num(r.model_count)+' / '+num(r.free_count)+'</td></tr>');
 const summary=(data.monitorSummary||[]).map(r=>'<tr><td>'+esc(data.credentials.find(x=>x.id===r.credential_id)?.label||r.credential_id)+'</td><td>'+esc(r.model)+'</td><td>'+num(r.successes)+' / '+num(r.checks)+'</td><td>'+num(r.latencyMs??0)+' ms</td></tr>');
 const rows=data.credentials.map(x=>{
  const u=x.usage,quota=(used,max)=>num(used)+' / '+num(max);
  return '<tr><td>'+esc(x.label)+'<div class="muted small">'+esc(x.provider)+' · '+esc(x.hint)+'</div></td><td>'+esc(labels[x.availability]||x.availability)+(x.pausedUntil>Date.now()?'<div class="muted small">Até '+dt(new Date(x.pausedUntil).toISOString())+'</div>':'')+'</td><td>'+quota(u.requests,x.dailyRequests)+'<div class="muted small">'+num(u.successes)+' sucessos</div></td><td>'+quota(u.tokensIn+u.tokensOut,x.dailyTokens)+'<div class="muted small">Entrada '+num(u.tokensIn)+' · Saída '+num(u.tokensOut)+'</div></td><td>'+num(u.costUsd,4)+' / '+num(x.dailyUsd,4)+'<div class="muted small">'+num(u.estimatedRequests)+' estimadas</div></td><td>'+num(u.latencyMs??0,0)+' ms<div class="muted small">'+(u.lastAt?dt(u.lastAt):'Sem consultas')+'</div></td></tr>';
 });
 const editable=data.credentials.filter(x=>x.id!=='legacy').map(x=>{
  const field=(name,label,type='text')=>'<label>'+esc(label)+'<input data-ai-field="'+name+'" type="'+type+'" '+(type==='number'?'step="any" min="0" ':'')+'value="'+esc(x[name]??'')+'"></label>';
  return '<details id="ai-edit-'+esc(x.id)+'"><summary>'+esc(x.label)+' — editar</summary><div class="form-grid">'+field('label','Nome')+field('model','Modelo')+field('priority','Prioridade','number')+field('inputPrice','USD / 1M entrada','number')+field('outputPrice','USD / 1M saída','number')+field('dailyTokens','Tokens / 24h','number')+field('dailyRequests','Chamadas / 24h','number')+field('dailyUsd','Teto USD / 24h','number')+'<label>Nova chave (opcional)<input data-ai-field="apiKey" type="password" autocomplete="new-password"></label><label><input data-ai-field="text" type="checkbox" '+(x.text?'checked':'')+'> Texto comercial</label><label><input data-ai-field="vision" type="checkbox" '+(x.vision?'checked':'')+'> Visão estrutural</label></div><p class="muted small">O grupo de cota e o provedor são fixos. Para alterar, cadastre outra credencial.</p><button class="btn primary" data-act="ai-provider-edit-save" data-id="'+esc(x.id)+'">Salvar alterações</button></details>';
 }).join('');
 const catalogs=data.credentials.map(x=>{
  const c=x.catalog||{},models=c.models||[];
  const choices=models.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.id)+'</option>').join('');
  const free=models.filter(m=>m.priceClass==='FREE_MODEL'&&(!x.vision||m.vision===true)&&(!x.text||m.text===true));
  const options=free.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.id)+'</option>').join('');
  const details=models.slice(0,100).map(m=>'<tr><td>'+esc(m.id)+'</td><td>'+esc(m.text===true?'Sim':m.text===false?'Não':'Não informado')+'</td><td>'+esc(m.vision===true?'Sim':m.vision===false?'Não':'Não informado')+'</td><td>'+esc(m.priceClass==='FREE_MODEL'?'Preço zero no catálogo':m.priceClass==='ACCOUNT_DEPENDENT'?'Depende da conta/plano':'Não confirmado')+'</td></tr>');
  return '<details><summary>'+esc(x.label)+' · '+esc(c.status||'UNTESTED')+' · '+num(models.length)+' modelos'+(c.stale?' · catálogo não recente':'')+'</summary><p>Última consulta: '+(c.checkedAt?dt(c.checkedAt):'Nunca')+' · '+num(c.latencyMs??0,0)+' ms</p><button class="btn" data-act="ai-catalog-refresh" data-id="'+esc(x.id)+'">Descobrir modelos / verificar conexão</button>'+(!c.stale&&free.length&&x.id!=='legacy'?'<div class="form-row"><select id="ai-free-'+esc(x.id)+'">'+options+'</select><button class="btn primary" data-act="ai-catalog-use" data-id="'+esc(x.id)+'">Selecionar modelo gratuito</button></div>':'')+table(['Modelo','Texto','Visão','Preço informado'],details,'Nenhum modelo retornado.')+'</details>';
 }).join('');
 const savings=(data.savings||[]).map(r=>'<tr><td>'+esc(r.kind==='EXACT_VISION'?'Imagem estrutural idêntica':'Memória de layout')+'</td><td>'+num(r.hits)+'</td><td>'+num(r.quantifiedHits)+'</td><td>'+num(r.knownTokensAvoided)+'</td><td>'+num(r.estimatedUsdAvoided,6)+'</td></tr>');
 const history=(data.history||[]).map(r=>'<tr><td>'+dt(r.at)+'</td><td>'+esc(r.request_id.slice(0,8))+'</td><td>'+esc(r.task)+'</td><td>'+esc(data.credentials.find(x=>x.id===r.credential_id)?.label||r.credential_id||'—')+'</td><td>'+esc(r.reason)+'</td></tr>');
 const perf=(data.performance||[]).map(r=>'<tr><td>'+esc(data.credentials.find(x=>x.id===r.credential_id)?.label||r.credential_id)+'</td><td>'+esc(r.model)+'</td><td>'+esc(r.task)+' / '+esc(r.modality)+'</td><td>'+num(r.samples)+'</td><td>'+num(r.successes)+'</td><td>'+num(r.latencyMs??0,0)+' ms</td><td>'+num(r.qualityValid||0)+' / '+num(r.qualityInvalid||0)+'</td></tr>');
 return card('Monitor de disponibilidade e cotas — 24 horas', '<p class="muted small">Consumo observado localmente, incluindo reservas incertas. Não representa o saldo oficial do provedor. Histórico anterior à 4.0.2 não pode ser atribuído a uma chave.</p>'+table(['Credencial','Disponibilidade observada','Chamadas','Tokens','USD estimado','Latência média'],rows,'Nenhuma credencial.')+'<h3>Editar credenciais</h3>'+editable)
 +card('Seleção inteligente por tarefa','<p>Opcional: compara taxa de resposta e latência de credenciais com a mesma prioridade, modelo e modalidade, após o mínimo de observações. Respostas de diagnóstico visual e testes de conexão são avaliadas por formato esperado; demais tarefas não têm qualidade semântica comprovada. Não altera permissões.</p><div class="form-row"><label><input id="ai-adaptive" type="checkbox" '+(policy.adaptive?'checked':'')+'> Seleção adaptativa</label><label>Mínimo de amostras<input id="ai-min-samples" type="number" min="3" max="100" value="'+esc(policy.minimumSamples)+'"></label><button class="btn primary" data-act="ai-routing-save">Salvar política</button></div>'+table(['Credencial','Modelo','Tarefa','Amostras','Respostas OK','Latência OK','Qualidade válida / inválida'],perf,'Sem observações nos últimos 30 dias.'))
 +card('Benchmark de inferência — dados sintéticos','<p>Teste manual por credencial e modelo configurado. Gemini principal permite escolher um dos modelos internos. Até 3 consultas por execução; podem consumir cotas.</p><div class="form-grid"><label>Credencial<select id="ai-benchmark-id">'+benchmarks+'</select></label><label>Modelo Gemini principal<select id="ai-benchmark-model"><option>gemini-2.5-flash-lite</option><option>gemini-2.5-flash</option><option>gemini-2.5-pro</option></select></label><label>Teste<select id="ai-benchmark-task"><option value="arithmetic">Aritmética</option><option value="extraction">Extração JSON</option><option value="missing">Dado ausente</option><option value="vision">Visão estrutural</option></select></label><label>Repetições<input id="ai-benchmark-repeats" type="number" min="1" max="3" value="1"></label><button class="btn" data-act="ai-benchmark-run">Executar benchmark</button></div><pre id="ai-benchmark-out" class="json"></pre>')
 +card('Benchmarks automáticos periódicos','<p>Use a credencial, modelo e tarefa selecionados no benchmark manual. Agendamento opcional, uma consulta sintética por execução, sujeito a cotas e parada de emergência.</p><div class="form-row"><label>Intervalo (minutos)<input id="ai-benchmark-interval" type="number" min="15" max="10080" value="1440"></label><button class="btn primary" data-act="ai-benchmark-schedule">Agendar benchmark</button></div>'+table(['Credencial','Modelo / teste','Intervalo','Próxima execução','Último estado','Ação'],scheduleRows,'Nenhum agendamento.'))
 +card('Operação adaptativa','<p>Economia opt-in apenas entre credenciais qualificadas com mesma prioridade e qualidade mínima observada. Recuperação usa pausas progressivas, sem reenvio de chamadas de custo incerto.</p><div class="form-grid"><label><input type="checkbox" id="ai-cost-opt" '+(ops.costOptimization?'checked':'')+'> Otimização de custo</label><label><input type="checkbox" id="ai-recovery" '+(ops.recovery?'checked':'')+'> Recuperação adaptativa</label><label>Qualidade mínima (%)<input id="ai-quality-floor" type="number" min="0" max="100" value="'+esc(ops.qualityFloor)+'"></label><label>Queda de qualidade (p.p.)<input id="ai-degradation-points" type="number" min="5" max="80" value="'+esc(ops.degradationPoints)+'"></label><label>Amostras mínimas<input id="ai-ops-samples" type="number" min="3" max="100" value="'+esc(ops.minimumSamples)+'"></label><button class="btn primary" data-act="ai-adaptive-save">Salvar política</button></div>')
 +card('Degradação — 7 dias versus 23 anteriores',table(['Credencial','Modelo / tarefa','Qualidade recente','Qualidade anterior','Estado'],dropRows,'Sem observações.'))
 +card('Ranking por atividade e modalidade',table(['Tarefa','Posição','Credencial','Modelo','Pontuação'],rankRows,'Sem observações.'))
 +card('Projeção de cotas locais','<p>Ritmo médio dos últimos sete dias; horizonte hipotético sem expiração de reservas. Não representa saldo oficial, nem horário garantido de bloqueio.</p>'+table(['Credencial','Tipo','Restante atual','Projeção 24h','Horas ao ritmo atual','Sinal'],quotaRows,'Sem credenciais.'))
 +card('Confiabilidade por tarefa — 30 dias','<p>Opcional, preserva prioridade, permissões, cotas e fallback. Pesos devem somar 100. Pontuação heurística só com amostras avaliadas suficientes; benchmarks não substituem qualidade observada na tarefa comercial.</p><div class="form-grid"><label><input type="checkbox" id="ai-score-enabled" '+(scoring.enabled?'checked':'')+'> Roteamento ponderado</label><label>Qualidade (%)<input id="ai-score-quality" type="number" min="0" max="100" value="'+esc(scoring.quality)+'"></label><label>Custo (%)<input id="ai-score-cost" type="number" min="0" max="100" value="'+esc(scoring.cost)+'"></label><label>Velocidade (%)<input id="ai-score-speed" type="number" min="0" max="100" value="'+esc(scoring.speed)+'"></label><button class="btn primary" data-act="ai-score-save">Salvar pesos</button></div>'+table(['Credencial','Modelo','Tarefa','Amostras','Válidas / inválidas','Recebidas','Latência','USD médio estimado','Pontuação'],reliabilityRows,'Sem amostras avaliadas.'))
 +card('Saúde de conexão e descoberta automática de modelos','<p class="muted small">Consultas de catálogo não são testes de inferência. A lista é limitada e pode não conter todos os modelos. Preço zero informado não garante cota disponível. Não há troca silenciosa de modelo; confirme a seleção. Após falhas repetidas, a conexão entra em pausa e volta a ser elegível em uma nova tarefa após o prazo.</p>'+catalogs)
 +card('Monitor periódico de APIs e modelos','<p>Desativado por padrão. Consulta apenas metadados do catálogo, sem enviar perguntas ou executar inferência. Pode consumir limites do provedor; não troca modelos automaticamente.</p><div class="form-row"><label><input id="ai-monitor-enabled" type="checkbox" '+(monitor.enabled?'checked':'')+'> Monitoramento recorrente</label><label>Intervalo por credencial (minutos)<input id="ai-monitor-interval" type="number" min="5" max="1440" value="'+esc(monitor.intervalMinutes)+'"></label><button class="btn primary" data-act="ai-monitor-save">Salvar monitoramento</button></div>'+table(['Credencial','Modelo configurado','Catálogos OK / total (30 dias)','Latência média'],summary,'Sem verificações.')+table(['Horário','Credencial','Provedor / modelo','Status do catálogo','Latência','Modelos / gratuitos'],checks,'Nenhuma verificação registrada.'))
 +card('Revisão por evidências e aprendizado (30 dias)','<p>Afirmações numéricas confrontadas com snapshots locais; hipóteses não são verificadas. Correções são preferências locais por usuário e loja.</p><pre class="json">'+esc(JSON.stringify({sessions:data.evidenceSummary,feedback:data.feedbackSummary},null,2))+'</pre>')
 +card('Economia de IA — 30 dias','<p class="muted small">Estimativas baseadas no consumo da consulta original quando conhecido, não créditos nem faturamento confirmado. A memória de layout evita consultas, mas não possui contrafactual mensurado.</p>'+table(['Tipo','Reutilizações','Quantificadas','Tokens estimados evitados','USD estimado evitado'],savings,'Sem reutilizações observadas.'))
 +card('Histórico de roteamento e fallback',table(['Horário','Consulta','Tarefa','Credencial','Decisão'],history,'Sem eventos recentes.'));
}

async function viewAdmin() {
  const [audit, backups, settings, upgrades, analysisSchedules, reportSchedules, budget, changes, limitsResult, limitHistory, providers, providerOverview] = await Promise.all([
    api('audit.list', {}).catch(() => []),
    api('backup.list', {}).catch(() => []),
    api('settings.get', {}).catch(() => ({})),
    api('autoupgrade.list', {}).catch(() => []),
    api('analysis.schedule.list', { accountId: state.accountId || undefined }).catch(() => []),
    api('report.schedule.list', { accountId: state.accountId || undefined }).catch(() => []),
    api('agent.budget',{accountId:state.accountId||undefined}).catch(e=>({error:e.message})),
    state.accountId?api('audit.changes',{accountId:state.accountId}).catch(e=>({error:e.message})):Promise.resolve([]),
    state.accountId?api('operation.limits.get',{accountId:state.accountId}).catch(()=>({limits:null})):Promise.resolve({limits:null}),
    state.accountId?api('operation.limits.history',{accountId:state.accountId}).catch(e=>({error:e.message})):Promise.resolve([]),
    api('ai.providers.list',{}).catch(e=>({error:e.message})),
    api('ai.providers.overview',{limit:100}).catch(e=>({error:e.message})),
  ]);
  return card('Chave da API Gemini', `
    <div class="form-row">
      <label class="grow">Chave <input id="gk" type="password" placeholder="AIza..."></label>
      <button class="btn primary" data-act="gemini-key">Salvar (cifrada)</button>
      <button class="btn" data-act="gemini-test">Testar</button><button class="btn danger" data-act="gemini-clear">Remover chave</button>
    </div>
    <p class="muted small">A chave fica cifrada no serviço local e nunca é enviada ao frontend.</p>`)
  + card('Central de APIs de IA',`<p>Cadastre novas credenciais pelo botão +. A chave Gemini principal é prioritária; as demais seguem a prioridade numérica. Cotas compartilhadas devem ter o mesmo grupo; somente separe projetos/contas realmente independentes. A troca respeita o orçamento global e não repete chamadas de resultado incerto.</p>
    <p class="muted small">Gratuidade depende do plano/modelo. Preços são estimativas em USD por milhão de tokens; configure limites no próprio provedor. GitHub Models foi descontinuado. Para Cloudflare informe o ID da conta e aceite a licença do modelo no provedor quando exigido.</p>
    <details id="ai-provider-form"><summary class="btn">+ Adicionar API</summary><div class="form-grid">
    <label>Provedor<select id="ai-provider"><option value="gemini">Google AI Studio / Gemini</option><option value="openrouter">OpenRouter</option><option value="mistral">Mistral AI</option><option value="huggingface">Hugging Face</option><option value="cloudflare">Cloudflare Workers AI</option><option disabled>GitHub Models (descontinuado)</option></select></label>
    <label>Nome<input id="ai-label" placeholder="Gemini projeto 2"></label>
    <label>Chave API<input id="ai-key" type="password" autocomplete="new-password"></label>
    <label>Modelo<input id="ai-model" placeholder="ID do modelo; Gemini pode ficar vazio"></label>
    <label>Grupo de cota<input id="ai-group" value="default"></label>
    <label>Prioridade<input id="ai-priority" type="number" min="1" value="100"></label>
    <label>Cloudflare Account ID (somente Cloudflare)<input id="ai-cloud"></label>
    <label>USD / 1M entrada<input id="ai-input-price" type="number" min="0" step="0.0001" placeholder="0 se gratuito"></label>
    <label>USD / 1M saída<input id="ai-output-price" type="number" min="0" step="0.0001" placeholder="0 se gratuito"></label>
    <label>Limite local de tokens / 24h<input id="ai-daily-tokens" type="number" min="0" max="100000000" value="100000000"></label>
    <label>Limite local de chamadas / 24h<input id="ai-daily-requests" type="number" min="0" max="1000000" value="1000000"></label>
    <label>Teto local USD / 24h<input id="ai-daily-usd" type="number" min="0" max="3" step="0.001" value="3"></label>
    <label><input id="ai-vision" type="checkbox" checked> Permitir visão estrutural</label>
    <label><input id="ai-text" type="checkbox"> Permitir texto comercial (envio externo)</label>
    </div><button class="btn primary" data-act="ai-provider-add">+ Salvar API cifrada</button></details>
    ${Array.isArray(providers)?table(['Provedor','Credencial','Modelo','Prioridade','Estado','Ações'],providers.map(x=>`<tr><td>${esc(x.provider)}</td><td>${esc(x.label)}<div class="muted small">${esc(x.hint)} · ${esc(x.quotaGroup)}</div></td><td>${esc(x.model||'Automático')}<div class="muted small">${x.vision?'Visão ':''}${x.text?'Texto':''}</div></td><td>${num(x.priority)}</td><td>${!x.enabled?'Desativada':x.pausedUntil>Date.now()?'Em pausa até '+dt(new Date(x.pausedUntil).toISOString()):'Habilitada'}</td><td><div class="actions">${x.text?'<button class="btn tiny" data-act="ai-provider-test" data-vision="0" data-id="'+esc(x.id)+'">Testar texto</button>':''}${x.vision?'<button class="btn tiny" data-act="ai-provider-test" data-vision="1" data-id="'+esc(x.id)+'">Testar visão</button>':''}<button class="btn tiny" data-act="ai-provider-toggle" data-id="${esc(x.id)}" data-enabled="${x.enabled?'0':'1'}">${x.enabled?'Desativar':'Ativar'}</button><button class="btn tiny danger" data-act="ai-provider-remove" data-id="${esc(x.id)}">Remover</button></div></td></tr>`),'Nenhuma API adicional cadastrada.'):esc(providers?.error||'Sem acesso')}`)
  + renderAiProviderOverview(providerOverview)
  + card('Consumo da IA — últimas 24 horas',`<p>${budget.error?esc(budget.error):'Chamadas: '+num(budget.callsToday)+' · Tokens de entrada: '+num(budget.tokensIn)+' · Tokens de saída: '+num(budget.tokensOut)+' · Custo estimado local (USD): '+num(budget.costUsd,4)+' · Limite diário (USD): '+num(budget.dailyCostLimitUsd,2)}</p><p class="muted small">Estimativas registradas localmente; confira a cobrança no provedor.</p>`)
  + (state.accountId?card('Limites financeiros e histórico por loja',`<p class="muted small">Centavos (100 = R$ 1). Limites por campanha e variação, não um teto global verificado.</p><div class="form-grid">${[['maxCampaignDailyBudgetCents','Teto diário por campanha (centavos)'],['minVariationPriceCents','Preço mínimo (centavos)'],['maxVariationPriceCents','Preço máximo (centavos)'],['maxVariationStock','Estoque máximo'],['maxVariationPriceChangePct','Variação máxima de preço (%)']].map(([key,label])=>`<label>${esc(label)}<input id="assisted-${key}" type="number" min="0" step="${key.endsWith('Pct')?'0.1':'1'}" value="${esc(limitsResult.limits?.[key]??'')}"></label>`).join('')}</div><button class="btn" data-act="assisted-limits-save">Confirmar limites</button>`+(Array.isArray(limitHistory)?table(['Quando','Limites anteriores','Novos limites','Ação'],limitHistory.map((row,i)=>`<tr><td>${dt(row.created_at)}</td><td>${esc(row.before_json??'Sem configuração')}</td><td>${esc(row.after_json)}</td><td>${i===0?`<button class="btn tiny" data-act="limits-restore" data-id="${esc(row.id)}">Restaurar anterior</button>`:'—'}</td></tr>`),'Nenhuma revisão.'):esc(limitHistory.error))):'')
  + card('Configurações', `<pre class="json">${esc(JSON.stringify(settings, null, 2))}</pre>`)
  + card('Backups', `
    <div class="actions"><button class="btn primary" data-act="backup-create">Criar backup agora</button></div>
    ${table(['Arquivo', 'Quando', 'Tamanho', 'Ação'], (backups || []).map((b) => `<tr>
      <td>${esc(String(b.path || '').split(/[\\/]/).pop() || b.id)}</td><td>${dt(b.created_at)}</td><td>${num(b.bytes)} B</td>
      <td><button class="btn tiny" data-act="backup-restore" data-id="${esc(b.id)}">Restaurar</button></td></tr>`), 'Nenhum backup.')}`)
  + card('Auto-upgrade governado', `
    <div class="form-row">
      <label class="grow">Módulo <input id="au-mod" maxlength="200" placeholder="adapters/mercado-livre"></label><label class="grow">Sintoma observado <input id="au-sym" maxlength="8000" placeholder="Seletor de preço parou de funcionar"></label>
      <button class="btn" data-act="au-propose">Propor diagnóstico</button>
    </div><label class="wide">Código atual (sem credenciais ou dados pessoais)<textarea id="au-code" maxlength="40000" rows="5"></textarea></label><p class="muted small">A proposta usa Gemini mediante confirmação. Não executa código gerado; exporte e valide o diff em ambiente isolado antes de distribuir uma atualização.</p><p class="muted small">Atualização efetiva de versões: use o atualizador Windows instalado, com pacote de CI aprovada e SHA-256 confirmado. Feche o navegador antes de executar. <a href="https://github.com/diegolordelo16-netizen/LordMarketplacesAnalytics/actions" target="_blank" rel="noopener noreferrer">Consultar builds e artefatos</a>. O rollback preserva o banco atual antes de restaurar o anterior.</p><pre class="json">node.exe update-manager.mjs install &lt;pasta do pacote&gt; &lt;SHA-256 aprovado&gt; --approve\nnode.exe update-manager.mjs rollback --approve\nnode.exe update-manager.mjs recover --approve</pre><label class="wide">Diff local revisado (sem execução)<textarea id="au-local-diff" maxlength="200000" rows="5"></textarea></label><button class="btn" data-act="au-propose-local">Registrar proposta local</button><p class="muted small">Não envia código ao Gemini. Não executa testes ou aplica alterações.</p><div id="au-out" class="out"></div><div hidden>
    </div>
    ${table(['Quando', 'Módulo', 'Risco', 'Status', 'Ações'],
      (upgrades || []).map((u) => `<tr><td>${dt(u.created_at)}</td><td>${esc(u.module || '—')}</td>
        <td>${badge(u.risk || '—', ['HIGH','CRITICAL'].includes(u.risk) ? 'bad' : 'warn')}</td><td>${esc(u.status || '—')}</td>
        <td><button class="btn tiny" data-act="au-inspect" data-id="${esc(u.id)}">Revisar diff</button></td></tr>`),
      'Nenhuma proposta de upgrade.')}`)
  + card('Trilha de auditoria', table(['Quando', 'Ação', 'Ator', 'Alvo', 'Resultado'],
    (audit || []).slice(0, 100).map((a) => `<tr><td>${dt(a.at)}</td><td>${esc(a.action)}</td>
      <td>${esc(a.actor_user_id || a.actor_role || '—')}</td><td>${esc(a.entity || '—')} · ${esc(a.entity_id || '—')}</td>
      <td>${badge(a.result || '—', a.result === 'OK' ? 'ok' : 'bad')}</td></tr>`),
    'Sem registros ou sem permissão.'))
  + (state.accountId?card('Alterações verificadas e reversões',Array.isArray(changes)?table(['Quando','Anúncio','Campo','Antes','Depois','Estado','Ação'],changes.map(c=>`<tr><td>${dt(c.applied_at)}</td><td>${esc(c.external_id)}</td><td>${esc(c.field)}</td><td>${esc(c.before_text)}</td><td>${esc(c.after_text)}</td><td>${c.rolled_back_at?badge('Revertido','ok'):c.rollback_task_id?badge('Rascunho restaurador','warn'):badge('Alteração registrada','neutral')}</td><td>${c.verified_after_save&&c.field==='title'&&!c.rolled_back_at&&!c.rollback_task_id?`<button class="btn tiny" data-act="audit-rollback" data-id="${esc(c.id)}">Preparar reversão</button>`:'—'}</td></tr>`),'Nenhuma alteração verificada nesta loja.'):esc(changes.error)):'')
  + card('Agendamento de análises e relatórios', `
    <div class="form-grid">
      <label>Tipo de rotina<select id="sc-kind"><option value="analysis">Análise da loja</option><option value="report">Relatório automático</option></select></label>
      <label>Cadência<select id="sc-cadence"><option value="1h">A cada hora</option><option value="6h">A cada 6 horas</option><option value="daily">Diária</option><option value="weekly">Semanal</option><option value="custom">Intervalo personalizado</option></select></label>
      <label id="sc-interval-wrap" hidden>Intervalo personalizado (minutos)<input id="sc-interval" type="number" min="15" max="43200" step="1" value="60"></label>
      <label id="sc-mode-wrap">Profundidade da análise<select id="sc-mode"><option value="RAPIDA">Rápida</option><option value="PADRAO" selected>Padrão</option><option value="FORENSE">Forense</option><option value="360">360° da conta</option></select></label>
      <label id="sc-days-wrap">Janela da análise (dias)<input id="sc-days" type="number" min="1" max="365" value="30"></label>
      <label id="sc-report-wrap" hidden>Tipo de relatório<select id="sc-report-type"><option value="EXECUTIVO">Executivo</option><option value="KPIS">KPIs</option><option value="ANUNCIO">Anúncios</option><option value="CONCORRENCIA">Concorrência</option><option value="FINANCEIRO">Financeiro</option><option value="EXPERIMENTOS">Experimentos</option><option value="AUDITORIA">Auditoria global</option></select></label>
      <div class="wide muted small">As rotinas só leem dados locais. Análises e relatórios agendados não publicam anúncios nem alteram campanhas. Intervalos personalizados aceitam 15 a 43.200 minutos.</div>
    </div>
    <div class="actions"><button class="btn primary" data-act="schedule-create">Criar agendamento</button></div>
    <h3>Análises</h3>
    ${table(['Modo','Cadência','Próxima execução','Último estado','Falhas','Ação'], (analysisSchedules || []).map((a) => `<tr><td>${esc(a.mode)}</td><td>${a.interval_minutes ? `${num(a.interval_minutes)} min` : esc(a.cadence)}</td><td>${dt(a.next_run_at)}</td><td>${badge(a.last_status || 'AGUARDANDO', a.last_status === 'COMPLETED' ? 'ok' : a.last_status === 'FAILED' ? 'bad' : 'neutral')}${a.last_error ? `<div class="muted small">${esc(a.last_error)}</div>` : ''}</td><td>${num(a.consecutive_failures || 0)}/3</td><td><div class="actions"><button class="btn tiny" data-act="schedule-toggle" data-kind="analysis" data-id="${esc(a.id)}" data-enabled="${a.enabled ? '1':'0'}">${a.enabled ? 'Pausar' : 'Ativar'}</button><button class="btn tiny ghost" data-act="schedule-runs" data-kind="analysis" data-id="${esc(a.id)}">Histórico</button></div></td></tr>`), 'Nenhum agendamento de análise para esta conta.')}
    <div id="analysis-schedule-runs" class="out"></div>
    <h3>Relatórios</h3>
    ${table(['Tipo','Cadência','Próxima execução','Último estado','Falhas','Ação'], (reportSchedules || []).map((r) => `<tr><td>${esc(r.report_type)}</td><td>${r.interval_minutes ? `${num(r.interval_minutes)} min` : esc(r.cadence)}</td><td>${dt(r.next_run_at)}</td><td>${badge(r.last_status || 'AGUARDANDO', r.last_status === 'COMPLETED' ? 'ok' : r.last_status === 'FAILED' ? 'bad' : 'neutral')}${r.last_error ? `<div class="muted small">${esc(r.last_error)}</div>` : ''}</td><td>${num(r.consecutive_failures || 0)}/3</td><td><div class="actions"><button class="btn tiny" data-act="schedule-toggle" data-kind="report" data-id="${esc(r.id)}" data-enabled="${r.enabled ? '1':'0'}">${r.enabled ? 'Pausar' : 'Ativar'}</button><button class="btn tiny ghost" data-act="schedule-runs" data-kind="report" data-id="${esc(r.id)}">Histórico</button></div></td></tr>`), 'Nenhum agendamento de relatório para esta conta.')}
    <div id="report-schedule-runs" class="out"></div>
    <p class="muted small">Retentativas automáticas após falha: 5, 15 e 60 minutos. Depois da terceira falha, o próximo ciclo segue a cadência configurada. Horários perdidos são pulados sem executar uma fila acumulada em sequência.</p>
  `)
  + card('Relatório e exportação', `
    <div class="form-row">
      <label>Tipo <select id="rp-type"><option value="EXECUTIVO">Resumo executivo</option>
        <option value="KPIS">Histórico de KPIs</option><option value="ANUNCIO">Por anúncio</option><option value="CONCORRENCIA">Inteligência competitiva</option>
        <option value="FINANCEIRO">Financeiro/margem</option><option value="EXPERIMENTOS">Testes A/B</option>
        <option value="AUDITORIA">Auditoria</option></select></label>
      <label>Formato <select id="rp-fmt"><option value="csv">CSV</option><option value="xlsx">Excel XLSX</option><option value="json">JSON</option><option value="pdf">PDF (arquivo local)</option></select></label>
      <label>Escopo <select id="rp-scope"><option value="account">Loja selecionada</option><option value="all">Todas as lojas</option></select></label><label>Marketplace<select id="rp-market"><option value="">Todos</option><option value="mercado_livre">Mercado Livre</option><option value="shopee">Shopee</option><option value="amazon">Amazon</option></select></label><label>Últimos dias (vazio = histórico; executivo 30)<input id="rp-days" type="number" min="1" max="365"></label><label>ID interno do anúncio (opcional)<input id="rp-listing"></label><label>ID interno do SKU (opcional)<input id="rp-sku"></label><label>ID da execução de busca pública (opcional, concorrência)<input id="rp-public-run" maxlength="36"></label><label>Registros por parte<input id="rp-limit" type="number" min="1" max="1000" value="100"></label>
      <button class="btn primary" data-act="report">Gerar</button>
    </div><p class="muted small">Auditoria é global e exclusiva de administrador. Filtros de anúncio/SKU aplicam-se a executivo, KPIs e anúncios; período se refere à captura/registro, não garante cobertura comercial.</p>
    <div id="report-out" class="out"></div>`)
  + card('Diagnóstico de adapters', `
    <div class="form-row"><label>Marketplace <select id="diag-market"><option value="mercado_livre">Mercado Livre</option><option value="shopee">Shopee</option><option value="amazon">Amazon</option></select></label><button class="btn" data-act="adapter-diag">Rodar diagnóstico</button></div>
    <div id="adapter-out" class="out"></div>`);
}

/**
 * Pré-Start & Diagnóstico dentro do painel.
 *
 * Mesmo conteúdo da tela inicial, em forma de resumo com atalho: a tela completa
 * é /prestart, que também roda sozinha (sem o painel) na primeira abertura.
 */
async function viewPrestart() {
  let report;
  try {
    report = await prestartRoute('/api/prestart');
  } catch (err) {
    return `<div class="note bad">Não foi possível verificar o ambiente: ${esc(err.message)}</div>`;
  }
  const connection=await prestartRoute('/api/prestart/extension').catch(()=>null);
  const diag=connection?.diagnosis,stability=diag?.stability;
  const diagnosticCard=card('Central de diagnóstico da extensão',
    '<p>Heartbeat autenticado: '+esc(connection?.connected?'conectado':'sem sinal recente')+'</p>'+
    '<p>Serviço: '+esc(connection?.serviceVersion||'—')+' · Extensão: '+esc(connection?.version||'—')+' · Porta: '+esc(connection?.port||'—')+'</p>'+
    '<p>Último sinal: '+esc(connection?.lastSeenAt?dt(connection.lastSeenAt):'—')+' · Host nativo: '+esc(diag?.nativeHost?.ok?'respondeu':'não confirmado')+'</p>'+
    (connection?.version&&connection?.serviceVersion!==connection.version?'<div class="note warn">Versões diferentes. Atualize aplicativo e extensão juntos.</div>':'')+
    '<p>Fila pendente: '+esc(stability?.queueDepth??'—')+'</p>'+
    table(['Evento','Ocorrências (até 300 eventos, 7 dias)'],Object.entries(stability?.counts||{}).map(([k,v])=>'<tr><td>'+esc(k)+'</td><td>'+num(v)+'</td></tr>'),'Sem telemetria recente.')+
    '<p class="muted">Abra o painel do vendedor, não a área pública de compras. Capturas com identidade ausente ou desafio de segurança não são retomadas automaticamente.</p>');
  const dot = { OK: 'ok', ATENCAO: 'warn', PENDENTE: 'warn', OPCIONAL: 'muted' };
  const rows = report.checks
    .map(
      (c) => `<tr>
        <td><span class="ps-dot ${dot[c.status] ?? 'muted'}"></span> ${esc(c.label)}</td>
        <td>${esc(c.detail)}</td>
        <td>${c.action ? `<span class="muted">${esc(c.action)}</span>` : ''}</td>
      </tr>`,
    )
    .join('');
  return diagnosticCard + card('Ambiente', `
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>Item</th><th>Situação</th><th>O que fazer</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="actions" style="margin-top:14px">
        <a class="btn primary" href="/prestart">Abrir tela completa de Pré-Start</a>
        <button class="btn" data-act="prestart-refresh">Verificar de novo</button>
      </div>
    `)
    + card('Extensão', `
      <div class="kv"><span>Caminho</span><code>${esc(report.extensionPath || 'não encontrado')}</code></div>
      <div class="kv"><span>ID esperado</span><code>${esc(report.extensionId || '—')}</code></div>
      <p class="muted">Carregue a pasta no navegador uma vez; a partir daí a tela mostra "Extensão conectada".</p>
    `);
}

const SYNC_SCOPES = {
  ACCOUNT: 'Loja selecionada',
  ALL_ACTIVE_ACCOUNTS: 'Todas as lojas ativas',
  ALL_ENABLED_MARKETPLACES: 'Marketplaces habilitados',
};
const syncStatus = {
  QUEUED: 'Na fila', WAITING_BROWSER: 'Aguardando navegador', RUNNING: 'Em andamento',
  COMPLETED: 'Concluído', PARTIAL: 'Parcial', FAILED: 'Falhou', SKIPPED: 'Ignorado',
  CANCELLED: 'Cancelado',
};
const syncLabel = (status) => syncStatus[status] ?? status ?? '—';
const OPERATION_MODES = {
  MANUAL_GUIDED: 'Manual guiado',
  AUTO_ASSISTED: 'Automático com revisão',
  AUTO_PILOT: 'Automático contínuo',
};
let selectedSyncBatch = '';
let loadingSyncProgress = false;

async function viewBrowserSync() {
  const [connection, schedules, batches, operation] = await Promise.all([
    prestartRoute('/api/prestart/extension').catch((error) => ({ error: error.message })),
    api('sync.schedule.list', {}),
    api('sync.list', { limit: 30 }),
    api('operation.mode.get', {}),
  ]);
  const memory=state.accountId?await api('navigation.summary',{accountId:state.accountId}).catch(error=>({error:error.message})):null;
  const navigationCard=card('Inteligência de navegação',!memory?'<p class="muted">Selecione uma loja para consultar sua memória.</p>':memory.error?'<p>'+esc(memory.error)+'</p>':
    '<p><strong>'+memory.routes.length+'</strong> rotas aprendidas · <strong>'+memory.transitions.length+'</strong> transições observadas · <strong>'+memory.actions.length+'</strong> tipos de ações internas.</p>'
    +'<p class="muted small">Use Capturar e aprender no painel lateral para registrar a rota de uma coleta bem-sucedida. Nas próximas varreduras, a extensão prioriza essas rotas quando os links estiverem visíveis.</p>'
    +table(['Área','Rota','Demonstrações','Última observação'],memory.routes.map(r=>'<tr><td>'+esc(r.page_kind)+'</td><td>'+esc(r.origin+r.route)+'</td><td>'+esc(r.observations)+'</td><td>'+dt(r.last_seen_at)+'</td></tr>'),'Nenhuma rota demonstrada.')
    +table(['Origem','Destino','Observações'],memory.transitions.map(r=>'<tr><td>'+esc(r.from_route)+'</td><td>'+esc(r.to_route)+'</td><td>'+esc(r.observations)+'</td></tr>'),'Nenhuma transição observada.')
    +table(['Rota','Ação observada','Observações'],memory.actions.map(r=>'<tr><td>'+esc(r.route)+'</td><td>'+esc(r.action_kind)+'</td><td>'+esc(r.observations)+'</td></tr>'),'Nenhuma ação interna observada.'));
  const transport = connection.diagnosis;
  return card('Central de varredura autônoma', `<p>Inicie a leitura das lojas cadastradas por aqui. A extensão reutiliza a sessão autenticada, abre o portal quando necessário e grava as páginas reconhecidas no banco. Não troca de conta nem realiza alterações comerciais.</p><div class="actions"><button class="btn primary" data-act="browser-sync-all-now">Varrer todas as lojas ativas</button><button class="btn" data-act="browser-sync-account-now" ${state.accountId?'':'disabled'}>Varrer loja selecionada</button><button class="btn ghost" data-act="browser-sync-refresh">Atualizar progresso</button></div>`) + navigationCard + card('Conexão com a extensão', `
    <p>${connection.error ? esc(connection.error) : connection.connected ? 'A extensão respondeu ao serviço local.' : 'Aguardando sinal da extensão.'}</p>
    <dl>
      <dt>Último sinal</dt><dd>${dt(connection.lastSeenAt)}</dd>
      <dt>Versão</dt><dd>${esc(connection.version || '—')}</dd>
      <dt>Marketplace identificado</dt><dd>${esc(connection.marketplace || '—')}</dd>
      <dt>HTTP local</dt><dd>${transport?.http?.ok ? 'Disponível' : 'Aguardando diagnóstico'}</dd>
      <dt>Host nativo</dt><dd>${transport?.nativeHost ? (transport.nativeHost.ok ? 'Disponível' : 'Falhou no diagnóstico') : 'Teste no painel lateral da extensão'}</dd>
    </dl>
    <div class="actions"><button class="btn" data-act="browser-sync-refresh">Atualizar</button>
    <a class="btn ghost" href="/prestart">Configurar e diagnosticar</a></div>
  `)
  + card('Perfil global de operação', `
    <div class="form-row"><label>Modo <select id="browser-operation-mode">${Object.entries(OPERATION_MODES).map(([value,label]) =>
      `<option value="${value}" ${value === operation.mode ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
    <button class="btn" data-act="browser-operation-save">Salvar perfil</button></div>
    <p class="muted small">O perfil define a política de análise. Configure a frequência nas rotinas de coleta, análise e relatório.</p>
  `)
  + card('Solicitar coleta no navegador', `
    <p class="muted small">A extensão recebe a solicitação mesmo com o painel lateral fechado, enquanto o navegador estiver em execução. Se necessário, abre o portal conhecido; o login e a identidade da loja precisam estar válidos.</p>
    <div class="form-grid">
      <label>Escopo<select id="browser-sync-scope">${Object.entries(SYNC_SCOPES).map(([value, label]) => `<option value="${value}" ${value === 'ACCOUNT' && !state.accountId ? 'disabled' : ''}>${esc(label)}</option>`).join('')}</select></label>
      <label>Recorrência<select id="browser-sync-cadence"><option value="1h">A cada hora</option><option value="6h">A cada 6 horas</option><option value="daily">Diária</option><option value="weekly">Semanal</option><option value="custom">Personalizada</option></select></label>
      <label id="browser-sync-interval-wrap" hidden>Intervalo em minutos<input id="browser-sync-interval" type="number" min="15" max="43200" step="1" value="60"></label>
    </div>
    <div class="actions"><button class="btn primary" data-act="browser-sync-request">Iniciar varredura</button><button class="btn" data-act="browser-sync-schedule">Agendar coleta</button></div>
    <p class="muted small">Coleta avançada: selecione uma loja, abra sua lista de anúncios e mantenha a página inicial e os filtros para retomar. Processa até cinco novas páginas por execução, até 50 por lote lógico.</p>
    <button class="btn" data-act="browser-sync-advanced" ${state.accountId?'':'disabled'}>Solicitar coleta avançada de anúncios</button>
  `)
  + card('Agendamentos de coleta', table(['Escopo','Próxima execução','Último estado','Ações'], schedules.map((schedule) => `<tr>
    <td>${esc(SYNC_SCOPES[schedule.scope])}${schedule.account_id ? `<div class="small muted">${esc(schedule.account_id)}</div>` : ''}</td>
    <td>${dt(schedule.next_run_at)}</td><td>${schedule.enabled ? esc(syncLabel(schedule.last_status)) : 'Pausado'}</td>
    <td><div class="actions"><button class="btn tiny" data-act="browser-sync-toggle" data-id="${esc(schedule.id)}" data-enabled="${schedule.enabled}">${schedule.enabled ? 'Pausar' : 'Reativar'}</button>
    <button class="btn tiny ghost" data-act="browser-sync-runs" data-id="${esc(schedule.id)}">Histórico</button></div></td></tr>`), 'Nenhuma coleta agendada.'))
  + '<div id="browser-sync-runs" class="out"></div>'
  + card('Lotes recentes', table(['Solicitação','Origem','Escopo','Modo','Estado','Ações'], batches.map((batch) => `<tr>
    <td>${dt(batch.requested_at)}</td><td>${batch.browser_request ? 'Dashboard' : 'Extensão ou agenda'}</td>
    <td>${esc(SYNC_SCOPES[batch.scope])}</td><td>${batch.collection_mode==='ADVANCED_LISTINGS'?'Anúncios avançada':'Áreas autorizadas'}</td><td>${esc(syncLabel(batch.status))}</td>
    <td><div class="actions"><button class="btn tiny" data-act="browser-sync-batch" data-id="${esc(batch.id)}">Ver progresso</button>
    ${['PARTIAL','FAILED'].includes(batch.status) ? `<button class="btn tiny ghost" data-act="browser-sync-retry" data-id="${esc(batch.id)}">Retomar pendências</button>` : ''}</div></td></tr>`), 'Nenhum lote de coleta.'))
  + '<div id="browser-sync-detail" class="out" aria-live="polite"></div>';
}

function browserSyncScope() {
  const scope = $('#browser-sync-scope').value;
  if (scope === 'ACCOUNT' && !state.accountId) throw new Error('Selecione uma loja.');
  return scope === 'ACCOUNT' ? { scope, accountId: state.accountId } : { scope };
}

let syncPageOffset=0;
let syncPageBatch='';
async function showBrowserSyncBatch() {
  const target = $('#browser-sync-detail');
  const batchId = selectedSyncBatch;
  if (!target || !batchId) return;
  if(syncPageBatch!==batchId){syncPageBatch=batchId;syncPageOffset=0;}
  const offset=syncPageOffset;
  const data = await api('sync.list', { batchId,compact:true,pageLimit:100,pageOffset:offset });
  if (!target.isConnected || selectedSyncBatch !== batchId || syncPageOffset!==offset) return;
  const rows = data.accounts.map((row) => `<tr><td>${esc(row.account_id)}</td><td>${esc(row.marketplace)}</td>
    <td>${esc(syncLabel(row.status))}</td><td>${num(row.pages_succeeded)}/${num(row.pages_scanned)}</td><td>${esc(row.error ?? '')}<div class="muted small">${num(row.pendingPages??0)} páginas na fila${row.unsupportedLinks?' · cobertura exige revisão manual':''}${row.stoppedReason?` · ${esc(row.stoppedReason)}`:''}</div></td></tr>`);
  const pages = data.pageRuns.map((row) => `<tr><td>${esc(row.account_id)}</td><td>${num(row.page_no)}${row.spa_page?` · SPA ${num(row.spa_page)}`:''}</td>
    <td>${esc(row.page_kind)}<div class="small muted" style="overflow-wrap:anywhere">${esc(row.page_url??'')}</div></td><td>${esc(syncLabel(row.status))}</td><td>${esc(row.error ?? '')}</td></tr>`);
  const content = card(`Progresso do lote · ${esc(syncLabel(data.batch?.status))}`,
    table(['Conta','Marketplace','Estado','Páginas concluídas','Observação'], rows) +
    table(['Conta','Página','Área','Estado','Observação'], pages, 'Nenhuma página registrada.')+`<div class="actions"><button class="btn" data-act="browser-sync-prev-page" ${offset===0?'disabled':''}>Anteriores</button><span>${data.totalPageRuns?offset+1:0}–${Math.min(offset+100,data.totalPageRuns??0)} de ${num(data.totalPageRuns??0)}</span><button class="btn" data-act="browser-sync-next-page" ${offset+100>=(data.totalPageRuns??0)?'disabled':''}>Próximas</button></div>`);
  const signature = JSON.stringify([batchId, data.batch?.status, offset, data.totalPageRuns, rows, pages]);
  target.querySelector('[data-sync-error]')?.remove();
  if (target.dataset.signature === signature) return;
  target.dataset.signature = signature;
  target.dataset.active = String(['QUEUED','RUNNING'].includes(data.batch?.status));
  target.innerHTML = content;
  initializeTables(target);
}

// ------------------------------------------------------------------ roteador de views
function observedAdsMetrics(metrics){
  const known=k=>typeof metrics?.[k]==='number'&&Number.isFinite(metrics[k])&&metrics[k]>=0?metrics[k]:null;
  const spend=known('adSpend'),revenue=known('adAttributedRevenue'),clicks=known('adClicks'),impressions=known('paidImpressions'),orders=known('adAttributedOrders');
  return {spend,revenue,clicks,impressions,orders,roas:spend!==null&&spend>0&&revenue!==null?revenue/spend:null,acos:revenue!==null&&revenue>0&&spend!==null?spend/revenue*100:null,ctr:impressions!==null&&impressions>0&&clicks!==null?clicks/impressions*100:null,cpc:clicks!==null&&clicks>0&&spend!==null?spend/clicks:null,signal:spend!==null&&spend>0&&revenue===0?'INVESTIMENTO_SEM_RECEITA_ATRIBUIDA':spend!==null&&revenue!==null&&spend>revenue?'INVESTIMENTO_SUPERIOR_RECEITA_ATRIBUIDA':null};
}
function operationDates(){
  const to=new Date(Date.now()-86400000).toISOString().slice(0,10),from=new Date(Date.now()-30*86400000).toISOString().slice(0,10);
  return {from,to};
}
const opFilters={ads:{...operationDates(),kind:'',externalId:''},profit:operationDates(),inventory:{days:30}};
function operationDateInputs(prefix,filter){
  return '<label>Início (UTC)<input type="date" id="'+prefix+'-from" value="'+esc(filter.from)+'"></label><label>Fim (UTC)<input type="date" id="'+prefix+'-to" value="'+esc(filter.to)+'"></label>';
}
function operationInterval(prefix){
  const from=$('#'+prefix+'-from').value,to=$('#'+prefix+'-to').value;
  if(!from||!to||from>to)throw Error('Informe datas válidas.');
  return {from,to};
}
const operationRange=f=>({from:f.from+'T00:00:00.000Z',to:f.to+'T23:59:59.999Z'});
async function viewAds(){
  const accountId=state.accountId;
  if(!accountId)return card('Publicidade e campanhas','<p class="muted">Selecione uma loja para consultar dados de Ads.</p>');
  const f={...opFilters.ads};
  const [result,proposals,budgetRuns]=await Promise.all([
    api('ads.dashboard',{accountId,...operationRange(f),kind:f.kind||undefined,externalId:f.externalId||undefined}),
    api('campaign.change.list',{accountId,limit:100}),api('campaign.budget.list',{accountId})
  ]);
  const money=n=>n===null?'—':brl(Math.round(n*100));
  const display=(rows)=>table(['Identificador','Campanha pai','Investimento','Receita atribuída','Cliques','Impressões','Pedidos atribuídos','ROAS','ACoS','CTR','CPC','Lucro atribuído informado','Sinal','Período e origem','Captura'],rows.map(r=>{
    const m=observedAdsMetrics(r.metrics);
    return '<tr><td>'+esc(r.label||r.external_id)+'<div class="muted small">'+esc(r.external_id)+'</div><div class="muted small">Snapshot: '+esc(r.id)+'</div></td><td>'+esc(r.parent_external_id||'—')+'</td><td>'+money(m.spend)+'</td><td>'+money(m.revenue)+'</td><td>'+num(m.clicks)+'</td><td>'+num(m.impressions)+'</td><td>'+num(m.orders)+'</td><td>'+num(m.roas,2)+'</td><td>'+pct(m.acos)+'</td><td>'+pct(m.ctr)+'</td><td>'+money(m.cpc)+'</td><td>'+brl(r.profitCents)+(r.profitSource?'<div class="muted small">'+esc(r.profitSource)+'</div>':'')+'</td><td>'+esc(r.verified?(r.signal||m.signal||'—'):'Janela não comprovada')+'</td><td>'+esc(r.context?.filtersAndPeriod||'Não comprovado')+' · '+esc(r.source_class)+'</td><td>'+dt(r.captured_at)+'</td></tr>';
  }),'Nenhuma observação disponível. Capture a área de publicidade na extensão.');
  return card('Publicidade — observações por loja','<div class="form-grid">'+operationDateInputs('ads',f)+'<label>Tipo<select id="ads-kind">'+[['','Todos'],['AD_CAMPAIGN','Campanha'],['AD','Anúncio']].map(([v,l])=>'<option value="'+v+'" '+(f.kind===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label><label>Identificador externo<input id="ads-external" maxlength="200" value="'+esc(f.externalId)+'"></label></div><button class="btn" data-act="ads-filter">Aplicar filtros</button><p>TACoS da loja: '+pct(result.tacosPct)+'</p><p class="muted small">Última observação por entidade, até 500 snapshots de origem; não soma campanhas e anúncios. '+(result.truncated?'Limite de consulta atingido. ':'')+'TACoS exige janelas e escopos compatíveis; cobertura integral não comprovada.</p><button class="btn" data-act="nav" data-view="browserSync">Abrir coletas</button>')
    +card('Campanhas',display(result.items.filter(r=>r.kind==='AD_CAMPAIGN')))+card('Anúncios patrocinados',display(result.items.filter(r=>r.kind==='AD')))
    +card('Conciliação de campanha','<p class="muted small">Valores atribuídos ao mesmo escopo e período do snapshot. Informe receita líquida e custos que ainda não foram deduzidos, sem duplicar descontos. O investimento vem da observação; não estime o lucro nem o impacto incremental.</p><div class="form-grid"><label>Snapshot da campanha<select id="ads-reconcile-snapshot"><option value="">Selecione</option>'+result.items.filter(r=>r.kind==='AD_CAMPAIGN'&&r.verified).map(r=>'<option value="'+esc(r.id)+'">'+esc(r.label||r.external_id)+' · '+dt(r.captured_at)+'</option>').join('')+'</select></label><label>Receita líquida atribuída (R$)<input id="ads-net" inputmode="decimal"></label>'+REALIZED_FIELDS.filter(([key])=>!['netRevenueCents','adSpendCents'].includes(key)).map(([key,label])=>'<label>'+esc(label)+' (R$)<input id="ads-cost-'+esc(key)+'" inputmode="decimal"></label>').join('')+'<label>Referência da conciliação<input id="ads-source" maxlength="1000"></label></div><button class="btn" data-act="ads-reconcile">Registrar conciliação</button>')
    +card('Anúncios para revisar investimento',table(['Anúncio','Estoque','Investimento','Receita atribuída','Pedidos atribuídos','Lucro registrado','Período'],result.listingCandidates.map(r=>'<tr><td>'+esc(r.label)+'</td><td>'+num(r.stock)+'</td><td>'+money(r.spend)+'</td><td>'+money(r.revenue)+'</td><td>'+num(r.orders)+'</td><td>'+brl(r.profitCents)+'</td><td>'+esc(r.window.from)+' a '+esc(r.window.to)+'</td></tr>'),'Nenhum anúncio com evidências simultâneas suficientes.')+'<p class="muted small">Revisar investimento não é ordem de aumentar verba. Margem incremental não comprovada.</p>')
    +card('Propor alteração de campanha','<p class="muted small">Rascunho local. Para orçamento diário assistido, informe apenas dailyBudgetCents (centavos) em ambos os objetos. Para pausar ou reativar, use status ACTIVE ou PAUSED em cada objeto e mantenha dailyBudgetCents igual. Para ROAS objetivo, use roasTargetHundredths (100 a 3500, por exemplo 500 = 5x) nos dois objetos e mantenha dailyBudgetCents igual. Aprovação não executa; abra a extensão na campanha e configure limites na tela Anúncios &amp; Variações.</p><div class="form-grid"><label>Marketplace<select id="campaign-market"><option value="mercado_livre">Mercado Livre</option><option value="shopee">Shopee</option><option value="amazon">Amazon</option></select></label><label>Campanha (ID externo)<input id="campaign-ref" maxlength="200"></label><label>Estado observado (JSON)<textarea id="campaign-baseline" rows="3"></textarea></label><label>Alterações propostas (JSON)<textarea id="campaign-changes" rows="3"></textarea></label><label>Motivo<input id="campaign-reason" maxlength="2000"></label></div><button class="btn" data-act="campaign-prepare">Salvar proposta</button>')
    +card('Propostas de campanhas',table(['Campanha','Alteração proposta','Status','Revisão'],proposals.map(p=>'<tr><td>'+esc(p.campaign_ref)+'<div class="muted small">Proposta: '+esc(p.id)+'</div></td><td>'+esc(JSON.stringify(p.changes))+'</td><td>'+esc(p.status)+'</td><td>'+(p.status==='DRAFT'?'<button class="btn tiny" data-act="campaign-review" data-id="'+esc(p.id)+'" data-decision="APPROVED">Aprovar</button> <button class="btn tiny" data-act="campaign-review" data-id="'+esc(p.id)+'" data-decision="REJECTED">Rejeitar</button>':p.status==='APPROVED'&&!budgetRuns.some(r=>r.proposal_id===p.id)?operationReceiptAction('CAMPAIGN',p.id):'—')+'</td></tr>'),'Nenhuma proposta.'))
    +card('Execuções assistidas de campanha',table(['Proposta','Campanha','Antes','Aprovado','Estado','Data'],budgetRuns.map(r=>'<tr><td>'+esc(r.proposal_id)+'</td><td>'+esc(r.campaign_ref)+'</td><td>'+(r.before_campaign_status?esc(r.before_campaign_status)+' · ':r.before_roas_target!=null?num(r.before_roas_target/100,2)+'x · ':'')+brl(r.before_cents)+'</td><td>'+(r.target_campaign_status?esc(r.target_campaign_status)+' · ':r.target_roas_target!=null?num(r.target_roas_target/100,2)+'x · ':'')+brl(r.target_cents)+'</td><td>'+esc(r.status)+'</td><td>'+dt(r.updated_at)+(r.status==='UI_READBACK_MATCHED'?'<div>'+operationMeasureAction('CAMPAIGN',r.proposal_id)+'</div>':'')+'</td></tr>'),'Nenhuma tentativa.')+'<p class="muted small">UI_READBACK_MATCHED indica valor observado após recarga, não causalidade. Confira no painel lateral; não repita tentativa incerta.</p><div id="operation-measure-out" class="out" aria-live="polite"></div>');
}
async function viewProfitability(){
  if(!state.accountId)return card('Rentabilidade','<p class="muted">Selecione uma loja.</p>');
  const f={...opFilters.profit},range=operationRange(f);
  const result=await api('finance.profitability',{accountId:state.accountId,periodStart:range.from,periodEnd:range.to});
  return card('Rentabilidade realizada','<div class="form-grid">'+operationDateInputs('profit',f)+'</div><button class="btn" data-act="profit-filter">Aplicar intervalo exato</button><p class="muted small">'+esc(result.method)+'</p><button class="btn" data-act="nav" data-view="finance">Registrar conciliação</button>')
    +card('Anúncios e margem negativa',table(['Anúncio','SKU','Receita líquida','Lucro registrado','Margem','Situação'],result.listings.map(r=>'<tr><td>'+esc(r.title||r.external_id)+'</td><td>'+esc(r.sku_id||'—')+'</td><td>'+brl(r.netRevenueCents)+'</td><td>'+brl(r.profitCents)+'</td><td>'+pct(r.marginPct)+'</td><td>'+esc(r.negative?'MARGEM NEGATIVA / PREJUÍZO':r.status)+'</td></tr>'),'Nenhum anúncio.'))
    +card('Comparação entre produtos',table(['Produto','Anúncios conhecidos','Receita líquida','Lucro','Margem'],result.products.map(r=>'<tr><td>'+esc(r.label)+'</td><td>'+num(r.knownListings)+' / '+num(r.listingCount)+'</td><td>'+brl(r.netRevenueCents)+'</td><td>'+brl(r.profitCents)+'</td><td>'+pct(r.marginPct)+'</td></tr>'),'Nenhum produto vinculado.'));
}
async function viewInventory(){
  if(!state.accountId)return card('Estoque','<p class="muted">Selecione uma loja.</p>');
  const days=opFilters.inventory.days;
  const result=await api('inventory.dashboard',{accountId:state.accountId,days});
  return card('Estoque e operação','<label>Recência da captura<select id="inventory-days">'+[1,7,30,90,365].map(d=>'<option value="'+d+'" '+(days===d?'selected':'')+'>'+d+' dias</option>').join('')+'</select></label><button class="btn" data-act="inventory-filter">Aplicar</button><p class="muted small">'+esc(result.method)+(result.truncated?' Histórico limitado aos registros mais recentes.':'')+'</p>')
    +card('Estoque por anúncio e SKU',table(['Anúncio','SKU','Estoque','Unidades observadas','Cobertura (dias)','Investimento Ads','Perguntas pendentes','Sinais','Captura'],result.items.map(r=>'<tr><td>'+esc(r.title||r.external_id)+'</td><td>'+esc(r.sku_id||'—')+'</td><td>'+num(r.stock)+'</td><td>'+num(r.units)+'</td><td>'+num(r.coverageDays,1)+'</td><td>'+brl(r.adSpend===null?null:Math.round(r.adSpend*100))+'</td><td>'+num(r.questionsPending)+'</td><td>'+esc(r.signals.join(', ')||'—')+'</td><td>'+dt(r.capturedAt)+'</td></tr>'),'Nenhum anúncio.'))
    +card('Histórico de estoque',table(['Anúncio','SKU','Estoque','Origem','Data'],result.history.map(r=>'<tr><td>'+esc(r.external_id)+'</td><td>'+esc(r.sku_id||'—')+'</td><td>'+num(r.stock)+'</td><td>'+esc(r.source_class)+'</td><td>'+dt(r.captured_at)+'</td></tr>'),'Nenhum snapshot.'))
    +card('Armazéns e estoque observado',table(['Identificador','Entidade pai','Estoque','Data'],result.warehouses.map(r=>'<tr><td>'+esc(r.external_id)+'</td><td>'+esc(r.parent_external_id||'—')+'</td><td>'+num(r.metrics.stockAvailable)+'</td><td>'+dt(r.captured_at)+'</td></tr>'),'Nenhum armazém observado.'))
    +card('Questões e problemas operacionais',table(['Área','Indicadores observados','Período/filtros','Data'],result.areas.map(r=>'<tr><td>'+esc(r.page_kind)+'</td><td>'+esc(JSON.stringify(r.metrics))+'</td><td>'+esc(r.evidence.filtersAndPeriod||'Não comprovado')+'</td><td>'+dt(r.captured_at)+'</td></tr>'),'Nenhuma observação da área operacional.'));
}
function operationMeasureAction(kind,id){
  return '<button class="btn tiny" data-act="operation-measure" data-kind="'+esc(kind)+'" data-id="'+esc(id)+'">Medir antes/depois</button>';
}
function operationReceiptAction(kind,id){
  return '<button class="btn tiny" data-act="operation-receipt" data-kind="'+esc(kind)+'" data-id="'+esc(id)+'">Registrar execução manual</button>';
}
async function viewProductOperations(){
  const accountId=state.accountId;
  if(!accountId)return card('Anúncios e variações','<p class="muted">Selecione uma loja.</p>');
  const [proposals,variants,media,receipts,attempts,limitsResult,apiAttempts]=await Promise.all([api('listing.change.list',{accountId}),api('offer.variation.list',{accountId}),api('media.list',{accountId}),api('operation.receipt.list',{accountId}),api('listing.browser.list',{accountId}),api('operation.limits.get',{accountId}),api('variation.api.list',{accountId})]);
  const limits=limitsResult.limits||{};
  const limitFields=[['maxCampaignDailyBudgetCents','Teto diário por campanha (centavos)'],['minVariationPriceCents','Preço mínimo da variação (centavos)'],['maxVariationPriceCents','Preço máximo da variação (centavos)'],['maxVariationStock','Estoque máximo da variação'],['maxVariationPriceChangePct','Variação máxima do preço (%)']];
  const apiReady=variants.filter(p=>p.status==='APPROVED'&&p.options?.length===1&&(typeof p.options[0]?.removeVariationId==='string'||typeof p.options[0]?.editVariationId==='string'||typeof p.options[0]?.userProductId==='string'||(Array.isArray(p.options[0]?.attributeCombinations)&&
    Array.isArray(p.options[0]?.pictureIds)))&&!apiAttempts.some(a=>a.proposal_id===p.id)&&
    !attempts.some(a=>a.proposal_kind==='VARIATION'&&a.proposal_id===p.id)&&!receipts.some(a=>a.proposal_kind==='VARIATION'&&a.proposal_id===p.id));
  const reviewed=(kind,row)=>row.status==='DRAFT'?'<button class="btn tiny" data-act="product-review" data-kind="'+kind+'" data-id="'+esc(row.id)+'" data-decision="APPROVED">Aprovar</button> <button class="btn tiny" data-act="product-review" data-kind="'+kind+'" data-id="'+esc(row.id)+'" data-decision="REJECTED">Rejeitar</button>':row.status==='APPROVED'&&!receipts.some(r=>r.proposal_kind===kind&&r.proposal_id===row.id)&&!attempts.some(r=>r.proposal_kind===kind&&r.proposal_id===row.id)&&(kind!=='VARIATION'||!apiAttempts.some(r=>r.proposal_id===row.id))?operationReceiptAction(kind,row.id):'—';
  return card('Limites de execução assistida por loja','<p class="muted small">Confirme os limites antes de executar orçamento ou variações. O teto é por campanha, não orçamento total da conta. Nenhuma ação automática em segundo plano.</p><div class="form-grid">'+limitFields.map(([k,label])=>'<label>'+esc(label)+'<input id="assisted-'+k+'" type="number" min="0" step="'+(k.endsWith('Pct')?'0.1':'1')+'" value="'+esc(limits[k]??'')+'"></label>').join('')+'</div><button class="btn" data-act="assisted-limits-save">Confirmar limites</button>')
    +card('Preparar capa ou duplicação','<p class="muted small">Propostas locais. Duplicação assistida somente na extensão do Mercado Livre quando o controle explícito estiver visível e autorizado. Troca de capa permanece manual. Confira se a plataforma permite duplicar.</p><div class="form-grid"><label>ID interno do anúncio<input id="product-listing"></label><label>Operação<select id="product-kind"><option value="COVER">Troca de capa</option><option value="DUPLICATE">Duplicação</option></select></label><label>Imagem da loja<select id="product-media"><option value="">Nenhuma</option>'+media.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.filename)+'</option>').join('')+'</select></label><label>Motivo<input id="product-reason" maxlength="2000"></label></div><button class="btn" data-act="product-preview">Prévia da imagem</button> <button class="btn" data-act="product-prepare">Salvar rascunho</button><div id="product-preview-out" class="out" aria-live="polite"></div><p><button class="btn" data-act="nav" data-view="media">Biblioteca de imagens</button></p>')
    +card('Propostas de anúncios',table(['Anúncio','Tipo','Imagem','Estado','Revisão'],proposals.map(p=>'<tr><td>'+esc(p.title||p.external_id)+'<div class="muted small">Proposta: '+esc(p.id)+' · ID externo: '+esc(p.external_id)+'</div></td><td>'+esc(p.kind)+'</td><td>'+esc(p.filename||'—')+'</td><td>'+esc(p.status)+'</td><td>'+reviewed('LISTING_CHANGE',p)+'</td></tr>'),'Nenhuma proposta.'))
    +card('Gerenciar variações e ofertas','<p class="muted small">Rascunhos locais. Executor assistido experimental: criação simples com uma opção {&quot;name&quot;:&quot;Azul&quot;}; edição com {&quot;externalId&quot;:&quot;ID&quot;,&quot;beforePriceCents&quot;:1000,&quot;beforeStock&quot;:5}. Para edição, use o nome observado da variação; preço e estoque finais são obrigatórios.</p><div class="form-grid"><label>ID do rascunho para edição (opcional)<input id="variation-id"></label><label>ID interno do anúncio<input id="variation-listing"></label><label>Nome da variação<input id="variation-name" maxlength="120"></label><label>Opções (JSON: lista de objetos)<textarea id="variation-options" rows="4">[]</textarea></label><label>Preço (centavos, opcional)<input type="number" min="0" step="1" id="variation-price"></label><label>Estoque (opcional)<input type="number" min="0" step="1" id="variation-stock"></label></div><button class="btn" data-act="variation-save">Salvar rascunho</button>')
    +card('Propostas de variações',table(['ID','Anúncio','Nome','Opções','Status','Ações'],variants.map(p=>'<tr><td>'+esc(p.id)+'</td><td>'+esc(p.listing_id)+'</td><td>'+esc(p.variation_name)+'</td><td>'+esc(JSON.stringify(p.options))+'</td><td>'+esc(p.status)+'</td><td>'+reviewed('VARIATION',p)+(p.status==='DRAFT'?' <button class="btn tiny" data-act="variation-delete" data-id="'+esc(p.id)+'">Excluir</button>':'')+'</td></tr>'),'Nenhum rascunho.'))
    +card('Variações e ofertas pela API oficial do Mercado Livre','<p class="muted small">Para anúncios legados ativos ou ofertas User Products compatíveis. Prepare e aprove uma proposta com uma opção contendo attributeCombinations (lista de objetos id e value_id) e pictureIds (IDs de imagens do anúncio). Para remoção, informe somente removeVariationId na opção e registre o preço atual e estoque zero. Para editar apenas estoque, informe editVariationId, beforePriceCents e beforeStock, mantendo o preço e alterando o estoque final. Para nova condição de venda de User Product existente, opção com userProductId, categoryId, listingTypeId (gold_special ou gold_pro), beforePriceCents e beforeStock; estoque final deve ser o mesmo (compartilhado). Use um token OAuth da mesma loja.</p>'+
      '<div class="form-grid"><label>Proposta aprovada<select id="variation-api-proposal"><option value="">Selecione</option>'+apiReady.map(p=>'<option value="'+esc(p.id)+'" data-remove="'+esc(p.options[0]?.removeVariationId||'')+'" data-edit="'+esc(p.options[0]?.editVariationId||'')+'" data-up="'+esc(p.options[0]?.userProductId||'')+'">'+(p.options[0]?.removeVariationId?'Remover: ':p.options[0]?.editVariationId?'Editar estoque: ':p.options[0]?.userProductId?'Nova oferta UP: ':'Criar: ')+esc(p.variation_name)+' · '+esc(p.id)+'</option>').join('')+
      '</select></label><label>Token OAuth<input id="variation-api-token" type="password" maxlength="4096" autocomplete="off"></label></div>'+
      '<button class="btn" data-act="variation-api-create" '+(apiReady.length?'':'disabled')+' >Executar proposta aprovada</button>'+
      table(['Proposta','Anúncio','Variação','Estado','Conferência'],apiAttempts.map(p=>'<tr><td>'+esc(p.proposal_id)+'</td><td>'+esc(p.item_id)+'</td><td>'+esc(p.variation_id||'—')+'</td><td>'+esc(p.status)+'</td><td>'+
        (p.status==='REMOTE_VERIFIED'?'<button class="btn tiny" data-act="operation-measure" data-kind="VARIATION" data-id="'+esc(p.proposal_id)+'">Ver estado confirmado</button>':
          p.variation_id?'<button class="btn tiny" data-act="variation-api-verify" data-id="'+esc(p.proposal_id)+'">Conferir na API</button>':'—')+'</td></tr>'),'Nenhuma execução pela API.'))
    +card('Tentativas assistidas e conferência',table(['Proposta','Anúncio','Ação','Estado','Conferência'],attempts.map(r=>'<tr><td>'+esc(r.proposal_id)+'</td><td>'+esc(r.external_listing_id)+'</td><td>'+esc(r.action)+'</td><td>'+esc(r.status)+'</td><td>'+(['CLAIMED','NEEDS_VERIFICATION'].includes(r.status)?'<button class="btn tiny" data-act="listing-browser-verify" data-id="'+esc(r.proposal_id)+'">Conferir captura posterior</button>':['UI_READBACK_MATCHED','CANDIDATE_OBSERVED'].includes(r.status)?operationMeasureAction(r.proposal_kind,r.proposal_id):'—')+'</td></tr>'),'Nenhuma tentativa.')+'<p class="muted small">CANDIDATE_OBSERVED é uma nova entidade compatível observada, não prova de duplicação/criação. UI_READBACK_MATCHED indica campos observados correspondentes. Não repita cliques.</p>')
    +card('Execuções relatadas e medição',table(['Tipo','Proposta','Data','Referência','Conferência','Medição'],receipts.map(r=>{
      const canVerify=r.proposal_kind==='VARIATION'||proposals.some(p=>p.id===r.proposal_id&&p.kind==='DUPLICATE');
      const observationLabels={UI_READBACK_MATCHED:'Captura corresponde à proposta',CANDIDATE_OBSERVED:'Nova entidade compatível observada'};
      const check=r.observation?esc(observationLabels[r.observation.status]||r.observation.status)+'<div class="muted small">'+esc(r.observation.observedExternalId)+'</div>':canVerify?'<button class="btn tiny" data-act="operation-receipt-verify" data-kind="'+esc(r.proposal_kind)+'" data-id="'+esc(r.proposal_id)+'">Conferir captura</button>':'—';
      return '<tr><td>'+esc(r.proposal_kind)+'</td><td>'+esc(r.proposal_id)+'</td><td>'+dt(r.performed_at)+'</td><td>'+esc(r.evidence_reference)+'</td><td>'+check+'</td><td><button class="btn tiny" data-act="operation-measure" data-kind="'+esc(r.proposal_kind)+'" data-id="'+esc(r.proposal_id)+'">Medir antes/depois</button></td></tr>';
    }),'Nenhum relato humano.')+'<p class="muted small">A conferência registra o que a loja exibe após a operação. A medição exige janelas compatíveis.</p><div id="operation-measure-out" class="out" aria-live="polite"></div>');
}
const CONTROL_MODULE_LABELS={radar:'Radar de vendas perdidas',drivers:'Árvore de causas',simulator:'Simulador de crescimento',funnel:'Funil de vendas',underused:'Produtos subaproveitados',financial:'Priorização financeira'};
const CONTROL_FIELDS=[['days','Dias por período'],['minVisits','Visitas mínimas'],['minOrders','Pedidos mínimos'],['minTrafficDropPct','Queda de tráfego mínima (%)'],['rankingPct','Recuperação usada no ranking (%)'],['maxProjectedGmvCents','Teto de GMV adicional por anúncio (centavos)'],['minHistoricalMarginPct','Lucro histórico / GMV mínimo (%)'],['maxListings','Máximo de anúncios retornados']];
const growthEnabled=(policy,key,level=2)=>!policy.paused&&policy.modules[key]?.enabled&&policy.modules[key].level>=level;
function growthDates(days,now=new Date()){
  const today=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
  const day=n=>new Date(today+n*86400000).toISOString().slice(0,10);
  return [day(-days),day(-1),day(-2*days),day(-days-1)];
}
function controlDisabled(){return card('Módulo desativado','<p>Ative e configure os módulos da loja no Control Center.</p><button class="btn" data-act="nav" data-view="controlCenter">Abrir configurações</button>');}
function controlFields(p){
  return '<label><input type="checkbox" id="control-paused" '+(p.paused?'checked':'')+'> Pausar Growth da loja</label>'
  +Object.entries(CONTROL_MODULE_LABELS).map(([key,label])=>'<label>'+esc(label)+'<select id="control-mod-'+key+'">'+[[0,'Desativado'],[1,'Observador'],[2,'Analista'],[3,'Consultor']].map(([n,t])=>'<option value="'+n+'" '+(p.modules[key].level===n?'selected':'')+'>'+t+'</option>').join('')+'</select></label>').join('')
  +CONTROL_FIELDS.map(([key,label])=>'<label>'+esc(label)+'<input type="number" step="any" id="control-'+key+'" value="'+esc(p[key])+'"></label>').join('')
  +'<label>Cenários de recuperação (%) separados por vírgula<input id="control-recovery" value="'+esc(p.recoveryPct.join(','))+'"></label>';
}
function controlDownload(name,value){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
const SCOPE_KINDS=['INSTALLATION','MARKETPLACE','ACCOUNT','CATEGORY','PRODUCT','SKU','LISTING','CAMPAIGN','AGENT'];
const SCOPE_ACTIONS=['CAMPAIGN','VARIATION','DUPLICATE','PUBLISH','AGENT'];
const SCOPE_CAPS=[['maxDailyBudgetIncreaseCents','Aumento diário acumulado de orçamento (R$ / 24h)'],['maxWeeklyBudgetIncreaseCents','Aumento acumulado (R$ / 7 dias)'],['maxMonthlyBudgetIncreaseCents','Aumento acumulado (R$ / 30 dias)'],['maxActions24h','Máximo de ações reservadas / 24h']];
function scopedControlCard(records,accountId){
  const form='<div id="scope-editor" data-account="'+esc(accountId)+'" data-revision=""><div class="form-grid"><label>Escopo<select id="scope-kind">'+SCOPE_KINDS.map(k=>'<option>'+esc(k)+'</option>').join('')+'</select></label><label>Referência (ID interno, categoria ou campanha)<input id="scope-ref" value="global"></label>'+SCOPE_CAPS.map(([k,t])=>'<label>'+esc(t)+'<input id="scope-'+k+'" type="number" min="0" step="'+(k==='maxActions24h'?'1':'0.01')+'" placeholder="Herdar / sem limite adicional"></label>').join('')+'</div>'+SCOPE_ACTIONS.map(k=>'<label><input type="checkbox" data-scope-deny="'+k+'"> Bloquear '+k+'</label>').join('')+'<div class="actions"><button class="btn" data-act="scope-new">Nova regra</button><button class="btn primary" data-act="scope-save">Salvar regra</button></div></div>';
  const rows=table(['Escopo','Referência','Conta','Bloqueios','24h / 7d / 30d (R$)','Ações / 24h','Ação'],records.map((r,n)=>'<tr><td>'+esc(r.scope.kind)+'</td><td>'+esc(r.scope.ref)+'</td><td>'+esc(r.scope.accountId||'Global')+'</td><td>'+esc(r.rule.denied.join(', ')||'—')+'</td><td>'+['maxDailyBudgetIncreaseCents','maxWeeklyBudgetIncreaseCents','maxMonthlyBudgetIncreaseCents'].map(k=>r.rule[k]===null?'Herdar':brl(r.rule[k])).join(' / ')+'</td><td>'+esc(r.rule.maxActions24h??'Herdar')+'</td><td><button class="btn tiny" data-act="scope-edit" data-rule="'+esc(JSON.stringify(r))+'">Editar</button></td></tr>'),'Nenhuma regra adicional.');
  return card('Políticas granulares', '<p>Regras apenas restringem autorizações existentes. A negação prevalece e todos os tetos de escopo são aplicados cumulativamente. Os valores são aumentos de orçamento diário autorizados, não gasto real. Vazio herda, zero bloqueia aumento. Reservas incertas contam até sair da janela móvel.</p>'+form+rows+(accountId?'<div class="form-grid"><label>Anúncio (ID interno)<input id="scope-preview-listing"></label><label>Campanha (referência)<input id="scope-preview-campaign"></label><label>Agente (chave)<input id="scope-preview-agent"></label></div><button class="btn" data-act="scope-preview">Consultar política efetiva</button><pre id="scope-preview-result"></pre>':''));
}
const HEALTH_FIELDS=[['staleMinutes','Tolerância de inatividade (minutos)'],['failureWindowHours','Janela de falhas (horas)'],['failureLimit','Limite de falhas'],['rssLimitMb','Memória residente (MB)']];
async function viewSystemHealth(){
  const report=await api('control.health.get',{integrity:false});
  const monitor=await api('control.monitor.get');
  const history=await api('control.monitor.history',{limit:30});
  const p=monitor.policy;
  const monitorPanel=card('Monitoramento periódico', '<p>Funciona enquanto o serviço local está ativo. Desativado por padrão. Não executa nem repete alterações externas. A verificação de auditoria usa um selo local, não substitui o selo exportado e pode consumir recursos.</p><div id="monitor-editor" data-revision="'+esc(monitor.revision||'')+'"><label><input id="monitor-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar monitoramento automático</label><div class="form-grid"><label>Intervalo (minutos)<input type="number" min="5" max="1440" id="monitor-interval" value="'+esc(p.intervalMinutes)+'"></label><label>Histórico retido (10–1000)<input type="number" min="10" max="1000" id="monitor-retain" value="'+esc(p.retainRuns)+'"></label></div><label><input id="monitor-database" type="checkbox" '+(p.verifyDatabase?'checked':'')+'> Verificar integridade SQLite em cada ciclo</label><label><input id="monitor-audit" type="checkbox" '+(p.verifyAudit?'checked':'')+'> Verificar e renovar selo local</label><div class="actions"><button class="btn" data-act="monitor-save">Salvar monitoramento</button><button class="btn" data-act="monitor-run">Executar diagnóstico agora</button></div></div><p>Último resultado: '+esc(monitor.last?.status||'Ainda não executado')+'</p>'+table(['Data','Origem','Iniciador','Resultado','Detalhes'],history.map(h=>'<tr><td>'+dt(h.at)+'</td><td>'+esc(h.source)+'</td><td>'+esc(h.initiator_user_id||'—')+'</td><td>'+esc(h.status)+'</td><td><details><summary>Diagnóstico</summary><pre>'+esc(JSON.stringify(h.report,null,2))+'</pre></details></td></tr>'),'Sem histórico de execução.'));

  return monitorPanel+card('Lord Health — diagnóstico local','<p>Estado: '+esc(report.overall)+' · Serviço ativo há '+num(report.uptimeSeconds)+' segundos. A conectividade externa e a cobertura de dados não são comprovadas.</p><div class="actions"><button class="btn" data-act="health-refresh">Atualizar</button><button class="btn" data-act="health-integrity">Verificar integridade SQLite</button></div><div id="health-integrity-result" aria-live="polite"></div>'+table(['Componente','Estado','Valor','Orientação'],report.checks.map(c=>'<tr><td>'+esc(c.key)+'</td><td>'+esc(c.status)+'</td><td>'+esc(c.value??'—')+'</td><td>'+esc(c.detail)+'</td></tr>'))+'<p class="muted">Nenhuma gravação externa é repetida automaticamente.</p>')
  +card('IPC — falhas e bloqueios intencionais',report.ipcDiagnostics?'<p>Janela UTC: '+esc(report.ipcDiagnostics.from)+' a '+esc(report.ipcDiagnostics.to)+' · Falhas: '+num(report.ipcDiagnostics.failed)+' · Bloqueios: '+num(report.ipcDiagnostics.denied)+'. Até 100 grupos e 100 eventos recentes; não inclui erros de transporte sem registro local.</p>'+table(['Comando','Resultado','Motivo','Quantidade','Último evento'],report.ipcDiagnostics.byCommand.map(x=>'<tr><td>'+esc(x.method)+'</td><td>'+esc(x.result)+'</td><td>'+esc(x.reason)+'</td><td>'+num(x.count)+'</td><td>'+dt(x.lastAt)+'</td></tr>'),'Sem falhas ou bloqueios registrados.')+table(['Horário','Comando','Resultado','Motivo'],report.ipcDiagnostics.recent.map(x=>'<tr><td>'+dt(x.at)+'</td><td>'+esc(x.method)+'</td><td>'+esc(x.result)+'</td><td>'+esc(x.reason)+'</td></tr>'),'Sem eventos recentes.'):'<p>Diagnóstico detalhado indisponível nesta versão do serviço.</p>')
  +card('Limites de diagnóstico','<div id="health-config" data-revision="'+esc(report.revision||'')+'" class="form-grid">'+HEALTH_FIELDS.map(([k,t])=>'<label>'+esc(t)+'<input type="number" step="1" min="1" id="health-'+k+'" value="'+esc(report.thresholds[k])+'"></label>').join('')+'</div><button class="btn" data-act="health-save">Salvar limites</button>');
}
const AI_LIMIT_FIELDS=[['maxInputTokens','Tokens máximos de entrada por chamada'],['maxOutputTokens','Tokens máximos de saída por chamada'],['dailyTokenLimit','Limite estimado de tokens em 24h'],['dailyCostLimitUsd','Teto estimado de custo em 24h (US$)']];
function aiLimitsCard(data,accountId){
 const p=data.limits;
 return card('IA externa — '+(accountId?'loja selecionada':'instalação'),'<p>Limites adicionais, nunca ampliam o teto global. Estimativas locais não garantem a fatura do provedor. Modelos escolhidos aplicam-se ao workspace; outras chamadas mantêm o modelo necessário à função.</p><div id="ai-limits-editor" data-account="'+esc(accountId||'')+'" data-revision="'+esc(data.revision||'')+'"><label><input type="checkbox" id="ai-limits-enabled" '+(p.enabled?'checked':'')+'> Permitir IA externa</label><div class="form-grid">'+AI_LIMIT_FIELDS.map(([k,t])=>'<label>'+esc(t)+'<input id="ai-limits-'+k+'" type="number" min="0" step="'+(k==='dailyCostLimitUsd'?'0.01':'1')+'" value="'+esc(p[k])+'"></label>').join('')+'<label>Modelo do workspace<select id="ai-limits-model">'+[['','Padrão'],['gemini-2.5-flash-lite','Econômico'],['gemini-2.5-flash','Rápido'],['gemini-2.5-pro','Avançado']].map(([v,t])=>'<option value="'+esc(v)+'" '+((p.model||'')===v?'selected':'')+'>'+esc(t)+'</option>').join('')+'</select></label></div><button class="btn" data-act="ai-limits-save">Salvar limites da IA</button><details><summary>Política efetiva</summary><pre>'+esc(JSON.stringify(data.effective,null,2))+'</pre></details></div>');
}
async function viewControlCenter(){
  const accountId=state.accountId;
  const emergency=await api('control.emergency.get');
  const stop=card('Parada de emergência — instalação', '<p>Estado: <strong>'+esc(emergency.paused?'PAUSADA':'DISPONÍVEL')+'</strong>. Bloqueia novas operações cobertas, não interrompe ações já enviadas ao marketplace. Consulte e reconcilie operações em andamento.</p><button class="btn '+(emergency.paused?'':'danger')+'" data-act="control-emergency" data-paused="'+(emergency.paused?'1':'0')+'" data-revision="'+esc(emergency.revision||'')+'">'+(emergency.paused?'Retomar (administrador)':'Parar novas operações')+'</button>');
  const audit=card('Lord Audit — integridade','<p>Gere e guarde o selo fora do banco local. A verificação detecta alterações no prefixo selado, não comprova eventos posteriores. A chave original da instalação é necessária.</p><button class="btn" data-act="control-seal">Gerar e exportar selo</button><label>Colar JSON do selo<textarea id="control-seal-input" rows="4"></textarea></label><button class="btn" data-act="control-verify">Verificar selo</button><div id="control-seal-result" aria-live="polite"></div>');
  const records=await api('control.scope.list',{accountId:accountId||undefined}).catch(()=>null);
  const scopes=records?scopedControlCard(records,accountId):card('Políticas granulares','<p>Consulta restrita à administração financeira.</p>');
  const ai=await api('control.ai.get',{accountId:accountId||null}).catch(()=>null);
  const qwen=await api('qwen.model.status',{}).catch(()=>null);
  const localCard=qwen?card('IA local — Qwen3.5-4B (consultor Director)','<p>Consultor de leitura do Director, não executa ações. Opcional, desativado por padrão. Download aproximado de 3,71 GB; os arquivos são verificados antes do uso. O botão instala também o runtime verificado no diretório de dados. Nenhuma imagem ou credencial é enviada ao provedor do modelo.</p><p>Runtime: '+esc(qwen.runtime?'presente':'ausente')+' · Arquivos: '+esc(qwen.filesPresent?'presentes (integridade conferida na inferência)':'incompletos')+' · Estado: '+esc(qwen.state)+' · '+num(qwen.bytes/1048576,1)+' MiB</p><button class="btn" data-act="qwen-download" '+(!qwen.supported||qwen.state==='DOWNLOADING'?'disabled':'')+'>Baixar / verificar pacote</button> <button class="btn" data-act="qwen-refresh">Atualizar estado</button>'+(accountId?'<p>Ativação por loja: selecione a origem oficial correspondente. As permissões de Gemini permanecem inalteradas.</p><label>Origem<select id="qwen-origin"><option>https://vendedores.mercadolivre.com.br</option><option>https://seller.shopee.com.br</option><option>https://sellercentral.amazon.com.br</option></select></label><button class="btn" data-act="qwen-policy-read">Consultar política</button> <button class="btn" data-act="qwen-enable">Ativar piloto nesta loja</button> <button class="btn" data-act="qwen-disable">Desativar piloto nesta loja</button><p id="qwen-policy-result" aria-live="polite"></p>':'')):'';
  const aiCard=(ai?aiLimitsCard(ai,accountId):'')+localCard;
  if(!accountId)return stop+audit+scopes+aiCard+card('Lord Control Center','<p>Selecione uma loja para configurar Growth.</p>');
  const result=await api('control.policy.get',{accountId});
  const p=result.policy;
  return stop+audit+scopes+aiCard+card('Lord Control Center — Growth', '<p>Configuração por loja. Apenas níveis 0–3 são suportados; nenhuma escrita comercial será habilitada. Funil exige nível 1, radar/causas/subaproveitamento nível 2, simulação e ranking financeiro nível 3. Perfis são sugestões, não autorizações.</p><div id="control-editor" data-account="'+esc(accountId)+'" data-revision="'+esc(result.revision||'')+'"><label>Predefinição<select id="control-preset"><option value="conservative">Conservador</option><option value="balanced">Equilibrado</option><option value="expansion">Expansão controlada</option></select></label><button class="btn" data-act="control-preset">Aplicar parâmetros do perfil</button><div id="control-fields" class="form-grid">'+controlFields(p)+'</div><button class="btn" data-act="control-save">Salvar política da loja</button></div><p class="muted small">Revisão: '+esc(result.revision||'não configurado')+' · Último autor: '+esc(result.updatedBy||'—')+'. Apenas administrador pode salvar.</p><button class="btn" data-act="control-history">Histórico de revisões</button><div id="control-history"></div>')
  +card('Auditoria de comandos','<div class="form-grid"><label>Usuário (ID)<input id="control-audit-user"></label><label>Método<input id="control-audit-method"></label><label>Correlação (UUID)<input id="control-audit-correlation"></label><label>Resultado<input id="control-audit-status"></label><label>De (UTC, ISO)<input id="control-audit-from" placeholder="2026-01-01T00:00:00.000Z"></label><label>Até (UTC, ISO)<input id="control-audit-to" placeholder="2026-01-31T23:59:59.999Z"></label><label><input type="checkbox" id="control-audit-global"> Consultar todas as lojas e eventos globais</label></div><button class="btn" data-act="control-audit">Consultar auditoria</button><button class="btn" data-act="control-audit" data-export="1">Exportar página JSON</button><div id="control-audit-output"></div>');
}

async function viewRevenueRadar() {
  const accountId = state.accountId;
  if (!accountId) return card('Radar de vendas perdidas', '<p>Selecione uma loja para comparar seus anúncios.</p>');
  const policy=(await api('control.policy.get',{accountId})).policy;
  if(!growthEnabled(policy,'radar')&&!growthEnabled(policy,'drivers'))return controlDisabled();
  const [primaryFrom,primaryTo,comparisonFrom,comparisonTo] = growthDates(policy.days);
  const result = await api('kpi.compare.detail', { accountId, groupBy:'listing',sourceWindows:true, primaryFrom,primaryTo,comparisonFrom,comparisonTo });
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const comparable = rows.filter(r => r.accountId === accountId && r.comparisonQuality?.comparable === true && Number.isSafeInteger(r.revenueDrivers?.deltaCents));
  const losses = comparable.filter(r => r.revenueDrivers.observedDeclineCents > 0).sort((a,b) => b.revenueDrivers.observedDeclineCents - a.revenueDrivers.observedDeclineCents);
  const format = n => Number.isSafeInteger(n) ? brl(n) : '—';
  const investigations = d => {
    if (!d) return 'Métricas insuficientes para decomposição';
    const factors = [[d.trafficCents,'Tráfego: investigar visibilidade, estoque e demanda'],[d.conversionCents,'Conversão: investigar oferta, conteúdo e entrega'],[d.ticketCents,'Ticket: investigar preço e mix']];
    const largest = factors.filter(f => f[0] < 0).sort((a,b) => a[0]-b[0])[0];
    return largest ? largest[1] : 'Sem fator negativo isolado';
  };
  const summary = '<p>Loja selecionada · '+esc(primaryFrom)+' a '+esc(primaryTo)+' versus '+esc(comparisonFrom)+' a '+esc(comparisonTo)+' (UTC).</p>'
    + '<p class="muted small">Queda histórica de GMV observado; não é previsão de faturamento recuperável nem perda líquida da loja. Sem soma de perdas de anúncios. Cobertura integral não comprovada. Períodos sem evidência de filtros e datas compatíveis ficam excluídos.</p>'
    + '<p>Anúncios retornados: '+num(rows.length)+' · Comparáveis com GMV: '+num(comparable.length)+' · Com queda: '+num(losses.length)+' · Com decomposição: '+num(losses.filter(r=>r.revenueDrivers.drivers).length)+'</p>'
    + '<p class="muted small">Exibindo até 100 anúncios, ordenados por queda observada.</p>';
  const details = table(['Anúncio','GMV anterior','GMV atual','Queda observada','Tráfego','Conversão','Ticket médio','Investigar primeiro'], losses.slice(0,100).map(r=>{
    const g=r.revenueDrivers,d=g.drivers;
    return '<tr><td>'+esc(r.label||r.id)+'</td><td>'+brl(r.previous.metrics.gmv*100)+'</td><td>'+brl(r.current.metrics.gmv*100)+'</td><td>'+format(g.observedDeclineCents)+'</td><td>'+format(d?.trafficCents)+'</td><td>'+format(d?.conversionCents)+'</td><td>'+format(d?.ticketCents)+'</td><td>'+esc(investigations(d))+'</td></tr>';
  }), comparable.length ? 'Nenhuma queda observada entre os anúncios comparáveis.' : 'Nenhum anúncio com evidência suficiente. Na extensão, capture os dois períodos comerciais encerrados e com os mesmos filtros.');
  return card('Radar de vendas perdidas — diagnóstico histórico',summary+details+'<p class="muted small">A decomposição usa GMV = visitas × pedidos/visitas × GMV/pedidos e a média das seis ordens de substituição. Contribuições positivas compensam negativas; não há inferência causal. Sem denominadores positivos, somente a queda total é exibida.</p><button class="btn" data-act="nav" data-view="compare">Comparar outros períodos</button>');
}

const MARKET_FEATURES=[['hunter','Product Hunter'],['underserved','Oferta e demanda'],['trends','Tendências'],['crossChannel','Comparação entre canais'],['newCompetitors','Concorrentes recém-observados'],['complaints','Reclamações de concorrentes']];
const MARKET_LIMITS=[['days','Dias por janela'],['minSearches','Buscas mínimas'],['minOffers','Ofertas mínimas para comparação'],['minSearchesPerOffer','Buscas por oferta (limiar)'],['trendIncreasePct','Crescimento de buscas mínimo (%)'],['minReviewSample','Amostra mínima de avaliações'],['minComplaintPct','Reclamações mínimas (%)'],['minSearchRuns','Coletas mínimas por janela']];
const MARKET_METRICS=[['searches','Buscas no período'],['activeOffers','Ofertas ativas no fim do período'],['reviewsSample','Avaliações de concorrentes examinadas'],['complaintReviews','Avaliações com reclamações']];
const MARKET_CHANNELS=['mercado_livre','shopee','amazon'];
let marketResearchEnd='',marketResearchOffset=0,marketResearchAccount='';
const PRICING_FEATURES=[['elasticity','Elasticidade observacional'],['competitivePrice','Vantagem de preço'],['priceWar','Quedas paralelas de preços'],['discountWaste','Desconto e lucro observado']];
const PRICING_LIMITS=[['days','Dias por janela'],['maxListings','Máximo de anúncios'],['minUnits','Unidades mínimas'],['minVisits','Visitas mínimas'],['minUnitPriceChangePct','Variação unitária mínima (%)'],['maxCompetitorAgeDays','Idade máxima de observação (dias)'],['minRivals','Concorrentes mínimos'],['rivalDropPct','Queda mínima concorrente (%)'],['minPriceGapPct','Diferença mínima de preço (%)']];
let pricingAccount='',pricingEnd='',pricingOffset=0;
const ADS_FEATURES=[['budget','Orçamento'],['saturation','Saturação'],['hours','Horários rentáveis'],['dependency','Dependência de Ads'],['scale','Escala']];
const ADS_LIMITS=[['days','Dias por janela'],['maxItems','Máximo de itens'],['minSpendCents','Investimento mínimo (centavos)'],['minClicks','Cliques mínimos'],['minImpressions','Impressões mínimas'],['targetRoas','ROAS alvo'],['ctrDeclinePct','Queda CTR (%)'],['cpcIncreasePct','Aumento CPC (%)'],['dependencyPct','Receita atribuída / GMV (%)'],['minCoverageDays','Cobertura mínima (dias)'],['maxStockAgeDays','Idade máxima do estoque (dias)'],['maxTestIncreasePct','Aumento de investimento teste (%)'],['maxTestDailyIncreaseCents','Aumento diário hipotético (centavos)'],['minHourlyOrders','Pedidos mínimos por hora']];
let adsAccount='',adsEnd='',adsOffset=0;
const CONTENT_FEATURES=[['reverseEngineering','Referências de anúncios'],['coverAudit','Auditoria de capa'],['intent','Intenção de busca'],['attributeSales','Atributos e conversão']];
const CONTENT_LIMITS=[['days','Dias por janela'],['maxItems','Máximo de itens'],['minReferenceSamples','Amostra mínima da referência'],['maxObservedOrder','Posição máxima observada'],['minImageWidth','Largura mínima (px)'],['minImageHeight','Altura mínima (px)'],['minAspect','Proporção mínima'],['maxAspect','Proporção máxima'],['minLuma','Luminosidade mínima'],['maxLuma','Luminosidade máxima'],['minContrast','Contraste mínimo'],['minListingsPerAttribute','Anúncios mínimos por grupo'],['minVisits','Visitas mínimas']];
let contentAccount='',contentEnd='';
const REGIONAL_LIMITS=[['maxDays','Período máximo (dias)'],['minOrders','Pedidos mínimos'],['minVisits','Visitas mínimas'],['minCoveragePct','Cobertura geográfica mínima (%)'],['minMarginPct','Margem mínima (%)'],['minGapPp','Diferença mínima de participação (p.p.)']];
const REGIONAL_LABELS={N:'Norte',NE:'Nordeste',CO:'Centro-Oeste',SE:'Sudeste',S:'Sul',UNKNOWN:'Não atribuído'};
let regionalAccount='',regionalOffset=0;
async function viewRegional(){
 const accountId=state.accountId;if(!accountId)return card('Inteligência regional','<p>Selecione uma loja.</p>');
 if(regionalAccount!==accountId){regionalAccount=accountId;regionalOffset=0;}
 const cfg=await api('growth.regional.get',{accountId}),p=cfg.policy;
 const config=card('Regiões — política','<div id="regional-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="regional-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+REGIONAL_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="regional-'+k+'" type="number" step="any" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="regional-save">Salvar política</button></div>');
 const h=await api('growth.regional.history',{accountId,offset:regionalOffset,limit:20});
 const history=card('Histórico de estudos','<button class="btn" data-act="regional-prev" '+(regionalOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="regional-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const example=Object.keys(REGIONAL_LABELS).map(region=>({region,orders:0,visits:null,netRevenueCents:0,totalCostsCents:0}));
 return config+card('Analisar distribuição regional','<div id="regional-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Use totais independentes do mesmo relatório, seis grupos exclusivos e definição comum de região. Inclua UNKNOWN para pedidos/visitas não atribuídos. Não envie CEP, endereço ou dados de compradores. Visitas desconhecidas = null; zero só quando observado. Receita líquida incluindo frete recebido, todos os custos em centavos. Visitas não são demanda total do mercado; cobertura é atribuição geográfica, não capacidade logística.</p><label>ID interno do anúncio<input id="regional-listing"></label><label>Início UTC<input id="regional-from" type="date"></label><label>Fim exclusivo<input id="regional-to" type="date"></label><label>Escopo<input id="regional-scope"></label><label>Método<input id="regional-method"></label><label>Referência<input id="regional-reference"></label><label>Total independente em JSON<textarea id="regional-total" rows="5" placeholder="'+esc(JSON.stringify({orders:0,visits:null,netRevenueCents:0,totalCostsCents:0},null,2))+'"></textarea></label><label>Seis grupos em JSON<textarea id="regional-groups" rows="15" placeholder="'+esc(JSON.stringify(example,null,2))+'"></textarea></label><label><input id="regional-comparable" type="checkbox"> Confirmei escopo, período e definição regional equivalentes</label><label><input id="regional-costs" type="checkbox"> Confirmei custos completos sem dupla contagem</label><label><input id="regional-distinct" type="checkbox"> Confirmei grupos completos, distintos, totais independentes e zeros observados</label><label><input id="regional-attributable" type="checkbox"> Visitas e pedidos têm mesma base atribuível (necessário para conversão e sinal de oportunidade)</label><button class="btn" data-act="regional-run">Analisar e registrar</button></div>')+'<div id="regional-result"></div>'+history;
}
const EXPANSION_LIMITS=[['maxInvestmentCents','Investimento máximo (centavos)'],['maxMonthlyUnits','Volume mensal máximo'],['maxHorizonMonths','Horizonte máximo (meses)'],['minMarginPct','Margem mensal mínima (%)']];
let expansionAccount='',expansionOffset=0;
async function viewExpansion(){
 const accountId=state.accountId;if(!accountId)return card('Expansão','<p>Selecione uma loja.</p>');
 if(expansionAccount!==accountId){expansionAccount=accountId;expansionOffset=0;}
 const cfg=await api('growth.expansion.get',{accountId}),p=cfg.policy;
 const config=card('Expansão — política','<div id="expansion-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="expansion-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+EXPANSION_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="expansion-'+k+'" type="number" step="any" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="expansion-save">Salvar política</button></div>');
 const h=await api('growth.expansion.history',{accountId,offset:expansionOffset,limit:20});
 const history=card('Histórico de estudos','<button class="btn" data-act="expansion-prev" '+(expansionOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="expansion-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const base={monthlyUnits:100,netPriceCents:20000,commissionBps:1600,adsBps:500,taxBps:600,logisticsPerUnitCents:1500,otherPerUnitCents:500,monthlyFixedCents:50000};
 const example={conservative:{...base,monthlyUnits:50},base,optimistic:{...base,monthlyUnits:150}};
 return config+card('Simular novo canal','<div id="expansion-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Custo vigente do SKU; receita unitária antes dos custos especificados, sem duplicar tributos, taxas ou frete. Valores em centavos; taxas em pontos-base (100 = 1%). Volume constante por mês; não inclui capital de giro, prazo de recebimento ou fluxo de caixa real. Cenários declarados, não previsão.</p><label>ID interno do SKU<input id="expansion-sku"></label><label>Canal alvo<input id="expansion-channel"></label><label>Referência das premissas<input id="expansion-reference"></label><label>Método<input id="expansion-method"></label><label>Horizonte (meses)<input id="expansion-horizon" type="number"></label><label>Investimento inicial (centavos)<input id="expansion-investment" type="number"></label><label>Cenários em JSON<textarea id="expansion-scenarios" rows="16" placeholder="'+esc(JSON.stringify(example,null,2))+'"></textarea></label><label><input id="expansion-costs" type="checkbox"> Confirmei todos os custos sem dupla contagem</label><label><input id="expansion-assumptions" type="checkbox"> Confirmei premissas e volumes hipotéticos</label><button class="btn" data-act="expansion-run">Simular e registrar</button></div>')+'<div id="expansion-result"></div>'+history;
}
const SUPPLIER_LIMITS=[['maxDays','Período máximo (dias)'],['maxSuppliers','Máximo de fornecedores comparados'],['minReceivedUnits','Unidades recebidas mínimas'],['minInspectedUnits','Unidades inspecionadas mínimas'],['minCompletedOrders','Pedidos concluídos mínimos'],['minDueOrders','Pedidos previstos mínimos'],['maxUnitCostCents','Custo unitário máximo (centavos)'],['maxLeadDays','Prazo médio máximo (dias)'],['maxDefectPct','Defeitos máximos (%)'],['minOnTimePct','Entregas no prazo mínimas (%)']];
let supplierAccount='',supplierOffset=0;
async function viewSuppliers(){
 const accountId=state.accountId;if(!accountId)return card('Fornecedores','<p>Selecione uma loja.</p>');
 if(supplierAccount!==accountId){supplierAccount=accountId;supplierOffset=0;}
 const cfg=await api('growth.suppliers.get',{accountId}),p=cfg.policy;
 const config=card('Fornecedores — cadastro e política','<div id="supplier-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="supplier-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+SUPPLIER_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="supplier-'+k+'" type="number" step="any" value="'+esc(p[k])+'"></label>').join('')+'</div><label>Cadastro JSON (id estável, nome empresarial, active true/false; sem dados pessoais)<textarea id="supplier-registry" rows="7" placeholder='+JSON.stringify('[]')+'>'+esc(JSON.stringify(p.suppliers,null,2))+'</textarea></label><p>Exemplo: [{&quot;id&quot;:&quot;F01&quot;,&quot;name&quot;:&quot;Empresa A&quot;,&quot;active&quot;:true}]. Preserve a chave e desative fornecedores antigos em vez de reutilizar IDs.</p><button class="btn" data-act="supplier-save">Salvar cadastro e política</button></div>');
 const h=await api('growth.suppliers.history',{accountId,offset:supplierOffset,limit:20});
 const history=card('Histórico de estudos','<button class="btn" data-act="supplier-prev" '+(supplierOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="supplier-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const example=[{supplierId:'F01',reference:'Relatório agregado',receipt:{receivedUnits:100,landedCostCents:50000},inspection:{inspectedUnits:100,defectiveUnits:1},lead:{completedOrders:10,totalLeadDays:120},delivery:{dueOrders:10,onTimeOrders:9}}];
 return config+card('Comparar fornecedores do mesmo SKU','<div id="supplier-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Agregados declarados no mesmo período e método. Recebimento: custo total posto no estoque e unidades recebidas. Qualidade: unidades inspecionadas e defeituosas. Prazo: pedidos concluídos e soma de dias até recebimento integral. Pontualidade: pedidos com entrega prevista no período (inclua vencidos não entregues) e entregues integralmente no prazo. Omita métricas desconhecidas; não use zero como substituto. Não é conciliação automática ERP.</p><label>ID interno do SKU<input id="supplier-sku"></label><label>Início UTC<input id="supplier-from" type="date"></label><label>Fim exclusivo<input id="supplier-to" type="date"></label><label>Método<input id="supplier-method"></label><label>Grupos em JSON<textarea id="supplier-groups" rows="12" placeholder="'+esc(JSON.stringify(example,null,2))+'"></textarea></label><label><input id="supplier-comparable" type="checkbox"> Confirmei SKU, período e definições equivalentes</label><label><input id="supplier-complete" type="checkbox"> Confirmei agregados completos e sem duplicidades por indicador</label><label><input id="supplier-costs" type="checkbox"> Confirmei todos os custos de aquisição no estoque sem dupla contagem</label><button class="btn" data-act="supplier-run">Comparar e registrar</button></div>')+'<div id="supplier-result"></div>'+history;
}
const orderImportStaged=new WeakMap();
function orderImportControls(prefix,example){
 return '<fieldset><legend>Importar pedidos (CSV ou XLSX)</legend><p>Primeira planilha, colunas exatas orderToken, buyerToken, orderedOn; todas como texto. Datas AAAA-MM-DD. Somente tokens pseudonimizados, nunca dados pessoais. Até 2 MB.</p><label>Arquivo<input id="'+prefix+'-import-file" type="file" accept=".csv,.xlsx"></label><button class="btn" data-act="'+prefix+'-import-preview">Validar arquivo</button> <button class="btn" data-act="'+prefix+'-import-apply" disabled>Aplicar prévia</button><div id="'+prefix+'-import-result" aria-live="polite"></div></fieldset><details><summary>Entrada avançada JSON / pedidos aplicados</summary><textarea aria-label="Pedidos em JSON" id="'+prefix+'-orders" rows="10" autocomplete="off" spellcheck="false" placeholder="'+esc(JSON.stringify(example,null,2))+'"></textarea></details>';
}
async function previewGrowthOrders(prefix,module){
 const e=$('#'+prefix+'-input'),root=$('#'+prefix+'-import-result'),picker=$('#'+prefix+'-import-file'),apply=e?.querySelector('[data-act="'+prefix+'-import-apply"]');
 if(!e||!root||!picker||!apply||e.dataset.account!==state.accountId)throw Error('Loja mudou');
 orderImportStaged.delete(e);apply.disabled=true;root.textContent='';
 const file=picker.files?.[0],from=$('#'+prefix+'-from').value,to=$('#'+prefix+'-to').value;
 if(!file||file.size>2*1024*1024||!from||!to)throw Error('Selecione arquivo até 2 MB e preencha o histórico');
 const ext=file.name.split('.').at(-1).toLowerCase();
 if(!['csv','xlsx'].includes(ext))throw Error('Use CSV ou XLSX');
 const content=ext==='csv'?{type:'csv',text:await file.text()}:{type:'xlsx',base64:await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Falha ao ler arquivo'));reader.readAsDataURL(file);})};
 if(!e.isConnected||e.dataset.account!==state.accountId||picker.files?.[0]!==file||$('#'+prefix+'-from').value!==from||$('#'+prefix+'-to').value!==to)return;
 const r=await api('growth.orderImport.preview',{accountId:e.dataset.account,module,expectedRevision:e.dataset.revision,from,to,file:content});
 if(!e.isConnected||e.dataset.account!==state.accountId||picker.files?.[0]!==file||$('#'+prefix+'-from').value!==from||$('#'+prefix+'-to').value!==to)return;
 const labels={ORDER_LIMIT:'Limite de pedidos',INVALID_HEADERS:'Cabeçalhos incorretos',INVALID_FILE:'Arquivo inválido',INVALID_WINDOW:'Janela inválida',INVALID_ORDER_TOKEN:'Token de pedido inválido',INVALID_BUYER_TOKEN:'Token de comprador inválido',INVALID_DATE:'Data inválida (use texto ISO)',OUTSIDE_WINDOW:'Data fora da janela',DUPLICATE_ORDER:'Pedido duplicado'};
 if(r.status!=='READY'){root.innerHTML='<p>'+num(r.errorCount)+' erro(s). Nenhum pedido aplicado. Registro = linha de dados não vazia.</p>'+table(['Registro','Erro'],r.errors.map(x=>'<tr><td>'+esc(x.record??'Arquivo')+'</td><td>'+esc(labels[x.code]||x.code)+'</td></tr>'),'Sem detalhes.');return;}
 orderImportStaged.set(e,{file,from,to,orders:r.orders});apply.disabled=false;
 root.innerHTML='<p>Prévia válida: '+num(r.rowCount)+' pedidos; '+num(r.distinctBuyers)+' compradores; '+esc(r.firstDate)+' a '+esc(r.lastDate)+'. Nenhum estudo registrado.</p>'+table(['Data UTC'],r.orders.slice(0,10).map(o=>'<tr><td>'+esc(o.orderedOn)+'</td></tr>'),'Sem pedidos.')+'<p>Até 10 registros exibidos, tokens ocultos.</p>';
}
function applyGrowthOrders(prefix){
 const e=$('#'+prefix+'-input'),staged=e&&orderImportStaged.get(e);
 if(!e||!staged||e.dataset.account!==state.accountId||$('#'+prefix+'-import-file').files?.[0]!==staged.file||$('#'+prefix+'-from').value!==staged.from||$('#'+prefix+'-to').value!==staged.to)throw Error('Prévia alterada; valide novamente');
 if(!confirm('Substituir os pedidos da entrada atual pela prévia validada?'))return;
 $('#'+prefix+'-orders').value=JSON.stringify(staged.orders);
 orderImportStaged.delete(e);$('#'+prefix+'-import-file').value='';e.querySelector('[data-act="'+prefix+'-import-apply"]').disabled=true;
 $('#'+prefix+'-import-result').textContent='Pedidos aplicados. Confira as premissas e execute o estudo.';
}
const COHORT_LIMITS=[['maxHistoryDays','Histórico máximo (dias)'],['minLookbackDays','Histórico anterior mínimo (dias)'],['followupMonths','Meses de seguimento'],['minCohortCustomers','Compradores mínimos por coorte'],['maxOrders','Máximo de pedidos']];
let cohortAccount='',cohortOffset=0;
async function viewCohorts(){
 const accountId=state.accountId;if(!accountId)return card('Coortes','<p>Selecione uma loja.</p>');
 if(cohortAccount!==accountId){cohortAccount=accountId;cohortOffset=0;}
 const cfg=await api('growth.cohorts.get',{accountId}),p=cfg.policy;
 const config=card('Coortes — política','<div id="cohort-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="cohort-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+COHORT_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="cohort-'+k+'" type="number" step="any" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="cohort-save">Salvar política</button></div>');
 const h=await api('growth.cohorts.history',{accountId,offset:cohortOffset,limit:20});
 const history=card('Histórico agregado','<button class="btn" data-act="cohort-prev" '+(cohortOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="cohort-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const example=[{orderToken:'a'.repeat(64),buyerToken:'b'.repeat(64),orderedOn:'2025-01-01'}];
 return config+card('Analisar retenção mensal observada','<div id="cohort-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Use somente tokens HMAC-SHA256 hexadecimais gerados externamente, com segredo privado por conta e namespaces distintos para pedido/comprador. Não envie segredo, CPF, e-mail, nome, endereço ou identificador original. Inclua todos os pedidos efetivos do histórico declarado, inclusive anteriores à entrada. Primeira compra observada, não necessariamente vitalícia. Entrada deve começar e terminar no primeiro dia do mês UTC. M0 é a base da coorte, não recompra. M1 em diante mede compradores ativos naquele mês, sem acumular. Meses incompletos são censurados. Histórico guarda agregados e digest, não os pedidos.</p><label>Histórico início<input id="cohort-from" type="date"></label><label>Histórico fim exclusivo<input id="cohort-to" type="date"></label><label>Entrada início<input id="cohort-entryFrom" type="date"></label><label>Entrada fim exclusivo<input id="cohort-entryTo" type="date"></label><label>Referência<input id="cohort-reference"></label><label>Método<input id="cohort-method"></label>'+orderImportControls('cohort',example)+'<label><input id="cohort-complete" type="checkbox"> Confirmei histórico completo no recorte da conta</label><label><input id="cohort-stable" type="checkbox"> Confirmei tokens estáveis e pseudonimizados</label><label><input id="cohort-effective" type="checkbox"> Confirmei pedidos efetivos distintos, excluídos cancelamentos conforme método</label><button class="btn" data-act="cohort-run">Analisar e registrar agregados</button></div>')+'<div id="cohort-result"></div>'+history;
}
const REPEAT_LIMITS=[['maxHistoryDays','Histórico máximo (dias)'],['minLookbackDays','Histórico anterior mínimo (dias)'],['followupDays','Prazo de recompra (dias)'],['minEligibleCustomers','Compradores elegíveis mínimos'],['minRepeatPct','Meta interna de recompra (%)'],['maxOrders','Máximo de pedidos']];
let repeatAccount='',repeatOffset=0;
async function viewRepeatPurchase(){
 const accountId=state.accountId;if(!accountId)return card('Recompra','<p>Selecione uma loja.</p>');
 if(repeatAccount!==accountId){repeatAccount=accountId;repeatOffset=0;}
 const cfg=await api('growth.repeatPurchase.get',{accountId}),p=cfg.policy;
 const config=card('Recompra — política','<div id="repeat-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="repeat-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+REPEAT_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="repeat-'+k+'" type="number" step="any" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="repeat-save">Salvar política</button></div>');
 const h=await api('growth.repeatPurchase.history',{accountId,offset:repeatOffset,limit:20});
 const history=card('Histórico agregado','<button class="btn" data-act="repeat-prev" '+(repeatOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="repeat-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const example=[{orderToken:'a'.repeat(64),buyerToken:'b'.repeat(64),orderedOn:'2025-01-01'}];
 return config+card('Analisar recompra observada','<div id="repeat-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Use somente tokens HMAC-SHA256 hexadecimais gerados externamente, com segredo privado por conta e namespaces distintos para pedido/comprador. Não envie segredo, CPF, e-mail, nome, endereço ou identificador original. Inclua todos os pedidos efetivos do histórico declarado, inclusive anteriores à entrada. Primeira compra observada, não necessariamente vitalícia. Recompra exige outro dia UTC dentro do prazo; compradores sem seguimento completo são excluídos. Histórico guarda agregados e digest, não os pedidos.</p><label>Histórico início<input id="repeat-from" type="date"></label><label>Histórico fim exclusivo<input id="repeat-to" type="date"></label><label>Entrada início<input id="repeat-entryFrom" type="date"></label><label>Entrada fim exclusivo<input id="repeat-entryTo" type="date"></label><label>Referência<input id="repeat-reference"></label><label>Método<input id="repeat-method"></label>'+orderImportControls('repeat',example)+'<label><input id="repeat-complete" type="checkbox"> Confirmei histórico completo no recorte da conta</label><label><input id="repeat-stable" type="checkbox"> Confirmei tokens estáveis e pseudonimizados</label><label><input id="repeat-effective" type="checkbox"> Confirmei pedidos efetivos distintos, excluídos cancelamentos conforme método</label><button class="btn" data-act="repeat-run">Analisar e registrar agregados</button></div>')+'<div id="repeat-result"></div>'+history;
}
const HEALTH_LIMITS=[['backtestWeeks','Semanas de teste'],['minEvaluated','Amostra mínima'],['minAlerts','Alertas mínimos'],['minEvents','Eventos mínimos'],['minOrders','Pedidos mínimos'],['minVisits','Visitas mínimas'],['minCoverageBps','Cobertura mínima (p.b.)'],['riskThresholdPct','Limiar de risco (%)'],['minPrecisionPct','Precisão mínima (%)'],['minLiftPp','Ganho mínimo sobre taxa-base (p.p.)'],['outcomeDropPct','Queda alvo de pedidos (%)'],['ordersDropPct','Queda de pedidos (%)'],['conversionDropPp','Queda de conversão (p.p.)'],['returnRisePp','Aumento devoluções/pedidos (p.p.)']];
const HEALTH_METRICS={orders:'Pedidos',conversion:'Conversão',returns:'Devoluções / pedidos'};
let healthRiskAccount='',healthRiskOffset=0;
async function viewPredictiveHealth(){
 const accountId=state.accountId;if(!accountId)return card('Saúde comercial','<p>Selecione uma loja.</p>');
 if(healthRiskAccount!==accountId){healthRiskAccount=accountId;healthRiskOffset=0;}
 const cfg=await api('growth.predictiveHealth.get',{accountId}),p=cfg.policy;
 const config=card('Saúde comercial — política','<div id="hr-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="hr-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+HEALTH_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="hr-'+k+'" type="number" step="any" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><p>Pesos em pontos-base (soma 10000; zero desativa o sinal).</p>'+Object.entries(HEALTH_METRICS).map(([k,t])=>'<label>'+esc(t)+'<input id="hr-weight-'+k+'" type="number" step="1" min="0" value="'+esc(p.weights[k])+'"></label>').join('')+'<button class="btn" data-act="hr-save">Salvar política</button></div>');
 const h=await api('growth.predictiveHealth.history',{accountId,offset:healthRiskOffset,limit:20});
 const history=card('Histórico de estudos','<button class="btn" data-act="hr-prev" '+(healthRiskOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="hr-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 return config+card('Avaliar risco por anúncio','<div id="hr-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Semanas UTC completas, duas semanas de sinais e uma de intervalo para a captura antes da semana alvo. Avaliação retrospectiva com regra fixa; precisão histórica não é probabilidade futura. Devoluções/pedidos é razão de eventos, não coorte. Sem dados suficientes ou sem superar a taxa-base, o risco não é validado. Não realiza ações remotas.</p><label>ID interno do anúncio<input id="hr-listing"></label><label>Início UTC da semana alvo<input id="hr-end" type="date" value="'+esc(new Date().toISOString().slice(0,10))+'"></label><button class="btn" data-act="hr-run">Avaliar e registrar</button></div>')+'<div id="hr-result"></div>'+history;
}
const IMM_LIMITS=[['minAgeDays','Idade mínima (dias)'],['maxAgeHours','Idade máxima da posição (horas)'],['reviewThresholdCents','Capital para revisão (centavos)'],['maxSkus','Máximo de SKUs'],['maxHorizonDays','Horizonte máximo (dias)'],['minMarginPct','Margem mínima (%)']];
let immAccount='',immOffset=0;
async function viewImmobilized(){
 const accountId=state.accountId;if(!accountId)return card('Capital imobilizado','<p>Selecione uma loja.</p>');
 if(immAccount!==accountId){immAccount=accountId;immOffset=0;}
 const cfg=await api('growth.immobilized.get',{accountId}),p=cfg.policy;
 const config=card('Capital imobilizado — política','<div id="imm-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="imm-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+IMM_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="imm-'+k+'" type="number" step="any" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="imm-save">Salvar política</button></div>');
 const h=await api('growth.immobilized.history',{accountId,offset:immOffset,limit:20});
 const history=card('Histórico de estudos','<button class="btn" data-act="imm-prev" '+(immOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="imm-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const example=[{skuId:'ID interno',positionRevision:'UUID da posição E27',reference:'Inventário conferido',lots:[{lotKey:'LOTE-1',receivedOn:'2025-01-01',units:10}],scenario:{units:5,horizonDays:30,netPriceCents:5000,otherCostsPerUnitCents:1000,allOtherCostsConfirmed:true}}];
 return config+card('Lotes e cenário de giro','<div id="imm-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Cadastre primeiro a posição única e o custo vigente em Capital em estoque (E27). Copie o ID do SKU e a revisão da posição. Informe todos os lotes restantes na data da posição, não compras históricas já vendidas. Idade por data UTC; custo vigente, não custo histórico. Cenário opcional, sem previsão de vendas. Valores em centavos.</p><label>Itens em JSON<textarea id="imm-items" rows="12" placeholder="'+esc(JSON.stringify(example,null,2))+'"></textarea></label><label><input id="imm-complete" type="checkbox"> Confirmei todos os lotes restantes por SKU na posição referenciada</label><label><input id="imm-distinct" type="checkbox"> Confirmei lotes e saldos distintos</label><button class="btn" data-act="imm-run">Analisar e registrar</button></div>')+'<div id="imm-result"></div>'+history;
}
const REP_METRICS={complaints:'Pedidos com reclamação (%)',sellerCancellations:'Cancelamentos do vendedor (%)',lateDispatch:'Despachos atrasados (%)',responseWithinSla:'Respostas no SLA (%)',rating:'Avaliação média (1–5)'};
let repAccount='',repOffset=0;
async function viewReputation(){
 const accountId=state.accountId;if(!accountId)return card('Reputação','<p>Selecione uma loja.</p>');
 if(repAccount!==accountId){repAccount=accountId;repOffset=0;}
 const cfg=await api('growth.reputation.get',{accountId}),p=cfg.policy;
 const config=card('Reputação — política','<div id="rep-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="rep-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><label>Máximo de dias por janela<input id="rep-days" type="number" value="'+esc(p.maxDays)+'"></label><p>Limiares internos, não regras oficiais da plataforma. Piora em pontos percentuais ou estrelas. Reclamações, cancelamentos e atrasos: menor é melhor; SLA e estrelas: maior é melhor.</p>'+table(['Indicador','Ativo','Amostra mínima','Limiar crítico','Piora mínima'],Object.entries(REP_METRICS).map(([k,t])=>'<tr><td>'+esc(t)+'</td><td><input id="rep-'+k+'-enabled" aria-label="'+esc(t+' — Ativo')+'" type="checkbox" '+(p.rules[k].enabled?'checked':'')+'></td>'+['minSample','critical','minDeterioration'].map(f=>'<td><input id="rep-'+k+'-'+f+'" aria-label="'+esc(t+' — '+({minSample:'Amostra mínima',critical:'Limiar crítico',minDeterioration:'Piora mínima'})[f])+'" type="number" step="any" min="0" value="'+esc(p.rules[k][f])+'"></td>').join('')+'</tr>'))+'<button class="btn" data-act="rep-save">Salvar política</button></div>');
 const h=await api('growth.reputation.history',{accountId,offset:repOffset,limit:20});
 const history=card('Histórico de estudos','<button class="btn" data-act="rep-prev" '+(repOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="rep-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const example={complaints:{numerator:3,denominator:100},sellerCancellations:{numerator:1,denominator:100},lateDispatch:{numerator:2,denominator:80},responseWithinSla:{numerator:18,denominator:20},rating:{numerator:95,denominator:20}};
 const fields=(k,t)=>'<fieldset><legend>'+esc(t)+'</legend><label>Início UTC<input id="rep-'+k+'-from" type="date"></label><label>Fim exclusivo<input id="rep-'+k+'-to" type="date"></label><label>Referência agregada<input id="rep-'+k+'-reference"></label><label>Métricas em JSON<textarea id="rep-'+k+'-metrics" rows="9" placeholder="'+esc(JSON.stringify(example,null,2))+'"></textarea></label></fieldset>';
 return config+card('Comparar reputação e atendimento','<div id="rep-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Janelas consecutivas iguais. Dados agregados declarados sem informações de compradores. Para cada indicador, numerador e denominador referem-se ao mesmo conjunto elegível; reclamações contam pedidos distintos com reclamação, não eventos. Avaliação: soma das estrelas inteiras / quantidade. Omita indicadores desconhecidos. Zero só se observado. SLA comum para os dois períodos.</p><label>Escopo<input id="rep-scope"></label><label>Método<input id="rep-method"></label><label>SLA em horas (obrigatório se informado indicador de resposta)<input id="rep-sla" type="number" step="any"></label>'+fields('previous','Anterior')+fields('current','Atual')+'<label><input id="rep-comparable" type="checkbox"> Confirmei definições, escopo e metodologia equivalentes</label><label><input id="rep-complete" type="checkbox"> Confirmei agregados completos por indicador informado, sem duplicidades</label><button class="btn" data-act="rep-run">Analisar e registrar</button></div>')+'<div id="rep-result"></div>'+history;
}
const FREIGHT_LIMITS=[['maxDays','Máximo de dias'],['minOrders','Pedidos mínimos por grupo'],['maxGroups','Máximo de grupos'],['maxAdjustmentBps','Ajuste máximo (pontos-base)'],['minGapCents','Diferença relevante (centavos/pedido)']];
let freightAccount='',freightOffset=0;
const freightRegions={N:'Norte',NE:'Nordeste',CO:'Centro-Oeste',SE:'Sudeste',S:'Sul'},freightModes={STANDARD:'Normal',EXPRESS:'Expresso',PICKUP:'Retirada',OTHER:'Outra'};
const freightOptions=o=>Object.entries(o).map(([k,v])=>'<option value="'+esc(k)+'">'+esc(v)+'</option>').join('');
async function viewFreight(){
 const accountId=state.accountId;if(!accountId)return card('Inteligência de frete','<p>Selecione uma loja.</p>');
 if(freightAccount!==accountId){freightAccount=accountId;freightOffset=0;}
 const cfg=await api('growth.freight.get',{accountId}),p=cfg.policy;
 const config=card('Frete — política','<div id="freight-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="freight-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+FREIGHT_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="freight-'+k+'" type="number" step="1" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="freight-save">Salvar política</button></div>');
 const h=await api('growth.freight.history',{accountId,offset:freightOffset,limit:20});
 const history=card('Histórico de estudos','<button class="btn" data-act="freight-prev" '+(freightOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="freight-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const example=[{region:'SE',mode:'STANDARD',orders:20,netRevenueCents:200000,sellerFreightCents:20000,otherCostsCents:140000,reference:'Relatório agregado'},{region:'SE',mode:'EXPRESS',orders:20,netRevenueCents:200000,sellerFreightCents:30000,otherCostsCents:140000,reference:'Relatório agregado'}];
 return config+card('Comparar grupos de frete','<div id="freight-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Dados agregados declarados, sem CEP ou endereço. Mesmo anúncio, período e método. Receita líquida deve incluir eventual frete recebido; custo de frete do vendedor separado de todos os outros custos efetivos. Cenário altera apenas custo de frete: volume e receita fixos. 100 pontos-base = 1%. Não mede causalidade ou conciliação automática.</p><label>ID interno do anúncio<input id="freight-listing"></label><label>Início UTC<input id="freight-from" type="date"></label><label>Fim exclusivo<input id="freight-to" type="date"></label><label>Escopo<input id="freight-scope"></label><label>Método<input id="freight-method"></label><label>Região de referência<select id="freight-region">'+freightOptions(freightRegions)+'</select></label><label>Modalidade de referência<select id="freight-mode">'+freightOptions(freightModes)+'</select></label><label>Ajuste do custo do frete (pontos-base; negativo reduz)<input id="freight-adjustment" type="number" step="1" value="0"></label><label>Grupos em JSON (regiões N, NE, CO, SE, S; modalidades STANDARD, EXPRESS, PICKUP, OTHER)<textarea id="freight-groups" rows="10" placeholder="'+esc(JSON.stringify(example,null,2))+'"></textarea></label><label><input id="freight-comparable" type="checkbox"> Confirmei período, escopo e metodologia equivalentes</label><label><input id="freight-costs" type="checkbox"> Confirmei todos os custos sem dupla contagem</label><label><input id="freight-distinct" type="checkbox"> Confirmei grupos distintos de pedidos efetivos e agregados completos</label><button class="btn" data-act="freight-run">Comparar e registrar</button></div>')+'<div id="freight-result"></div>'+history;
}
const SEASON_LIMITS=[['cycleWeeks','Semanas por ciclo'],['trainingCycles','Ciclos de treino'],['backtestCycles','Ciclos de teste'],['minCycleUnits','Unidades mínimas por ciclo'],['maxWapePct','WAPE máximo (%)'],['minImprovementPp','Melhoria mínima (p.p.)'],['minPhaseDeviationPct','Desvio de fase mínimo (%)']];
let seasonAccount='',seasonOffset=0;
async function viewSeasonality(){
 const accountId=state.accountId;if(!accountId)return card('Sazonalidade','<p>Selecione uma loja.</p>');
 if(seasonAccount!==accountId){seasonAccount=accountId;seasonOffset=0;}
 const cfg=await api('growth.seasonality.get',{accountId}),p=cfg.policy;
 const config=card('Sazonalidade — política','<div id="season-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="season-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+SEASON_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="season-'+k+'" type="number" step="any" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="season-save">Salvar política</button></div>');
 const h=await api('growth.seasonality.history',{accountId,offset:seasonOffset,limit:20});
 const history=card('Histórico de estudos','<button class="btn" data-act="season-prev" '+(seasonOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="season-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 return config+card('Analisar ciclos semanais','<div id="season-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Utiliza unidades vendidas por anúncio, semanas UTC completas e filtros idênticos. O ciclo é relativo à data final; 52 semanas não equivalem ao ano civil. Ausência não vira zero. Teste retrospectivo por ciclos completos contra média não sazonal, não previsão ou efeito de feriado.</p><label>ID interno do anúncio<input id="season-listing"></label><label>Fim UTC exclusivo<input id="season-end" type="date" value="'+esc(new Date().toISOString().slice(0,10))+'"></label><button class="btn" data-act="season-run">Analisar e registrar</button></div>')+'<div id="season-result"></div>'+history;
}
const BENCH_LIMITS=[['maxDays','Máximo de dias'],['minPeers','Pares mínimos'],['maxPeers','Pares máximos'],['minVisits','Visitas mínimas'],['minOrders','Pedidos mínimos'],['minNetRevenueCents','Receita líquida mínima (centavos)'],['minGapPp','Diferença relevante (p.p.)']];
let benchAccount='',benchOffset=0;
async function viewBenchmark(){
 const accountId=state.accountId;if(!accountId)return card('Benchmark competitivo','<p>Selecione uma loja.</p>');
 if(benchAccount!==accountId){benchAccount=accountId;benchOffset=0;}
 const cfg=await api('growth.benchmark.get',{accountId}),p=cfg.policy;
 const config=card('Benchmark — política','<div id="bench-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="bench-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+BENCH_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="bench-'+k+'" type="number" step="any" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="bench-save">Salvar política</button></div>');
 const h=await api('growth.benchmark.history',{accountId,offset:benchOffset,limit:20});
 const history=card('Histórico de comparações','<button class="btn" data-act="bench-prev" '+(benchOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="bench-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Registro'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify(x.after,null,2))+'</pre></details></td></tr>'),'Sem histórico.'));
 if(!p.enabled)return config+history;
 const form=card('Comparar com referências externas','<div id="bench-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Selecione um anúncio e um período UTC fechado (fim exclusivo), filtros exatos da captura local sem datas, mesma categoria, canal, escopo e metodologia para todos os pares. Informe somente referências legítimas e dados não pessoais. Conversão: pedidos/visitas; margem: lucro efetivo/receita líquida, ambos em centavos e custos completos; devoluções: eventos/pedidos, não taxa de coorte. Os pares são declarados, não verificados externamente. A amostra não representa o mercado.</p><label>ID interno do anúncio<input id="bench-listing"></label><label>Métrica<select id="bench-metric"><option value="conversion">Conversão</option><option value="margin">Margem</option><option value="returnBurden">Devoluções / pedidos</option></select></label><label>Início<input id="bench-from" type="date"></label><label>Fim exclusivo<input id="bench-to" type="date"></label><label>Filtros (chave=valor separados por |)<input id="bench-filters"></label><label>Escopo<input id="bench-scope"></label><label>Método<input id="bench-method"></label><label>Pares em JSON (peerKey, numerator, denominator, reference)<textarea id="bench-peers" rows="7" placeholder="'+esc(JSON.stringify([{peerKey:'par-A',numerator:2,denominator:100,reference:'relatório de referência'}],null,2))+'"></textarea></label><label><input id="bench-comparable" type="checkbox"> Confirmei períodos, metodologia, escopo e definição da métrica equivalentes</label><label><input id="bench-distinct" type="checkbox"> Confirmei pares distintos e externos à loja</label><button class="btn" data-act="bench-run">Comparar e registrar</button></div>');
 return config+form+'<div id="bench-result"></div>'+history;
}
const STRENGTH_LIMITS=[['days','Dias por janela'],['maxListings','Máximo de anúncios'],['minOrders','Pedidos mínimos'],['minVisits','Visitas mínimas'],['minCoverageBps','Cobertura mínima (pontos-base)']];
const STRENGTH_METRICS={conversion:'Conversão pedidos/visitas (%)',margin:'Margem conciliada (%)',orderGrowth:'Variação de pedidos (%)',returnBurden:'Eventos de devolução / pedidos (%)',buyBox:'Participação amostral Buy Box (%)'};
let strengthAccount='',strengthEnd='',strengthListing='',strengthOffset=0;
async function viewStrength(){
 const accountId=state.accountId;if(!accountId)return card('Força comercial','<p>Selecione uma loja.</p>');
 if(strengthAccount!==accountId){strengthAccount=accountId;strengthEnd='';strengthListing='';strengthOffset=0;}
 const end=strengthEnd||new Date().toISOString().slice(0,10),cfg=await api('growth.strength.get',{accountId}),p=cfg.policy;
 const config=card('Índice de força comercial — política','<div id="strength-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="strength-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+STRENGTH_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="strength-'+k+'" type="number" min="0" step="1" value="'+esc(p[k])+'"></label>').join('')+'</div><p>Pesos em pontos-base: 100 = 1%, soma 10000. Peso zero exclui indicador. Valores entre ruim e bom recebem nota linear de 0 a 100, limitada nas extremidades. Devoluções: menor é melhor. Cobertura parcial só se autorizada pelo limite, com renormalização.</p>'+table(['Indicador','Peso','Ruim (nota 0)','Bom (nota 100)'],Object.entries(STRENGTH_METRICS).map(([k,t])=>'<tr><td>'+esc(t)+'</td>'+['weightBps','poor','good'].map(f=>'<td><input id="strength-'+k+'-'+f+'" aria-label="'+esc(t+' — '+({weightBps:'Peso em pontos-base',poor:'Ruim (nota 0)',good:'Bom (nota 100)'})[f])+'" type="number" step="any" value="'+esc(p.rules[k][f])+'"></td>').join('')+'</tr>'))+'<button class="btn" data-act="strength-save">Salvar política</button></div>');
 if(!p.enabled)return config;
 const r=await api('growth.strength.report',{accountId,end,listingId:strengthListing||undefined,offset:strengthOffset,limit:50}),f=v=>v===null||v===undefined?'—':num(v,2);
 return config+card('Composição do índice comercial','<p>Nota de 0 a 100 conforme critérios locais, não ranking absoluto do mercado. Compare somente notas com a mesma composição, filtros, período e contexto. Devoluções/pedidos é razão de eventos do período, não taxa de uma coorte de pedidos. Buy Box opcional exige módulo ativo, mesma janela e contexto único; não representa market share. Dados ausentes não viram zero.</p><label>Fim UTC exclusivo<input id="strength-end" type="date" value="'+esc(end)+'"></label><label>ID interno de anúncio (opcional)<input id="strength-listing" value="'+esc(strengthListing)+'"></label><button class="btn" data-act="strength-filter">Consultar</button><p>'+num(r.availableListings)+' / '+num(r.totalListings)+' anúncios'+(r.truncated?' (limite de exibição)':'')+'</p><button class="btn" data-act="strength-prev" '+(strengthOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="strength-next" '+(strengthOffset+50>=r.availableListings?'disabled':'')+'>Próximo</button>'+table(['Anúncio','Nota / 100','Cobertura %','Situação','Composição e evidências'],r.rows.map(x=>'<tr><td>'+esc(x.title||x.externalId)+'<br>'+esc(x.listingId)+'</td><td>'+f(x.score)+'</td><td>'+f(x.coveragePct)+'</td><td>'+esc(({FULL_COVERAGE:'Completa',PARTIAL_COVERAGE:'Parcial',INSUFFICIENT_EVIDENCE:'Insuficiente'})[x.status]||x.status)+'</td><td><details><summary>Ver indicadores</summary>'+table(['Indicador','Valor','Peso %','Nota','Pontos','Motivo / evidências'],x.components.map(c=>'<tr><td>'+esc(STRENGTH_METRICS[c.metric])+'</td><td>'+f(c.value)+'</td><td>'+f(c.weightBps/100)+'</td><td>'+f(c.normalized)+'</td><td>'+f(c.weightedPoints)+'</td><td>'+esc(c.weightBps===0?'Excluído por política':c.reason||'Disponível')+'<br>'+esc(c.evidenceIds.join(', '))+'</td></tr>'))+'<pre>'+esc(JSON.stringify({filterSignature:x.filterSignature,buyBoxContext:x.buyBoxContext,comparisonKey:x.comparisonKey},null,2))+'</pre></details></td></tr>'),'Sem anúncios.'));
}
const BUY_BOX_LIMITS=[['days','Dias por janela'],['maxRecords','Máximo de registros ativos'],['minSamples','Ofertas destacadas mínimas por janela'],['minDistinctDays','Dias distintos mínimos com oferta'],['minChangePp','Variação relevante (p.p.)'],['minTotalGapCents','Diferença mínima de preço total (centavos)']];
let buyBoxAccount='',buyBoxEnd='',buyBoxOffset=0,buyBoxHistoryOffset=0;
async function viewBuyBox(){
 const accountId=state.accountId;if(!accountId)return card('Buy Box','<p>Selecione uma loja.</p>');
 if(buyBoxAccount!==accountId){buyBoxAccount=accountId;buyBoxEnd='';buyBoxOffset=0;buyBoxHistoryOffset=0;}
 const cfg=await api('growth.buyBox.get',{accountId}),p=cfg.policy,end=buyBoxEnd||new Date().toISOString().slice(0,10);
 const policy=card('Buy Box — política','<div id="buy-box-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="buy-box-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+BUY_BOX_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="buy-box-'+k+'" type="number" step="any" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="buy-box-policy">Salvar política</button></div>');
 const records=[...cfg.records].sort((a,b)=>b.observation.capturedAt.localeCompare(a.observation.capturedAt));
 const history=card('Observações ativas — '+num(records.length),'<button class="btn" data-act="buy-box-history-prev" '+(buyBoxHistoryOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="buy-box-history-next" '+(buyBoxHistoryOffset+20>=records.length?'disabled':'')+'>Próximo</button>'+table(['Anúncio / captura','Oferta destacada','Usuário / evidência','Ações'],records.slice(buyBoxHistoryOffset,buyBoxHistoryOffset+20).map(x=>'<tr><td>'+esc(x.observation.listingId)+'<br>'+esc(x.observation.capturedAt)+'</td><td>'+esc(x.observation.winnerId||'Nenhuma explicitamente observada')+'</td><td>'+esc(x.createdBy)+'<details><summary>Detalhes</summary><pre>'+esc(JSON.stringify(x,null,2))+'</pre></details></td><td><button class="btn" data-act="buy-box-revoke" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'" data-id="'+esc(x.id)+'">Revogar</button></td></tr>'),'Sem observações.'));
 if(!p.enabled)return policy+history;
 const offer=(side,title)=>'<h3>'+esc(title)+'</h3><div class="form-grid"><label>Preço (centavos)<input id="buy-box-'+side+'-priceCents" type="number" min="0" step="1"></label><label>Frete (centavos)<input id="buy-box-'+side+'-shippingCents" type="number" min="0" step="1"></label><label>Estoque<select id="buy-box-'+side+'-stock"><option value="UNKNOWN">Desconhecido</option><option value="AVAILABLE">Disponível</option><option value="UNAVAILABLE">Indisponível</option></select></label><label>Prazo (dias)<input id="buy-box-'+side+'-deliveryDays" type="number" min="0" step="1"></label></div>';
 const form=card('Registrar oferta em destaque','<div id="buy-box-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Registre somente uma oferta destacada explicitamente observada na plataforma ou ausência explicitamente constatada. Não use a primeira posição de busca como substituto. Contexto deve identificar produto/oferta, região, dispositivo, condição e modalidade comparáveis, sem dados pessoais. Campos numéricos vazios = desconhecidos, zero somente se observado.</p><label>ID interno do anúncio próprio<input id="buy-box-listing"></label><label>Contexto<input id="buy-box-scope"></label><label>Método<input id="buy-box-method"></label><label>Captura UTC (ISO 8601)<input id="buy-box-at" value="'+esc(new Date().toISOString())+'"></label><label>Referência da evidência<input id="buy-box-reference"></label><label>ID externo da oferta destacada<input id="buy-box-winner"></label><label><input id="buy-box-none" type="checkbox"> Confirmei ausência explícita de oferta destacada</label>'+offer('own','Oferta própria')+offer('winner','Oferta destacada')+'<label><input id="buy-box-featured" type="checkbox"> Confirmei a oferta destacada ou ausência explícita</label><label><input id="buy-box-context" type="checkbox"> Confirmei mesmo contexto e identificação da oferta</label><button class="btn" data-act="buy-box-record">Registrar observação</button></div>');
 const r=await api('growth.buyBox.report',{accountId,end,offset:buyBoxOffset,limit:20}),f=v=>v===null||v===undefined?'—':num(v,2),money=v=>v===null||v===undefined?'—':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const labels={OBSERVED_GAIN:'Ganho observado',OBSERVED_LOSS:'Perda observada',BELOW_THRESHOLD:'Abaixo do limite',INSUFFICIENT_EVIDENCE:'Evidência insuficiente'},signals={HIGHER_OBSERVED_TOTAL:'Total próprio maior',OWN_UNAVAILABLE:'Oferta própria indisponível',LONGER_OBSERVED_DELIVERY:'Prazo próprio maior',HIGHER_OBSERVED_SHIPPING:'Frete próprio maior'};
 const report=card('Participação amostral na Buy Box','<p>Duas janelas UTC iguais, apenas contextos idênticos. A participação usa capturas com oferta destacada identificada, excluindo ausência explícita; não mede tempo contínuo de domínio nem causalidade. Diferenças são sinais para revisão, sem recomendação automática de preço.</p><label>Fim UTC exclusivo<input id="buy-box-end" type="date" value="'+esc(end)+'"></label><button class="btn" data-act="buy-box-filter">Consultar</button><button class="btn" data-act="buy-box-prev" '+(buyBoxOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="buy-box-next" '+(buyBoxOffset+20>=r.totalGroups?'disabled':'')+'>Próximo</button>'+table(['Anúncio / contexto','Amostras com destaque','Share anterior / atual (%)','Diferença (p.p.)','Ausências','Última diferença total','Sinais / evidências'],r.rows.map(x=>'<tr><td>'+esc(x.listingId)+'<br>'+esc(x.scope)+' · '+esc(x.method)+'</td><td>'+num(x.previous.withFeatured)+' / '+num(x.current.withFeatured)+'</td><td>'+f(x.previous.ownSharePct)+' / '+f(x.current.ownSharePct)+'</td><td>'+f(x.deltaPp)+'</td><td>'+num(x.previous.noFeatured)+' / '+num(x.current.noFeatured)+'</td><td>'+money(x.current.latest?.totalGapCents)+'</td><td>'+esc(labels[x.status]||x.status)+'<br>'+esc((x.current.latest?.signals||[]).map(s=>signals[s]||s).join(' · '))+'<details><summary>Evidências</summary><pre>'+esc(JSON.stringify({previous:x.previous,current:x.current},null,2))+'</pre></details></td></tr>'),'Sem observações nas janelas.'));
 return policy+form+report+history;
}
const SHARE_SEARCH_LIMITS=[['depth','Profundidade top N'],['days','Dias por janela'],['minSamples','Capturas mínimas por janela'],['minDistinctDays','Dias distintos mínimos'],['maxSamples','Máximo de capturas por janela'],['minChangePp','Variação relevante (pontos percentuais)']];
let shareSearchAccount='',shareSearchOffset=0;
async function viewShareSearch(){
 const accountId=state.accountId;if(!accountId)return card('Share of Search','<p>Selecione uma loja.</p>');
 if(shareSearchAccount!==accountId){shareSearchAccount=accountId;shareSearchOffset=0;}
 const cfg=await api('growth.shareSearch.get',{accountId}),p=cfg.config.policy,e=cfg.evidence;
 const config=card('Share of Search — política','<div id="share-search-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.config.revision||'')+'"><label><input id="share-search-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+SHARE_SEARCH_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="share-search-'+k+'" type="number" min="0" step="any" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="share-search-save">Salvar política</button></div>');
 if(!p.enabled)return config;
 const s=e.study||{term:'',end:new Date().toISOString().slice(0,10),method:'',scope:'',reference:'',previousIds:[],currentIds:[]};
 const form=card('Amostras comparáveis','<div id="share-search-study" data-account="'+esc(accountId)+'" data-revision="'+esc(e.revision||'')+'" data-policy="'+esc(cfg.config.revision)+'"><p>Selecione capturas do mesmo termo exato, canal, localização, dispositivo, filtros, ordenação e metodologia. Fim UTC exclusivo; duas janelas iguais. Confirme a identificação própria/terceiros e patrocinada/orgânica. O legado não comprova esses fatores automaticamente. Cada amostra deve conter posições consecutivas de 1 até N; capturas incompletas são excluídas. Alterações de profundidade ou duração revogam o estudo.</p><label>Termo exato<input id="share-search-term" value="'+esc(s.term)+'"></label><label>Fim exclusivo<input id="share-search-end" type="date" value="'+esc(s.end)+'"></label><button class="btn" data-act="share-search-find">Buscar capturas</button><div id="share-search-samples"></div><label>Método<input id="share-search-method" value="'+esc(s.method)+'"></label><label>Escopo<input id="share-search-scope" value="'+esc(s.scope)+'"></label><label>Referência<input id="share-search-reference" value="'+esc(s.reference)+'"></label><label>IDs da janela anterior (um por linha)<textarea id="share-search-prev-ids">'+esc(s.previousIds.join('\n'))+'</textarea></label><label>IDs da janela atual (um por linha)<textarea id="share-search-current-ids">'+esc(s.currentIds.join('\n'))+'</textarea></label><label>Motivo<input id="share-search-reason"></label><label><input type="checkbox" id="share-search-comparable"> Confirmei comparabilidade das capturas</label><label><input type="checkbox" id="share-search-ownership"> Confirmei classificação de propriedade e publicidade</label><button class="btn" data-act="share-search-study-save">Registrar estudo</button> <button class="btn" data-act="share-search-revoke" '+(!e.study?'disabled':'')+'>Revogar</button></div>');
 const r=await api('growth.shareSearch.report',{accountId});if(!r.result)return config+form+card('Resultados','<p>Nenhum estudo registrado.</p>');
 const x=r.result,a=x.previous,b=x.current,f=v=>v===null||v===undefined?'—':num(v,2),metrics=[['Capturas válidas','sampleCount'],['Dias distintos','distinctDays'],['Posições próprias %','ownSlotSharePct'],['Visibilidade ponderada %','weightedSharePct'],['Presença top 3 %','top3PresencePct'],['Presença top '+Math.min(p.depth,10)+' %','top10PresencePct'],['Participação orgânica %','ownOrganicSharePct'],['Participação patrocinada %','ownPaidSharePct']];
 const labels={VISIBILITY_GAIN:'Ganho de visibilidade',VISIBILITY_LOSS:'Perda de visibilidade',BELOW_THRESHOLD:'Abaixo do limite de variação',INSUFFICIENT_EVIDENCE:'Evidência insuficiente'};
 const rivals=(title,v)=>card(title,table(['ID externo de terceiro','Capturas com presença','Presença %'],v.thirdPartyListings.map(y=>'<tr><td>'+esc(y.externalId)+'</td><td>'+num(y.presences)+'</td><td>'+f(y.presencePct)+'</td></tr>'),'Sem amostra elegível.'));
 return config+form+card('Visibilidade observada — '+esc(labels[x.status]||x.status),'<p>Variação ponderada: '+f(x.weightedDeltaPp)+' p.p. · Top '+num(x.depth)+'. Não é participação de mercado, volume de busca ou prova de causalidade.</p>'+table(['Indicador','Anterior','Atual'],metrics.map(([t,k])=>'<tr><td>'+esc(t)+'</td><td>'+f(a[k])+'</td><td>'+f(b[k])+'</td></tr>'))+'<details><summary>Capturas excluídas e evidências</summary><pre>'+esc(JSON.stringify({previousRejected:x.previousRejectedIds,currentRejected:x.currentRejectedIds,evidence:x.evidence},null,2))+'</pre></details>')+rivals('Terceiros mais presentes — anterior',a)+rivals('Terceiros mais presentes — atual',b);
}
const SEARCH_SIM_LIMITS=[['maxSearches','Máximo de buscas'],['maxPosition','Maior posição permitida'],['maxAlternatives','Máximo de alternativas'],['maxRevenueCents','Receita máxima (centavos)'],['maxStockUnits','Estoque máximo (unidades)'],['sensitivityPct','Sensibilidade (%)']];
const SEARCH_SIM_FIELDS=[['position','Posição hipotética'],['exposureBps','Exposição (pontos-base)'],['ctrBps','CTR (pontos-base)'],['conversionBps','Conversão (pontos-base)']];
let searchSimAccount='',searchSimCount=1;
function searchSimRow(id,label){
 return '<div class="form-grid"><label>Nome<input id="search-sim-'+id+'-label" value="'+esc(label)+'"></label>'+SEARCH_SIM_FIELDS.map(([k,t])=>'<label>'+esc(t)+'<input id="search-sim-'+id+'-'+k+'" type="number" step="1" min="0"></label>').join('')+'</div>';
}
async function viewSearchSimulator(){
 const accountId=state.accountId;if(!accountId)return card('Simulador de busca','<p>Selecione uma loja.</p>');
 if(searchSimAccount!==accountId){searchSimAccount=accountId;searchSimCount=1;}
 const cfg=await api('growth.searchSimulator.get',{accountId}),p=cfg.policy;
 const config=card('Simulador de busca — política','<div id="search-sim-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="search-sim-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+SEARCH_SIM_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="search-sim-'+k+'" type="number" min="0" step="1" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="search-sim-save">Salvar política</button></div>');
 if(!p.enabled)return config;
 searchSimCount=Math.min(searchSimCount,p.maxAlternatives);
 return config+card('Cenários de posicionamento','<div id="search-sim-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'" data-max="'+esc(p.maxAlternatives)+'"><p>Hipóteses para um único termo, anúncio e mesmo escopo de busca. Exposição = proporção de buscas com uma impressão do anúncio; CTR = cliques/impressões; conversão = pedidos/cliques. 100 pontos-base = 1%. A posição é somente uma hipótese informada: não determina taxas nem garante ranking. Alternativas independentes, não aditivas. O ticket por pedido é constante; estoque total do período sem reposição implícita. Não é previsão, lucro nem coleta de busca real.</p><label>ID interno do anúncio<input id="search-sim-listing"></label><label>Termo<input id="search-sim-term"></label><label>Escopo (canal, local, dispositivo, tipo de busca)<input id="search-sim-scope"></label><label>Referência das premissas<input id="search-sim-reference"></label><div class="form-grid">'+[['days','Dias'],['searches','Buscas no período'],['stockUnits','Estoque em unidades'],['unitsPerOrder','Unidades por pedido'],['ticketCents','Ticket por pedido (centavos)']].map(([k,t])=>'<label>'+esc(t)+'<input id="search-sim-'+k+'" type="number" min="0" step="1"></label>').join('')+'</div><h3>Base</h3>'+searchSimRow('base','Base')+'<h3>Alternativas</h3><div id="search-sim-alternatives">'+Array.from({length:searchSimCount},(_,i)=>searchSimRow('alt'+i,'Alternativa '+(i+1))).join('')+'</div><button class="btn" data-act="search-sim-add">Adicionar alternativa</button> <button class="btn" data-act="search-sim-remove">Remover última</button><label><input type="checkbox" id="search-sim-confirmed"> Confirmei as premissas e o mesmo escopo</label><button class="btn primary" data-act="search-sim-run">Simular e registrar</button></div>')+'<div id="search-sim-result"></div>';
}
const LAUNCH_INTEL_LIMITS=[['windowDays','Dias por janela'],['maxListings','Máximo de anúncios'],['minOrders','Pedidos mínimos por janela'],['minMarginBps','Margem mínima (pontos-base; 100 = 1%)'],['minGrowthPct','Crescimento mínimo de unidades (%)'],['minCohortListings','Anúncios mínimos por coorte']];
const LAUNCH_INTEL_STATUS={AWAITING_FIRST_WINDOW:'Aguardando primeira janela',AWAITING_SECOND_WINDOW:'Aguardando segunda janela',INSUFFICIENT_EVIDENCE:'Sem evidência',INCOMPATIBLE_OR_MISSING_WINDOWS:'Janelas incompatíveis ou ausentes',INSUFFICIENT_SAMPLE:'Amostra insuficiente',PROFIT_NOT_RECONCILED:'Lucro não conciliado',OBSERVED_LOSS:'Prejuízo observado',GROWTH_AND_MARGIN_SIGNAL:'Sinal de crescimento e margem',REVIEW_DECLINE:'Revisar queda',BELOW_THRESHOLDS:'Abaixo dos limites'};
let launchIntelAccount='',launchIntelOffset=0;
async function viewLaunchIntel(){
 const accountId=state.accountId;if(!accountId)return card('Inteligência de lançamentos','<p>Selecione uma loja.</p>');
 if(launchIntelAccount!==accountId){launchIntelAccount=accountId;launchIntelOffset=0;}
 const cfg=await api('growth.launchIntel.get',{accountId}),p=cfg.policy;
 const config=card('Lançamentos — política','<div id="launch-intel-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="launch-intel-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+LAUNCH_INTEL_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="launch-intel-'+k+'" type="number" step="any" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="launch-intel-policy">Salvar política</button></div>');
 if(!p.enabled)return config;
 const r=await api('growth.launchIntel.report',{accountId,offset:launchIntelOffset,limit:20});
 const edit=card('Registrar lançamento','<div id="launch-intel-edit" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'" data-id=""><p>Informe a data UTC efetiva de lançamento do anúncio, não a criação do cadastro. Confirme o escopo e a referência; não envie dados pessoais. As duas janelas começam nessa data e não se sobrepõem.</p><label>ID interno do anúncio<input id="launch-intel-listing"></label><label>Data UTC<input id="launch-intel-date" type="date"></label><label>Referência<input id="launch-intel-reference"></label><label>Motivo da alteração<input id="launch-intel-reason"></label><label><input id="launch-intel-confirmed" type="checkbox"> Confirmei a data efetiva e o escopo</label><button class="btn" data-act="launch-intel-save">Salvar</button> <button class="btn" data-act="launch-intel-clear">Novo lançamento</button></div>');
 const money=v=>v===null||v===undefined?'—':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),f=v=>v===null||v===undefined?'—':num(v,2);
 const report=card('Desempenho por idade comercial','<p>Janelas UTC fechadas, captura primária com período explícito e filtros idênticos. Lucro somente com receita líquida conciliada e custos confirmados. Métricas do anúncio não comprovam estreia do produto nem efeito causal. Registros de lançamento são declarados pelo operador. Não some pedidos entre anúncios como compradores únicos.</p><button class="btn" data-act="launch-intel-prev" '+(launchIntelOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="launch-intel-next" '+(launchIntelOffset+20>=r.totalListings?'disabled':'')+'>Próximo</button>'+table(['Anúncio / idade','Janelas 1 / 2','Unidades','Pedidos / conversão %','Lucro','Margem %','Crescimento unidades %','Situação / evidência','Ações'],r.rows.map(x=>{
 const l=x.launch,a=x.first,b=x.second,attrs=' data-account="'+esc(accountId)+'" data-revision="'+esc(r.revision)+'" data-id="'+esc(x.id)+'"';
 return '<tr><td>'+esc(l.listingId)+'<br>'+esc(l.date)+' · '+num(x.ageDays)+' dias</td><td>'+esc(x.windows.map(w=>w.from+' / '+w.to).join(' · '))+'</td><td>'+f(a?.units)+' / '+f(b?.units)+'</td><td>'+f(a?.orders)+' / '+f(b?.orders)+'<br>'+f(a?.conversionPct)+' / '+f(b?.conversionPct)+'</td><td>'+money(a?.profitCents)+' / '+money(b?.profitCents)+'</td><td>'+f(a?.marginPct)+' / '+f(b?.marginPct)+'</td><td>'+f(x.unitGrowthPct)+'</td><td>'+esc(LAUNCH_INTEL_STATUS[x.status]||x.status)+'<details><summary>Evidências</summary><pre>'+esc(JSON.stringify({launch:l,first:a,second:b,updatedBy:x.updatedBy},null,2))+'</pre></details></td><td><button class="btn" data-act="launch-intel-edit"'+attrs+' data-launch="'+esc(JSON.stringify(l))+'">Editar</button> <button class="btn" data-act="launch-intel-remove"'+attrs+'>Revogar</button></td></tr>';
 }),'Sem lançamentos registrados.'));
 const cohorts=card('Coortes mensais de lançamentos','<p>Medianas por anúncio com duas janelas completas, amostra mínima e lucro conciliado. Agrupamento por mês UTC de lançamento e assinatura de filtros; não agrega vendas como total da loja. Coortes podem ter viés de seleção.</p>'+table(['Mês','Filtros','Anúncios elegíveis','Mediana unidades 1 / 2','Mediana margem 2 (%)','Mediana lucro 2','Situação'],r.cohorts.map(c=>'<tr><td>'+esc(c.month)+'</td><td>'+esc(c.signature)+'</td><td>'+num(c.listingCount)+'</td><td>'+f(c.medianFirstUnits)+' / '+f(c.medianSecondUnits)+'</td><td>'+f(c.medianSecondMarginPct)+'</td><td>'+money(c.medianSecondProfitCents)+'</td><td>'+esc(c.status==='AVAILABLE'?'Disponível':'Coorte insuficiente')+'</td></tr>'),'Sem coortes elegíveis.'));
 return config+edit+report+cohorts;
}
const STRATEGY_LIMITS=[['maxStudies','Máximo de estudos'],['maxWindowDays','Máximo de dias por janela'],['maxWashoutDays','Máximo de dias de espera após ação'],['minOrders','Pedidos mínimos por janela'],['minProfitDeltaCents','Melhora mínima do lucro (centavos)'],['minAfterMarginBps','Margem posterior mínima (pontos-base; 100 = 1%)']];
const STRATEGY_KINDS={PRICE:'Preço',ADS:'Publicidade',CONTENT:'Conteúdo',PROMOTION:'Promoção',ASSORTMENT:'Sortimento',OPERATIONS:'Operações',OTHER:'Outra'};
const STRATEGY_STATUS={AWAITING_CLOSED_WINDOW:'Aguardando janela encerrada',INCOMPATIBLE_OR_MISSING_WINDOWS:'Recortes ausentes ou incompatíveis',INSUFFICIENT_ORDERS:'Pedidos insuficientes',PROFIT_NOT_RECONCILED:'Lucro não conciliado',VALUE_OUT_OF_RANGE:'Valor fora da faixa',OBSERVED_LOSS:'Prejuízo observado',OBSERVED_PROFIT_DECLINE:'Redução de lucro observada',OBSERVED_PROFIT_IMPROVEMENT:'Melhora de lucro observada',BELOW_IMPROVEMENT_THRESHOLDS:'Abaixo dos critérios de melhora'};
let strategyAccount='',strategyOffset=0,strategyHistoryOffset=0;
async function viewStrategyMemory(){
 const accountId=state.accountId;if(!accountId)return card('Memória de estratégias','<p>Selecione uma loja.</p>');
 if(strategyAccount!==accountId){strategyAccount=accountId;strategyOffset=0;strategyHistoryOffset=0;}
 const cfg=await api('growth.strategy.get',{accountId}),p=cfg.policy;
 const config=card('Memória de estratégias — política','<div id="strategy-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="strategy-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+STRATEGY_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="strategy-'+k+'" type="number" step="1" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="strategy-save-policy">Salvar política</button></div>');
 const h=await api('growth.strategy.history',{accountId,offset:strategyHistoryOffset,limit:20});
 const history=card('Histórico auditado','<button class="btn" data-act="strategy-history-prev" '+(strategyHistoryOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="strategy-history-next" '+(!h.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Evidência preservada'],h.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver registro</summary><pre>'+esc(JSON.stringify({before:x.before,after:x.after},null,2))+'</pre></details></td></tr>'),'Sem registros.'));
 if(!p.enabled)return config+history;
 const r=await api('growth.strategy.report',{accountId,offset:strategyOffset,limit:20});
 const edit=card('Cadastrar estratégia','<div id="strategy-edit" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'" data-id=""><p>Informe ação efetivamente realizada e seu anúncio interno. O dia da ação e os dias de espera ficam fora da comparação. Informe fatores externos conhecidos (por exemplo Black Friday, estoque, concorrência) e confirme que todos os custos da ação estão incluídos nos registros financeiros, sem duplicação. Não envie dados pessoais.</p><label>ID interno do anúncio<input id="strategy-listingId"></label><label>Tipo<select id="strategy-kind">'+Object.entries(STRATEGY_KINDS).map(([k,t])=>'<option value="'+esc(k)+'">'+esc(t)+'</option>').join('')+'</select></label><label>Nome<input id="strategy-label"></label><label>Descrição<textarea id="strategy-description"></textarea></label><label>Referência da ação<input id="strategy-actionReference"></label><label>Data UTC da ação<input id="strategy-actionDate" type="date"></label><label>Dias de cada janela<input id="strategy-windowDays" type="number" value="7" min="1" step="1"></label><label>Dias adicionais de espera<input id="strategy-washoutDays" type="number" value="0" min="0" step="1"></label><label>Fatores externos / limitações<textarea id="strategy-confounders"></textarea></label><label>Motivo da alteração<input id="strategy-reason"></label><label><input id="strategy-scope" type="checkbox"> Confirmei mesmo escopo e método</label><label><input id="strategy-costs" type="checkbox"> Confirmei inclusão dos custos da ação</label><button class="btn" data-act="strategy-save">Salvar estudo</button> <button class="btn" data-act="strategy-clear">Novo estudo</button></div>');
 const money=v=>v===null||v===undefined?'—':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),pct=v=>v===null||v===undefined?'—':num(v,2)+'%';
 const report=card('Resultados observados','<p>Resultados por anúncio, janelas iguais, sem sobreposição e filtros idênticos. Lucro exige conciliação de todos os custos e receita líquida. Melhora observada não prova causalidade nem recomenda executar novamente a estratégia. Estudos não são aditivos. Registrar avaliação preserva as evidências e a política daquele momento.</p><button class="btn" data-act="strategy-prev" '+(strategyOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="strategy-next" '+(strategyOffset+20>=r.totalStudies?'disabled':'')+'>Próximo</button>'+table(['Estratégia / anúncio','Antes / depois','Lucro antes / depois','Diferença','Margem antes / depois','Situação / evidências','Ações'],r.rows.map(x=>{
 const s=x.study,attrs=' data-account="'+esc(accountId)+'" data-revision="'+esc(r.revision)+'" data-id="'+esc(x.id)+'"';
 return '<tr><td>'+esc(s.label)+'<br>'+esc(STRATEGY_KINDS[s.kind])+' · '+esc(s.listingId)+'<br><small>'+esc(s.confounders)+'</small></td><td>'+esc(x.before.from+' / '+x.before.to)+'<br>'+esc(x.after.from+' / '+x.after.to)+'</td><td>'+money(x.beforeOutcome?.profitCents)+' / '+money(x.afterOutcome?.profitCents)+'</td><td>'+money(x.profitDeltaCents)+'</td><td>'+pct(x.beforeMarginPct)+' / '+pct(x.afterMarginPct)+'</td><td>'+esc(STRATEGY_STATUS[x.status]||x.status)+'<details><summary>Evidências</summary><pre>'+esc(JSON.stringify({before:x.beforeOutcome,after:x.afterOutcome},null,2))+'</pre></details></td><td><button class="btn" data-act="strategy-edit"'+attrs+' data-study="'+esc(JSON.stringify(s))+'">Editar</button> <button class="btn" data-act="strategy-remove"'+attrs+'>Revogar</button> <button class="btn" data-act="strategy-evaluate"'+attrs+' '+(x.profitDeltaCents===null?'disabled':'')+'>Registrar avaliação</button></td></tr>';
 }),'Sem estudos.'));
 return config+edit+report+history;
}
const GOAL_LIMITS=[['maxGoals','Máximo de metas'],['maxPeriodDays','Duração máxima em dias'],['paceToleranceBps','Tolerância de atraso (pontos-base; 100 = 1%)']];
const GOAL_METRICS={gmv:'Faturamento bruto (centavos)',netRevenue:'Receita líquida (centavos)',orders:'Pedidos',units:'Unidades',visits:'Visitas'};
const GOAL_STATUS={NOT_STARTED:'Não iniciada',MISSING_EVIDENCE:'Sem evidência exata',BEHIND_PACE:'Abaixo do ritmo',ON_PACE:'Dentro do ritmo',REACHED_EARLY:'Meta atingida antecipadamente',MET:'Meta cumprida',MISSED:'Meta não cumprida'};
let goalsAccount='',goalsAsOf='',goalsHistoryOffset=0;
async function viewCommercialGoals(){
 const accountId=state.accountId;if(!accountId)return card('Metas comerciais','<p>Selecione uma loja.</p>');
 if(goalsAccount!==accountId){goalsAccount=accountId;goalsAsOf='';goalsHistoryOffset=0;}
 const asOf=goalsAsOf||new Date().toISOString().slice(0,10),cfg=await api('growth.goals.get',{accountId}),p=cfg.policy;
 const policy=card('Metas — política','<div id="goals-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="goals-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+GOAL_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="goals-'+k+'" type="number" step="1" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="goals-save-policy">Salvar política</button></div>');
 const history=await api('growth.goals.history',{accountId,offset:goalsHistoryOffset,limit:20});
 const historyCard=card('Histórico de alterações','<button class="btn" data-act="goals-history-prev" '+(goalsHistoryOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="goals-history-next" '+(!history.hasMore?'disabled':'')+'>Próximo</button>'+table(['Data','Usuário','Operação','Antes / depois'],history.rows.map(x=>'<tr><td>'+esc(x.at)+'</td><td>'+esc(x.actor_user_id)+'</td><td>'+esc(x.action)+'</td><td><details><summary>Ver revisão</summary><pre>'+esc(JSON.stringify({before:x.before,after:x.after},null,2))+'</pre></details></td></tr>'),'Sem alterações.'));
 if(!p.enabled)return policy+historyCard;
 const r=await api('growth.goals.report',{accountId,asOf});
 const edit=card('Cadastrar ou editar meta','<div id="goals-edit" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'" data-id=""><p>Use datas UTC com fim exclusivo e selecione a origem dos totais. Para filtros, copie os pares exatos da captura, exceto as datas, separados por |. Vazio corresponde a uma captura sem outros filtros. Não envie dados pessoais.</p><label>Nome<input id="goals-label"></label><label>Métrica<select id="goals-metric">'+Object.entries(GOAL_METRICS).map(([k,t])=>'<option value="'+esc(k)+'">'+esc(t)+'</option>').join('')+'</select></label><label>Página<select id="goals-page"><option value="seller_dashboard">Dashboard</option><option value="seller_orders">Pedidos</option></select></label><label>Início<input id="goals-from" type="date"></label><label>Fim exclusivo<input id="goals-to" type="date"></label><label>Valor alvo (centavos para valores monetários)<input id="goals-target" type="number" min="1" step="1"></label><label>Filtros exatos<input id="goals-filters" placeholder="status=all"></label><label>Referência do escopo<input id="goals-reference"></label><label>Motivo da alteração<input id="goals-reason"></label><label><input type="checkbox" id="goals-confirmed"> Confirmei o escopo, a métrica e os filtros</label><button class="btn" data-act="goals-save">Salvar meta</button> <button class="btn" data-act="goals-clear">Nova meta</button></div>');
 const f=(v,m)=>v===null||v===undefined?'—':m==='gmv'||m==='netRevenue'?(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):num(v,2);
 const body=card('Acompanhamento de metas','<p>Recorte cumulativo desde o início até o último dia completo anterior à data de corte, ou fim da meta. Não soma capturas. Projeção linear é apenas cenário de ritmo constante, não previsão. Metas não são aditivas.</p><label>Corte UTC exclusivo<input id="goals-asof" type="date" value="'+esc(asOf)+'"></label><button class="btn" data-act="goals-filter">Consultar</button>'+table(['Meta / período','Alvo','Realizado','Progresso','Esperado até corte','Restante / dia','Projeção linear','Situação / evidência','Ações'],r.rows.map(x=>{
 const g=x.goal,m=g.metric,attrs=' data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'" data-id="'+esc(x.id)+'"';
 return '<tr><td>'+esc(g.label)+'<br><small>'+esc(g.from+' / '+g.to+' · '+GOAL_METRICS[m])+'</small></td><td>'+f(g.target,m)+'</td><td>'+f(x.actual,m)+'</td><td>'+esc(x.progressPct===null?'—':num(x.progressPct,2)+'%')+(typeof x.progressPct==='number'&&Number.isFinite(x.progressPct)?'<br><progress max="100" value="'+Math.max(0,Math.min(100,x.progressPct))+'" aria-label="Progresso observado da meta"></progress>':'')+'</td><td>'+f(x.expectedToDate,m)+'</td><td>'+f(x.requiredPerDay,m)+'</td><td>'+f(x.linearProjection,m)+'</td><td>'+esc(GOAL_STATUS[x.status]||x.status)+'<br><small>'+esc(x.evidenceId||'')+' '+esc(x.capturedAt||'')+'</small></td><td><button class="btn" data-act="goals-edit"'+attrs+' data-goal="'+esc(JSON.stringify(g))+'">Editar</button> <button class="btn" data-act="goals-remove"'+attrs+'>Revogar</button></td></tr>';
 }),'Nenhuma meta cadastrada.'));
 return policy+edit+body+historyCard;
}
const DIGITAL_LIMITS=[['maxVisits','Máximo de visitas'],['maxStockUnits','Máximo de unidades em estoque'],['maxPriceCents','Preço máximo unitário (centavos)'],['maxAdSpendCents','Ads máximo (centavos)'],['maxRevenueCents','Receita máxima (centavos)'],['minMarginBps','Margem mínima (pontos-base)'],['sensitivityPct','Variação para sensibilidade (%)']];
const DIGITAL_FIELDS=[['visits','Visitas'],['conversionBps','Conversão (pontos-base)'],['unitsPerOrder','Unidades por pedido'],['stockUnits','Estoque em unidades'],['priceCents','Preço unitário (centavos)'],['unitCostCents','Custo unitário (centavos)'],['otherPerOrderCents','Outros custos por pedido (centavos)'],['feeBps','Taxas sobre receita (pontos-base)'],['taxBps','Tributos sobre receita (pontos-base)'],['adSpendCents','Ads total (centavos)'],['fixedCostsCents','Custos fixos do período (centavos)']];
async function viewDigital(){
 const accountId=state.accountId;if(!accountId)return card('Simulador digital','<p>Selecione uma loja.</p>');
 const cfg=await api('growth.digital.get',{accountId}),p=cfg.policy;
 const config=card('Simulador digital — política','<div id="digital-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="digital-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+DIGITAL_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="digital-'+k+'" type="number" step="1" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="digital-save">Salvar política</button></div>');
 if(!p.enabled)return config;
 const scenario=(side,title)=>'<h3>'+esc(title)+'</h3><div class="form-grid">'+DIGITAL_FIELDS.map(([k,t])=>'<label>'+esc(t)+'<input id="digital-'+side+'-'+k+'" type="number" step="1" min="0"></label>').join('')+'</div><label><input type="checkbox" id="digital-'+side+'-confirmed"> Confirmei todos os custos, inclusive embalagem, frete, devoluções e descontos nos campos apropriados</label>';
 return config+card('Comparação de cenários','<div id="digital-input" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision)+'"><p>Todos os valores são premissas declaradas para o mesmo período, não vendas realizadas nem previsão. 100 pontos-base = 1%. Estoque é a capacidade total de unidades do período, sem reposição implícita. Taxas e tributos incidem sobre a receita informada; inclua demais custos e não duplique valores. Conversão gera pedidos inteiros arredondados para baixo; estoque restringe pedidos inteiros.</p><label>Dias do período<input id="digital-days" type="number" min="1" max="365" value="30"></label><label>Referência / premissas<input id="digital-reference"></label>'+scenario('baseline','Cenário base')+scenario('proposal','Cenário proposto')+'<button class="btn" data-act="digital-copy">Copiar base para proposta</button> <button class="btn primary" data-act="digital-run">Simular e registrar</button></div>')+'<div id="digital-result"></div>';
}
const LIFE_LIMITS=[['blockWeeks','Semanas por bloco'],['launchMaxWeeks','Idade máxima de lançamento (semanas)'],['launchMinWeeks','Semanas completas após lançamento'],['minBlockUnits','Unidades mínimas'],['growthPct','Crescimento mínimo (%)'],['declinePct','Queda mínima (%)'],['stabilityPct','Faixa de estabilidade (%)'],['maxProducts','Máximo de produtos']];
const LIFE_LABELS={LAUNCH_SIGNAL:'Lançamento',GROWTH_SIGNAL:'Crescimento',MATURITY_SIGNAL:'Maturidade (estabilidade)',DECLINE_SIGNAL:'Declínio',TRANSITION_OR_MIXED:'Transição / misto',INSUFFICIENT_EVIDENCE:'Evidência insuficiente',INSUFFICIENT_LAUNCH_EVIDENCE:'Histórico de lançamento insuficiente',INSUFFICIENT_POST_LAUNCH_HISTORY:'Histórico após lançamento insuficiente',LAUNCH_DATE_CONFLICT:'Data de lançamento conflitante'};
let lifeAccount='',lifeEnd='',lifeProduct='',lifeOffset=0;
async function viewLifecycle(){
 const accountId=state.accountId;if(!accountId)return card('Ciclo de vida','<p>Selecione uma loja.</p>');
 if(lifeAccount!==accountId){lifeAccount=accountId;lifeEnd='';lifeProduct='';lifeOffset=0;}
 const end=lifeEnd||new Date().toISOString().slice(0,10),cfg=await api('growth.lifecycle.get',{accountId}),p=cfg.policy;
 const config=card('Ciclo de vida — configuração','<div id="life-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="life-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+LIFE_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="life-'+k+'" type="number" step="any" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="life-save">Salvar política</button></div>');
 if(!p.enabled)return config;
 const r=await api('growth.lifecycle.report',{accountId,end,productId:lifeProduct||undefined,offset:lifeOffset,limit:50});
 const f=v=>typeof v==='number'&&Number.isFinite(v)?num(v,2):'—';
 return config+card('Ciclo observado do produto','<p>Três blocos completos de semanas UTC, mesmas condições de filtro e todos os anúncios atualmente vinculados ao produto. Crescimento/declínio exigem duas mudanças consecutivas; estabilidade exige ambas dentro da faixa. Lançamento exige data declarada e semanas completas posteriores. Não comprova fase de mercado, composição histórica do catálogo ou causalidade. Ausência não é zero.</p><label>Fim UTC exclusivo<input id="life-end" type="date" value="'+esc(end)+'"></label><label>ID interno de produto (opcional)<input id="life-product" value="'+esc(lifeProduct)+'"></label><button class="btn" data-act="life-filter">Consultar</button><p>'+num(r.availableProducts)+' / '+num(r.totalProducts)+' produtos'+(r.truncated?' (limite de exibição)':'')+'</p><button class="btn" data-act="life-prev" '+(lifeOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="life-next" '+(lifeOffset+50>=r.availableProducts?'disabled':'')+'>Próximo</button>'+table(['Produto','Unidades (3 blocos)','Variações %','Semanas completas','Fase observada','Lançamento','Detalhar'],r.rows.map(x=>'<tr><td>'+esc(x.product)+'<br><small>'+esc(x.productId)+'</small></td><td>'+f(x.olderUnits)+' / '+f(x.priorUnits)+' / '+f(x.recentUnits)+'</td><td>'+f(x.firstChangePct)+' / '+f(x.latestChangePct)+'</td><td>'+num(x.completeWeeks)+' / '+num(r.weeks.length)+'</td><td>'+esc(LIFE_LABELS[x.status]||x.status)+'</td><td>'+esc(x.launch?.date||'—')+'<br><button class="btn" data-act="life-launch" data-account="'+esc(accountId)+'" data-product="'+esc(x.productId)+'" data-revision="'+esc(x.launchRevision||'')+'" data-launch="'+esc(JSON.stringify(x.launch))+'">Registrar</button></td><td><button class="btn" data-act="life-detail" data-account="'+esc(accountId)+'" data-product="'+esc(x.productId)+'" data-end="'+esc(end)+'" data-revision="'+esc(r.revision)+'">Abrir</button></td></tr>'),'Sem produtos cadastrados.'))+'<div id="life-detail"></div>';
}
const ASSORTMENT_LIMITS=[['minSearches','Buscas mínimas'],['minSearchesPerOffer','Buscas por oferta mínimas (se ofertas > 0)'],['maxResearchAgeDays','Idade máxima da pesquisa (dias)'],['maxCatalogAgeDays','Idade máxima da revisão do catálogo (dias)'],['maxRows','Máximo de linhas']];
let assortmentAccount='',assortmentOffset=0;
async function viewAssortment(){
 const accountId=state.accountId;if(!accountId)return card('Lacunas de sortimento','<p>Selecione uma loja.</p>');
 if(assortmentAccount!==accountId){assortmentAccount=accountId;assortmentOffset=0;}
 const cfg=await api('growth.assortment.get',{accountId}),p=cfg.policy,e=cfg.evidence;
 const config=card('Sortimento — política','<div id="assortment-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="assortment-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+ASSORTMENT_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="assortment-'+k+'" type="number" step="any" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="assortment-save">Salvar</button></div>');
 if(!p.enabled)return config;
 const r=await api('growth.assortment.report',{accountId,offset:assortmentOffset,limit:50});
 const sample={marketplace:'mercado_livre',method:'mesma metodologia da pesquisa',from:'2025-01-01',to:'2025-02-01',catalogReference:'ERP catálogo revisado',catalogCompleteConfirmed:true,mappings:[{researchId:'ID-DA-PESQUISA',category:'Capacetes',attributes:[{key:'cor',value:'azul'}]}]};
 const mapping=card('Mapeamento e evidências','<p>Use os IDs de pesquisa abaixo, da mesma plataforma, método e período UTC (fim exclusivo). Mapeie cada tema para a categoria exata do cadastro local e atributos que devem existir no mesmo SKU. Atributos vazios significam categoria inteira. Revise a completude do catálogo antes de confirmar; alterações posteriores exigem nova revisão. Não envie dados pessoais.</p><div id="assortment-mapping" data-account="'+esc(accountId)+'" data-revision="'+esc(e.revision||'')+'"><textarea id="assortment-json" rows="12">'+esc(JSON.stringify(e.mapping||sample,null,2))+'</textarea><label>Motivo<input id="assortment-reason"></label><button class="btn" data-act="assortment-map">Registrar/reconfirmar</button> <button class="btn" data-act="assortment-revoke" '+(!e.mapping?'disabled':'')+'>Revogar</button><p>Última revisão: '+esc(e.updatedAt||'—')+' · '+esc(e.updatedBy||'—')+'</p></div>'+table(['ID','Tema','Canal','Método','Janela','Evidência'],cfg.research.map(x=>'<tr><td>'+esc(x.id)+'</td><td>'+esc(x.topic)+'</td><td>'+esc(x.marketplace)+'</td><td>'+esc(x.method)+'</td><td>'+esc(x.period_start+' / '+x.period_end)+'</td><td>'+esc(x.evidence_ref)+'</td></tr>'),'Sem pesquisas registradas. Cadastre em Pesquisa de mercado.'));
 const labels={ALREADY_COVERED:'Já coberto',CATALOG_REVIEW_REQUIRED:'Revisar catálogo',CATALOG_INCOMPLETE:'Cadastro incompleto',INSUFFICIENT_DEMAND_EVIDENCE:'Demanda sem evidência suficiente',BELOW_THRESHOLD:'Abaixo dos limites',ASSORTMENT_RESEARCH_CANDIDATE:'Candidato a pesquisa',RESEARCH_REVOKED_OR_MISSING:'Pesquisa ausente/revogada',RESEARCH_STALE:'Pesquisa vencida'};
 const f=v=>typeof v==='number'&&Number.isFinite(v)?num(v,2):'—';
 return config+mapping+card('Oportunidades de sortimento','<p>'+num(r.eligibleRows)+' candidatos / '+num(r.totalRows)+' alvos. '+(r.catalogVerified?'Revisão declarada vigente.':'Catálogo sem revisão válida.')+' Ausência no cadastro não comprova ausência de oferta real; demanda declarada não garante vendas.</p><button class="btn" data-act="assortment-prev" '+(assortmentOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="assortment-next" '+(assortmentOffset+50>=r.availableRows?'disabled':'')+'>Próximo</button>'+table(['Categoria / atributos','Tema / evidência','Buscas','Ofertas','Buscas/oferta','Correspondências / desconhecidos','Situação'],r.rows.map(x=>'<tr><td>'+esc(x.target.category)+'<br>'+esc(x.target.attributes.map(a=>a.key+': '+a.value).join('; '))+'</td><td>'+esc(x.evidence?.topic||'—')+'<br>'+esc(x.evidence?.evidenceRef||'')+'<br>'+esc(x.target.researchId)+'</td><td>'+f(x.searches)+'</td><td>'+f(x.offers)+'</td><td>'+f(x.searchesPerOffer)+'</td><td>'+num(x.matches)+' / '+num(x.unknown)+'</td><td>'+esc(labels[x.status]||x.status)+'</td></tr>'),'Sem alvos analisados.'));
}
const KIT_LIMITS=[['minOrders','Pedidos mínimos'],['minPairOrders','Compras conjuntas mínimas'],['minSupportPct','Suporte mínimo (%)'],['minConfidencePct','Confiança mínima em pelo menos uma direção (%)'],['minLift','Lift mínimo'],['maxPairs','Máximo de pares'],['minMarginPct','Margem mínima do cenário (%)']];
let kitAccount='',kitOffset=0;
async function viewKitAffinity(){
 const accountId=state.accountId;if(!accountId)return card('Kits inteligentes','<p>Selecione uma loja.</p>');
 if(kitAccount!==accountId){kitAccount=accountId;kitOffset=0;}
 const cfg=await api('growth.kitAffinity.get',{accountId}),p=cfg.policy;
 const config=card('Kits — política','<div id="kit-config" data-account="'+esc(accountId)+'" data-revision="'+esc(cfg.revision||'')+'"><label><input id="kit-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label><div class="form-grid">'+KIT_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input id="kit-'+k+'" type="number" step="any" min="0" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="kit-save">Salvar</button></div>');
 if(!p.enabled)return config;
 const r=await api('growth.kitAffinity.report',{accountId,offset:kitOffset,limit:50}),e=r.evidence;
 const input=card('Evidência de pedidos','<div id="kit-dataset" data-account="'+esc(accountId)+'" data-revision="'+esc(e.revision||'')+'"><p>Importe JSON de um único recorte completo, até 1000 pedidos efetivos pagos não cancelados, incluindo pedidos de um único SKU. Não envie nome, e-mail ou identificadores originais de clientes/pedidos. Use token pseudonimizado de 64 caracteres hexadecimais e IDs internos de SKU; cada SKU aparece uma vez na cesta. Datas UTC, fim exclusivo.</p><p>Exemplo: '+esc(JSON.stringify({from:"2025-01-01",to:"2025-02-01",reference:"ERP relatório",method:"pagos não cancelados",completeConfirmed:true,baskets:[{orderToken:"a".repeat(64),skuIds:["ID-SKU-A","ID-SKU-B"]}]}))+'</p><textarea id="kit-json" rows="8" placeholder="JSON de pedidos"></textarea><label>Motivo da substituição/revogação<input id="kit-reason"></label><button class="btn" data-act="kit-import">Registrar recorte</button> <button class="btn" data-act="kit-revoke" '+(!e.dataset?'disabled':'')+'>Revogar</button><p>Recorte ativo: '+esc(e.dataset?e.dataset.from+' / '+e.dataset.to+' · '+e.dataset.reference+' · '+e.dataset.method+' · '+e.dataset.orders+' pedidos · '+e.updatedBy:'nenhum')+'</p><small>'+esc(e.digest||'')+'</small></div>');
 const f=v=>typeof v==='number'&&Number.isFinite(v)?num(v,2):'—';
 const money=v=>v===null?'—':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const labels={NO_DATASET:'Sem dados',INSUFFICIENT_ORDERS:'Amostra insuficiente',CATALOG_CHANGED:'Catálogo alterado; reimporte evidências',AVAILABLE:'Disponível'};
 const results=card('Afinidade observada','<p>'+esc(labels[r.status]||r.status)+' · '+num(r.orders)+' pedidos · '+num(r.eligiblePairs)+' pares elegíveis. Suporte = pedidos com ambos / todos os pedidos; confiança A→B = pedidos com ambos / pedidos com A; lift = suporte conjunto / produto dos suportes individuais. Não prova incremento de vendas.</p><button class="btn" data-act="kit-prev" '+(kitOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="kit-next" '+(kitOffset+50>=r.availablePairs?'disabled':'')+'>Próximo</button>'+table(['SKU A','SKU B','Juntos','Suporte %','A→B %','B→A %','Lift','Custo A / B','Cenário'],r.rows.map(x=>'<tr><td>'+esc(x.itemA.sku)+'</td><td>'+esc(x.itemB.sku)+'</td><td>'+num(x.count)+'</td><td>'+f(x.supportPct)+'</td><td>'+f(x.confidenceAB)+'</td><td>'+f(x.confidenceBA)+'</td><td>'+f(x.lift)+'</td><td>'+esc(money(x.itemA.costCents)+' / '+money(x.itemB.costCents))+'</td><td><button class="btn" data-act="kit-sim" data-account="'+esc(accountId)+'" data-a="'+esc(x.a)+'" data-b="'+esc(x.b)+'" data-revision="'+esc(r.revision)+'" data-dataset="'+esc(e.revision)+'">Simular</button></td></tr>'),'Nenhum par elegível.'));
 return config+input+results+'<div id="kit-result"></div>';
}
let stockCapitalAccount='',stockCapitalOffset=0;
async function viewStockCapital(){
 const accountId=state.accountId;if(!accountId)return card('Capital em estoque','<p>Selecione uma loja.</p>');
 if(stockCapitalAccount!==accountId){stockCapitalAccount=accountId;stockCapitalOffset=0;}
 const config=await api('growth.stockCapital.get',{accountId}),p=config.policy;
 const settings=card('Capital em estoque — configuração','<div id="stock-capital-config" data-account="'+esc(accountId)+'" data-revision="'+esc(config.revision||'')+'"><label><input type="checkbox" id="stock-capital-enabled" '+(p.enabled?'checked':'')+'> Habilitar</label><label>Idade máxima (horas)<input id="stock-capital-age" type="number" min="1" max="2160" value="'+esc(p.maxAgeHours)+'"></label><label>Máximo de SKUs exibidos<input id="stock-capital-max" type="number" min="1" max="5000" value="'+esc(p.maxSkus)+'"></label><label>Limiar de revisão (centavos)<input id="stock-capital-review" type="number" min="0" value="'+esc(p.reviewThresholdCents)+'"></label><button class="btn" data-act="stock-capital-save">Salvar configuração</button></div>');
 if(!p.enabled)return settings;
 const r=await api('growth.stockCapital.report',{accountId,offset:stockCapitalOffset,limit:50});
 const money=v=>v===null?'—':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const labels={VALUED:'Valorizado',DUPLICATE_BALANCE:'Saldo duplicado',MISSING_POSITION:'Sem posição',STALE_POSITION:'Posição vencida',MISSING_COST:'Sem custo vigente',VALUE_OUT_OF_RANGE:'Valor fora do limite'};
 return settings+card('Capital ao custo de produto','<p>Posições únicas declaradas por SKU, não soma de anúncios. Valores não comprovam estoque físico nem cobertura de outras contas. Não inclui frete, tributos ou despesas futuras.</p><p>Total: <strong>'+esc(money(r.totalCapitalCents))+'</strong> · '+num(r.valuedSkus)+'/'+num(r.totalSkus)+' SKUs valorizados. '+(r.complete?'Cobertura dos SKUs cadastrados.':'Total bloqueado por evidência incompleta ou conflitante.')+'</p><p>'+(r.truncated?'Limite de exibição aplicado; total calculado antes do corte.':'')+'</p><button class="btn" data-act="stock-capital-prev" '+(stockCapitalOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="stock-capital-next" '+(stockCapitalOffset+50>=r.availableSkus?'disabled':'')+'>Próximo</button>'+table(['SKU','Unidades','Custo unitário','Capital','Situação','Evidência','Editar'],r.rows.map(x=>'<tr><td>'+esc(x.sku)+'</td><td>'+esc(x.position?.units??'—')+'</td><td>'+esc(money(x.unitCostCents))+'</td><td>'+esc(money(x.capitalCents))+'</td><td>'+esc(labels[x.status]||x.status)+(x.review?' · Revisar':'')+'</td><td>'+esc(x.position?.observedAt||'—')+'<br>'+esc(x.position?.reference||'')+'<br>'+esc(x.position?.poolKey||'')+'<br>'+esc(x.updatedBy||'')+'<br>Custo v'+esc(x.costVersion??'—')+'</td><td><button class="btn" data-act="stock-capital-position" data-account="'+esc(accountId)+'" data-sku="'+esc(x.skuId)+'" data-revision="'+esc(x.revision||'')+'" data-position="'+esc(JSON.stringify(x.position))+'">Registrar</button></td></tr>'),'Sem SKUs cadastrados.'));
}
const SKU_FORECAST_LIMITS=[['trainingWeeks','Semanas de treinamento'],['backtestWeeks','Semanas de avaliação retrospectiva'],['horizonWeeks','Semanas projetadas'],['minTrainingUnits','Unidades mínimas no treinamento'],['maxWapePct','Erro WAPE máximo (%)'],['maxSkus','Máximo de SKUs no ranking']];
const SKU_FORECAST_LABELS={FORECAST_AVAILABLE:'Projeção disponível',INSUFFICIENT_EVIDENCE:'Histórico incompleto ou incompatível',TRAINING_VOLUME_TOO_SMALL:'Volume insuficiente',NO_POSITIVE_BACKTEST_DEMAND:'Sem demanda positiva na avaliação',ERROR_ABOVE_LIMIT:'Erro acima do limite',BASELINE_BETTER:'Baseline mais preciso'};
let skuForecastAccount='',skuForecastEnd='',skuForecastOffset=0,skuForecastSelected='';
async function viewSkuForecast(){
 const accountId=state.accountId;
 if(!accountId)return card('Previsão por SKU','<p>Selecione uma loja.</p>');
 if(skuForecastAccount!==accountId){skuForecastAccount=accountId;skuForecastEnd='';skuForecastOffset=0;skuForecastSelected='';}
 const end=skuForecastEnd||new Date().toISOString().slice(0,10),config=await api('growth.skuForecast.get',{accountId}),p=config.policy;
 const r=await api('growth.skuForecast.report',{accountId,end,skuId:skuForecastSelected||undefined,offset:skuForecastOffset,limit:50});
 const n=v=>typeof v==='number'&&Number.isFinite(v)?num(v,2):'—';
 const settings=card('Previsão por SKU — configuração','<div id="sku-forecast-config" data-account="'+esc(accountId)+'" data-revision="'+esc(config.revision||'')+'"><label><input id="sku-forecast-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar projeções</label><label><input id="sku-forecast-baseline" type="checkbox" '+(p.requireBeatBaseline?'checked':'')+'> Exigir erro igual ou inferior ao baseline (última semana)</label><div class="form-grid">'+SKU_FORECAST_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input type="number" step="any" min="0" id="sku-forecast-'+k+'" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="sku-forecast-save">Salvar configuração</button></div>');
 if(!p.enabled)return settings+card('Módulo desativado','<p>Ative para analisar as vendas observadas por SKU.</p>');
 const filter=card('Histórico comercial UTC','<label>Fim exclusivo<input id="sku-forecast-end" type="date" value="'+esc(end)+'"></label><label>Filtrar ID interno do SKU (opcional)<input id="sku-forecast-selected" value="'+esc(skuForecastSelected)+'"></label><button class="btn" data-act="sku-forecast-filter">Consultar</button><p>'+esc(r.weeks[0]?.from||'')+' até '+esc(end)+' · '+num(r.availableSkus)+' de '+num(r.totalSkus)+' SKUs'+(r.truncated?' (limite aplicado)':'')+'</p><button class="btn" data-act="sku-forecast-prev" '+(skuForecastOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="sku-forecast-next" '+(skuForecastOffset+50>=r.availableSkus?'disabled':'')+'>Próximo</button>');
 const body=card('Projeção semanal de unidades','<p>Média móvel de semanas comerciais completas e não sobrepostas. Avaliação retrospectiva de uma semana à frente contra a última semana; WAPE = soma de erros absolutos / soma de unidades observadas. A faixa usa o maior erro absoluto retrospectivo, não é intervalo de confiança e não garante cobertura em horizontes longos. Vínculos atuais de anúncios ao SKU não demonstram composição histórica.</p>'+table(['SKU','Semanas completas','Erro WAPE (%)','Baseline (%)','Unidades/semana','Faixa empírica semanal','Situação','Detalhes'],r.rows.map(x=>'<tr><td>'+esc(x.sku)+'<br><small>'+esc(x.skuId)+'</small></td><td>'+num(x.completeWeeks)+'/'+num(r.weeks.length)+'</td><td>'+n(x.wapePct)+'</td><td>'+n(x.baselineWapePct)+'</td><td>'+n(x.expectedWeeklyUnits)+'</td><td>'+n(x.lowWeeklyUnits)+' – '+n(x.highWeeklyUnits)+'</td><td>'+esc(SKU_FORECAST_LABELS[x.status]||x.status)+'</td><td><button class="btn" data-act="sku-forecast-detail" data-account="'+esc(accountId)+'" data-sku="'+esc(x.skuId)+'" data-end="'+esc(end)+'" data-revision="'+esc(r.revision)+'">Abrir</button></td></tr>'),'Sem SKUs cadastrados.'));
 return settings+filter+body+'<div id="sku-forecast-detail"></div>';
}
const PORTFOLIO_LIMITS=[['days','Dias por janela'],['minOrders','Pedidos mínimos em cada período'],['minGrowthPct','Crescimento mínimo de pedidos (%)'],['minMarginPct','Margem líquida mínima (%)'],['maxGroups','Máximo de grupos']];
const PORTFOLIO_LABELS={GROWTH_AND_MARGIN:'Crescimento e margem',GROWTH_LOW_MARGIN:'Crescimento, margem baixa',MARGIN_LOW_GROWTH:'Margem, crescimento baixo',LOW_GROWTH_LOW_MARGIN:'Baixo crescimento e margem',LOSS_REVIEW:'Prejuízo — revisar',INSUFFICIENT_EVIDENCE:'Dados insuficientes'};
let portfolioAccount='',portfolioEnd='',portfolioOffset=0;
async function viewPortfolioMatrix(){
 const accountId=state.accountId;
 if(!accountId)return card('Matriz de portfólio','<p>Selecione uma loja.</p>');
 if(portfolioAccount!==accountId){portfolioAccount=accountId;portfolioEnd='';portfolioOffset=0;}
 const end=portfolioEnd||new Date().toISOString().slice(0,10),config=await api('growth.portfolio.get',{accountId}),p=config.policy;
 const r=await api('growth.portfolio.report',{accountId,end,offset:portfolioOffset,limit:50});
 const money=v=>Number.isSafeInteger(v)?brl(v):'—',n=v=>typeof v==='number'&&Number.isFinite(v)?num(v,2):'—';
 const settings=card('Matriz de portfólio — configuração','<div id="portfolio-config" data-account="'+esc(accountId)+'" data-revision="'+esc(config.revision||'')+'"><label><input id="portfolio-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar análise</label><label>Agrupamento<select id="portfolio-group">'+[['product','Produto'],['sku','SKU'],['listing','Anúncio']].map(([k,t])=>'<option value="'+k+'" '+(p.groupBy===k?'selected':'')+'>'+t+'</option>').join('')+'</select></label><div class="form-grid">'+PORTFOLIO_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input type="number" step="any" id="portfolio-'+k+'" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="portfolio-save">Salvar configuração</button></div>');
 if(!p.enabled)return settings+card('Módulo desativado','<p>Ative para classificar o portfólio local. Nenhuma ação comercial será executada.</p>');
 const filter=card('Janelas comerciais encerradas (UTC)','<label>Fim exclusivo<input type="date" id="portfolio-end" value="'+esc(end)+'"></label><button class="btn" data-act="portfolio-filter">Consultar</button><p>Anterior: '+esc(r.windows.previousStart)+' até '+esc(r.windows.currentStart)+' · Atual: '+esc(r.windows.currentStart)+' até '+esc(r.windows.end)+'</p><p>Grupos disponíveis: '+num(r.availableGroups)+' de '+num(r.totalGroups)+(r.truncated?' (limite aplicado)':'')+'</p><button class="btn" data-act="portfolio-prev" '+(portfolioOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="portfolio-next" '+(portfolioOffset+50>=r.availableGroups?'disabled':'')+'>Próximo</button>');
 const matrix=card('Matriz de crescimento × margem','<p>Classificação por pedidos observados e margem líquida conciliada. Inclui todos os anúncios atualmente cadastrados no grupo; vínculos atuais não comprovam composição histórica. Dados ausentes ou filtros incompatíveis impedem classificação. Não é previsão de demanda nem prova causal.</p>'+table(['Produto / SKU / anúncio','Pedidos anterior → atual','GMV atual','Lucro atual','Crescimento (%)','Margem (%)','Classificação','Evidências'],r.rows.map(x=>'<tr><td>'+esc(x.label)+'<br><small>'+esc(x.kind)+'</small></td><td>'+n(x.previousOrders)+' → '+n(x.currentOrders)+'</td><td>'+money(x.currentGmvCents)+'</td><td>'+money(x.profitCents)+'</td><td>'+n(x.growthPct)+'</td><td>'+n(x.marginPct)+'</td><td>'+esc(PORTFOLIO_LABELS[x.classification]||x.classification)+'</td><td><details><summary>'+num(x.observedListings)+'/'+num(x.listingCount)+' observados; '+num(x.reconciledListings)+' conciliados</summary><p>'+esc(x.reasons.join(', '))+'</p><pre>'+esc(JSON.stringify(x.evidence,null,2))+'</pre>'+ (x.evidenceCount>20?'<div data-portfolio-evidence><button class="btn" data-act="portfolio-evidence" data-account="'+esc(accountId)+'" data-group="'+esc(x.id)+'" data-end="'+esc(end)+'" data-revision="'+esc(r.revision)+'" data-offset="20">Próximas evidências</button><pre></pre></div>':'')+'</details></td></tr>'),'Sem grupos cadastrados.'));
 return settings+filter+matrix;
}
async function viewContentIntelligence(){
 const accountId=state.accountId;
 if(!accountId)return card('Inteligência de conteúdo','<p>Selecione uma loja.</p>');
 if(contentAccount!==accountId){contentAccount=accountId;contentEnd='';}
 const end=contentEnd||new Date().toISOString().slice(0,10),config=await api('growth.content.get',{accountId}),p=config.policy;
 const r=await api('growth.content.report',{accountId,end});
 const fmt=n=>typeof n==='number'&&Number.isFinite(n)?num(n,2):'—';
 const settings=card('Inteligência de conteúdo — configuração','<div id="content-intelligence-config" data-account="'+esc(accountId)+'" data-revision="'+esc(config.revision||'')+'"><label><input id="content-intelligence-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label>'+CONTENT_FEATURES.map(([k,t])=>'<label><input type="checkbox" data-content-feature="'+k+'" '+(p.features.includes(k)?'checked':'')+'> '+esc(t)+'</label>').join('')+'<div class="form-grid">'+CONTENT_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input type="number" step="any" min="0" id="content-intelligence-'+k+'" value="'+esc(p[k])+'"></label>').join('')+'<label>Atributos analisados (um por linha; vazio = todos)<textarea id="content-attribute-keys">'+esc(p.attributeKeys.join('\n'))+'</textarea></label>'+['purchase','comparison','information'].map(k=>'<label>Palavras de '+esc(k)+' (uma por linha)<textarea id="content-intent-'+k+'">'+esc(p.intentWords[k].join('\n'))+'</textarea></label>').join('')+'</div><button class="btn" data-act="content-intelligence-save">Salvar configuração</button></div>');
 if(!p.enabled)return settings+card('Módulo desativado','<p>Ative as funções desejadas.</p>');
 const filter=card('Janela de evidências','<label>Fim exclusivo UTC<input id="content-intelligence-end" type="date" value="'+esc(end)+'"></label><button class="btn" data-act="content-intelligence-filter">Consultar</button><p>'+esc(r.windows.currentStart)+' até '+esc(r.windows.end)+(r.truncated?' · Limite de itens aplicado.':'')+'</p>');
 const refs=p.features.includes('reverseEngineering')?card('Referências de anúncios observados','<p>Cartões aprovados em posições visíveis da amostra, não vencedores comprovados por vendas. Diferenças são hipóteses para revisão do próprio anúncio, não instruções de cópia.</p>'+table(['Produto','Referência','Coletas no topo','Melhor ordem observada','Diferenças'],r.references.map(x=>'<tr><td>'+esc(x.ownTitle)+'</td><td>'+esc(x.rivalTitle)+'</td><td>'+num(x.topSamples)+'</td><td>'+num(x.bestObservedOrder)+'</td><td><details><summary>Comparação e evidências</summary><pre>'+esc(JSON.stringify({catalog:x.catalog,description:x.description,promotions:x.promotions,evidenceIds:x.evidenceIds},null,2))+'</pre></details></td></tr>'),'Sem referências elegíveis.')):'';
 const covers=p.features.includes('coverAudit')?card('Auditoria objetiva de capa','<p>Requer imagem principal identificada sem ambiguidade. CORS pode impedir métricas de pixels. Dimensões, proporção e contraste não comprovam qualidade comercial.</p>'+table(['Produto','Dimensões','Proporção','Luminosidade','Contraste','Alertas','Evidência'],r.covers.map(x=>'<tr><td>'+esc(x.title)+'</td><td>'+fmt(x.width)+' × '+fmt(x.height)+'</td><td>'+fmt(x.aspect)+'</td><td>'+fmt(x.meanLuma)+'</td><td>'+fmt(x.contrast)+'</td><td>'+esc(x.status)+' '+esc(x.issues.join(', '))+'</td><td>'+esc(x.evidenceId||'—')+'</td></tr>'),'Sem produtos cadastrados.')):'';
 const intents=p.features.includes('intent')?card('Hipóteses de intenção de busca','<p>Regras lexicais configuráveis aplicadas aos termos SERP observados na loja, não comportamento comprovado de compradores.</p>'+table(['Termo','Amostras','Hipótese','Palavras reconhecidas'],r.intents.map(x=>'<tr><td>'+esc(x.term)+'</td><td>'+num(x.samples)+'</td><td>'+esc(x.classification)+'</td><td>'+esc(JSON.stringify(x.matches))+'</td></tr>'),'Sem termos coletados.')):'';
 const attrs=p.features.includes('attributeSales')?card('Atributos associados à conversão','<p>Comparação de anúncios da mesma categoria, marketplace, filtros e período. Atributos são os do catálogo local, não histórico garantido. Diferenças não demonstram causalidade.</p>'+table(['Categoria','Atributo','Valor','Anúncios / outros','Conversão / outras (%)','Diferença (p.p.)'],r.attributes.map(x=>'<tr><td>'+esc(x.category)+'</td><td>'+esc(x.attribute)+'</td><td>'+esc(x.value)+'</td><td>'+num(x.listings)+' / '+num(x.otherListings)+'</td><td>'+fmt(x.conversionPct)+' / '+fmt(x.otherConversionPct)+'</td><td>'+fmt(x.differencePp)+'</td></tr>'),'Sem amostras comparáveis.')):'';
 return settings+filter+refs+covers+intents+attrs;
}
async function viewAdsIntelligence(){
 const accountId=state.accountId;
 if(!accountId)return card('Inteligência Ads','<p>Selecione uma loja.</p>');
 if(adsAccount!==accountId){adsAccount=accountId;adsEnd='';adsOffset=0;}
 const end=adsEnd||new Date().toISOString().slice(0,10),config=await api('growth.ads.get',{accountId}),p=config.policy;
 const r=await api('growth.ads.report',{accountId,end,offset:adsOffset,limit:50}),w=r.windows;
 const money=n=>Number.isSafeInteger(n)?brl(n):'—',n=v=>typeof v==='number'&&Number.isFinite(v)?num(v,2):'—';
 const settings=card('Inteligência Ads — configuração','<div id="ads-intelligence-config" data-account="'+esc(accountId)+'" data-revision="'+esc(config.revision||'')+'"><label><input id="ads-intelligence-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar</label>'+ADS_FEATURES.map(([k,t])=>'<label><input type="checkbox" data-ads-feature="'+k+'" '+(p.features.includes(k)?'checked':'')+'> '+esc(t)+'</label>').join('')+'<div class="form-grid">'+ADS_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input type="number" step="any" min="0" id="ads-intelligence-'+k+'" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="ads-intelligence-save">Salvar configuração</button></div>');
 if(!p.enabled)return settings+card('Módulo desativado','<p>Sem alterações automáticas ou consultas tarifadas.</p>');
 const filter=card('Janelas encerradas UTC','<label>Fim exclusivo<input id="ads-intelligence-end" type="date" value="'+esc(end)+'"></label><button class="btn" data-act="ads-intelligence-filter">Consultar</button><p>Atual: '+esc(w.currentStart)+' até '+esc(w.end)+'; anterior: '+esc(w.previousStart)+' até '+esc(w.currentStart)+'</p><p>Campanhas: '+num(r.totalCampaigns)+' · Anúncios: '+num(r.totalListings)+' · Registros horários: '+num(r.totalHourly)+(r.truncated?' · Limite de itens aplicado.':'')+'</p><button class="btn" data-act="ads-intelligence-prev" '+(adsOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="ads-intelligence-next" '+(adsOffset+50>=Math.max(r.availableCampaigns,r.availableListings,r.totalHourly)?'disabled':'')+'>Próximo</button>');
 const campaigns=card('Orçamento e saturação','<p>Aumentos são hipóteses por campanha baseadas em investimento observado, não orçamento vigente nem recomendação de gasto agregado. Saturação é sinal de CTR menor e CPC maior, não causalidade.</p>'+table(['Campanha','Gasto','ROAS','Lucro atribuído','Orçamento','Teste diário','CTR (%)','CPC (%)','Saturação'],r.campaigns.map(x=>'<tr><td>'+esc(x.label)+'</td><td>'+money(x.spendCents)+'</td><td>'+n(x.roas)+'</td><td>'+money(x.profitCents)+'</td><td>'+esc(x.budgetStatus)+'</td><td>'+money(x.testDailySpendIncreaseCents)+'</td><td>'+n(x.ctrChangePct)+'</td><td>'+n(x.cpcChangePct)+'</td><td>'+esc(x.saturationStatus)+'</td></tr>'),'Sem campanhas elegíveis.'));
 const listings=card('Dependência e escala','<p>Receita atribuída não prova incremento causal. Estoque é observado por anúncio, não somar SKUs compartilhados. Testes de investimento não são aditivos.</p>'+table(['Anúncio','Receita atribuída (%)','Dependência','ROAS','Lucro total','Cobertura (dias)','Escala','Teste diário'],r.listings.map(x=>'<tr><td>'+esc(x.label)+'</td><td>'+n(x.dependencePct)+'</td><td>'+esc(x.dependencyStatus)+'</td><td>'+n(x.roas)+'</td><td>'+money(x.profitCents)+'</td><td>'+n(x.coverageDays)+'</td><td>'+esc(x.scaleStatus)+'</td><td>'+money(x.testDailySpendIncreaseCents)+'</td></tr>'),'Sem anúncios elegíveis.'));
 const hours=p.features.includes('hours')?card('Horários com lucro declarado','<p>Importe agregados por hora UTC da mesma campanha e janela. Cada linha: hora,gasto centavos,receita bruta atribuída centavos,receita líquida atribuída centavos,outros custos completos centavos,pedidos. Ausência não é zero.</p><div id="ads-hourly-entry" data-account="'+esc(accountId)+'" data-start="'+esc(w.currentStart)+'" data-end="'+esc(w.end)+'"><label>ID da campanha<input id="ads-hourly-ref"></label><label>Referência<input id="ads-hourly-reference" maxlength="500"></label><label>Linhas CSV<textarea id="ads-hourly-buckets" rows="5" placeholder="10,1000,5000,4500,2000,8"></textarea></label><label><input id="ads-hourly-confirm-costs" type="checkbox"> Confirmo todos os custos atribuídos e a mesma unidade e janela</label><button class="btn" data-act="ads-hourly-record">Registrar</button></div>'+r.hourly.map(x=>card('Campanha '+esc(x.campaign_ref),'<p>Fonte declarada: '+esc(x.reference)+' · Autor: '+esc(x.created_by)+'</p><button class="btn" data-act="ads-hourly-revoke" data-account="'+esc(accountId)+'" data-id="'+esc(x.id)+'">Revogar</button>'+table(['Hora UTC','Gasto','ROAS','Lucro','Pedidos','Classificação'],x.buckets.map(b=>'<tr><td>'+num(b.hourUtc)+'</td><td>'+money(b.spendCents)+'</td><td>'+n(b.roas)+'</td><td>'+money(b.profitCents)+'</td><td>'+num(b.orders)+'</td><td>'+esc(b.status)+'</td></tr>')))).join('')):'';
 return settings+filter+(p.features.some(f=>f==='budget'||f==='saturation')?campaigns:'')+(p.features.some(f=>f==='dependency'||f==='scale')?listings:'')+hours;
}
async function viewPricingAnalytics(){
 const accountId=state.accountId;
 if(!accountId)return card('Inteligência de preço','<p>Selecione uma loja.</p>');
 if(pricingAccount!==accountId){pricingAccount=accountId;pricingEnd='';pricingOffset=0;}
 const end=pricingEnd||new Date().toISOString().slice(0,10),config=await api('growth.pricing.get',{accountId}),p=config.policy;
 const report=await api('growth.pricing.report',{accountId,end,offset:pricingOffset,limit:100}),w=report.windows;
 const money=n=>Number.isSafeInteger(n)?brl(n):'—',number=n=>typeof n==='number'&&Number.isFinite(n)?num(n,2):'—';
 const settings=card('Inteligência de preço — configuração','<div id="pricing-config" data-account="'+esc(accountId)+'" data-revision="'+esc(config.revision||'')+'"><label><input id="pricing-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar análise de preços</label>'+PRICING_FEATURES.map(([k,t])=>'<label><input type="checkbox" data-pricing-feature="'+k+'" '+(p.features.includes(k)?'checked':'')+'> '+esc(t)+'</label>').join('')+'<div class="form-grid">'+PRICING_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input type="number" min="0" step="any" id="pricing-limit-'+k+'" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="pricing-save">Salvar configuração</button></div>');
 if(!p.enabled)return settings+card('Módulo desativado','<p>Nenhuma alteração de preço será executada.</p>');
 const filter=card('Períodos encerrados','<div class="form-row"><label>Fim exclusivo UTC<input type="date" id="pricing-report-end" value="'+esc(end)+'"></label><button class="btn" data-act="pricing-filter">Consultar</button></div><p>Anterior: '+esc(w.previousStart)+' até '+esc(w.currentStart)+' · Atual: '+esc(w.currentStart)+' até '+esc(w.end)+'</p><p>Resultados: '+num(report.availableListings??0)+' de '+num(report.totalListings)+' anúncios. '+(report.truncated?'Escopo concorrente excedeu 5000 relações.':'')+'</p><button class="btn" data-act="pricing-prev" '+(pricingOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="pricing-next" '+(pricingOffset+100>=(report.availableListings??0)?'disabled':'')+'>Próximo</button>');
 const studied=card('Receita unitária e quantidade vendida','<p>GMV por unidade é um preço realizado aproximado, não preço de tabela. Elasticidade arco é uma associação observacional, não efeito causal de preço.</p>'+table(['Anúncio','GMV/unidade anterior → atual','Variação (%)','Unidades (%)','Elasticidade proxy','Desconto','Variação de lucro'],report.listings.map(x=>{const z=x.pricingStudy||{};return '<tr><td>'+esc(x.label)+'<br><small>'+esc(x.id)+'</small></td><td>'+money(z.previousUnitGmvCents)+' → '+money(z.currentUnitGmvCents)+'</td><td>'+number(z.unitGmvChangePct)+'</td><td>'+number(z.unitsChangePct)+'</td><td>'+number(z.arcElasticityProxy)+'</td><td>'+esc(z.discountStatus||'—')+'</td><td>'+money(z.profitDeltaCents)+'</td></tr>';}),'Sem observações comparáveis.'));
 const discount=p.features.includes('discountWaste')?card('Descontos declarados','<p>Registre promoções realmente praticadas na janela atual. A queda de receita unitária e lucro conciliado não comprova desperdício causal.</p><div id="discount-entry" data-account="'+esc(accountId)+'" class="form-grid"><label>Anúncio (ID interno)<input id="discount-listing"></label><label>Início UTC<input id="discount-start" type="date" value="'+esc(w.currentStart)+'"></label><label>Fim inclusivo UTC<input id="discount-end" type="date" value="'+new Date(Date.parse(w.end+'T00:00:00Z')-86400000).toISOString().slice(0,10)+'"></label><label>Referência da promoção<input id="discount-reference" maxlength="500"></label></div><button class="btn" data-act="discount-record">Registrar promoção</button>'+table(['Anúncio','Referência','Autor','Ação'],report.discountEvidence.slice(0,200).map(x=>'<tr><td>'+esc(x.listing_id)+'</td><td>'+esc(x.reference)+'</td><td>'+esc(x.created_by)+'</td><td><button class="btn" data-act="discount-revoke" data-id="'+esc(x.id)+'" data-account="'+esc(accountId)+'">Revogar</button></td></tr>'),'Sem promoções declaradas.')+'<p>Até 200 evidências exibidas.</p>'):'';
 const competitors=p.features.includes('competitivePrice')?card('Preço competitivo','<p>Preço próprio do cadastro local; sua atualização não comprova data de preço. Frete ausente torna o total indisponível.</p>'+table(['Produto','Concorrente','Total próprio','Total concorrente','Diferença (%)','Classificação'],report.comparisons.slice(0,200).map(x=>'<tr><td>'+esc(x.ownTitle)+'</td><td>'+esc(x.rivalTitle)+'</td><td>'+money(x.ownTotalCents)+'</td><td>'+money(x.rivalTotalCents)+'</td><td>'+number(x.gapPct)+'</td><td>'+esc(x.status)+'</td></tr>'),'Sem relações comparáveis.')+'<p>Até 200 relações exibidas.</p>'):'';
 const war=p.features.includes('priceWar')?card('Alerta de quedas paralelas','<p>Reduções em concorrentes aprovados, sem provar coordenação ou guerra de preços.</p>'+table(['Produto','Canal','Concorrentes elegíveis','Reduções','Classificação'],report.parallelDeclines.slice(0,200).map(x=>'<tr><td>'+esc(x.ownTitle)+'</td><td>'+esc(x.marketplace)+'</td><td>'+num(x.eligible)+'</td><td>'+num(x.declines.length)+'</td><td>'+esc(x.status)+'</td></tr>'),'Sem observações elegíveis.')+'<p>Até 200 grupos exibidos.</p>'):'';
 return settings+filter+(p.features.some(x=>x==='elasticity'||x==='discountWaste')?studied:'')+discount+competitors+war;
}
async function viewMarketResearch(){
 const accountId=state.accountId;
 if(!accountId)return card('Inteligência comercial','<p>Selecione uma loja.</p>');
 if(marketResearchAccount!==accountId){marketResearchAccount=accountId;marketResearchEnd='';marketResearchOffset=0;}
 const end=marketResearchEnd||new Date().toISOString().slice(0,10);
 const config=await api('growth.market.get',{accountId});
 const p=config.policy,report=await api('growth.market.report',{accountId,end,offset:marketResearchOffset,limit:100}),w=report.windows;
 const format=n=>n==null?'—':num(n,2);
 const feature=k=>MARKET_FEATURES.find(x=>x[0]===k)?.[1]||k;
 const settings=card('Pesquisa comercial — configuração','<div id="market-config" data-account="'+esc(accountId)+'" data-revision="'+esc(config.revision||'')+'"><label><input id="market-enabled" type="checkbox" '+(p.enabled?'checked':'')+'> Habilitar inteligência comercial</label>'+MARKET_FEATURES.map(([k,t])=>'<label><input type="checkbox" data-market-feature="'+k+'" '+(p.features.includes(k)?'checked':'')+'> '+esc(t)+'</label>').join('')+'<div class="form-grid">'+MARKET_LIMITS.map(([k,t])=>'<label>'+esc(t)+'<input type="number" step="any" min="0" id="market-limit-'+k+'" value="'+esc(p[k])+'"></label>').join('')+'</div><button class="btn" data-act="market-save">Salvar configuração</button></div>');
 if(!p.enabled)return settings+card('Módulo desativado','<p>Ative individualmente as funções desejadas. Nenhuma consulta externa tarifada ou operação remota é executada.</p>');
 const form=card('Registrar evidência comercial declarada','<p>Informe números de relatório observado, não projeções. Use a mesma descrição de metodologia nas duas janelas e nos canais comparáveis. As evidências são declaradas pelo usuário, não homologadas pelo provedor. As datas estão em UTC; fim exclusivo.</p><div id="market-entry" data-account="'+esc(accountId)+'" class="form-grid"><label>Produto ou termo<input id="market-topic" maxlength="160"></label><label>Canal<select id="market-channel">'+MARKET_CHANNELS.map(k=>'<option>'+k+'</option>').join('')+'</select></label><label>Metodologia, região e filtros<input id="market-method" maxlength="240" placeholder="Mesma unidade, país e filtros"></label><label>Referência do relatório<input id="market-evidence" maxlength="400" placeholder="Nome e referência, sem dados pessoais"></label><label>Início UTC<input type="date" id="market-start" value="'+esc(w.currentStart)+'"></label><label>Fim exclusivo UTC<input type="date" id="market-end" value="'+esc(w.end)+'"></label>'+MARKET_METRICS.map(([k,t])=>'<label>'+esc(t)+'<input id="market-metric-'+k+'" type="number" step="1" min="0" placeholder="Não informado"></label>').join('')+'<label>Temas de reclamação (um por linha, tema:quantidade)<textarea id="market-themes" rows="3"></textarea></label></div><button class="btn" data-act="market-record">Registrar observação</button>');
 const filter=card('Janelas comerciais','<div class="form-row"><label>Fim exclusivo UTC<input type="date" id="market-report-end" value="'+esc(end)+'" max="'+new Date().toISOString().slice(0,10)+'"></label><button class="btn" data-act="market-filter">Consultar</button></div><p>Anterior: '+esc(w.previousStart)+' até '+esc(w.currentStart)+' · Atual: '+esc(w.currentStart)+' até '+esc(w.end)+'</p><p>Observações: '+num(report.totalRecords)+' · Sinais: '+num(report.totalSignals)+' · Deslocamento: '+num(marketResearchOffset)+'</p><button class="btn" data-act="market-prev" '+(marketResearchOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="market-next" '+(marketResearchOffset+100>=Math.max(report.totalRecords,report.totalSignals)?'disabled':'')+'>Próximo</button>');
 const signals=card('Sinais comerciais — sem previsão garantida',table(['Função','Produto / termo','Canal','Classificação','Valor','Evidência / ressalva'],report.signals.map(s=>'<tr><td>'+esc(feature(s.feature))+'</td><td>'+esc(s.topic)+'</td><td>'+esc(s.marketplace)+'</td><td>'+esc(s.status)+'</td><td>'+format(s.value)+' '+esc(s.unit)+'</td><td>'+esc(s.detail)+'<br><small>'+esc(s.evidenceIds.join(', '))+'</small></td></tr>'),'Sem observações elegíveis.'));
 const competitors=p.features.includes('newCompetitors')?card('Novos concorrentes na amostra coletada','<p>Cartões observados apenas na janela atual, não encontrados nas coletas da janela anterior. Não comprova que o vendedor ou anúncio seja novo no mercado. '+(report.competitorsTruncated?'Resultado limitado a 1000 cartões.':'')+'</p>'+table(['Produto próprio (ID)','Canal','Anúncio','Primeira observação atual','Coletas anterior / atual'],report.newCompetitors.map(x=>'<tr><td>'+esc(x.ownProductId)+'</td><td>'+esc(x.marketplace)+'</td><td>'+esc(x.title)+' ('+esc(x.externalId)+')</td><td>'+dt(x.firstCurrent)+'</td><td>'+num(x.baselineRuns)+' / '+num(x.currentRuns)+'</td></tr>'),'Sem novos cartões com amostra mínima.')):'';
 const evidence=card('Evidências registradas',table(['ID / termo','Canal','Janela','Metodologia','Referência','Métricas','Ação'],report.records.map(x=>'<tr><td>'+esc(x.topic)+'<br><small>'+esc(x.id)+'</small></td><td>'+esc(x.marketplace)+'</td><td>'+esc(x.periodStart)+' / '+esc(x.periodEnd)+'</td><td>'+esc(x.method)+'</td><td>'+esc(x.evidenceRef)+'</td><td><pre>'+esc(JSON.stringify(x.metrics,null,2))+'</pre></td><td><button class="btn" data-act="market-revoke" data-account="'+esc(accountId)+'" data-id="'+esc(x.id)+'">Revogar</button></td></tr>'),'Sem registros nesta janela.'));
 return settings+filter+form+signals+competitors+evidence;
}
async function viewGrowthOpportunities() {
  const accountId = state.accountId;
  if (!accountId) return card('Oportunidades de crescimento', '<p>Selecione uma loja para analisar seus anúncios.</p>');
  const policy=(await api('control.policy.get',{accountId})).policy;
  if(!['simulator','financial','underused','funnel'].some(key=>growthEnabled(policy,key,key==='funnel'?1:key==='underused'?2:3)))return controlDisabled();
  const [primaryFrom,primaryTo,comparisonFrom,comparisonTo] = growthDates(policy.days);
  const result = await api('kpi.compare.detail', { accountId,groupBy:'listing',sourceWindows:true,primaryFrom,primaryTo,comparisonFrom,comparisonTo });
  const rows = (Array.isArray(result?.rows)?result.rows:[]).filter(r=>r.accountId===accountId);
  const eligible = rows.filter(r=>r.comparisonQuality?.comparable===true && r.growthOpportunity);
  const candidates = eligible.filter(r=>r.growthOpportunity.best).sort((a,b)=>b.growthOpportunity.best.incrementalGmvCents-a.growthOpportunity.best.incrementalGmvCents);
  const underusedRows=table(['Anúncio','Visitas atuais','Visitas anteriores','Conversão atual'],eligible.filter(r=>r.growthOpportunity.underused).slice(0,100).map(r=>'<tr><td>'+esc(r.label||r.id)+'</td><td>'+num(r.current?.metrics?.visits)+'</td><td>'+num(r.previous?.metrics?.visits)+'</td><td>'+pct(r.current?.metrics?.cvr)+'</td></tr>'),'Nenhum sinal de tráfego subaproveitado com evidência suficiente.');
  const financial = candidates.filter(r=>r.financialGrowth?.status==='HISTORICAL_SCENARIO').sort((a,b)=>b.financialGrowth.projectedProfitBeforeExtraActionCostCents-a.financialGrowth.projectedProfitBeforeExtraActionCostCents);
  const scenarioRows = eligible.flatMap(r=>(r.growthOpportunity.scenarios||[]).map(s=>({r,s})));
  const type = k=>k==='TRAFFIC'?'Tráfego':'Conversão';
  const format = n=>Number.isSafeInteger(n)?brl(n):'—';
  const period = '<p>Janelas comerciais encerradas (UTC): '+esc(primaryFrom)+' a '+esc(primaryTo)+' versus '+esc(comparisonFrom)+' a '+esc(comparisonTo)+'.</p>';
  const intro = period+'<p class="muted small">Cenários configurados: '+esc(policy.recoveryPct.join(', '))+'% da diferença histórica; ticket atual constante. Exige '+num(policy.minVisits)+' visitas e '+num(policy.minOrders)+' pedidos por período. Não é previsão nem lucro realizado. Estoque observado é histórico, não garantia de disponibilidade atual.</p>';
  const radar = table(['Anúncio','Alavanca','Pedidos adicionais','GMV adicional simulado','Estoque observado','Sinal'],candidates.slice(0,100).map(r=>{
    const g=r.growthOpportunity,s=g.best;
    return '<tr><td>'+esc(r.label||r.id)+'</td><td>'+type(s.kind)+'</td><td>'+num(s.incrementalOrders)+'</td><td>'+format(s.incrementalGmvCents)+'</td><td>'+num(g.stockObserved)+'</td><td>'+esc(g.underused?'Tráfego subaproveitado':'Recuperação a investigar')+'</td></tr>';
  }),'Nenhuma oportunidade priorizável com estoque e unidades observados.');
  const financialRows=table(['Anúncio','GMV adicional simulado','Lucro histórico / GMV','Resultado simulado antes do custo extra','Origem','Avaliação'],financial.slice(0,100).map(r=>{
    const f=r.financialGrowth,s=r.growthOpportunity.best;
    return '<tr><td>'+esc(r.label||r.id)+'</td><td>'+format(s.incrementalGmvCents)+'</td><td>'+pct(f.historicalProfitOverGmvPct)+'</td><td>'+format(f.projectedProfitBeforeExtraActionCostCents)+'</td><td>'+esc(f.sourceClass)+'</td><td>'+esc(f.projectedProfitBeforeExtraActionCostCents>0?'Avaliar custo adicional e estoque':'Não escalar com esta premissa')+'</td></tr>';
  }),'Sem cenários com receita líquida e custos conciliados no intervalo exato.');
  const missingFinancial=table(['Anúncio','Motivo'],candidates.filter(r=>r.financialGrowth?.status!=='HISTORICAL_SCENARIO').slice(0,100).map(r=>{
    const reason={NO_RECORD:'Sem registro financeiro',CONFLICT:'Registros sobrepostos ou divergentes',INVALID_RECORD:'Custos ou origem inválidos',REVENUE_MISMATCH:'Receita líquida ausente ou divergente',NO_SCENARIO:'Sem cenário elegível',BELOW_MIN_MARGIN:'Abaixo da margem histórica mínima'}[r.financialGrowth?.status]||'Sem evidência financeira';
    return '<tr><td>'+esc(r.label||r.id)+'</td><td>'+esc(reason)+'</td></tr>';
  }),'Nenhuma lacuna entre os candidatos.');
  const funnel = table(['Anúncio','Impressões totais','Impressões orgânicas','Impressões pagas','Visitas','Adições ao carrinho','Checkout iniciado','Pedidos','Pedidos/visitas'],eligible.slice(0,100).map(r=>{
    const f=r.growthOpportunity.funnel||{};
    const d=r.funnelDetails||{};
    return '<tr><td>'+esc(r.label||r.id)+'</td><td>'+num(d.totalImpressions)+'</td><td>'+num(d.organicImpressions)+'</td><td>'+num(d.paidImpressions)+'</td><td>'+num(f.visits)+'</td><td>'+num(d.addToCart)+'</td><td>'+num(d.checkout)+'</td><td>'+num(f.orders)+'</td><td>'+pct(f.conversionPct)+'</td></tr>';
  }),'Sem observações com janelas compatíveis.');
  const shown = scenarioRows.slice(0,600);
  const option = shown.map(({r,s})=>'<option value="'+s.incrementalGmvCents+'">'+esc((r.label||r.id)+' · '+type(s.kind)+' · '+Math.round(s.recoveryFraction*100)+'% · '+format(s.incrementalGmvCents))+'</option>').join('');
  const scenarios = table(['Anúncio','Alavanca','Recuperação','Visitas alvo','Conversão alvo','Pedidos adicionais','GMV adicional simulado','Estoque'],shown.map(({r,s})=>{
    const g=r.growthOpportunity;
    return '<tr><td>'+esc(r.label||r.id)+'</td><td>'+type(s.kind)+'</td><td>'+num(s.recoveryFraction*100)+'%</td><td>'+num(s.targetVisits)+'</td><td>'+pct(s.targetConversionPct)+'</td><td>'+num(s.incrementalOrders)+'</td><td>'+format(s.incrementalGmvCents)+'</td><td>'+esc(!g.best?'Capacidade não comprovada ou cenário conservador indisponível':s.stockLimited?'Limitado pelo estoque observado':'Sem limite atingido na observação')+'</td></tr>';
  }),'Sem cenários positivos com a amostra mínima.');
  const tableFinancialNote=()=>'<h3>Dados financeiros a completar</h3>'+missingFinancial+'<p class="muted small">Registros da loja inteira não substituem a conciliação do anúncio. Até 100 lacunas exibidas.</p><button class="btn" data-act="nav" data-view="finance">Abrir financeiro</button>';
  return (growthEnabled(policy,'underused')?card('Produtos subaproveitados',underusedRows):'')+(growthEnabled(policy,'simulator',3)?card('Radar de oportunidades — recuperação histórica',intro+'<p>Anúncios retornados: '+num(rows.length)+' · Comparáveis: '+num(eligible.length)+' · Priorizáveis: '+num(candidates.length)+'</p>'+radar+'<p class="muted small">Até 100 anúncios por maior GMV adicional no cenário configurado; escolhe somente uma alavanca por anúncio. Não soma alternativas, não recomenda investimento sem validar margem e custo.</p>'):'')
    +(growthEnabled(policy,'financial',3)?card('Priorização financeira — cenário histórico', '<p class="muted small">Até 100 resultados ordenados por lucro histórico projetado sobre GMV adicional no cenário configurado. A receita líquida deve coincidir com um registro único do mesmo anúncio e período; todos os custos devem estar confirmados. A proporção histórica inclui custos registrados e Ads históricos, não comprova margem incremental futura. Não desconta o custo extra da ação; valores negativos são preservados. Não autoriza investimento.</p>'+financialRows+tableFinancialNote()):'')
    +(growthEnabled(policy,'simulator',3)?card('Simulador por anúncio',scenarios+'<p class="muted small">Exibindo '+num(shown.length)+' de '+num(scenarioRows.length)+' alternativas. Tráfego e conversão são alternativas, não aditivas.</p>')
    +card('Simulação de contribuição incremental', shown.length?'<div class="form-grid"><label>Cenário<select id="growth-scenario" data-revision="'+esc(result?.policy?.revision||'')+'">'+option+'</select></label><label>Margem incremental estimada (%)<input id="growth-margin" type="number" min="-100" max="100" step="0.01" placeholder="Informe sua premissa"></label><label>Custo adicional da ação (R$)<input id="growth-cost" type="number" min="0" step="0.01" placeholder="Informe inclusive zero"></label></div><button class="btn" data-act="growth-evaluate">Calcular contribuição simulada</button><div id="growth-evaluation" aria-live="polite"></div><p class="muted small">Margem informada deve descontar custos variáveis incrementais, taxas, frete, tributos e devoluções; não duplicar custo da ação. Sem premissas, não estimar contribuição. Estoque deve ser revalidado antes de executar.</p>':'<p>Sem cenários para simular.</p>'):'')
    +(growthEnabled(policy,'funnel',1)?card('Raio-X do funil observado',funnel+eligible.slice(0,10).map(renderObservedFunnel).join('')+'<p class="muted small">Até 100 anúncios. Impressões orgânicas e pagas e adições ao carrinho são exibidas separadamente apenas com evidência explícita do anúncio. Não somar impressões, inferir usuários únicos ou abandono. Impressões totais e checkout iniciado exigem rótulos específicos do anúncio; ausência permanece indisponível.</p>'):'');
}

const VIEWS = {
  controlCenter: { label:'Lord Control Center', icon:'⚙', render:viewControlCenter },
  systemHealth: { label:'Saúde do sistema', icon:'✓', render:viewSystemHealth },
  growthOpportunities: { label: 'Oportunidades de crescimento', icon: '↗', render: viewGrowthOpportunities },
  marketResearch:{label:'Inteligência comercial',icon:'◎',render:viewMarketResearch},
  pricingAnalytics:{label:'Inteligência de preço',icon:'$',render:viewPricingAnalytics},
  adsIntelligence:{label:'Inteligência Ads',icon:'↗',render:viewAdsIntelligence},
  contentIntelligence:{label:'Inteligência de conteúdo',icon:'◎',render:viewContentIntelligence},
  portfolioMatrix:{label:'Matriz de portfólio',icon:'▦',render:viewPortfolioMatrix},
  regionalIntelligence:{label:'Inteligência regional',icon:'↗',render:viewRegional},
  expansionIntelligence:{label:'Inteligência de expansão',icon:'↗',render:viewExpansion},
  supplierIntelligence:{label:'Inteligência de fornecedores',icon:'↗',render:viewSuppliers},
  cohorts:{label:'Análise de coortes',icon:'↗',render:viewCohorts},
  repeatPurchase:{label:'Inteligência de recompra',icon:'↗',render:viewRepeatPurchase},
  predictiveHealth:{label:'Saúde comercial preditiva',icon:'↗',render:viewPredictiveHealth},
  immobilizedCapital:{label:'Capital imobilizado',icon:'↗',render:viewImmobilized},
  reputationIntelligence:{label:'Inteligência de reputação',icon:'↗',render:viewReputation},
  freightIntelligence:{label:'Inteligência de frete',icon:'↗',render:viewFreight},
  seasonality:{label:'Inteligência de sazonalidade',icon:'↗',render:viewSeasonality},
  competitiveBenchmark:{label:'Benchmark competitivo',icon:'↗',render:viewBenchmark},
  commercialStrength:{label:'Índice de força comercial',icon:'↗',render:viewStrength},
  buyBox:{label:'Inteligência de Buy Box',icon:'↗',render:viewBuyBox},
  shareSearch:{label:'Share of Search',icon:'↗',render:viewShareSearch},
  searchSimulator:{label:'Simulador de busca',icon:'↗',render:viewSearchSimulator},
  launchIntelligence:{label:'Inteligência de lançamentos',icon:'↗',render:viewLaunchIntel},
  strategyMemory:{label:'Memória de estratégias',icon:'↗',render:viewStrategyMemory},
  commercialGoals:{label:'Metas comerciais',icon:'↗',render:viewCommercialGoals},
  digitalSimulator:{label:'Simulador digital',icon:'↗',render:viewDigital},
  lifecycle:{label:'Ciclo de vida dos produtos',icon:'↗',render:viewLifecycle},
  assortment:{label:'Lacunas de sortimento',icon:'▦',render:viewAssortment},
  kitAffinity:{label:'Kits inteligentes',icon:'▦',render:viewKitAffinity},
  stockCapital:{label:'Capital em estoque',icon:'▦',render:viewStockCapital},
  skuForecast:{label:'Previsão por SKU',icon:'↗',render:viewSkuForecast},
  revenueRadar: { label: 'Radar de vendas perdidas', icon: '◎', render: viewRevenueRadar },
  exec: { label: 'Visão executiva', icon: '◧', render: viewExec },
  prestart: { label: 'Pré-Start & Diagnóstico', icon: '✓', render: viewPrestart },
  browserSync: { label: 'Extensão & Coletas', icon: '⇄', render: viewBrowserSync },
  listings: { label: 'Anúncios & Captura', icon: '▤', render: viewListings },
  finance: { label: 'Financeiro', icon: '⊞', render: viewFinance },
  ads: { label: 'Publicidade & Ads', icon: '◈', render: viewAds },
  profitability: { label: 'Rentabilidade', icon: '⊞', render: viewProfitability },
  inventory: { label: 'Estoque & Operação', icon: '▤', render: viewInventory },
  productOperations: { label: 'Anúncios & Variações', icon: '▤', render: viewProductOperations },
  keywords: { label: 'SEO & Keywords', icon: '⌕', render: viewKeywords },
  market: { label: 'Radar de mercado', icon: '◎', render: viewMarket },
  competition: { label: 'Concorrência', icon: '⚔', render: viewCompetition },
  pricing: { label: 'Preço & Ofertas', icon: '◈', render: viewPricing },
  voc: { label: 'Voz do cliente', icon: '☰', render: viewVoc },
  growth: { label: 'Growth Lab', icon: '⟳', render: viewGrowth },
  agents: { label: 'Agentes de IA', icon: '✦', render: viewAgents },
  observedLearning:{label:'Aprendizado dos agentes',icon:'◎',render:viewObservedLearning},
  tasks: { label: 'Tarefas', icon: '⧗', render: viewTasks },
  connectors: { label: 'Conectores', icon: '⇄', render: viewConnectors },
  accounts: { label: 'Contas & Catálogo', icon: '▣', render: viewAccounts },
  compare: { label: 'Comparativo', icon: '▥', render: viewCompare },
  media: { label: 'Biblioteca de imagens', icon: '▧', render: viewMedia },
  users: { label: 'Usuários', icon: '♙', render: viewUsers },
  admin: { label: 'Administração', icon: '⚙', render: viewAdmin },
};

const PRIMARY_VIEWS = ['exec', 'compare', 'browserSync', 'regionalIntelligence'];
const NAV_GROUPS = [
  ['Operação', ['listings', 'productOperations', 'inventory', 'accounts', 'tasks', 'connectors']],
  ['Finanças e Ads', ['finance', 'profitability', 'ads', 'pricing', 'pricingAnalytics', 'adsIntelligence']],
  ['Inteligência de mercado', ['growthOpportunities', 'marketResearch', 'market', 'competition', 'keywords', 'contentIntelligence', 'competitiveBenchmark', 'commercialStrength', 'buyBox', 'shareSearch', 'searchSimulator', 'revenueRadar']],
  ['Produtos e crescimento', ['growth', 'portfolioMatrix', 'expansionIntelligence', 'supplierIntelligence', 'immobilizedCapital', 'freightIntelligence', 'seasonality', 'launchIntelligence', 'strategyMemory', 'commercialGoals', 'digitalSimulator', 'lifecycle', 'assortment', 'kitAffinity', 'stockCapital', 'skuForecast']],
  ['Clientes e reputação', ['voc', 'cohorts', 'repeatPurchase', 'predictiveHealth', 'reputationIntelligence']],
  ['Automação e sistema', ['agents', 'observedLearning', 'controlCenter', 'systemHealth', 'prestart', 'media', 'users', 'admin']],
];


function workspaceGroups() {
  const seen = new Set();
  const groups = [['Painel', PRIMARY_VIEWS], ...NAV_GROUPS].map(([label, keys]) => [label, keys.filter(key => {
    if (!Object.hasOwn(VIEWS, key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  })]);
  const remaining = Object.keys(VIEWS).filter(key => !seen.has(key));
  if (remaining.length) groups.push(['Outros módulos', remaining]);
  return groups.filter(([, keys]) => keys.length);
}

function renderWorkspaceDirectory() {
  const groups = workspaceGroups().map(([label, keys]) => [label, keys.filter(key => key !== 'exec')]).filter(([, keys]) => keys.length);
  const count = groups.reduce((sum, [, keys]) => sum + keys.length, 0);
  const cards = groups.map(([label, keys]) => `<details class="workspace-group">
    <summary><span>${esc(label)}</span><span class="workspace-count">${keys.length} módulos</span></summary>
    <div class="workspace-grid">${keys.map(key => `<button type="button" class="exec-shortcut workspace-module" data-act="nav" data-view="${esc(key)}"><span class="exec-metric-icon blue" aria-hidden="true">${esc(VIEWS[key].icon)}</span><span><strong>${esc(VIEWS[key].label)}</strong><small>Abrir módulo</small></span><span class="exec-shortcut-arrow" aria-hidden="true">→</span></button>`).join('')}</div>
  </details>`).join('');
  return `<section class="card workspace-directory" aria-labelledby="workspace-directory-title">
    <header><div><h2 id="workspace-directory-title" tabindex="-1">Todos os módulos</h2><p class="muted small">${count} telas disponíveis na navegação · expanda uma categoria para explorar.</p></div></header>
    <div class="workspace-groups">${cards}</div>
  </section>`;
}

function renderNav() {
  const nav = $('#nav');
  const openGroups = new Set(Array.from(nav.querySelectorAll('details[open]'), group => group.dataset.group));
  const groups = workspaceGroups().slice(1);
  const item = key => {
    const view = VIEWS[key];
    const active = state.view === key;
    return `<button type="button" class="nav-item${active ? ' active' : ''}" data-act="nav" data-view="${key}" ${active ? 'aria-current="page"' : ''}>
      <span class="nav-icon" aria-hidden="true">${COCKPIT_VIEW_ICONS[key]?cockpitIcon(COCKPIT_VIEW_ICONS[key]):view.icon === '↗' ? '<span class="icon-trend">→</span>' : view.icon}</span><span>${esc(view.label)}</span>
    </button>`;
  };
  nav.innerHTML = `<div id="nav-groups"><div class="nav-label">Painel</div>${PRIMARY_VIEWS.map(item).join('')}
    <div class="nav-label nav-label-modules">Módulos</div>
    ${groups.map(([label, keys]) => `<details class="nav-group" data-group="${esc(label)}" ${openGroups.has(label) || keys.includes(state.view) ? 'open' : ''}>
      <summary>${esc(label)}</summary><div>${keys.map(item).join('')}</div>
    </details>`).join('')}</div>
    <div id="nav-results" hidden>
      <p id="nav-search-status" class="nav-search-status" role="status"></p>
      <div id="nav-result-items"></div>
    </div>`;
  filterNav();
}

function filterNav() {
  const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
  const query = normalize($('#nav-search').value).trim();
  const groups = $('#nav-groups');
  const results = $('#nav-results');
  groups.hidden = Boolean(query);
  results.hidden = !query;
  if (!query) return;

  const terms = query.split(/\s+/);
  const nameMatches = [];
  const aliases = [];
  const groupMatches = [];
  for (const button of groups.querySelectorAll('.nav-item')) {
    const name = normalize(VIEWS[button.dataset.view].label);
    const group = button.closest('[data-group]')?.dataset.group || '';
    if (terms.every(term => name.includes(term))) nameMatches.push(button);
    else if (terms.every(term => (name + ' ' + normalize(COCKPIT_ALIASES[button.dataset.view]||'')).includes(term))) aliases.push(button);
    else if (terms.every(term => (name + ' ' + normalize(group)).includes(term))) groupMatches.push(button);
  }
  const matches = [...nameMatches, ...aliases, ...groupMatches];
  $('#nav-search-status').textContent = matches.length
    ? `${matches.length} ${matches.length === 1 ? 'funcionalidade encontrada' : 'funcionalidades encontradas'}`
    : 'Nenhuma funcionalidade encontrada.';
  $('#nav-result-items').replaceChildren(...matches.map(button => button.cloneNode(true)));
}


const DASH_WIDGETS = {
  history: ['Evolução e cobertura', '.exec-columns'],
  shortcuts: ['Atalhos operacionais', '[aria-labelledby="exec-workspace-title"]'],
  extra: ['Mais indicadores', '.exec-details'],
  missions: ['Missões do dia', '#exec-missions'],
  alerts: ['Alertas', '#exec-alerts'],
  financial: ['Lucro realizado', '#exec-financial'],
  diagnostics: ['Diagnósticos automáticos', '[data-exec-widget="diagnostics"]'],
  forecast: ['Previsão de tendência', '[data-exec-widget="forecast"]'],
};
const DASH_PRESETS = {
  executive: ['history','shortcuts','extra','missions','alerts','diagnostics','financial','forecast'],
  finance: ['financial','extra','history','diagnostics','alerts','missions','forecast','shortcuts'],
  marketing: ['diagnostics','history','forecast','extra','missions','alerts','shortcuts','financial'],
  operation: ['missions','alerts','shortcuts','history','extra','diagnostics','financial','forecast'],
  marketplace: ['shortcuts','diagnostics','history','alerts','extra','missions','financial','forecast'],
  stock: ['alerts','missions','extra','shortcuts','history','diagnostics','forecast','financial'],
  ai: ['diagnostics','missions','alerts','shortcuts','history','forecast','extra','financial'],
  technical: ['alerts','shortcuts','diagnostics','missions','history','extra','financial','forecast'],
  commercial: ['history','forecast','diagnostics','financial','extra','alerts','missions','shortcuts'],
  monitoring: ['alerts','diagnostics','missions','forecast','history','extra','shortcuts','financial'],
};
function normalizeLayoutFilters(raw){
  return {marketplace:['mercado_livre','shopee','amazon'].includes(raw?.marketplace)?raw.marketplace:'',days:[1,7,30,90,365].includes(raw?.days)?raw.days:30,listingId:typeof raw?.listingId==='string'?raw.listingId.slice(0,200):'',skuId:typeof raw?.skuId==='string'?raw.skuId.slice(0,200):'',comparisonDays:raw?.comparisonDays===30?30:7};
}
function normalizeSavedLayouts(raw) {
  if(!Array.isArray(raw))return [];
  const result=[],names=new Set(),known=Object.keys(DASH_WIDGETS);
  const list=value=>Array.isArray(value)?[...new Set(value.filter(key=>known.includes(key)))]:[];
  for(const layout of raw){
    const name=typeof layout?.name==='string'?layout.name.trim().slice(0,60):'';
    if(!name||names.has(name.toLocaleLowerCase('pt-BR')))continue;
    const order=list(layout.order);
    result.push({name,order:[...order,...known.filter(key=>!order.includes(key))],hidden:list(layout.hidden),compact:list(layout.compact),...(['light','dark','auto'].includes(layout.theme)?{theme:layout.theme}:{}),...(['indigo','teal','violet','blue'].includes(layout.accent)?{accent:layout.accent}:{}),...(layout.filters&&typeof layout.filters==='object'?{filters:normalizeLayoutFilters(layout.filters)}:{}),...(layout.accountId===null||typeof layout.accountId==='string'&&layout.accountId.length>0&&layout.accountId.length<=200?{accountId:layout.accountId}:{})});
    names.add(name.toLocaleLowerCase('pt-BR'));
    if(result.length===12)break;
  }
  return result;
}
function normalizeDashboardPrefs(raw) {
  const known = Object.keys(DASH_WIDGETS);
  const list = value => Array.isArray(value) ? [...new Set(value.filter(key => known.includes(key)))] : [];
  const order = list(raw?.order);
  return { theme: ['light','dark','auto'].includes(raw?.theme) ? raw.theme : 'dark',
    order: [...order, ...DASH_PRESETS.executive.filter(key => !order.includes(key))],
    hidden: list(raw?.hidden), compact: list(raw?.compact),
    accent:['indigo','teal','violet','blue'].includes(raw?.accent)?raw.accent:'indigo',
    layouts:normalizeSavedLayouts(raw?.layouts),
    favorites: Array.isArray(raw?.favorites) ? [...new Set(raw.favorites.filter(key => typeof key === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key)))].slice(0,57) : [] };
}
function moveDashboardWidget(order, from, to) {
  if (!order.includes(from) || !order.includes(to) || from === to) return [...order];
  const next = order.filter(key => key !== from);
  next.splice(order.indexOf(to), 0, from);
  return next;
}
let recentViews = [];
let dashboardPrefs = normalizeDashboardPrefs(null);
let dashboardPrefsAvailable = false, dashboardPrefsDirty = false;
function applyDashboardTheme() {
  document.documentElement.dataset.lordTheme=dashboardPrefs.theme;
  document.documentElement.dataset.lordAccent=dashboardPrefs.accent;
}
function mountDashboardWorkspace(host) {
  const executive = host.querySelector('.executive');
  const directory = executive?.querySelector('.workspace-directory');
  if (!executive || !directory) return;
  const widgets = new Map(Object.entries(DASH_WIDGETS).map(([key, [, selector]]) => [key, executive.querySelector(selector)]).filter(([, node]) => node));
  const toolbar = document.createElement('section');
  toolbar.className = 'card lord-customizer';
  toolbar.innerHTML = `<header><div><h2>Seu painel</h2><p class="muted small">Organize os módulos sem perder acesso aos dados.</p></div><button type="button" class="btn" data-custom="open" aria-expanded="false">Personalizar</button></header>
    <div class="lord-custom-body" hidden><div class="form-row"><label>Perfil<select data-custom="preset"><option value="">Escolher modelo</option><option value="executive">Executivo</option><option value="finance">Financeiro</option><option value="marketing">Marketing</option><option value="operation">Operacional</option><option value="marketplace">Marketplace</option><option value="stock">Estoque</option><option value="ai">Inteligência artificial</option><option value="technical">Técnico</option><option value="commercial">Comercial</option><option value="monitoring">Monitoramento</option></select></label><label>Tema<select data-custom="theme"><option value="light">Claro</option><option value="dark">Escuro</option><option value="auto">Sistema</option></select></label><label>Cor de destaque<select data-custom="accent"><option value="indigo">Índigo</option><option value="teal">Verde petróleo</option><option value="violet">Violeta</option><option value="blue">Azul</option></select></label></div>
    <div class="lord-layout-library"><h3>Meus layouts</h3><div class="form-row"><label>Nome do layout<input maxlength="60" data-custom="layout-name" placeholder="Ex.: Revisão semanal"></label><button type="button" class="btn" data-custom="layout-store">Guardar layout atual</button></div><div class="form-row"><label>Layouts guardados<select data-custom="layout-choice"><option value="">Selecione</option></select></label><button type="button" class="btn" data-custom="layout-load">Aplicar</button><button type="button" class="btn ghost" data-custom="layout-delete">Excluir</button></div><p class="muted small">Até 12 layouts por usuário. Use Salvar preferências para persistir as alterações.</p></div>
    <div class="lord-custom-list"></div><div class="actions"><button type="button" class="btn primary" data-custom="save">Salvar preferências</button><button type="button" class="btn" data-custom="reset">Restaurar padrão</button></div><p class="muted small" data-custom="status" role="status"></p></div>`;
  executive.insertBefore(toolbar, executive.querySelector('.exec-columns') || directory);
  const grid = document.createElement('div'); grid.className = 'lord-widget-grid';
  executive.insertBefore(grid, directory);
  const find = key => toolbar.querySelector('[data-custom="'+key+'"]');
  const body = toolbar.querySelector('.lord-custom-body'), list = toolbar.querySelector('.lord-custom-list');
  const status = find('status'), save = find('save'), theme = find('theme'), preset = find('preset');
  const accent=find('accent'),layoutChoice=find('layout-choice'),layoutName=find('layout-name');
  const shells = new Map(); let saving = false, dragging = '';
  const quick = document.createElement('section'); quick.className = 'card lord-quick';
  executive.insertBefore(quick, toolbar);
  const favorites = new Map();
  for (const nav of directory.querySelectorAll('.workspace-module')) {
    const key = nav.dataset.view;
    if (!Object.hasOwn(VIEWS,key)) continue;
    const wrap = document.createElement('div'); wrap.className = 'lord-module-wrap';
    nav.replaceWith(wrap); wrap.append(nav);
    const star = document.createElement('button'); star.type = 'button'; star.className = 'btn lord-star';
    star.setAttribute('aria-label','Favoritar '+VIEWS[key].label); star.title = 'Adicionar ou remover favorito'; wrap.append(star); favorites.set(key,star);
    star.addEventListener('click', () => {
      dashboardPrefs.favorites = dashboardPrefs.favorites.includes(key) ? dashboardPrefs.favorites.filter(k => k !== key) : [...dashboardPrefs.favorites,key];
      changed(false); body.hidden = false; find('open').setAttribute('aria-expanded','true');
    });
  }
  function renderQuick() {
    const links = keys => keys.filter(k => Object.hasOwn(VIEWS,k) && k !== 'exec').map(k => `<button type="button" class="btn" data-act="nav" data-view="${esc(k)}">${esc(VIEWS[k].label)}</button>`).join('');
    quick.innerHTML = `<header><h2>Acesso rápido</h2></header><div class="card-body"><strong>Favoritos</strong><div class="actions">${links(dashboardPrefs.favorites) || '<span class="muted small">Marque a estrela ao lado de um módulo no catálogo.</span>'}</div><strong>Recentes nesta sessão</strong><div class="actions">${links(recentViews) || '<span class="muted small">Nenhum módulo visitado ainda.</span>'}</div></div>`;
    for (const [key,star] of favorites) { const on = dashboardPrefs.favorites.includes(key); star.textContent = on ? '★' : '☆'; star.setAttribute('aria-pressed',String(on)); }
  }
  for (const [key, widget] of widgets) {
    const shell = document.createElement('div'); shell.className = 'lord-widget'; shell.dataset.widget = key;
    shell.append(widget); shells.set(key, shell);
  }
  function sync() {
    for (const key of dashboardPrefs.order) {
      const shell = shells.get(key); if (!shell) continue;
      shell.hidden = dashboardPrefs.hidden.includes(key);
      shell.classList.toggle('compact', dashboardPrefs.compact.includes(key)); grid.append(shell);
    }
    theme.value = dashboardPrefs.theme; accent.value=dashboardPrefs.accent;
    const selected=layoutChoice.value;
    layoutChoice.replaceChildren(...[['','Selecione'],...dashboardPrefs.layouts.map(l=>[l.name,l.name])].map(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;return option;}));
    if(dashboardPrefs.layouts.some(l=>l.name===selected))layoutChoice.value=selected;
    find('layout-load').disabled=find('layout-delete').disabled=!layoutChoice.value;
    applyDashboardTheme(); renderQuick();
    save.disabled = saving || !dashboardPrefsAvailable || !dashboardPrefsDirty;
    status.textContent = !dashboardPrefsAvailable ? 'Preferências temporárias: armazenamento por usuário indisponível.' : dashboardPrefsDirty ? 'Alterações ainda não salvas.' : 'Preferências carregadas.';
  }
  function renderControls(focusKey, action) {
    list.innerHTML = dashboardPrefs.order.map((key, index) => `<div class="lord-custom-row" data-widget-key="${key}">
      <span class="lord-drag" draggable="true" title="Arraste para reorganizar" aria-hidden="true">⠿</span><strong>${esc(DASH_WIDGETS[key][0])}</strong>
      <label class="chk"><input type="checkbox" data-pref="visible" ${dashboardPrefs.hidden.includes(key) ? '' : 'checked'}> Visível</label>
      <label class="chk"><input type="checkbox" data-pref="compact" ${dashboardPrefs.compact.includes(key) ? 'checked' : ''}> Compacto</label>
      <button type="button" class="btn tiny" data-move="up" aria-label="Subir ${esc(DASH_WIDGETS[key][0])}" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" class="btn tiny" data-move="down" aria-label="Descer ${esc(DASH_WIDGETS[key][0])}" ${index === dashboardPrefs.order.length-1 ? 'disabled' : ''}>↓</button></div>`).join('');
    if (focusKey && action) {
      const row = Array.from(list.children).find(el => el.dataset.widgetKey === focusKey);
      const button = row?.querySelector('[data-move="'+action+'"]');
      if (button && !button.disabled) button.focus(); else row?.querySelector('[data-move]:not(:disabled)')?.focus();
    }
  }
  function changed(refresh = true) { dashboardPrefsDirty = true; sync(); if (refresh) renderControls(); }
  find('open').addEventListener('click', event => { body.hidden = !body.hidden; event.currentTarget.setAttribute('aria-expanded', String(!body.hidden)); });
  theme.addEventListener('change', () => { dashboardPrefs.theme = theme.value; changed(false); });
  accent.addEventListener('change',()=>{dashboardPrefs.accent=accent.value;changed(false);});
  layoutChoice.addEventListener('change',()=>{find('layout-load').disabled=find('layout-delete').disabled=!layoutChoice.value;});
  find('layout-store').addEventListener('click',()=>{
    const name=layoutName.value.trim();
    if(!name||name.length>60){toast('Informe um nome de até 60 caracteres.','bad');return;}
    const previous=dashboardPrefs.layouts.find(l=>l.name.toLocaleLowerCase('pt-BR')===name.toLocaleLowerCase('pt-BR'));
    if(previous&&!confirm('Substituir o layout '+previous.name+'?'))return;
    if(!previous&&dashboardPrefs.layouts.length>=12){toast('Limite de 12 layouts atingido.','bad');return;}
    dashboardPrefs.layouts=normalizeSavedLayouts([...dashboardPrefs.layouts.filter(l=>l!==previous),{name,order:dashboardPrefs.order,hidden:dashboardPrefs.hidden,compact:dashboardPrefs.compact,theme:dashboardPrefs.theme,accent:dashboardPrefs.accent,filters:normalizeLayoutFilters(state.execFilters),accountId:state.accountId||null}]);
    changed(false);layoutChoice.value=name;find('layout-load').disabled=find('layout-delete').disabled=false;layoutName.value='';
  });
  find('layout-load').addEventListener('click',async()=>{
    const selected=dashboardPrefs.layouts.find(l=>l.name===layoutChoice.value);if(!selected)return;
    if(selected.accountId&&!(state.activeAccounts||[]).some(account=>account.id===selected.accountId)){toast('A loja deste layout não está ativa. Nenhum filtro foi alterado.','bad');return;}
    const accountChanged=!!selected.accountId&&selected.accountId!==state.accountId;
    const filterChanged=!!selected.filters&&JSON.stringify(normalizeLayoutFilters(state.execFilters))!==JSON.stringify(selected.filters);
    for(const key of ['order','hidden','compact'])dashboardPrefs[key]=[...selected[key]];
    if(selected.theme)dashboardPrefs.theme=selected.theme;
    if(selected.accent)dashboardPrefs.accent=selected.accent;
    if(accountChanged){selectAccount(selected.accountId);const account=$('#account');if(account)account.value=selected.accountId;}
    if(selected.filters)state.execFilters={...selected.filters};
    changed();
    if(accountChanged||filterChanged){await renderView();const open=$('[data-custom="open"]');if(open?.getAttribute('aria-expanded')==='false')open.click();}
  });
  find('layout-delete').addEventListener('click',()=>{
    const name=layoutChoice.value;if(!name||!confirm('Excluir o layout '+name+'?'))return;
    dashboardPrefs.layouts=dashboardPrefs.layouts.filter(l=>l.name!==name);changed(false);
  });
  preset.addEventListener('change', () => {
    if (!Object.hasOwn(DASH_PRESETS,preset.value)) return;
    dashboardPrefs.order = [...DASH_PRESETS[preset.value]]; dashboardPrefs.hidden = []; dashboardPrefs.compact = []; changed(); preset.value = '';
  });
  list.addEventListener('change', event => {
    const input = event.target, key = input.closest('[data-widget-key]')?.dataset.widgetKey;
    if (!key || !Object.hasOwn(DASH_WIDGETS,key)) return;
    const field = input.dataset.pref === 'visible' ? 'hidden' : input.dataset.pref === 'compact' ? 'compact' : '';
    if (!field) return;
    const include = field === 'hidden' ? !input.checked : input.checked;
    dashboardPrefs[field] = dashboardPrefs[field].filter(value => value !== key);
    if (include) dashboardPrefs[field].push(key); changed(false);
  });
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-move]'); if (!button || button.disabled) return;
    const key = button.closest('[data-widget-key]').dataset.widgetKey;
    const target = dashboardPrefs.order[dashboardPrefs.order.indexOf(key) + (button.dataset.move === 'up' ? -1 : 1)];
    if (!target) return;
    dashboardPrefs.order = moveDashboardWidget(dashboardPrefs.order,key,target); changed(false); renderControls(key,button.dataset.move);
  });
  list.addEventListener('dragstart', event => {
    const handle = event.target.closest('.lord-drag'); if (!handle || !event.dataTransfer) return;
    dragging = handle.closest('[data-widget-key]').dataset.widgetKey;
    event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain',dragging);
  });
  list.addEventListener('dragover', event => { if (dragging && event.target.closest('[data-widget-key]')) event.preventDefault(); });
  list.addEventListener('drop', event => {
    if (!dragging) return; event.preventDefault();
    dashboardPrefs.order = moveDashboardWidget(dashboardPrefs.order,dragging,event.target.closest('[data-widget-key]')?.dataset.widgetKey);
    dragging = ''; changed();
  });
  list.addEventListener('dragend', () => { dragging = ''; });
  find('reset').addEventListener('click', () => { dashboardPrefs = normalizeDashboardPrefs({layouts:dashboardPrefs.layouts}); changed(); });
  save.addEventListener('click', async () => {
    const submitted = normalizeDashboardPrefs(dashboardPrefs); saving = true; sync();
    try { await api('ui.preferences.set',submitted); dashboardPrefsDirty = JSON.stringify(submitted) !== JSON.stringify(dashboardPrefs); toast('Preferências salvas para o usuário.'); }
    catch (error) { toast('Não foi possível salvar: '+error.message,'bad'); }
    finally { saving = false; sync(); }
  });
  executive.addEventListener('click', event => {
    const href = event.target.closest('a[href^="#exec-"]')?.getAttribute('href');
    if (!href) return;
    const target = document.getElementById(href.slice(1));
    const shell = target?.closest('.lord-widget');
    if (!shell?.hidden) return;
    dashboardPrefs.hidden = dashboardPrefs.hidden.filter(key => key !== shell.dataset.widget);
    changed(); // explícita navegação restaura a visibilidade; salvar continua opcional
  });
  sync(); renderControls();
}



function recommendationImpactRange(raw) {
  try {const v=typeof raw==='string'?JSON.parse(raw):raw;return v?.unit==='BRL_PER_PERIOD'&&Number.isSafeInteger(v.lowCents)&&Number.isSafeInteger(v.highCents)&&v.highCents>=v.lowCents?v:null;}catch{return null;}
}
function recommendationEvidence(raw) {
  try {const v=typeof raw==='string'?JSON.parse(raw):raw;return Array.isArray(v)?v.slice(0,30):[];}catch{return [];}
}
const OPPORTUNITY_LEVELS={LOW:'Baixa',MEDIUM:'Média',HIGH:'Alta'};
const OPPORTUNITY_DIMENSIONS={priority:'Prioridade',urgency:'Urgência',complexity:'Complexidade',risk:'Risco avaliado',effort:'Esforço'};
function opportunityClassification(row){
  let raw=row?.classification_json;
  try{if(typeof raw==='string')raw=JSON.parse(raw);}catch{raw=null;}
  const result={};
  for(const key of Object.keys(OPPORTUNITY_DIMENSIONS))result[key]=Object.hasOwn(OPPORTUNITY_LEVELS,raw?.[key])?raw[key]:null;
  result.category=typeof raw?.category==='string'&&raw.category.trim()?raw.category.trim().slice(0,80):null;
  return result;
}
function opportunityClassificationMarkup(r){
  const c=opportunityClassification(r);
  return `<details><summary>Classificação pessoal</summary><p class="muted small">Avaliação manual por usuário. Ausência de classificação não significa risco baixo. Categoria do agente: ${esc(r.agent_key||'—')}</p><div class="form-grid" data-opp-classification="${esc(r.id)}">${Object.entries(OPPORTUNITY_DIMENSIONS).map(([key,label])=>`<label>${esc(label)}<select data-opp-field="${key}"><option value="">Não avaliada</option>${Object.entries(OPPORTUNITY_LEVELS).map(([value,name])=>`<option value="${value}" ${c[key]===value?'selected':''}>${name}</option>`).join('')}</select></label>`).join('')}<label>Categoria<input maxlength="80" data-opp-field="category" value="${esc(c.category||'')}"></label><button type="button" class="btn" data-act="opportunity-classify" data-id="${esc(r.id)}" data-account="${esc(r.account_id||'')}">Salvar classificação</button><button type="button" class="btn secondary" data-opp-discard>Descartar alterações</button></div></details>`;
}
function filterOpportunities(rows,order,status,query,minConfidence) {
  const confidence=r=>typeof r.confidence==='number'&&Number.isFinite(r.confidence)&&r.confidence>=0&&r.confidence<=1?r.confidence:null;
  const q=String(query||'').trim().toLocaleLowerCase('pt-BR');
  const list=rows.filter(r=>(status==='all'||r.status===status)&&(!q||[r.diagnosis,r.action_proposed,r.listing_id,r.risk,r.agent_key,opportunityClassification(r).category].some(v=>String(v||'').toLocaleLowerCase('pt-BR').includes(q)))&&(!minConfidence||(confidence(r)!==null&&confidence(r)>=minConfidence)));
  if(order==='confidence')list.sort((a,b)=>(confidence(b)??-1)-(confidence(a)??-1));
  else if(order==='impact')list.sort((a,b)=>(recommendationImpactRange(b.impact_range_json)?.highCents??-Infinity)-(recommendationImpactRange(a.impact_range_json)?.highCents??-Infinity));
  else if(Object.hasOwn(OPPORTUNITY_DIMENSIONS,order)){
    const rank={LOW:1,MEDIUM:2,HIGH:3};
    list.sort((a,b)=>(rank[opportunityClassification(b)[order]]??0)-(rank[opportunityClassification(a)[order]]??0));
  }else if(order==='category')list.sort((a,b)=>{const x=opportunityClassification(a).category||a.agent_key,y=opportunityClassification(b).category||b.agent_key;return x&&y?String(x).localeCompare(String(y),'pt-BR'):x?-1:y?1:0;});
  else list.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
  return list;
}
function renderOpportunityPreview(rows, order = 'recent', status = 'all',query='',minConfidence=0,limit=6) {
  if (!Array.isArray(rows)) return '<p class="muted">Consulta indisponível. Nenhum resultado foi inferido.</p>';
  const confidence = r => typeof r.confidence === 'number' && Number.isFinite(r.confidence) && r.confidence >= 0 && r.confidence <= 1 ? r.confidence : null;
  const list = filterOpportunities(rows,order,status,query,minConfidence);
  if(!list.length)return '<p class="muted">Nenhuma recomendação registrada para este filtro.</p>';
  return '<p class="muted small">'+num(Math.min(limit,list.length))+' de '+num(list.length)+' recomendações filtradas</p><div class="lord-opportunity-list">'+list.slice(0,limit).map(r=>`<article class="lord-opportunity"><div class="lord-opportunity-top"><span class="lord-opportunity-tag">${esc(r.status||'Estado não informado')}</span><span class="muted small">${esc(dt(r.created_at))}</span></div><h3>${esc(r.diagnosis||'Diagnóstico não informado')}</h3><p>${esc(r.action_proposed||'Ação não informada')}</p><div class="lord-opportunity-meta"><span>Confiança informada: <strong>${confidence(r)===null?'—':esc(pct(confidence(r)*100))}</strong></span><span>Impacto informado: ${esc(reportedImpact(r.impact_range_json))}</span></div><details><summary>Risco e critérios de verificação</summary><p><strong>Risco:</strong> ${esc(r.risk||'Não informado')}</p><p><strong>Validação:</strong> ${esc(r.verification_criteria||'Não informada')}</p><p class="muted small">A estimativa não representa resultado realizado.</p><p><strong>Evidências registradas:</strong></p><pre class="json">${esc(JSON.stringify(recommendationEvidence(r.evidence_json),null,2))}</pre></details>${r.id?opportunityClassificationMarkup(r):''}${r.id?'<div class="actions"><button type="button" class="btn tiny" data-act="agent-feedback" data-id="'+esc(r.id)+'" data-decision="ACEITO">Aceitar</button><button type="button" class="btn tiny" data-act="agent-feedback" data-id="'+esc(r.id)+'" data-decision="ADIADO">Adiar</button><button type="button" class="btn tiny ghost" data-act="agent-feedback" data-id="'+esc(r.id)+'" data-decision="REJEITADO">Rejeitar</button></div>':''}</article>`).join('')+'</div>';
}
function mountOpportunityPreview(panel, result) {
  const section=panel.querySelector('.lord-opportunities');
  if(!section)return;
  const order=section.querySelector('[data-opp-order]'),status=section.querySelector('[data-opp-status]'),output=section.querySelector('[data-opp-results]');
  const rows=Array.isArray(result.value)?result.value:null;
  const query=section.querySelector('[data-opp-query]'),confidence=section.querySelector('[data-opp-confidence]'),limit=section.querySelector('[data-opp-limit]');
  const current=status.value;
  const values=rows?[...new Set(rows.map(r=>r.status).filter(s=>typeof s==='string'&&s))].sort():[];
  status.replaceChildren(...[['all','Todos os estados'],...values.filter(s=>s!=='all').map(s=>[s,s])].map(([v,label])=>{const option=document.createElement('option');option.value=v;option.textContent=label;return option;}));
  if(values.includes(current))status.value=current;
  const drafts=output._classificationDrafts||new Map();
  output._classificationDrafts=drafts;
  const readForm=form=>Object.fromEntries([...form.querySelectorAll('[data-opp-field]')].map(el=>[el.dataset.oppField,el.value]));
  const syncDirty=()=>{if(drafts.size)output.dataset.dirty='true';else delete output.dataset.dirty;};
  function render(){
    output.innerHTML=result.error?'<p class="muted" role="status">'+esc(result.error)+'</p>':renderOpportunityPreview(rows,order.value,status.value,query.value,Number(confidence.value),Number(limit.value));
    for(const form of output.querySelectorAll('[data-opp-classification]')){
      const draft=drafts.get(form.dataset.oppClassification);
      if(draft){for(const el of form.querySelectorAll('[data-opp-field]'))el.value=draft[el.dataset.oppField]||'';form.closest('details').open=true;}
    }
    if(drafts.size){const note=document.createElement('p');note.className='muted small';note.setAttribute('role','status');note.textContent=drafts.size+' classificação(ões) com alterações não salvas nesta tela.';output.prepend(note);}
    syncDirty();applyAgentActionPermissions(output);
  }
  output._classificationSaved=(id,classification)=>{
    const row=rows?.find(r=>String(r.id)===String(id));
    if(row)row.classification_json=JSON.stringify(classification);
    const draft=drafts.get(String(id));
    if(!draft||Object.keys(classification).every(k=>(draft[k]?.trim()||null)===classification[k]))drafts.delete(String(id));
    render();
  };
  order.onchange=render;status.onchange=render;query.oninput=render;confidence.onchange=render;limit.onchange=render;
  output.oninput=event=>{const form=event.target.closest('[data-opp-classification]');if(form){drafts.set(form.dataset.oppClassification,readForm(form));syncDirty();}};
  output.onclick=event=>{const discard=event.target.closest('[data-opp-discard]');if(discard){const form=discard.closest('[data-opp-classification]');if(form){drafts.delete(form.dataset.oppClassification);render();}}};
  render();
}

function executivePulseMarkup() {
  return `<section class="card lord-pulse" aria-labelledby="lord-pulse-title"><header><div><h2 id="lord-pulse-title">Central de comando</h2><p class="muted small">Dados operacionais locais · atualização a cada 60 s com o painel aberto.</p></div><button class="btn" type="button" data-pulse-refresh>Atualizar</button></header><div class="lord-pulse-grid" aria-busy="true"><p class="muted" role="status">Consultando fontes…</p></div><p class="lord-pulse-caption muted small" role="status"></p><div class="lord-opportunities"><header><div><h3>Central de oportunidades</h3><p class="muted small">Até 100 recomendações registradas; confira evidências e resultados antes de agir.</p></div><div class="actions"><button type="button" class="btn" data-act="nav" data-view="agents">Revisar recomendações</button><button type="button" class="btn primary" data-act="nav" data-view="growthOpportunities">Análise de crescimento</button></div></header><div class="lord-opp-filters"><label>Ordenação<select data-opp-order><option value="recent">Mais recentes</option><option value="confidence">Confiança informada</option><option value="impact">Maior impacto estimado</option><option value="priority">Prioridade</option><option value="urgency">Urgência</option><option value="complexity">Complexidade</option><option value="risk">Risco avaliado</option><option value="effort">Esforço</option><option value="category">Categoria</option></select></label><label>Estado<select data-opp-status><option value="all">Todos os estados</option></select></label><label>Busca<input data-opp-query type="search" placeholder="Diagnóstico, anúncio ou risco"></label><label>Confiança mínima<select data-opp-confidence><option value="0">Todas</option><option value=".5">50%</option><option value=".8">80%</option></select></label><label>Exibir<select data-opp-limit><option value="6">6</option><option value="20">20</option><option value="100">100</option></select></label></div><div data-opp-results aria-live="polite"><p class="muted">Consultando recomendações…</p></div></div></section>`;
}
async function refreshExecutivePulse(host) {
  const panel = host?.querySelector('.lord-pulse');
  if (!panel || panel.dataset.loading === 'true' || !panel.isConnected) return;
  const accountId = state.accountId;
  const sessionAtStart = state.token;
  const scope = accountId ? {accountId} : {};
  const grid = panel.querySelector('.lord-pulse-grid'), button = panel.querySelector('[data-pulse-refresh]');
  const caption = panel.querySelector('.lord-pulse-caption');
  panel.dataset.loading = 'true'; grid.setAttribute('aria-busy','true'); button.disabled = true;
  const read = promise => Promise.resolve(promise).then(value => ({value}), error => ({error: error.message || 'Consulta indisponível'}));
  try {
    const [health,ext,budget,runs,recs,tasks,nav] = await Promise.all([
      read(api('control.health.get',{integrity:false})), read(prestartRoute('/api/prestart/extension')),
      read(api('agent.budget',scope)), read(api('agent.runs',scope)),
      read(api('agent.recommendations',{...scope,limit:100})), read(api('task.list',{...scope,summaryOnly:true})),
      accountId ? read(api('navigation.summary',scope)) : Promise.resolve({error:'Selecione uma loja verificada'}),
    ]);
    if (!panel.isConnected || state.view !== 'exec' || state.accountId !== accountId || state.token !== sessionAtStart) return;
    const count = (row, filter) => Array.isArray(row?.value) ? num(filter ? row.value.filter(filter).length : row.value.length) : '—';
    const items = [
      ['Saúde do sistema',({NO_DETECTED_ISSUES:'Sem alertas locais',WARNING:'Atenção',CRITICAL:'Crítico'})[health.value?.overall] || '—',health.error || 'Diagnóstico local, não comprova APIs externas','systemHealth'],
      ['Extensão',ext.value ? (ext.value.connected === true ? 'Conectada' : ext.value.connected === false ? 'Sem sinal' : '—') : '—',ext.error || ('Último sinal: '+dt(ext.value?.lastSeenAt)),'browserSync'],
      ['Chamadas Gemini',num(budget.value?.callsToday),budget.error || 'Chamadas registradas nas últimas 24 h','agents'],
      ['Execuções de IA',count(runs),runs.error || 'Até 100 execuções recentes registradas','agents'],
      ['Recomendações',count(recs),recs.error || 'Até 100 recomendações recentes, não total histórico','agents'],
      ['Tarefas em execução',Array.isArray(tasks.value)?num(tasks.value.find(t=>t.status==='RUNNING')?.total??0):'—',tasks.error || 'Estado RUNNING na fila local','tasks'],
      ['Rotas aprendidas',Array.isArray(nav.value?.routes) ? num(nav.value.routes.length) : '—',nav.error || 'Até 100 rotas registradas da loja','browserSync'],
    ];
    grid.innerHTML = items.map(([label,value,detail,view]) => `<button type="button" class="kpi kpi-drill lord-pulse-item" data-act="nav" data-view="${view}"><span class="l">${esc(label)}</span><span class="v">${esc(value)}</span><span class="muted small">${esc(detail)}</span><span class="kpi-hint">Abrir detalhes →</span></button>`).join('');
    if(!panel.querySelector('[data-opp-classification]:focus-within'))mountOpportunityPreview(panel,recs);
    caption.textContent = 'Consultado em '+new Date().toLocaleTimeString('pt-BR')+' · '+(accountId ? 'Escopo da loja ativa (saúde e conexão são locais).' : 'Todas as lojas (saúde e conexão são locais).');
  } catch (error) {
    if (panel.isConnected) caption.textContent = 'Falha na atualização: '+error.message;
  } finally {
    panel.dataset.loading = 'false'; grid.setAttribute('aria-busy','false'); button.disabled = false;
  }
}

let viewRenderSequence = 0;
async function renderView() {
  const generation = ++viewRenderSequence;
  const selectedView = state.view;
  const selectedAccount = state.accountId;
  const isCurrent = () => generation === viewRenderSequence && selectedView === state.view && selectedAccount === state.accountId;
  const view = VIEWS[state.view] || VIEWS.exec;
  $('#view-title').textContent = view.label;
  const crumb = $('#lord-breadcrumb');
  if (crumb?.id === 'lord-breadcrumb') crumb.textContent = 'Lord Analytics / '+(workspaceGroups().find(([,keys])=>keys.includes(selectedView))?.[0]||'Painel');
  const host = $('#view');
  host.dataset.renderState='loading';
  host.dataset.renderView=selectedView;
  host.innerHTML = '<div class="loading" role="status">Carregando…</div>';
  try {
    const content = await view.render();
    if (!isCurrent()) return false;
    host.innerHTML = content;
    if (selectedView === 'exec') {
      mountDashboardWorkspace(host);
      const executive = host.querySelector('.executive');
      if (executive) {
        const pulse = document.createElement('div'); pulse.innerHTML = executivePulseMarkup();
        executive.insertBefore(pulse.firstElementChild,executive.querySelector('.lord-quick'));
        executive.querySelector('[data-pulse-refresh]')?.addEventListener('click',() => refreshExecutivePulse(host));
        void refreshExecutivePulse(host);
      }
    }
    initializeTables(host);
    applyAgentActionPermissions(host);
    if (state.view === 'competition') await loadRelations();
    if (state.view === 'browserSync') await showBrowserSyncBatch();
    if(isCurrent())host.dataset.renderState='ready';
    return isCurrent();
  } catch (err) {
    if (isCurrent()){host.dataset.renderState='error';host.innerHTML = `<div class="empty bad-text" role="alert">${esc(err.message)}</div>`;}
    return false;
  }
}

// ------------------------------------------------------------------ ações
function xmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

function excelColumn(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function makeSheetXml(rows, headers) {
  const allRows = [headers, ...rows.map((row) => headers.map((h) => row[h]))];
  const xmlRows = allRows.map((cells, rowIndex) => {
    const rowNumber = rowIndex + 1;
    const cellXml = cells.map((value, colIndex) => {
      const ref = `${excelColumn(colIndex)}${rowNumber}`;
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
      if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
      const textValue = value === null || value === undefined ? '' : (typeof value === 'object' ? JSON.stringify(value) : String(value));
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(textValue)}</t></is></c>`;
    }).join('');
    return `<row r="${rowNumber}">${cellXml}</row>`;
  }).join('');
  const lastRef = `${excelColumn(Math.max(0, headers.length - 1))}${Math.max(1, allRows.length)}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastRef}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData>${xmlRows}</sheetData></worksheet>`;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStored(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.content);
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true); lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
    local.set(name, 30); local.set(data, 30 + name.length);
    localParts.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true); cv.setUint16(10, 0, true); cv.setUint16(12, 0, true); cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true); cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true); cv.setUint16(36, 0, true); cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
    central.set(name, 46); centralParts.push(central);
    offset += local.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
  return new Blob([...localParts, ...centralParts, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function createXlsxReport(report) {
  const rows = Array.isArray(report.rows) ? report.rows : [];
  const keys = Array.from(rows.reduce((set, row) => { Object.keys(row || {}).forEach((key) => set.add(key)); return set; }, new Set()));
  const dataHeaders = keys.length ? keys : ['Informação'];
  const dataRows = keys.length ? rows : [{ Informação: 'Nenhum registro no período selecionado.' }];
  const sheets = [{name:'Escopo',xml:makeSheetXml(Object.entries({tipo:report.type,escopo:report.scope,gerado:report.generatedAt,filtros:report.filters,parte:report.offset,proxima:report.nextOffset,nota:report.note}).map(([Indicador,Valor])=>({Indicador,Valor})),['Indicador','Valor'])}];
  const summary = report.summary && typeof report.summary === 'object' ? report.summary : null;
  if (summary) {
    const summaryRows = Object.entries(summary).map(([Indicador, Valor]) => ({ Indicador, Valor }));
    sheets.push({ name: 'Resumo', xml: makeSheetXml(summaryRows, ['Indicador', 'Valor']) });
  }
  sheets.push({ name: 'Dados', xml: makeSheetXml(dataRows, dataHeaders) });
  const sheetOverrides = sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  const sheetNodes = sheets.map((sheet, index) => `<sheet name="${sheet.name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('');
  const relNodes = sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('');
  const files = [
    { name: '[Content_Types].xml', content: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetOverrides}</Types>` },
    { name: '_rels/.rels', content: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', content: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetNodes}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', content: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relNodes}</Relationships>` },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, content: sheet.xml })),
  ];
  return zipStored(files);
}

let compareRequestSequence=0;
const ACTIONS = {
  'qwen-download':async()=>{if(!confirm('Baixar runtime e cerca de 3,71 GB de modelos locais? Nenhum dado de loja será enviado.'))return;const r=await api('qwen.model.download',{confirmed:true});toast('Qwen: '+r.state);await renderView();},
  'qwen-refresh':async()=>{await renderView();},
  'qwen-policy-read':async()=>{const accountId=state.accountId,origin=$('#qwen-origin').value;const p=await api('capture.vision.get',{accountId,origin});if(state.accountId===accountId&&$('#qwen-policy-result'))$('#qwen-policy-result').textContent=p.localQwen?'Piloto ativado':'Piloto desativado';},
  'qwen-enable':async()=>{const accountId=state.accountId,origin=$('#qwen-origin').value;if(!confirm('Ativar diagnóstico visual local nesta loja? Não habilita acesso externo nem altera anúncios.'))return;const p=await api('capture.vision.get',{accountId,origin});if(state.accountId!==accountId)return;await api('capture.vision.set',{accountId,origin,expectedRevision:p.revision,enabled:true,localQwen:true,confirmed:true});toast('Piloto ativado para a loja.');await renderView();},
  'qwen-disable':async()=>{const accountId=state.accountId,origin=$('#qwen-origin').value;if(!confirm('Desativar o piloto local nesta loja?'))return;const p=await api('capture.vision.get',{accountId,origin});if(state.accountId!==accountId)return;await api('capture.vision.set',{accountId,origin,expectedRevision:p.revision,enabled:p.enabled,localQwen:false,confirmed:true});toast('Piloto desativado.');await renderView();},
  'lord-competitor-add':async()=>{
    const root=$('#lord-competitor-register'),accountId=state.accountId;
    if(!accountId||root?.dataset.account!==accountId)throw Error('Selecione a conta correta');
    const name=$('#lord-competitor-name').value.trim(),handle=$('#lord-competitor-handle').value.trim();
    if(!name)throw Error('Informe o nome');
    const result=await api('competitor.upsert',{accountId,name,...(handle?{handle}:{}),marketplace:$('#lord-competitor-marketplace').value,groupKind:$('#lord-competitor-kind').value});
    if(result?.ok&&state.accountId===accountId&&state.view==='competition'){toast('Concorrente cadastrado localmente.');await renderView();}
  },
  'lord-competitor-history':async d=>{
    const host=$('#lord-competitor-history'),generation=viewRenderSequence,accountId=state.accountId;
    if(!accountId||d.account!==accountId||!host)throw Error('Conta alterada');
    const sequence=String((Number(host.dataset.sequence)||0)+1);host.dataset.sequence=sequence;
    host.textContent='Consultando histórico…';
    try{
      const rows=await api('competitor.timeline',{accountId,competitorId:d.id,limit:100});
      if(generation!==viewRenderSequence||accountId!==state.accountId||!host.isConnected||host.dataset.sequence!==sequence)return;
      host.innerHTML=Array.isArray(rows)?table(['Data','Evento','Origem','Hipótese de impacto'],rows.map(row=>`<tr><td>${dt(row.detected_at)}</td><td>${esc(row.kind)}</td><td>${esc(row.source_class)}</td><td>${esc(row.impact_hypothesis||'—')}</td></tr>`),'Nenhum evento registrado para este concorrente.'):'<p>Histórico indisponível.</p>';
      initializeTables(host);
    }catch(error){if(host.isConnected&&host.dataset.sequence===sequence&&generation===viewRenderSequence)host.textContent='Falha na consulta: '+error.message;}
  },
  'lord-rollback-preview':async d=>{
    const host=$('#lord-rollback-preview'),generation=viewRenderSequence,accountId=state.accountId;
    if(!accountId||d.account!==accountId||!host)throw Error('Selecione a conta correta');
    const sequence=String((Number(host.dataset.sequence)||0)+1);host.dataset.sequence=sequence;
    host.textContent='Consultando plano…';
    try{
      const result=await api('task.rollbackPlan',{taskId:d.id,accountId});
      if(generation!==viewRenderSequence||accountId!==state.accountId||!host.isConnected||host.dataset.sequence!==sequence)return;
      if(result?.execution!=='PLAN_ONLY'||!Array.isArray(result.items))throw Error('Plano indisponível');
      const rows=result.items.filter(row=>row.change_set_id);
      host.innerHTML=`<section class="lord-plan-preview"><h3>Plano de reversão — somente leitura</h3><p class="muted small">${esc(result.warning)}</p>${table(['Anúncio','Campo','Antes','Depois','Revertido em'],rows.map(row=>`<tr><td>${esc(row.listing_id)}</td><td>${esc(row.field)}</td><td>${esc(row.before_text??'—')}</td><td>${esc(row.after_text??'—')}</td><td>${dt(row.rolled_back_at)}</td></tr>`),'Nenhuma alteração registrada para esta tarefa na conta.')}</section>`;
      initializeTables(host);host.scrollIntoView({block:'nearest'});
    }catch(error){if(host.isConnected&&host.dataset.sequence===sequence&&generation===viewRenderSequence)host.textContent='Falha na consulta: '+error.message;}
  },
  'history-csv':()=>{
    const metric=state.historyMetric||'gmvCents';
    if(!Object.hasOwn(historyMetricConfig(),metric))throw Error('Métrica inválida');
    const points=validHistoryPoints(sliceHistoryPoints(state.historyPoints,state.historyZoom),metric);
    if(!points.length)throw Error('Nenhum dado observado para exportar');
    const csv='data_utc;metrica;valor_bruto\r\n'+points.map(p=>p.date+';'+metric+';'+String(p[metric])).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='serie-'+metric+'.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  },
  'history-export':()=>{
    const metric=state.historyMetric||'gmvCents',config=historyMetricConfig();
    if(!Object.hasOwn(config,metric))throw Error('Métrica inválida');
    const points=validHistoryPoints(sliceHistoryPoints(state.historyPoints,state.historyZoom),metric);
    if(!points.length)throw Error('Nenhum dado observado para exportar');
    controlDownload('serie-'+metric+'.json',{accountId:state.accountId||null,filters:state.execFilters,metric,label:config[metric].label,timezone:'UTC',semantics:'Última observação por dia; não é uma soma de vendas',points:points.map(p=>({date:p.date,value:p[metric]}))});
  },
  'repeat-import-preview':()=>previewGrowthOrders('repeat','repeatPurchase'),
  'repeat-import-apply':()=>applyGrowthOrders('repeat'),
  'cohort-import-preview':()=>previewGrowthOrders('cohort','cohorts'),
  'cohort-import-apply':()=>applyGrowthOrders('cohort'),
  'regional-save':async()=>{
    const e=$('#regional-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#regional-enabled').checked};
    for(const [k] of REGIONAL_LIMITS){const v=$('#regional-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.regional.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'regional-prev':async()=>{regionalOffset=Math.max(0,regionalOffset-20);await renderView();},
  'regional-next':async()=>{regionalOffset+=20;await renderView();},
  'regional-run':async()=>{
    const e=$('#regional-input'),root=$('#regional-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#regional-'+k).value.trim();
    if(!$('#regional-comparable').checked||!$('#regional-costs').checked||!$('#regional-distinct').checked)throw Error('Confirme as premissas');
    const input={listingId:v('listing'),from:v('from'),to:v('to'),scope:v('scope'),method:v('method'),reference:v('reference'),total:JSON.parse(v('total')),groups:JSON.parse(v('groups')),comparableConfirmed:true,completeCostsConfirmed:true,distinctRegionsConfirmed:true,attributableVisitsConfirmed:$('#regional-attributable').checked};
    if(!confirm('Registrar estudo e autoria?'))return;
    const r=await api('growth.regional.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2),m=v=>v===null||v===undefined?'—':'R$ '+num(v/100,2);
    const labels={UNATTRIBUTED:'Não atribuído',COVERAGE_OR_RECONCILIATION_INSUFFICIENT:'Cobertura/conciliação insuficiente',INSUFFICIENT_SAMPLE:'Amostra insuficiente',BELOW_MARGIN:'Margem abaixo do limite',REVIEW_CANDIDATE:'Candidato à revisão',WITHIN_LIMITS:'Dentro dos limites'};
    root.innerHTML=card('Distribuição e oportunidades regionais','<p>Cobertura pedidos: '+f(r.orderCoveragePct)+'% | visitas: '+f(r.visitCoveragePct)+'% | conciliação aritmética de pedidos/visitas/financeiro: '+[r.salesReconciled,r.visitsReconciled,r.financeReconciled].map(x=>x?'Sim':'Não').join(' / ')+'. Dados declarados; sinal de revisão não é previsão.</p>'+table(['Região','Pedidos','Visitas','Participação pedidos %','Participação visitas %','Conversão %','Lucro','Margem %','Diferença p.p.','Situação'],r.rows.map(x=>'<tr><td>'+esc(REGIONAL_LABELS[x.region])+'</td><td>'+f(x.orders)+'</td><td>'+f(x.visits)+'</td><td>'+f(x.orderSharePct)+'</td><td>'+f(x.visitSharePct)+'</td><td>'+f(x.conversionPct)+'</td><td>'+m(x.profitCents)+'</td><td>'+f(x.marginPct)+'</td><td>'+f(x.gapPp)+'</td><td>'+esc(labels[x.status])+'</td></tr>'),'Sem dados.')+'<details><summary>Premissas e evidências</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'expansion-save':async()=>{
    const e=$('#expansion-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#expansion-enabled').checked};
    for(const [k] of EXPANSION_LIMITS){const v=$('#expansion-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.expansion.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'expansion-prev':async()=>{expansionOffset=Math.max(0,expansionOffset-20);await renderView();},
  'expansion-next':async()=>{expansionOffset+=20;await renderView();},
  'expansion-run':async()=>{
    const e=$('#expansion-input'),root=$('#expansion-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#expansion-'+k).value.trim();
    if(!$('#expansion-costs').checked||!$('#expansion-assumptions').checked||!v('horizon')||!v('investment'))throw Error('Confirme as premissas');
    const input={skuId:v('sku'),channel:v('channel'),reference:v('reference'),method:v('method'),horizonMonths:Number(v('horizon')),investmentCents:Number(v('investment')),scenarios:JSON.parse(v('scenarios')),allCostsConfirmed:true,assumptionsConfirmed:true};
    if(!confirm('Registrar estudo e autoria?'))return;
    const r=await api('growth.expansion.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2),m=v=>v===null||v===undefined?'—':'R$ '+num(v/100,2);
    const labels={conservative:'Conservador',base:'Base',optimistic:'Otimista'};
    root.innerHTML=card('Cenários de expansão','<p>'+esc(r.status==='MISSING_COST'?'Custo vigente ausente':r.eligibleForReview?'Candidato à revisão':'Fora dos critérios')+'. Resultados hipotéticos, sem capital de giro ou garantia de demanda.</p>'+table(['Cenário','Unidades/mês','Lucro mensal','Margem %','Equilíbrio un.','Retorno meses','Resultado horizonte','Déficit modelado'],r.rows.map(x=>'<tr><td>'+esc(labels[x.name])+'</td><td>'+num(x.monthlyUnits)+'</td><td>'+m(x.monthlyProfitCents)+'</td><td>'+f(x.marginPct)+'</td><td>'+f(x.breakEvenUnits)+'</td><td>'+f(x.paybackMonths)+'</td><td>'+m(x.horizonResultCents)+'</td><td>'+m(x.modeledPeakDeficitCents)+'</td></tr>'),'Sem dados.')+'<details><summary>Premissas e evidências</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'supplier-save':async()=>{
    const e=$('#supplier-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#supplier-enabled').checked,suppliers:JSON.parse($('#supplier-registry').value)};
    for(const [k] of SUPPLIER_LIMITS){const v=$('#supplier-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar cadastro e política?'))return;await api('growth.suppliers.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'supplier-prev':async()=>{supplierOffset=Math.max(0,supplierOffset-20);await renderView();},
  'supplier-next':async()=>{supplierOffset+=20;await renderView();},
  'supplier-run':async()=>{
    const e=$('#supplier-input'),root=$('#supplier-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#supplier-'+k).value.trim();
    if(!$('#supplier-comparable').checked||!$('#supplier-complete').checked||!$('#supplier-costs').checked)throw Error('Confirme as premissas');
    const input={skuId:v('sku'),from:v('from'),to:v('to'),method:v('method'),groups:JSON.parse(v('groups')),comparableConfirmed:true,completeAggregatesConfirmed:true,allLandedCostsConfirmed:true};
    if(!confirm('Registrar estudo e autoria?'))return;
    const r=await api('growth.suppliers.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2),m=v=>v===null||v===undefined?'—':'R$ '+num(v/100,2);
    const labels={MEETS_LIMITS:'Atende limites',OUTSIDE_LIMITS:'Fora dos limites',INSUFFICIENT_EVIDENCE:'Evidência insuficiente'};
    root.innerHTML=card('Comparação por fornecedor','<p>'+num(r.eligibleSuppliers)+' fornecedores atendem aos critérios. Diferença de custo observada somente entre elegíveis; não é economia futura garantida.</p>'+table(['Fornecedor','Custo unitário','Defeitos %','Prazo dias','No prazo %','Situação','Dif. custo'],r.rows.map(x=>'<tr><td>'+esc(x.supplierName)+'</td><td>'+m(x.unitCostCents)+'</td><td>'+f(x.defectPct)+'</td><td>'+f(x.leadDays)+'</td><td>'+f(x.onTimePct)+'</td><td>'+esc(labels[x.status]||x.status)+'</td><td>'+m(x.costGapVsLowestEligibleCents)+'</td></tr>'),'Sem dados.')+'<details><summary>Premissas e evidências</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'cohort-save':async()=>{
    const e=$('#cohort-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#cohort-enabled').checked};
    for(const [k] of COHORT_LIMITS){const v=$('#cohort-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.cohorts.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'cohort-prev':async()=>{cohortOffset=Math.max(0,cohortOffset-20);await renderView();},
  'cohort-next':async()=>{cohortOffset+=20;await renderView();},
  'cohort-run':async()=>{
    const e=$('#cohort-input'),root=$('#cohort-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#cohort-'+k).value.trim();
    if(!$('#cohort-complete').checked||!$('#cohort-stable').checked||!$('#cohort-effective').checked)throw Error('Confirme as premissas');
    const input={from:v('from'),to:v('to'),entryFrom:v('entryFrom'),entryTo:v('entryTo'),reference:v('reference'),method:v('method'),orders:JSON.parse(v('orders')),completeConfirmed:true,stablePseudonymsConfirmed:true,effectiveOrdersConfirmed:true};
    if(!confirm('Registrar apenas agregados e autoria?'))return;
    const r=await api('growth.cohorts.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    $('#cohort-orders').value='';
    const f=v=>v===null||v===undefined?'—':num(v,2);
    const headers=['Coorte UTC','Base',...Array.from({length:r.followupMonths+1},(_,k)=>'M'+k)];
    root.innerHTML=card('Retenção mensal por coorte','<p>M0 é o tamanho da coorte (100%). M1+ é atividade no mês, não acumulada. — = amostra insuficiente ou mês não encerrado.</p>'+table(headers,r.rows.map(x=>'<tr><td>'+esc(x.cohortMonth)+'</td><td>'+f(x.cohortSize)+'</td>'+x.cells.map(c=>'<td title="'+esc(c.status)+'">'+(c.retentionPct===null?'—':f(c.retentionPct)+'%')+'</td>').join('')+'</tr>'),'Sem coortes.')+'<details><summary>Agregados, censura e referência</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'repeat-save':async()=>{
    const e=$('#repeat-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#repeat-enabled').checked};
    for(const [k] of REPEAT_LIMITS){const v=$('#repeat-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.repeatPurchase.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'repeat-prev':async()=>{repeatOffset=Math.max(0,repeatOffset-20);await renderView();},
  'repeat-next':async()=>{repeatOffset+=20;await renderView();},
  'repeat-run':async()=>{
    const e=$('#repeat-input'),root=$('#repeat-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#repeat-'+k).value.trim();
    if(!$('#repeat-complete').checked||!$('#repeat-stable').checked||!$('#repeat-effective').checked)throw Error('Confirme as premissas');
    const input={from:v('from'),to:v('to'),entryFrom:v('entryFrom'),entryTo:v('entryTo'),reference:v('reference'),method:v('method'),orders:JSON.parse(v('orders')),completeConfirmed:true,stablePseudonymsConfirmed:true,effectiveOrdersConfirmed:true};
    if(!confirm('Registrar apenas agregados e autoria?'))return;
    const r=await api('growth.repeatPurchase.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    $('#repeat-orders').value='';
    const f=v=>v===null||v===undefined?'—':num(v,2);
    const labels={INSUFFICIENT_ELIGIBLE_CUSTOMERS:'Amostra insuficiente',BELOW_INTERNAL_TARGET:'Abaixo da meta interna',WITHIN_INTERNAL_TARGET:'Dentro da meta interna'};
    root.innerHTML=card('Resultado — '+esc(labels[r.status]||r.status),'<p>Taxa de recompra: '+f(r.repeatPct)+'% | elegíveis: '+num(r.eligibleCustomers)+' | censurados: '+num(r.censoredCustomers)+' | mediana até recompra (dias): '+f(r.medianDaysToRepeat)+'</p><p>Intervalo Wilson descritivo: '+f(r.wilson95?.lowPct)+'% a '+f(r.wilson95?.highPct)+'%. Não garante representatividade.</p><details><summary>Agregados, método e referência</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'hr-save':async()=>{
    const e=$('#hr-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#hr-enabled').checked,weights:{}};
    const read=id=>{const v=$(id).value.trim();if(!v)throw Error('Preencha os limites');return Number(v);};
    for(const [k] of HEALTH_LIMITS)policy[k]=read('#hr-'+k);
    for(const k of Object.keys(HEALTH_METRICS))policy.weights[k]=read('#hr-weight-'+k);
    if(!confirm('Salvar política?'))return;await api('growth.predictiveHealth.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'hr-prev':async()=>{healthRiskOffset=Math.max(0,healthRiskOffset-20);await renderView();},
  'hr-next':async()=>{healthRiskOffset+=20;await renderView();},
  'hr-run':async()=>{
    const e=$('#hr-input'),root=$('#hr-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const input={listingId:$('#hr-listing').value.trim(),end:$('#hr-end').value};
    if(!confirm('Registrar estudo e autoria?'))return;
    const r=await api('growth.predictiveHealth.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2),d=r.diagnostics;
    const labels={INSUFFICIENT_CURRENT_EVIDENCE:'Evidência atual insuficiente',BACKTEST_NOT_VALIDATED:'Regra não validada retrospectivamente',RISK_SIGNAL:'Sinal de risco com validação retrospectiva',NO_RISK_SIGNAL:'Sem sinal pela regra validada retrospectivamente'};
    root.innerHTML=card('Resultado — '+esc(labels[r.status]||r.status),'<p>Escore de sinais: '+f(r.current.scorePct)+' / 100 (não probabilidade) | cobertura: '+f(r.current.coverageBps/100)+'% | precisão histórica: '+f(d.precisionPct)+'% | taxa-base: '+f(d.baseRatePct)+'% | recall: '+f(d.recallPct)+'% | semanas elegíveis: '+num(d.evaluated)+'</p>'+table(['Sinal','Variação','Limiar','Peso %','Alerta'],r.current.signals.map(x=>'<tr><td>'+esc(HEALTH_METRICS[x.metric])+'</td><td>'+f(x.value)+'</td><td>'+f(x.threshold)+'</td><td>'+f(x.weight/100)+'</td><td>'+esc(x.flag===null?'—':x.flag?'Sim':'Não')+'</td></tr>'),'Sem dados.')+'<details><summary>Backtest, matriz de confusão e evidências</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'imm-save':async()=>{
    const e=$('#imm-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#imm-enabled').checked};
    for(const [k] of IMM_LIMITS){const v=$('#imm-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.immobilized.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'imm-prev':async()=>{immOffset=Math.max(0,immOffset-20);await renderView();},
  'imm-next':async()=>{immOffset+=20;await renderView();},
  'imm-run':async()=>{
    const e=$('#imm-input'),root=$('#imm-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    if(!$('#imm-complete').checked||!$('#imm-distinct').checked)throw Error('Confirme os lotes');
    const input={items:JSON.parse($('#imm-items').value),completeLotsConfirmed:true,distinctLotsConfirmed:true};
    if(!confirm('Registrar estudo declarado e autoria?'))return;
    const r=await api('growth.immobilized.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2),m=v=>v===null||v===undefined?'—':'R$ '+num(v/100,2);
    const labels={VALUED:'Avaliado',POSITION_REVISION_CHANGED:'Revisão alterada',MISSING_POSITION:'Posição ausente',STALE_POSITION:'Posição vencida',DUPLICATE_BALANCE:'Saldo duplicado',MISSING_COST:'Custo ausente',LOT_BALANCE_MISMATCH:'Lotes não conciliados',LOT_AFTER_POSITION:'Lote posterior à posição',VALUE_OUT_OF_RANGE:'Valor fora do limite'};
    root.innerHTML=card('Capital envelhecido','<p>Total da conta (somente escopo completo): '+m(r.totalAgedCapitalCents)+' | '+num(r.valuedSkus)+' SKUs avaliados de '+num(r.totalSkus)+'.</p>'+table(['SKU','Situação','Idade média','Unidades antigas','Capital antigo','Revisar','Margem cenário %','Capital liberado cenário'],r.rows.map(x=>'<tr><td>'+esc(x.sku)+'</td><td>'+esc(labels[x.status]||x.status)+'</td><td>'+f(x.weightedAgeDays)+'</td><td>'+f(x.agedUnits)+'</td><td>'+m(x.agedCapitalCents)+'</td><td>'+(x.review?'Sim':'—')+'</td><td>'+f(x.scenario?.marginPct)+'</td><td>'+m(x.scenario?.releasedCapitalCents)+'</td></tr>'),'Sem dados.')+'<details><summary>Lotes, custos, cenários e referências</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'rep-save':async()=>{
    const e=$('#rep-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const read=id=>{const v=$(id).value.trim();if(!v)throw Error('Preencha os limites');return Number(v);};
    const policy={enabled:$('#rep-enabled').checked,maxDays:read('#rep-days'),rules:{}};
    for(const k of Object.keys(REP_METRICS)){policy.rules[k]={enabled:$('#rep-'+k+'-enabled').checked};for(const f of ['minSample','critical','minDeterioration'])policy.rules[k][f]=read('#rep-'+k+'-'+f);}
    if(!confirm('Salvar política?'))return;await api('growth.reputation.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'rep-prev':async()=>{repOffset=Math.max(0,repOffset-20);await renderView();},
  'rep-next':async()=>{repOffset+=20;await renderView();},
  'rep-run':async()=>{
    const e=$('#rep-input'),root=$('#rep-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#rep-'+k).value.trim();
    if(!$('#rep-comparable').checked||!$('#rep-complete').checked)throw Error('Confirme as premissas');
    const w=k=>({from:v(k+'-from'),to:v(k+'-to'),reference:v(k+'-reference'),metrics:JSON.parse(v(k+'-metrics'))});
    const input={scope:v('scope'),method:v('method'),slaHours:v('sla')?Number(v('sla')):undefined,previous:w('previous'),current:w('current'),comparableConfirmed:true,completeAggregatesConfirmed:true};
    if(!confirm('Registrar estudo declarado e autoria?'))return;
    const r=await api('growth.reputation.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2);
    const labels={DISABLED:'Desativado',INSUFFICIENT_CURRENT:'Amostra atual insuficiente',INSUFFICIENT_PREVIOUS:'Amostra anterior insuficiente',CRITICAL:'Crítico',DETERIORATION:'Piora relevante',WITHIN_LIMITS:'Dentro dos limites'};
    root.innerHTML=card('Evolução e alertas','<p>'+num(r.comparableCount)+' indicadores comparáveis; '+num(r.criticalCount)+' críticos e '+num(r.deteriorationCount)+' com piora (podem coincidir). Limiares internos, não penalidades oficiais.</p>'+table(['Indicador','Anterior','Atual','Variação (p.p./estrelas)','Situação','Piora'],r.rows.map(x=>'<tr><td>'+esc(REP_METRICS[x.metric])+'</td><td>'+f(x.previous)+'</td><td>'+f(x.current)+'</td><td>'+f(x.delta)+'</td><td>'+esc(labels[x.status]||x.status)+'</td><td>'+(x.worsening?'Sim':'—')+'</td></tr>'),'Sem dados.')+'<details><summary>Premissas e evidências</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'freight-save':async()=>{
    const e=$('#freight-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#freight-enabled').checked};
    for(const [k] of FREIGHT_LIMITS){const v=$('#freight-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.freight.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'freight-prev':async()=>{freightOffset=Math.max(0,freightOffset-20);await renderView();},
  'freight-next':async()=>{freightOffset+=20;await renderView();},
  'freight-run':async()=>{
    const e=$('#freight-input'),root=$('#freight-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#freight-'+k).value.trim();
    if(!$('#freight-comparable').checked||!$('#freight-costs').checked||!$('#freight-distinct').checked||!v('adjustment'))throw Error('Confirme premissas e ajuste');
    const input={listingId:v('listing'),from:v('from'),to:v('to'),scope:v('scope'),method:v('method'),referenceRegion:v('region'),referenceMode:v('mode'),adjustmentBps:Number(v('adjustment')),groups:JSON.parse(v('groups')),comparableConfirmed:true,completeCostsConfirmed:true,distinctGroupsConfirmed:true};
    if(!confirm('Registrar estudo declarado e autoria?'))return;
    const r=await api('growth.freight.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2),m=v=>v===null||v===undefined?'—':'R$ '+num(v/100,2);
    root.innerHTML=card('Resultado por região e modalidade','<p>'+num(r.eligibleGroups)+' grupos elegíveis. Diferenças são próprio menos referência. Valores declarados; cenário mantém pedidos, receita e demais custos fixos.</p>'+table(['Região / modalidade','Pedidos','Frete médio','Lucro','Margem %','Dif. frete vs região','Dif. frete vs modalidade','Lucro cenário','Variação cenário'],r.rows.map(x=>'<tr><td>'+esc(freightRegions[x.region]+' / '+freightModes[x.mode])+'</td><td>'+num(x.orders)+(x.eligible?'':' (insuficiente)')+'</td><td>'+m(x.averageFreightCents)+'</td><td>'+m(x.profitCents)+'</td><td>'+f(x.marginPct)+'</td><td>'+m(x.versusRegion?.freightGapCents)+'</td><td>'+m(x.versusMode?.freightGapCents)+'</td><td>'+m(x.scenario?.profitCents)+'</td><td>'+m(x.scenario?.profitDeltaCents)+'</td></tr>'),'Sem grupos.')+'<details><summary>Comparações completas e referências</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'season-save':async()=>{
    const e=$('#season-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#season-enabled').checked};
    for(const [k] of SEASON_LIMITS){const v=$('#season-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.seasonality.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'season-prev':async()=>{seasonOffset=Math.max(0,seasonOffset-20);await renderView();},
  'season-next':async()=>{seasonOffset+=20;await renderView();},
  'season-run':async()=>{
    const e=$('#season-input'),root=$('#season-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const input={listingId:$('#season-listing').value.trim(),end:$('#season-end').value};
    if(!confirm('Registrar estudo e autoria?'))return;
    const r=await api('growth.seasonality.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});
    if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2);
    const labels={INSUFFICIENT_EVIDENCE:'Evidência insuficiente',CYCLE_VOLUME_TOO_SMALL:'Volume insuficiente',ERROR_ABOVE_LIMIT:'Erro acima do limite',NO_SEASONAL_ADVANTAGE:'Sem vantagem sazonal',SEASONAL_PATTERN_OBSERVED:'Padrão sazonal observado'};
    root.innerHTML=card('Resultado — '+esc(labels[r.status]||r.status),'<p>WAPE sazonal: '+f(r.wapePct)+'% | WAPE referência: '+f(r.baselineWapePct)+'% | melhoria: '+f(r.improvementPp)+' p.p.</p>'+table(['Fase','Índice (100=média)','Unidades médias','Sinal'],r.phases.map(x=>'<tr><td>'+esc(x.phase)+'</td><td>'+f(x.index)+'</td><td>'+f(x.meanUnits)+'</td><td>'+esc(({HIGH:'Alta',LOW:'Baixa',TYPICAL:'Típica'})[x.signal]||x.signal)+'</td></tr>'),'Sem padrão validado.')+'<details><summary>Série, teste e evidências</summary><pre>'+esc(JSON.stringify(r,null,2))+'</pre></details>');
  },
  'bench-save':async()=>{
    const e=$('#bench-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#bench-enabled').checked};
    for(const [k] of BENCH_LIMITS){const v=$('#bench-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.benchmark.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'bench-prev':async()=>{benchOffset=Math.max(0,benchOffset-20);await renderView();},
  'bench-next':async()=>{benchOffset+=20;await renderView();},
  'bench-run':async()=>{
    const e=$('#bench-input'),root=$('#bench-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#bench-'+k).value.trim();
    if(!$('#bench-comparable').checked||!$('#bench-distinct').checked)throw Error('Confirme comparabilidade e pares distintos');
    const raw=v('filters'),filters=raw?raw.split('|').map(s=>{const a=s.split('=');if(a.length!==2)throw Error('Use chave=valor');return {key:a[0].trim(),value:a[1].trim()};}):[];
    const input={listingId:v('listing'),metric:v('metric'),from:v('from'),to:v('to'),scope:v('scope'),method:v('method'),filters,peers:JSON.parse(v('peers')),comparableConfirmed:true,distinctPeersConfirmed:true};
    if(!confirm('Registrar comparação declarada e autoria?'))return;
    const r=await api('growth.benchmark.run',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const f=v=>v===null||v===undefined?'—':num(v,2),labels={ABOVE_REFERENCE:'Desempenho acima da referência',BELOW_REFERENCE:'Desempenho abaixo da referência',WITHIN_THRESHOLD:'Dentro da tolerância',INSUFFICIENT_EVIDENCE:'Evidência insuficiente'};
    root.innerHTML=card('Resultado — '+esc(labels[r.status]||r.status),'<p>Percentil orientado a desempenho (empates com meio peso), não ranking de mercado. Diferença em p.p. é próprio menos mediana. Para devoluções, menor é melhor. Pares externos declarados.</p>'+table(['Indicador','Valor'],[['Próprio %',r.ownRatePct],['Mediana pares %',r.medianPct],['P25 %',r.p25Pct],['P75 %',r.p75Pct],['Diferença p.p.',r.gapPp],['Percentil desempenho',r.performancePercentile],['Pares elegíveis',r.eligiblePeers]].map(([k,v])=>'<tr><td>'+esc(k)+'</td><td>'+f(v)+'</td></tr>'))+'<details><summary>Evidências locais e exclusões</summary><pre>'+esc(JSON.stringify({own:r.own,excludedPeerKeys:r.excludedPeerKeys,filterSignature:r.filterSignature},null,2))+'</pre></details>');root.scrollIntoView({behavior:'smooth'});
  },

  'strength-save':async()=>{
    const e=$('#strength-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const n=id=>{const v=$(id).value.trim();if(!v)throw Error('Preencha todos os limites e pesos');return Number(v);};
    const policy={enabled:$('#strength-enabled').checked,rules:{}};for(const [k] of STRENGTH_LIMITS)policy[k]=n('#strength-'+k);
    for(const k of Object.keys(STRENGTH_METRICS))policy.rules[k]=Object.fromEntries(['weightBps','poor','good'].map(f=>[f,n('#strength-'+k+'-'+f)]));
    if(!confirm('Salvar critérios de pontuação?'))return;await api('growth.strength.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});strengthOffset=0;await renderView();
  },
  'strength-filter':async()=>{strengthEnd=$('#strength-end').value;strengthListing=$('#strength-listing').value.trim();strengthOffset=0;await renderView();},
  'strength-prev':async()=>{strengthOffset=Math.max(0,strengthOffset-50);await renderView();},
  'strength-next':async()=>{strengthOffset+=50;await renderView();},

  'buy-box-policy':async()=>{
    const e=$('#buy-box-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#buy-box-enabled').checked};
    for(const [k] of BUY_BOX_LIMITS){const v=$('#buy-box-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.buyBox.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'buy-box-filter':async()=>{buyBoxEnd=$('#buy-box-end').value;buyBoxOffset=0;await renderView();},
  'buy-box-prev':async()=>{buyBoxOffset=Math.max(0,buyBoxOffset-20);await renderView();},
  'buy-box-next':async()=>{buyBoxOffset+=20;await renderView();},
  'buy-box-history-prev':async()=>{buyBoxHistoryOffset=Math.max(0,buyBoxHistoryOffset-20);await renderView();},
  'buy-box-history-next':async()=>{buyBoxHistoryOffset+=20;await renderView();},
  'buy-box-record':async()=>{
    const e=$('#buy-box-input');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#buy-box-'+k).value.trim(),n=k=>v(k)===''?null:Number(v(k));
    const offer=side=>({priceCents:n(side+'-priceCents'),shippingCents:n(side+'-shippingCents'),stock:v(side+'-stock'),deliveryDays:n(side+'-deliveryDays')});
    const none=$('#buy-box-none').checked;if(none&&v('winner')||!none&&!v('winner'))throw Error('Informe vencedor ou confirme ausência, não ambos');
    if(!$('#buy-box-featured').checked||!$('#buy-box-context').checked)throw Error('Confirme oferta e contexto');
    const observation={listingId:v('listing'),scope:v('scope'),method:v('method'),capturedAt:v('at'),reference:v('reference'),winnerId:none?null:v('winner'),own:offer('own'),winner:none?null:offer('winner'),featuredConfirmed:true,sameContextConfirmed:true};
    if(!confirm('Registrar evidência declarada e autoria?'))return;await api('growth.buyBox.record',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,observation,confirmed:true});buyBoxHistoryOffset=0;await renderView();
  },
  'buy-box-revoke':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const reason=prompt('Motivo da revogação');if(reason===null||!confirm('Revogar observação? Histórico de auditoria permanece.'))return;
    await api('growth.buyBox.revoke',{accountId:d.account,expectedRevision:d.revision,id:d.id,reason,confirmed:true});buyBoxHistoryOffset=0;await renderView();
  },

  'share-search-save':async()=>{
    const e=$('#share-search-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const policy={enabled:$('#share-search-enabled').checked};
    for(const [k] of SHARE_SEARCH_LIMITS){const v=$('#share-search-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política? Alterações de profundidade/duração podem revogar estudo.'))return;await api('growth.shareSearch.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'share-search-find':async()=>{shareSearchOffset=0;await ACTIONS['share-search-load']();},
  'share-search-prev':async()=>{shareSearchOffset=Math.max(0,shareSearchOffset-50);await ACTIONS['share-search-load']();},
  'share-search-next':async()=>{shareSearchOffset+=50;await ACTIONS['share-search-load']();},
  'share-search-load':async()=>{
    const e=$('#share-search-study'),root=$('#share-search-samples');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const term=$('#share-search-term').value.trim(),end=$('#share-search-end').value;
    const r=await api('growth.shareSearch.samples',{accountId:e.dataset.account,term,end,offset:shareSearchOffset,limit:50});if(!root.isConnected||e.dataset.account!==state.accountId)return;
    root.innerHTML='<button class="btn" data-act="share-search-prev" '+(shareSearchOffset===0?'disabled':'')+'>Anterior</button> <button class="btn" data-act="share-search-next" '+(!r.hasMore?'disabled':'')+'>Próximo</button>'+table(['ID','Data da captura','Resultados informados'],r.rows.map(x=>'<tr><td>'+esc(x.id)+'</td><td>'+esc(x.captured_at)+'</td><td>'+esc(x.results_count??'—')+'</td></tr>'),'Sem capturas.');
  },
  'share-search-study-save':async()=>{
    const e=$('#share-search-study');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#share-search-'+k).value.trim();
    if(!$('#share-search-comparable').checked||!$('#share-search-ownership').checked)throw Error('Confirme metodologia e classificação');
    const study={term:v('term'),end:v('end'),method:v('method'),scope:v('scope'),reference:v('reference'),previousIds:v('prev-ids').split(/\s+/).filter(Boolean),currentIds:v('current-ids').split(/\s+/).filter(Boolean),comparableConfirmed:true,ownershipConfirmed:true};
    if(!confirm('Registrar estudo e autoria?'))return;await api('growth.shareSearch.study',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,expectedPolicyRevision:e.dataset.policy,study,reason:v('reason'),confirmed:true});await renderView();
  },
  'share-search-revoke':async()=>{
    const e=$('#share-search-study');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    if(!confirm('Revogar estudo?'))return;await api('growth.shareSearch.study',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,expectedPolicyRevision:e.dataset.policy,study:null,reason:$('#share-search-reason').value,confirmed:true});await renderView();
  },

  'search-sim-save':async()=>{
    const e=$('#search-sim-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#search-sim-enabled').checked};for(const [k] of SEARCH_SIM_LIMITS){const v=$('#search-sim-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.searchSimulator.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'search-sim-add':async()=>{const e=$('#search-sim-input');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');if(searchSimCount>=Number(e.dataset.max))throw Error('Limite de alternativas');$('#search-sim-alternatives').insertAdjacentHTML('beforeend',searchSimRow('alt'+searchSimCount,'Alternativa '+(searchSimCount+1)));searchSimCount++;},
  'search-sim-remove':async()=>{if(searchSimCount<=1)return;$('#search-sim-alternatives').lastElementChild?.remove();searchSimCount--;},
  'search-sim-run':async()=>{
    const e=$('#search-sim-input'),root=$('#search-sim-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const v=k=>$('#search-sim-'+k).value.trim(),n=k=>{const x=v(k);if(!x)throw Error('Preencha todas as premissas, inclusive zeros explícitos');return Number(x);};
    const scenario=id=>{const s={label:v(id+'-label')};for(const [k] of SEARCH_SIM_FIELDS)s[k]=n(id+'-'+k);return s;};
    if(!$('#search-sim-confirmed').checked)throw Error('Confirme as premissas');
    const input={listingId:v('listing'),term:v('term'),scope:v('scope'),reference:v('reference'),days:n('days'),searches:n('searches'),stockUnits:n('stockUnits'),unitsPerOrder:n('unitsPerOrder'),ticketCents:n('ticketCents'),baseline:scenario('base'),alternatives:Array.from({length:searchSimCount},(_,i)=>scenario('alt'+i)),assumptionsConfirmed:true};
    if(!confirm('Registrar simulação e autoria?'))return;
    const r=await api('growth.searchSimulator.simulate',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const money=v=>v===null?'—':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
    root.innerHTML=card('Cenários hipotéticos — '+esc(r.term),'<p>Alternativas independentes; nenhuma alteração remota ou garantia de posicionamento.</p>'+table(['Cenário','Posição','Impressões','Cliques','Pedidos','Não atendidos','Receita','Diferença vs. base'],[r.baseline,...r.alternatives].map(x=>'<tr><td>'+esc(x.label)+'</td><td>'+num(x.position)+'</td><td>'+num(x.impressions)+'</td><td>'+num(x.clicks)+'</td><td>'+num(x.orders)+'</td><td>'+num(x.unservedOrders)+'</td><td>'+esc(money(x.revenueCents))+'</td><td>'+esc(x.delta?money(x.delta.revenueCents):'—')+'</td></tr>'))+table(['Alternativa','Sensibilidade isolada','Valor (pontos-base)','Pedidos','Receita'],r.alternatives.flatMap(a=>a.sensitivity.map(s=>'<tr><td>'+esc(a.label)+'</td><td>'+esc((SEARCH_SIM_FIELDS.find(([k])=>k===s.field)?.[1]||s.field)+' '+(s.direction>0?'+':'−'))+'</td><td>'+num(s.value)+'</td><td>'+esc(s.status==='AVAILABLE'?num(s.orders):'Fora dos limites')+'</td><td>'+esc(money(s.revenueCents))+'</td></tr>'))));root.scrollIntoView({behavior:'smooth'});
  },

  'launch-intel-policy':async()=>{
    const e=$('#launch-intel-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#launch-intel-enabled').checked};for(const [k] of LAUNCH_INTEL_LIMITS){const v=$('#launch-intel-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.launchIntel.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'launch-intel-prev':async()=>{launchIntelOffset=Math.max(0,launchIntelOffset-20);await renderView();},
  'launch-intel-next':async()=>{launchIntelOffset+=20;await renderView();},
  'launch-intel-clear':async()=>{const e=$('#launch-intel-edit');if(!e)return;e.dataset.id='';for(const k of ['listing','date','reference','reason'])$('#launch-intel-'+k).value='';$('#launch-intel-confirmed').checked=false;},
  'launch-intel-edit':async d=>{
    const e=$('#launch-intel-edit');if(!e||d.account!==state.accountId||d.revision!==e.dataset.revision)throw Error('Loja ou revisão mudou');const l=JSON.parse(d.launch);e.dataset.id=d.id;
    $('#launch-intel-listing').value=l.listingId;$('#launch-intel-date').value=l.date;$('#launch-intel-reference').value=l.reference;$('#launch-intel-reason').value='';$('#launch-intel-confirmed').checked=false;e.scrollIntoView({behavior:'smooth'});
  },
  'launch-intel-save':async()=>{
    const e=$('#launch-intel-edit');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#launch-intel-'+k).value.trim();
    if(!$('#launch-intel-confirmed').checked)throw Error('Confirme a data e escopo');
    const launch={listingId:v('listing'),date:v('date'),reference:v('reference'),scopeConfirmed:true};
    if(!confirm('Salvar lançamento e autoria?'))return;await api('growth.launchIntel.change',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,launchId:e.dataset.id||null,launch,reason:v('reason'),confirmed:true});launchIntelOffset=0;await renderView();
  },
  'launch-intel-remove':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const reason=prompt('Motivo da revogação');if(reason===null||!confirm('Revogar lançamento? Histórico de auditoria permanece.'))return;
    await api('growth.launchIntel.change',{accountId:d.account,expectedRevision:d.revision,launchId:d.id,launch:null,reason,confirmed:true});launchIntelOffset=0;await renderView();
  },

  'strategy-save-policy':async()=>{
    const e=$('#strategy-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#strategy-enabled').checked};for(const [k] of STRATEGY_LIMITS){const v=$('#strategy-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.strategy.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'strategy-prev':async()=>{strategyOffset=Math.max(0,strategyOffset-20);await renderView();},
  'strategy-next':async()=>{strategyOffset+=20;await renderView();},
  'strategy-history-prev':async()=>{strategyHistoryOffset=Math.max(0,strategyHistoryOffset-20);await renderView();},
  'strategy-history-next':async()=>{strategyHistoryOffset+=20;await renderView();},
  'strategy-clear':async()=>{const e=$('#strategy-edit');if(!e)return;e.dataset.id='';for(const k of ['listingId','label','description','actionReference','actionDate','confounders','reason'])$('#strategy-'+k).value='';$('#strategy-windowDays').value='7';$('#strategy-washoutDays').value='0';$('#strategy-scope').checked=false;$('#strategy-costs').checked=false;},
  'strategy-edit':async d=>{
    const e=$('#strategy-edit');if(!e||d.account!==state.accountId||d.revision!==e.dataset.revision)throw Error('Loja ou revisão mudou');const s=JSON.parse(d.study);e.dataset.id=d.id;
    for(const k of ['listingId','kind','label','description','actionReference','actionDate','windowDays','washoutDays','confounders'])$('#strategy-'+k).value=s[k];$('#strategy-reason').value='';$('#strategy-scope').checked=false;$('#strategy-costs').checked=false;e.scrollIntoView({behavior:'smooth'});
  },
  'strategy-save':async()=>{
    const e=$('#strategy-edit');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const v=k=>$('#strategy-'+k).value.trim();
    if(!v('windowDays')||!v('washoutDays')||!$('#strategy-scope').checked||!$('#strategy-costs').checked)throw Error('Preencha janelas e confirme escopo e custos');
    const study={listingId:v('listingId'),kind:v('kind'),label:v('label'),description:v('description'),actionReference:v('actionReference'),actionDate:v('actionDate'),windowDays:Number(v('windowDays')),washoutDays:Number(v('washoutDays')),confounders:v('confounders'),sameScopeConfirmed:true,allActionCostsIncluded:true};
    if(!confirm('Registrar estratégia e autoria?'))return;await api('growth.strategy.change',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,studyId:e.dataset.id||null,study,reason:v('reason'),confirmed:true});strategyOffset=0;strategyHistoryOffset=0;await renderView();
  },
  'strategy-remove':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const reason=prompt('Motivo da revogação');if(reason===null||!confirm('Revogar estudo? Avaliações anteriores permanecem no histórico.'))return;
    await api('growth.strategy.change',{accountId:d.account,expectedRevision:d.revision,studyId:d.id,study:null,reason,confirmed:true});strategyOffset=0;strategyHistoryOffset=0;await renderView();
  },
  'strategy-evaluate':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const reason=prompt('Motivo / nota da avaliação');if(reason===null||!confirm('Registrar resultado financeiro observacional e evidências atuais?'))return;
    await api('growth.strategy.evaluate',{accountId:d.account,expectedRevision:d.revision,studyId:d.id,reason,confirmed:true});strategyHistoryOffset=0;await renderView();
  },

  'goals-save-policy':async()=>{
    const e=$('#goals-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#goals-enabled').checked};for(const [k] of GOAL_LIMITS){const v=$('#goals-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.goals.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'goals-filter':async()=>{goalsAsOf=$('#goals-asof').value;await renderView();},
  'goals-history-prev':async()=>{goalsHistoryOffset=Math.max(0,goalsHistoryOffset-20);await renderView();},
  'goals-history-next':async()=>{goalsHistoryOffset+=20;await renderView();},
  'goals-clear':async()=>{const e=$('#goals-edit');if(!e)return;e.dataset.id='';for(const k of ['label','from','to','target','filters','reference','reason'])$('#goals-'+k).value='';$('#goals-confirmed').checked=false;},
  'goals-edit':async d=>{
    const e=$('#goals-edit');if(!e||d.account!==state.accountId||d.revision!==e.dataset.revision)throw Error('Loja ou revisão mudou');const g=JSON.parse(d.goal);e.dataset.id=d.id;
    for(const k of ['label','metric','from','to','target'])$('#goals-'+k).value=g[k];$('#goals-page').value=g.pageKind;$('#goals-filters').value=g.filters.map(x=>x.key+'='+x.value).join('|');$('#goals-reference').value=g.scopeReference;$('#goals-reason').value='';$('#goals-confirmed').checked=false;e.scrollIntoView({behavior:'smooth'});
  },
  'goals-save':async()=>{
    const e=$('#goals-edit');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const v=k=>$('#goals-'+k).value.trim(),raw=v('filters');const filters=raw?raw.split('|').map(s=>{const a=s.split('=');if(a.length!==2)throw Error('Use chave=valor em cada filtro');return {key:a[0].trim(),value:a[1].trim()};}):[];
    if(!v('target')||!$('#goals-confirmed').checked)throw Error('Preencha a meta e confirme o escopo');
    const goal={label:v('label'),metric:v('metric'),pageKind:v('page'),from:v('from'),to:v('to'),target:Number(v('target')),filters,scopeReference:v('reference'),scopeConfirmed:true};
    if(!confirm('Salvar meta e registrar autoria?'))return;await api('growth.goals.change',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,goalId:e.dataset.id||null,goal,reason:v('reason'),confirmed:true});goalsHistoryOffset=0;await renderView();
  },
  'goals-remove':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const reason=prompt('Motivo da revogação');if(reason===null||!confirm('Revogar meta? Histórico será preservado.'))return;
    await api('growth.goals.change',{accountId:d.account,expectedRevision:d.revision,goalId:d.id,goal:null,reason,confirmed:true});goalsHistoryOffset=0;await renderView();
  },

  'digital-save':async()=>{
    const e=$('#digital-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#digital-enabled').checked};for(const [k] of DIGITAL_LIMITS){const v=$('#digital-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.digital.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});await renderView();
  },
  'digital-copy':async()=>{for(const [k] of DIGITAL_FIELDS)$('#digital-proposal-'+k).value=$('#digital-baseline-'+k).value;$('#digital-proposal-confirmed').checked=false;},
  'digital-run':async()=>{
    const e=$('#digital-input'),root=$('#digital-result');if(!e||!root||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const read=id=>{const v=$(id).value.trim();if(!v)throw Error('Preencha todos os valores, inclusive zeros explícitos');return Number(v);};
    const scenario=side=>{const s={allCostsConfirmed:$('#digital-'+side+'-confirmed').checked};for(const [k] of DIGITAL_FIELDS)s[k]=read('#digital-'+side+'-'+k);return s;};
    const input={days:read('#digital-days'),reference:$('#digital-reference').value,baseline:scenario('baseline'),proposal:scenario('proposal')};
    if(!confirm('Registrar comparação hipotética com autoria no histórico?'))return;
    const r=await api('growth.digital.simulate',{accountId:e.dataset.account,expectedRevision:e.dataset.revision,input,confirmed:true});if(!root.isConnected||e.dataset.account!==state.accountId)return;
    const money=v=>v===null?'—':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
    const metrics=[['Pedidos','orders'],['Unidades','units'],['Pedidos não atendidos pelo estoque','unservedOrders'],['Estoque restante','remainingStock'],['Receita','revenueCents'],['Custo dos produtos','productCostCents'],['Outros custos por pedido (total)','otherCostCents'],['Taxas','feesCents'],['Tributos','taxesCents'],['Ads','adSpendCents'],['Custos fixos','fixedCostsCents'],['Custo total','totalCostCents'],['Lucro hipotético','profitCents'],['Margem %','marginPct']];
    const fmt=(v,k)=>k.endsWith('Cents')?money(v):v===null?'—':num(v,2);
    root.innerHTML=card('Resultado hipotético — '+num(r.days)+' dias','<p>Variação do lucro: '+esc(money(r.delta.profitCents))+' · '+(r.proposal.meetsMargin?'Proposta atinge margem mínima':'Proposta abaixo da margem mínima ou sem receita')+'. Nenhuma ação remota.</p>'+table(['Indicador','Base','Proposta'],metrics.map(([t,k])=>'<tr><td>'+esc(t)+'</td><td>'+esc(fmt(r.baseline[k],k))+'</td><td>'+esc(fmt(r.proposal[k],k))+'</td></tr>'))+table(['Sensibilidade isolada','Direção','Valor testado','Variação de lucro'],r.sensitivity.map(x=>'<tr><td>'+esc(DIGITAL_FIELDS.find(([k])=>k===x.field)?.[1]||x.field)+'</td><td>'+esc(x.direction>0?'+':'−')+'</td><td>'+esc(x.value)+'</td><td>'+esc(x.status==='AVAILABLE'?money(x.deltaProfitCents):'Fora dos limites')+'</td></tr>')));root.scrollIntoView({behavior:'smooth'});
  },

  'life-save':async()=>{
    const e=$('#life-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#life-enabled').checked};for(const [k] of LIFE_LIMITS){const v=$('#life-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.lifecycle.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});lifeOffset=0;await renderView();
  },
  'life-filter':async()=>{lifeEnd=$('#life-end').value;lifeProduct=$('#life-product').value.trim();lifeOffset=0;await renderView();},
  'life-prev':async()=>{lifeOffset=Math.max(0,lifeOffset-50);await renderView();},
  'life-next':async()=>{lifeOffset+=50;await renderView();},
  'life-launch':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const old=JSON.parse(d.launch);
    const date=prompt('Data UTC de lançamento efetivo (AAAA-MM-DD), ou REVOGAR',old?.date||'');if(date===null)return;let launch=null;
    if(date.trim().toUpperCase()!=='REVOGAR'){const reference=prompt('Referência comprobatória do lançamento',old?.reference||'');if(reference===null)return;if(!confirm('Confirma a data efetiva, não apenas a criação do cadastro?'))return;launch={date:date.trim(),reference,confirmed:true};}
    const reason=prompt('Motivo da alteração');if(reason===null)return;
    if(d.account!==state.accountId)throw Error('Loja mudou');await api('growth.lifecycle.launch',{accountId:d.account,productId:d.product,expectedRevision:d.revision||null,launch,reason,confirmed:true});await renderView();
  },
  'life-detail':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const root=$('#life-detail');if(!root)return;
    const r=await api('growth.lifecycle.detail',{accountId:d.account,productId:d.product,end:d.end,expectedRevision:d.revision});
    if(!root.isConnected||d.account!==state.accountId)return;const x=r.row;if(!x)throw Error('Produto indisponível');
    const attrs=' data-account="'+esc(d.account)+'" data-product="'+esc(d.product)+'" data-end="'+esc(d.end)+'" data-revision="'+esc(d.revision)+'"';
    root.innerHTML=card('Histórico — '+esc(x.product),'<p>Referência de lançamento: '+esc(x.launch?.reference||'—')+' · '+esc(x.launchUpdatedBy||'—')+'</p>'+table(['Semana','Unidades','Anúncios observados','Evidências'],x.series.map(w=>'<tr><td>'+esc(w.from+' / '+w.to)+'</td><td>'+esc(w.units??'—')+'</td><td>'+num(w.observedListings)+'/'+num(x.listingCount)+'</td><td><div data-life-week><button class="btn" data-act="life-evidence"'+attrs+' data-week="'+esc(w.from)+'" data-offset="0">Ver evidências</button><pre></pre></div></td></tr>'),'Sem histórico.'));root.scrollIntoView({behavior:'smooth'});
  },
  'life-evidence':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const button=[...document.querySelectorAll('[data-act="life-evidence"]')].find(el=>el.dataset===d);if(!button||button.disabled)return;const root=button.closest('[data-life-week]');if(!root)return;button.disabled=true;
    try{const offset=Number(d.offset),r=await api('growth.lifecycle.detail',{accountId:d.account,productId:d.product,end:d.end,expectedRevision:d.revision,evidenceWeek:{from:d.week,offset,limit:50}});if(!root.isConnected||d.account!==state.accountId)return;
    const w=r.row?.series?.find(x=>x.from===d.week);if(!w?.evidence)throw Error('Evidência indisponível');root.querySelector('pre').textContent=JSON.stringify(w.evidence,null,2);d.offset=String(offset+w.evidence.length);button.textContent='Próximas evidências';button.disabled=Number(d.offset)>=w.evidenceTotal||!w.evidence.length;}catch(e){button.disabled=false;throw e;}
  },

  'assortment-save':async()=>{
    const e=$('#assortment-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#assortment-enabled').checked};for(const [k] of ASSORTMENT_LIMITS){const v=$('#assortment-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.assortment.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});assortmentOffset=0;await renderView();
  },
  'assortment-map':async()=>{
    const e=$('#assortment-mapping');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const mapping=JSON.parse($('#assortment-json').value);if(!confirm('Confirma a revisão de completude do catálogo local e o mapeamento exato dos temas?'))return;
    await api('growth.assortment.mapping',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,mapping,reason:$('#assortment-reason').value,confirmed:true});assortmentOffset=0;await renderView();
  },
  'assortment-revoke':async()=>{
    const e=$('#assortment-mapping');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    if(!confirm('Revogar mapeamento?'))return;await api('growth.assortment.mapping',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,mapping:null,reason:$('#assortment-reason').value,confirmed:true});assortmentOffset=0;await renderView();
  },
  'assortment-prev':async()=>{assortmentOffset=Math.max(0,assortmentOffset-50);await renderView();},
  'assortment-next':async()=>{assortmentOffset+=50;await renderView();},

  'kit-save':async()=>{
    const e=$('#kit-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#kit-enabled').checked};for(const [k] of KIT_LIMITS){const v=$('#kit-'+k).value.trim();if(!v)throw Error('Preencha os limites');policy[k]=Number(v);}
    if(!confirm('Salvar política?'))return;await api('growth.kitAffinity.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});kitOffset=0;await renderView();
  },
  'kit-import':async()=>{const e=$('#kit-dataset');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');const dataset=JSON.parse($('#kit-json').value);if(!confirm('Confirma o recorte completo, sem pedidos duplicados, e substituição do anterior?'))return;await api('growth.kitAffinity.dataset',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,dataset,reason:$('#kit-reason').value,confirmed:true});kitOffset=0;await renderView();},
  'kit-revoke':async()=>{const e=$('#kit-dataset');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');if(!confirm('Revogar recorte?'))return;await api('growth.kitAffinity.dataset',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,dataset:null,reason:$('#kit-reason').value,confirmed:true});kitOffset=0;await renderView();},
  'kit-prev':async()=>{kitOffset=Math.max(0,kitOffset-50);await renderView();},
  'kit-next':async()=>{kitOffset+=50;await renderView();},
  'kit-sim':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const root=$('#kit-result');if(!root)return;
    const price=prompt('Receita do kit (centavos), uma unidade de cada SKU');if(price===null)return;
    const costs=prompt('Todos os outros custos (centavos): embalagem, frete, taxas, impostos, Ads e demais custos estimados');if(costs===null)return;
    if(!price.trim()||!costs.trim())throw Error('Valores obrigatórios');
    if(!confirm('Confirma que incluiu todos os demais custos? Cenário não é lucro realizado.'))return;
    const r=await api('growth.kitAffinity.simulate',{accountId:d.account,a:d.a,b:d.b,expectedRevision:d.revision,datasetRevision:d.dataset,scenario:{priceCents:Number(price),otherCostsCents:Number(costs),allOtherCostsConfirmed:true}});
    if(!root.isConnected||d.account!==state.accountId)return;
    const m=v=>v===null?'—':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
    root.innerHTML=card('Cenário de kit — não realizado','<p>'+esc(r.items.map(x=>x.sku).join(' + '))+'</p><p>Receita: '+esc(m(r.scenario.priceCents))+' · Custo dos produtos: '+esc(m(r.productCostCents))+' · Demais custos: '+esc(m(r.scenario.otherCostsCents))+' · Lucro hipotético: '+esc(m(r.profitCents))+' · Margem: '+esc(r.marginPct===null?'—':num(r.marginPct,2)+'%')+'</p><p>'+esc(({MEETS_MARGIN:'Atinge margem configurada',BELOW_MARGIN:'Abaixo da margem configurada',MISSING_OR_INVALID_COST:'Custo inválido ou indisponível'})[r.status]||r.status)+'</p>');root.scrollIntoView({behavior:'smooth'});
  },

  'stock-capital-save':async()=>{
    const e=$('#stock-capital-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const read=id=>{const v=$(id).value.trim();if(!v)throw Error('Preencha todos os limites');return Number(v);};
    const policy={enabled:$('#stock-capital-enabled').checked,maxAgeHours:read('#stock-capital-age'),maxSkus:read('#stock-capital-max'),reviewThresholdCents:read('#stock-capital-review')};
    if(!confirm('Salvar política de capital?'))return;
    await api('growth.stockCapital.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});stockCapitalOffset=0;await renderView();
  },
  'stock-capital-prev':async()=>{stockCapitalOffset=Math.max(0,stockCapitalOffset-50);await renderView();},
  'stock-capital-next':async()=>{stockCapitalOffset+=50;await renderView();},
  'stock-capital-position':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');
    const old=JSON.parse(d.position);let position=null;
    const raw=prompt('Quantidade de unidades físicas únicas (digite REVOGAR para remover evidência)',old?String(old.units):'');if(raw===null)return;
    if(raw.trim().toUpperCase()!=='REVOGAR'){
      if(!raw.trim())throw Error('Quantidade obrigatória');
      const observedAt=prompt('Data/hora de observação UTC (ISO 8601)',old?.observedAt||new Date().toISOString());if(observedAt===null)return;
      const poolKey=prompt('Identificador único do saldo físico deste SKU (não do anúncio)',old?.poolKey||'');if(poolKey===null)return;
      const reference=prompt('Referência do relatório ERP ou inventário físico',old?.reference||'');if(reference===null)return;
      if(!confirm('Confirma que o saldo é em unidades e não está duplicado em outro SKU?'))return;
      position={units:Number(raw),observedAt,poolKey,reference,unit:'UNIT',uniqueBalanceConfirmed:true};
    }
    const reason=prompt('Motivo do registro ou revogação');if(reason===null)return;
    if(d.account!==state.accountId)throw Error('Loja mudou');
    await api('growth.stockCapital.position',{accountId:d.account,skuId:d.sku,expectedRevision:d.revision||null,position,reason,confirmed:true});await renderView();
  },

  'sku-forecast-save':async()=>{
    const e=$('#sku-forecast-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#sku-forecast-enabled').checked,requireBeatBaseline:$('#sku-forecast-baseline').checked};
    for(const [k] of SKU_FORECAST_LIMITS){const raw=$('#sku-forecast-'+k).value.trim();if(!raw)throw Error('Preencha todos os limites');policy[k]=Number(raw);}
    if(!confirm('Salvar política de previsão?'))return;
    await api('growth.skuForecast.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});skuForecastOffset=0;toast('Política registrada.');if(e.isConnected)await renderView();
  },
  'sku-forecast-filter':async()=>{skuForecastEnd=$('#sku-forecast-end').value;skuForecastSelected=$('#sku-forecast-selected').value.trim();skuForecastOffset=0;await renderView();},
  'sku-forecast-prev':async()=>{skuForecastOffset=Math.max(0,skuForecastOffset-50);await renderView();},
  'sku-forecast-next':async()=>{skuForecastOffset+=50;await renderView();},
  'sku-forecast-detail':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');
    const root=$('#sku-forecast-detail');if(!root)return;
    const result=await api('growth.skuForecast.detail',{accountId:d.account,skuId:d.sku,end:d.end,expectedRevision:d.revision});
    if(!root.isConnected||state.accountId!==d.account)return;
    const x=result.row;if(!x)throw Error('SKU indisponível');
    const f=n=>typeof n==='number'&&Number.isFinite(n)?num(n,2):'—';
    const attrs=' data-account="'+esc(d.account)+'" data-sku="'+esc(d.sku)+'" data-end="'+esc(d.end)+'" data-revision="'+esc(d.revision)+'"';
    root.innerHTML=card('Detalhamento — '+esc(x.sku),'<p>Anúncios vinculados: '+num(x.listingCount)+'</p>'+table(['Semana','Unidades','Anúncios observados','Evidências'],x.observations.map(w=>'<tr><td>'+esc(w.from)+' / '+esc(w.to)+'</td><td>'+f(w.units)+'</td><td>'+num(w.observedListings)+'</td><td><div data-sku-week-evidence><button class="btn" data-act="sku-forecast-evidence"'+attrs+' data-week="'+esc(w.from)+'" data-offset="0">Ver evidências</button><pre></pre></div></td></tr>'))+table(['Avaliação','Real','Média móvel','Baseline','Erro absoluto'],x.backtest.map((b,i)=>'<tr><td>'+num(i+1)+'</td><td>'+f(b.actual)+'</td><td>'+f(b.prediction)+'</td><td>'+f(b.baseline)+'</td><td>'+f(b.absoluteError)+'</td></tr>'),'Sem avaliação elegível.')+table(['Projeção','Unidades','Faixa empírica'],x.horizon.map(w=>'<tr><td>'+esc(w.from)+' / '+esc(w.to)+'</td><td>'+f(w.expectedUnits)+'</td><td>'+f(w.lowUnits)+' – '+f(w.highUnits)+'</td></tr>'),'Projeção bloqueada pela política ou falta de dados.'));
    root.scrollIntoView({behavior:'smooth'});
  },
  'sku-forecast-evidence':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');
    const button=[...document.querySelectorAll('[data-act="sku-forecast-evidence"]')].find(el=>el.dataset===d);
    if(!button||button.disabled)return;const root=button.closest('[data-sku-week-evidence]');if(!root)return;
    button.disabled=true;
    try{
      const offset=Number(d.offset),result=await api('growth.skuForecast.detail',{accountId:d.account,skuId:d.sku,end:d.end,expectedRevision:d.revision,evidenceWeek:{from:d.week,offset,limit:50}});
      if(!root.isConnected||state.accountId!==d.account)return;
      const w=result.row?.observations?.find(w=>w.from===d.week);if(!w||!w.evidence)throw Error('Evidência indisponível');
      root.querySelector('pre').textContent=JSON.stringify(w.evidence,null,2);d.offset=String(offset+w.evidence.length);button.textContent='Próximas evidências';button.disabled=Number(d.offset)>=w.evidenceTotal||w.evidence.length===0;
    }catch(error){button.disabled=false;throw error;}
  },
  'portfolio-save':async()=>{
    const e=$('#portfolio-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#portfolio-enabled').checked,groupBy:$('#portfolio-group').value};
    for(const [k] of PORTFOLIO_LIMITS){const raw=$('#portfolio-'+k).value.trim();if(!raw)throw Error('Preencha todos os limites');policy[k]=Number(raw);}
    if(!confirm('Salvar política de portfólio?'))return;
    await api('growth.portfolio.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});portfolioOffset=0;toast('Política registrada.');if(e.isConnected)await renderView();
  },
  'portfolio-evidence':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');
    const button=[...document.querySelectorAll('[data-act="portfolio-evidence"]')].find(el=>el.dataset===d);
    if(!button||button.disabled)return;
    const root=button.closest('[data-portfolio-evidence]');if(!root)return;
    button.disabled=true;
    try{
      const offset=Number(d.offset);
      const result=await api('growth.portfolio.evidence',{accountId:d.account,groupId:d.group,end:d.end,expectedRevision:d.revision,offset,limit:50});
      if(!root.isConnected)return;
      root.querySelector('pre').textContent=JSON.stringify(result.evidence,null,2);
      d.offset=String(offset+result.evidence.length);
      button.disabled=Number(d.offset)>=result.total||result.evidence.length===0;
    }catch(error){button.disabled=false;throw error;}
  },
  'portfolio-filter':async()=>{portfolioEnd=$('#portfolio-end').value;portfolioOffset=0;await renderView();},
  'portfolio-prev':async()=>{portfolioOffset=Math.max(0,portfolioOffset-50);await renderView();},
  'portfolio-next':async()=>{portfolioOffset+=50;await renderView();},
  'content-intelligence-save':async()=>{
    const e=$('#content-intelligence-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const lines=id=>$(id).value.split(/\n/).map(x=>x.trim()).filter(Boolean);
    const policy={enabled:$('#content-intelligence-enabled').checked,features:[...e.querySelectorAll('[data-content-feature]:checked')].map(x=>x.dataset.contentFeature),attributeKeys:lines('#content-attribute-keys'),intentWords:Object.fromEntries(['purchase','comparison','information'].map(k=>[k,lines('#content-intent-'+k)]))};
    for(const [k] of CONTENT_LIMITS){const raw=$('#content-intelligence-'+k).value.trim();if(!raw)throw Error('Preencha os limites');policy[k]=Number(raw);}
    if(!confirm('Salvar política de conteúdo?'))return;
    await api('growth.content.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});toast('Política registrada.');if(e.isConnected)await renderView();
  },
  'content-intelligence-filter':async()=>{contentEnd=$('#content-intelligence-end').value;await renderView();},
  'ads-intelligence-save':async()=>{
    const e=$('#ads-intelligence-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#ads-intelligence-enabled').checked,features:[...e.querySelectorAll('[data-ads-feature]:checked')].map(x=>x.dataset.adsFeature)};
    for(const [k] of ADS_LIMITS){const raw=$('#ads-intelligence-'+k).value.trim();if(!raw)throw Error('Preencha os limites');policy[k]=Number(raw);}
    if(!confirm('Salvar política Ads?'))return;
    await api('growth.ads.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});adsOffset=0;toast('Política registrada.');if(e.isConnected)await renderView();
  },
  'ads-intelligence-filter':async()=>{adsEnd=$('#ads-intelligence-end').value;adsOffset=0;await renderView();},
  'ads-intelligence-prev':async()=>{adsOffset=Math.max(0,adsOffset-50);await renderView();},
  'ads-intelligence-next':async()=>{adsOffset+=50;await renderView();},
  'ads-hourly-record':async()=>{
    const e=$('#ads-hourly-entry');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    if(!$('#ads-hourly-confirm-costs').checked)throw Error('Confirme os custos completos');
    const keys=['hourUtc','spendCents','attributedRevenueCents','netAttributedRevenueCents','otherCostsCents','orders'];
    const buckets=$('#ads-hourly-buckets').value.split(/\n/).map(x=>x.trim()).filter(Boolean).map(line=>{const fields=line.split(',').map(x=>x.trim());if(fields.length!==6||fields.some(x=>!/^\d+$/.test(x)))throw Error('Use seis inteiros por linha');return Object.fromEntries(keys.map((k,i)=>[k,Number(fields[i])]));});
    if(!confirm('Confirma evidência horária declarada?'))return;
    await api('growth.ads.hourlyRecord',{accountId:e.dataset.account,campaignRef:$('#ads-hourly-ref').value.trim(),periodStart:e.dataset.start,periodEnd:e.dataset.end,reference:$('#ads-hourly-reference').value,buckets,confirmedCosts:true,confirmed:true});toast('Registro salvo.');if(e.isConnected)await renderView();
  },
  'ads-hourly-revoke':async d=>{if(d.account!==state.accountId)throw Error('Loja mudou');const reason=prompt('Motivo da revogação:');if(!reason)return;await api('growth.ads.hourlyRevoke',{accountId:d.account,id:d.id,reason,confirmed:true});toast('Registro revogado.');await renderView();},
  'pricing-save':async()=>{
    const e=$('#pricing-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#pricing-enabled').checked,features:[...e.querySelectorAll('[data-pricing-feature]:checked')].map(x=>x.dataset.pricingFeature)};
    for(const [k] of PRICING_LIMITS){const raw=$('#pricing-limit-'+k).value.trim();if(!raw)throw Error('Preencha os limites');policy[k]=Number(raw);}
    if(!confirm('Salvar política de precificação?'))return;
    await api('growth.pricing.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});pricingOffset=0;toast('Política registrada.');if(e.isConnected)await renderView();
  },
  'pricing-filter':async()=>{pricingEnd=$('#pricing-report-end').value;pricingOffset=0;await renderView();},
  'pricing-prev':async()=>{pricingOffset=Math.max(0,pricingOffset-100);await renderView();},
  'pricing-next':async()=>{pricingOffset+=100;await renderView();},
  'discount-record':async()=>{
    const e=$('#discount-entry');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    if(!confirm('Confirma desconto realmente praticado nesta janela?'))return;
    await api('growth.pricing.discountRecord',{accountId:e.dataset.account,listingId:$('#discount-listing').value.trim(),periodStart:$('#discount-start').value,periodEnd:$('#discount-end').value,reference:$('#discount-reference').value,confirmed:true});toast('Promoção registrada.');if(e.isConnected)await renderView();
  },
  'discount-revoke':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');const reason=prompt('Motivo da revogação:');if(!reason)return;
    await api('growth.pricing.discountRevoke',{accountId:d.account,id:d.id,reason,confirmed:true});toast('Evidência revogada.');await renderView();
  },
  'market-save':async()=>{
    const e=$('#market-config');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#market-enabled').checked,features:[...e.querySelectorAll('[data-market-feature]:checked')].map(x=>x.dataset.marketFeature)};
    for(const [k] of MARKET_LIMITS){const raw=$('#market-limit-'+k).value.trim();if(!raw)throw Error('Preencha os limites');policy[k]=Number(raw);}
    if(!confirm('Salvar política de inteligência comercial?'))return;
    await api('growth.market.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});
    marketResearchOffset=0;toast('Configuração registrada.');if(e.isConnected)await renderView();
  },
  'market-filter':async()=>{marketResearchEnd=$('#market-report-end').value;marketResearchOffset=0;await renderView();},
  'market-prev':async()=>{marketResearchOffset=Math.max(0,marketResearchOffset-100);await renderView();},
  'market-next':async()=>{marketResearchOffset+=100;await renderView();},
  'market-record':async()=>{
    const e=$('#market-entry');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const metrics={themes:[]};
    for(const [k] of MARKET_METRICS){const raw=$('#market-metric-'+k).value.trim();metrics[k]=raw===''?null:Number(raw);}
    for(const line of $('#market-themes').value.split(/\n/).map(x=>x.trim()).filter(Boolean)){const i=line.lastIndexOf(':');if(i<1||!line.slice(i+1).trim())throw Error('Tema inválido; use tema:quantidade');metrics.themes.push({label:line.slice(0,i).trim(),count:Number(line.slice(i+1).trim())});}
    const record={topic:$('#market-topic').value,marketplace:$('#market-channel').value,method:$('#market-method').value,periodStart:$('#market-start').value,periodEnd:$('#market-end').value,evidenceRef:$('#market-evidence').value,metrics};
    if(!confirm('Confirma a origem e o escopo dos números declarados?'))return;
    await api('growth.market.record',{accountId:e.dataset.account,record,confirmed:true});
    toast('Observação registrada.');if(e.isConnected)await renderView();
  },
  'market-revoke':async d=>{
    if(d.account!==state.accountId)throw Error('Loja mudou');
    const reason=prompt('Motivo da revogação (mínimo 5 caracteres):');if(!reason)return;
    await api('growth.market.revoke',{accountId:d.account,id:d.id,reason,confirmed:true});
    toast('Observação revogada; histórico preservado.');await renderView();
  },
  'learning-save':async()=>{
    const e=$('#learning-editor');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const policy={enabled:$('#learning-enabled').checked,sources:[...e.querySelectorAll('[data-learning-source]:checked')].map(x=>x.dataset.learningSource)};
    for(const [key] of LEARNING_FIELDS){const value=$('#learning-'+key).value.trim();if(!value)throw Error('Preencha os limites');policy[key]=Number(value);}
    if(!confirm('Salvar aprendizado observacional para esta loja?'))return;
    await api('control.learning.set',{accountId:e.dataset.account,expectedRevision:e.dataset.revision||null,policy,confirmed:true});
    toast('Política registrada.');if(e.isConnected)await renderView();
  },
  'monitor-save':async()=>{
    const e=$('#monitor-editor');if(!e)return;
    const policy={enabled:$('#monitor-enabled').checked,intervalMinutes:Number($('#monitor-interval').value),retainRuns:Number($('#monitor-retain').value),verifyDatabase:$('#monitor-database').checked,verifyAudit:$('#monitor-audit').checked};
    if(!confirm('Salvar configuração do monitor local?'))return;
    await api('control.monitor.set',{expectedRevision:e.dataset.revision||null,policy,confirmed:true});
    toast('Monitor configurado.');if(e.isConnected)await renderView();
  },
  'monitor-run':async()=>{
    if(!confirm('Executar diagnóstico com as verificações salvas?'))return;
    const result=await api('control.monitor.run',{confirmed:true});
    toast('Diagnóstico: '+result.status);await renderView();
  },
  'ai-limits-save':async()=>{
    const e=$('#ai-limits-editor');if(!e||e.dataset.account!==(state.accountId||''))throw Error('Loja mudou');
    const limits={enabled:$('#ai-limits-enabled').checked,model:$('#ai-limits-model').value||null};
    for(const [k] of AI_LIMIT_FIELDS){const raw=$('#ai-limits-'+k).value.trim();if(!raw)throw Error('Informe todos os limites');limits[k]=Number(raw);}
    if(!confirm('Salvar limites de IA neste escopo?'))return;
    await api('control.ai.set',{accountId:e.dataset.account||null,expectedRevision:e.dataset.revision||null,limits,confirmed:true});
    toast('Limites de IA registrados.');if(e.isConnected)await renderView();
  },
  'health-refresh':renderView,
  'health-integrity':async()=>{
    const out=$('#health-integrity-result');if(!out||!confirm('Executar verificação local de integridade? Pode exigir leitura do banco.'))return;
    const report=await api('control.health.get',{integrity:true});
    if(out.isConnected){const c=report.checks.find(x=>x.key==='sqlite_integrity');out.textContent=c?c.status+' — '+c.detail:'Verificação indisponível';}
  },
  'health-save':async()=>{
    const editor=$('#health-config');if(!editor)return;
    const thresholds=Object.fromEntries(HEALTH_FIELDS.map(([k])=>[k,Number($('#health-'+k).value)]));
    if(!confirm('Salvar limites de diagnóstico?'))return;
    await api('control.health.set',{expectedRevision:editor.dataset.revision||null,thresholds,confirmed:true});
    toast('Limites registrados.');if(editor.isConnected)await renderView();
  },
  'scope-new':()=>{
    const e=$('#scope-editor');if(!e)return;
    e.dataset.revision='';delete e.dataset.original;
    $('#scope-kind').disabled=false;$('#scope-ref').disabled=false;
    $('#scope-kind').value='INSTALLATION';$('#scope-ref').value='global';
    for(const [k] of SCOPE_CAPS)$('#scope-'+k).value='';
    e.querySelectorAll('[data-scope-deny]').forEach(x=>x.checked=false);
  },
  'scope-edit':d=>{
    const r=JSON.parse(d.rule),e=$('#scope-editor');if(!e)return;
    if(r.scope.accountId&&r.scope.accountId!==state.accountId)throw Error('Selecione a loja da regra antes de editar');
    e.dataset.revision=r.revision;e.dataset.original=JSON.stringify(r.scope);
    $('#scope-kind').value=r.scope.kind;$('#scope-ref').value=r.scope.ref;
    $('#scope-kind').disabled=true;$('#scope-ref').disabled=true;
    for(const [k] of SCOPE_CAPS)$('#scope-'+k).value=r.rule[k]===null?'':String(k==='maxActions24h'?r.rule[k]:r.rule[k]/100);
    e.querySelectorAll('[data-scope-deny]').forEach(x=>x.checked=r.rule.denied.includes(x.dataset.scopeDeny));
  },
  'scope-save':async()=>{
    const e=$('#scope-editor');if(!e||e.dataset.account!==state.accountId)throw Error('Loja mudou');
    const kind=$('#scope-kind').value;
    const ref=$('#scope-ref').value.trim();
    const accountId=['INSTALLATION','MARKETPLACE'].includes(kind)?null:state.accountId;
    if(!ref||(!accountId&&!['INSTALLATION','MARKETPLACE'].includes(kind)))throw Error('Informe referência e loja');
    const scope={kind,ref,accountId},rule={denied:[...e.querySelectorAll('[data-scope-deny]:checked')].map(x=>x.dataset.scopeDeny)};
    if(e.dataset.original&&JSON.stringify(scope)!==e.dataset.original)throw Error('Escopo original alterado');
    for(const [k] of SCOPE_CAPS){const raw=$('#scope-'+k).value.trim();const n=raw===''?null:Number(raw);if(n!==null&&(!Number.isFinite(n)||n<0||(k==='maxActions24h'&&!Number.isInteger(n))))throw Error('Limite inválido');rule[k]=n===null?null:k==='maxActions24h'?n:Math.round(n*100);}
    if(!confirm('Confirmar política restritiva neste escopo?'))return;
    await api('control.scope.set',{scope,rule,expectedRevision:e.dataset.revision||null,confirmed:true});
    toast('Política registrada.');if(e.isConnected)await renderView();
  },
  'scope-preview':async()=>{
    const out=$('#scope-preview-result'),accountId=state.accountId;
    const result=await api('control.scope.effective',{accountId,listingId:$('#scope-preview-listing').value.trim()||undefined,campaignRef:$('#scope-preview-campaign').value.trim()||undefined,agentKey:$('#scope-preview-agent').value.trim()||undefined});
    if(out?.isConnected&&accountId===state.accountId)out.textContent=JSON.stringify(result,null,2);
  },
  'control-emergency':async d=>{
    const paused=d.paused!=='1';
    if(!confirm(paused?'Bloquear novas operações na instalação? Ações já enviadas podem continuar.':'Retomar novas operações?'))return;
    await api('control.emergency.set',{paused,expectedRevision:d.revision||null,confirmed:true});
    toast(paused?'Parada ativa.':'Operações liberadas dentro das políticas existentes.');await renderView();
  },
  'control-history':async()=>{
    const host=$('#control-history'),accountId=state.accountId;
    const rows=await api('control.policy.history',{accountId});
    if(!host?.isConnected||accountId!==state.accountId)return;
    host.innerHTML=table(['Data','Autor','Evento','Política','Ação'],rows.map(r=>'<tr><td>'+dt(r.at)+'</td><td>'+esc(r.actor_name||r.actor_user_id)+'</td><td>'+esc(r.action)+'</td><td><details><summary>Antes/depois</summary><pre>'+esc(r.before_json)+'</pre><pre>'+esc(r.after_json)+'</pre></details></td><td><button class="btn tiny" data-act="control-restore" data-account="'+esc(accountId)+'" data-id="'+esc(r.id)+'">Restaurar anterior</button></td></tr>'),'Sem revisões.');
    initializeTables(host);
  },
  'control-restore':async d=>{
    const editor=$('#control-editor'),accountId=state.accountId;
    if(!editor||accountId!==d.account||editor.dataset.account!==accountId||!editor.dataset.revision)throw Error('Política ou loja mudou');
    if(!confirm('Restaurar a política anterior desta revisão? Será registrada uma nova revisão.'))return;
    await api('control.policy.restore',{accountId,expectedRevision:editor.dataset.revision,historyId:Number(d.id),confirmed:true});
    if(editor.isConnected&&state.accountId===accountId)await renderView();
  },
  'control-seal':async()=>{
    if(!confirm('Gerar selo criptográfico do prefixo atual?'))return;
    const seal=await api('control.audit.seal',{confirmed:true});controlDownload('lord-audit-seal-'+seal.throughId+'.json',seal);toast('Selo gerado. Guarde fora do banco local.');
  },
  'control-verify':async()=>{
    const out=$('#control-seal-result'),input=$('#control-seal-input');
    const result=await api('control.audit.verify',JSON.parse(input.value));
    if(out?.isConnected)out.textContent=result.valid?'Prefixo selado corresponde ao banco.':'Selo inválido ou prefixo alterado: '+result.reason;
  },
  'control-user-load':async d=>{
    const host=$('#control-user-permissions');
    const result=await api('control.user.get',{userId:d.id});
    if(!host?.isConnected)return;
    host.innerHTML='<div id="control-user-editor" data-user="'+esc(d.id)+'" data-revision="'+esc(result.revision||'')+'"><p>Restringir permissões do perfil '+esc(result.role)+'.</p>'+result.available.map(p=>'<label><input type="checkbox" data-deny="'+esc(p)+'" '+(result.denied.includes(p)?'checked':'')+'> Bloquear '+esc(p)+'</label>').join('')+'<button class="btn" data-act="control-user-save">Salvar restrições</button></div>';
  },
  'control-user-save':async()=>{
    const editor=$('#control-user-editor');if(!editor)return;
    const denied=[...editor.querySelectorAll('[data-deny]:checked')].map(e=>e.dataset.deny);
    if(!confirm('Salvar restrições individuais do usuário selecionado?'))return;
    await api('control.user.set',{userId:editor.dataset.user,expectedRevision:editor.dataset.revision||null,denied,confirmed:true});
    toast('Restrições registradas.');if(editor.isConnected)await renderView();
  },
  'control-preset':async()=>{
    const editor=$('#control-editor'),accountId=state.accountId;
    if(!editor||editor.dataset.account!==accountId)return;
    const name=$('#control-preset').value;
    const result=await api('control.policy.get',{accountId});
    if(!editor.isConnected||state.accountId!==accountId)return;
    const p=result.presets[name];if(!p)throw Error('Perfil inválido');
    for(const [key] of CONTROL_FIELDS)$('#control-'+key).value=p[key];
    $('#control-recovery').value=p.recoveryPct.join(',');
  },
  'control-save':async()=>{
    const editor=$('#control-editor'),accountId=state.accountId;
    if(!editor||editor.dataset.account!==accountId)throw Error('Loja mudou');
    const policy={paused:$('#control-paused').checked,modules:{},recoveryPct:$('#control-recovery').value.split(',').map(v=>v.trim()===''?NaN:Number(v))};
    for(const key of Object.keys(CONTROL_MODULE_LABELS)){const level=Number($('#control-mod-'+key).value);policy.modules[key]={enabled:level>0,level};}
    for(const [key] of CONTROL_FIELDS){const value=$('#control-'+key).value;policy[key]=value.trim()===''?NaN:Number(value);}
    if(!confirm('Salvar política Growth para a loja selecionada?'))return;
    await api('control.policy.set',{accountId,expectedRevision:editor.dataset.revision||null,policy,confirmed:true});
    if(editor.isConnected&&state.accountId===accountId){toast('Política registrada com autoria.');await renderView();}
  },
  'control-audit':async d=>{
    const accountId=state.accountId,host=$('#control-audit-output');
    const rows=await api('control.audit.list',{accountId:$('#control-audit-global').checked?undefined:accountId,userId:$('#control-audit-user').value.trim()||undefined,method:$('#control-audit-method').value.trim()||undefined,correlationId:$('#control-audit-correlation').value.trim()||undefined,result:$('#control-audit-status').value.trim()||undefined,from:$('#control-audit-from').value.trim()||undefined,to:$('#control-audit-to').value.trim()||undefined,limit:100});
    if(d.export==='1'){controlDownload('lord-audit-page.json',{pageSize:100,rows,nextBeforeId:rows.at(-1)?.id??null});return;}
    if(!host?.isConnected||state.accountId!==accountId)return;
    host.innerHTML=table(['Quando','Usuário','Perfil','Comando','Resultado','Correlação','Revisão'],rows.map(r=>'<tr><td>'+dt(r.at)+'</td><td>'+esc(r.actor_name||r.actor_user_id||'Não autenticado')+'</td><td>'+esc(r.actor_role||'—')+'</td><td>'+esc(r.entity_id)+'</td><td>'+esc(r.result)+'</td><td>'+esc(r.correlation_id||'—')+'</td><td>'+(r.before_json||r.after_json?'<details><summary>Antes/depois</summary><pre>'+esc(r.before_json||'—')+'</pre><pre>'+esc(r.after_json||'—')+'</pre></details>':'—')+'</td></tr>'));
    initializeTables(host);
  },
  'growth-evaluate': async () => {
    const selected=$('#growth-scenario'),margin=$('#growth-margin'),cost=$('#growth-cost'),out=$('#growth-evaluation');
    if(!selected||!margin||!cost||!out)return;
    if(!selected.value||!margin.value.trim()||!cost.value.trim())throw Error('Informe cenário, margem e custo adicional.');
    const gmv=Number(selected.value), m=Number(margin.value), c=Number(cost.value);
    if(!Number.isSafeInteger(gmv)||gmv<=0||!Number.isFinite(m)||m<-100||m>100||!Number.isFinite(c)||c<0||!Number.isSafeInteger(Math.round(c*100)))throw Error('Premissas inválidas.');
    const accountId=state.accountId,revision=selected.dataset.revision;
    const result=await api('control.simulate',{accountId,expectedRevision:revision,incrementalGmvCents:gmv,marginPct:m,extraCostCents:Math.round(c*100)});
    if(!out.isConnected||state.accountId!==accountId)return;
    const projected=result.projectedProfitCents;
    out.textContent='Contribuição incremental simulada: '+brl(projected)+' · '+(projected>0?'positiva nas premissas informadas':'não positiva nas premissas informadas')+'. Não é lucro realizado nem autorização para executar.';
  },

  'alert-ack': async d => {
    const generation=viewRenderSequence,selectedAccount=state.accountId,accountId=d.account||null,falsePositive=d.false==='true';
    if(selectedAccount&&accountId&&selectedAccount!==accountId)throw Error('Alerta de outra conta.');
    if(!confirm(falsePositive?'Classificar este alerta como falso positivo?':'Reconhecer este alerta?'))return;
    await api('alerts.ack',{alertId:d.id,accountId,falsePositive});
    if(generation===viewRenderSequence&&selectedAccount===state.accountId){toast('Alerta registrado.');await renderView();}
  },
  'browser-operation-save': async () => {
    await run(() => api('operation.mode.set', { mode: $('#browser-operation-mode').value }), 'Perfil global salvo.');
    await renderView();
  },
  'browser-sync-prev-page': async()=>{syncPageOffset=Math.max(0,syncPageOffset-100);await showBrowserSyncBatch();},
  'browser-sync-next-page': async()=>{syncPageOffset+=100;await showBrowserSyncBatch();},
  'browser-sync-refresh': renderView,
  'browser-sync-all-now': async () => {
    const result=await api('sync.createAll',{scope:'ALL_ACTIVE_ACCOUNTS',browserRequest:true});
    selectedSyncBatch=result.batchId;toast('Varredura registrada. Acompanhe as páginas gravadas.');await renderView();
  },
  'browser-sync-account-now': async () => {
    if(!state.accountId)throw Error('Selecione uma loja.');
    const result=await api('sync.createAll',{scope:'ACCOUNT',accountId:state.accountId,browserRequest:true});
    selectedSyncBatch=result.batchId;toast('Varredura registrada. Acompanhe as páginas gravadas.');await renderView();
  },
  'browser-sync-request': async () => {
    const result = await api('sync.createAll', { ...browserSyncScope(), browserRequest: true });
    selectedSyncBatch = result.batchId;
    toast('Solicitação registrada. Aguardando o navegador.');
    await renderView();
  },
  'browser-sync-advanced': async()=>{
    if(!state.accountId)throw new Error('Selecione uma loja.');
    const result=await api('sync.createAll',{scope:'ACCOUNT',accountId:state.accountId,browserRequest:true,collectionMode:'ADVANCED_LISTINGS'});
    selectedSyncBatch=result.batchId;toast('Coleta avançada registrada. Abra a lista de anúncios da loja.');await renderView();
  },
  'browser-sync-schedule': async () => {
    const cadence = $('#browser-sync-cadence').value;
    const intervalMinutes = Number($('#browser-sync-interval').value);
    await run(() => api('sync.schedule.create', {
      ...browserSyncScope(), cadence, ...(cadence === 'custom' ? { intervalMinutes } : {}),
    }), 'Coleta agendada.');
    await renderView();
  },
  'browser-sync-toggle': async ({ id, enabled }) => {
    await api('sync.schedule.setEnabled', { id, enabled: enabled !== '1' });
    await renderView();
  },
  'browser-sync-runs': async ({ id }) => {
    const target = $('#browser-sync-runs');
    const runs = await api('sync.schedule.runs', { scheduleId: id, limit: 30 });
    if (!target?.isConnected) return;
    target.innerHTML = card('Histórico do agendamento', table(['Agendado para','Estado','Observação','Lote'],
      runs.map((entry) => `<tr><td>${dt(entry.scheduled_at)}</td><td>${esc(syncLabel(entry.status))}</td><td>${esc(entry.error ?? '')}</td>
      <td>${entry.batch_id ? `<button class="btn tiny" data-act="browser-sync-batch" data-id="${esc(entry.batch_id)}">Ver progresso</button>` : '—'}</td></tr>`)));
    initializeTables(target);
  },
  'browser-sync-batch': async ({ id }) => {
    selectedSyncBatch = id;
    await showBrowserSyncBatch();
    $('#browser-sync-detail')?.scrollIntoView({ block: 'nearest' });
  },
  'browser-sync-retry': async ({ id }) => {
    const result = await api('sync.retryFailed', { batchId: id, browserRequest: true });
    selectedSyncBatch = result.batchId;
    toast('Repetição registrada. Aguardando o navegador.');
    await renderView();
  },
  nav: (d) => {
    if (!Object.hasOwn(VIEWS, d.view)) return;
    state.view = d.view;
    if (d.view !== 'exec') recentViews = [d.view,...recentViews.filter(key => key !== d.view)].slice(0,6);
    $('#nav-search').value = '';
    $('.nav-toggle').setAttribute('aria-expanded', 'false');
    renderNav();
    renderView();
    window.scrollTo(0, 0);
    $('#view-title').focus({ preventScroll: true });
  },
  'account-save': async () => {
    const id = $('#ac-id').value.trim(); const name = $('#ac-name').value.trim();
    if (!id || !name) throw new Error('Informe o ID e o nome da loja.');
    await run(() => api('account.upsert', { accountId: id, marketplace: $('#ac-market').value, displayName: name, handle: $('#ac-handle').value.trim() || undefined, confidence: 1, verifiedByUser: true }), 'Conta cadastrada.');
    await bootAccountSelector(); renderView();
  },
  'account-toggle': async (d) => { await run(() => api('account.setActive', { accountId: d.id, isActive: d.enabled !== '1' }), 'Status da conta atualizado.'); await bootAccountSelector(); renderView(); },
  'account-confirm': async (d) => {
    if (!confirm(`Confirme que ${d.name} é a loja que você está usando no painel do vendedor.`)) return;
    await run(() => api('account.confirmDetected', { accountId: d.id, confirmed: true }), 'Conta confirmada para as próximas capturas.');
    await bootAccountSelector();
    await renderView();
  },
  'catalog-product-add': async () => {
    const name = $('#cp-name').value.trim(); if (!name) throw new Error('Informe o nome do produto.');
    await run(() => api('catalog.product.upsert', { accountId: state.accountId, name, brand: $('#cp-brand').value.trim() || null, model: $('#cp-model').value.trim() || null, category: $('#cp-category').value.trim() || null }), 'Produto cadastrado.'); renderView();
  },
  'catalog-sku-add': async () => {
    const sku = $('#sku-code').value.trim(); if (!sku) throw new Error('Informe o código do SKU.');
    await run(() => api('catalog.sku.upsert', { accountId: state.accountId, sku, productId: $('#sku-product-id').value.trim() || null, ean: $('#sku-ean').value.trim() || null, gtin: $('#sku-gtin').value.trim() || null, upc: $('#sku-upc').value.trim() || null, attributes: {} }), 'SKU cadastrado.'); renderView();
  },
  'user-save': async () => {
    const id = $('#us-id').value.trim(); const password = $('#us-password').value;
    const payload = { ...(id ? { id } : {}), displayName: $('#us-name').value.trim(), email: $('#us-email').value.trim(), role: $('#us-role').value, ...(password ? { password } : {}) };
    await run(() => api('user.upsert', payload), id ? 'Usuário atualizado.' : 'Usuário criado.'); renderView();
  },
  'user-edit': async (d) => {
    $('#us-id').value = d.id; $('#us-name').value = d.name; $('#us-email').value = d.email; $('#us-role').value = d.role; $('#us-password').value = '';
    $('#us-save').textContent = 'Salvar alterações'; $('#us-name').focus();
  },
  'user-toggle': async (d) => { await run(() => api('user.setActive', { userId: d.id, isActive: d.enabled !== '1' }), 'Status do usuário atualizado.'); renderView(); },
  'opportunity-classify':async(d)=>{
    const form=document.querySelector('[data-opp-classification="'+CSS.escape(d.id)+'"]');
    if(!form||(state.accountId&&state.accountId!==d.account))throw Error('Escopo mudou; atualize a consulta.');
    const classification=Object.fromEntries([...form.querySelectorAll('[data-opp-field]')].map(el=>[el.dataset.oppField,el.value.trim()||null]));
    await api('agent.opportunity.classify',{recommendationId:d.id,accountId:d.account||null,classification});
    toast('Classificação pessoal salva.');const output=form.closest('[data-opp-results]');if(output?.isConnected)output._classificationSaved?.(d.id,classification);await refreshExecutivePulse(document);
  },
  'agent-feedback': async (d) => {
    const reason = window.prompt('Motivo ou observação (opcional):','');
    if (reason === null) return;
    const result = await run(() => api('agent.feedback', { recommendationId:d.id, decision:d.decision, reason:reason || undefined }), 'Feedback registrado.');
    if (result?.playbook) toast(`Playbook criado/atualizado com ${result.playbook.successes} resultados positivos observados.`);
    renderView();
  },
  'agent-feedback-implemented': async (d) => {
    const example = { success:true, measuredAt:new Date().toISOString(), baseline:{ orders:10 }, after:{ orders:12 }, sampleSize:100, source:'A_PRIMARY_UI', notes:'Substitua os valores pelo resultado real observado.' };
    const raw = window.prompt('Informe o JSON das métricas antes/depois. Use amostra e origem reais:', JSON.stringify(example));
    if (raw === null) return;
    let outcome;
    try { outcome = JSON.parse(raw); } catch { throw new Error('JSON de resultado inválido'); }
    if (outcome.notes === 'Substitua os valores pelo resultado real observado.') throw new Error('substitua os valores de exemplo pelos dados reais antes de registrar');
    const result = await run(() => api('agent.feedback', { recommendationId:d.id, decision:'IMPLEMENTADO', outcome }), 'Resultado observado registrado.');
    if (result?.playbook) toast(`Playbook criado/atualizado com ${result.playbook.successes} resultados positivos observados.`);
    renderView();
  },

  'autonomous-remember':async()=>{
    const host=autonomousAccount(),body=$('#autonomous-note-body').value,category=$('#autonomous-note-category').value;
    if(!confirm('Guardar esta nota localmente nesta loja? Não inclua credenciais ou dados pessoais.'))return;
    const signature=JSON.stringify([category,body]);
    if(host.dataset.noteSignature!==signature){host.dataset.noteSignature=signature;host.dataset.noteId=crypto.randomUUID();}
    await run(()=>api('autonomous.update',{action:'REMEMBER',accountId:host.dataset.account,noteId:host.dataset.noteId,expectedRevision:null,category,body,confirmed:true}),'Memória registrada.');
    renderView();
  },
  'autonomous-forget':async d=>{
    const host=autonomousAccount();
    if(!confirm('Excluir esta memória do banco ativo? Backups anteriores podem preservá-la.'))return;
    await run(()=>api('autonomous.update',{action:'FORGET',accountId:host.dataset.account,noteId:d.id,expectedRevision:d.revision,confirmed:true}),'Memória excluída.');
    renderView();
  },
  'autonomous-skill':async d=>{
    autonomousAccount();
    $('#autonomous-title').value=d.title;
    $('#autonomous-days').value=d.days;
    $('#autonomous-cadence').value=d.cadence;
  },
  'autonomous-brief':async()=>{
    const host=autonomousAccount(),context=autonomousReplyContext(host);
    const status=$('#autonomous-brief-status'),synth=globalThis.speechSynthesis;
    if(!status)return;
    status.textContent='Consultando estado atual...';
    const voiceModule=await import('./autonomous-voice.js');
    const reply=await voiceModule.freshAutonomousReply('resumo',context.read,context.current);
    if(reply===null||!context.current())return;
    status.textContent=reply;
    if(!synth||typeof globalThis.SpeechSynthesisUtterance!=='function'||synth.speaking||synth.pending)return;
    const voice=synth.getVoices().find(v=>v.localService===true&&/^pt-br$/i.test(v.lang.replace('_','-')));
    if(!voice){status.textContent+=' Voz local PT-BR indisponível.';return;}
    const utterance=new SpeechSynthesisUtterance(status.textContent);
    utterance.voice=voice;utterance.lang='pt-BR';
    try{synth.speak(utterance);}catch{status.textContent+=' Narração indisponível.';}
  },
  'autonomous-command':async()=>{
    const host=autonomousAccount(),text=$('#autonomous-command-text')?.value??'',context=autonomousReplyContext(host);
    const status=$('#autonomous-brief-status');
    status.textContent='Consultando estado atual...';
    const voice=await import('./autonomous-voice.js');
    const reply=await voice.freshAutonomousReply(text,context.read,context.current);
    if(reply!==null&&context.current())status.textContent=reply;
  },
  'autonomous-listen':async()=>{
    const host=autonomousAccount(),status=$('#autonomous-brief-status');
    if(host.dataset.listening==='true')return;
    host.dataset.listening='true';
    const context=autonomousReplyContext(host);
    const current=()=>context.current()&&!document.hidden;
    try{
      const voice=await import('./autonomous-voice.js');
      if(!current())return;
      status.textContent='Verificando reconhecimento local PT-BR...';
      let diagnostic='UNAVAILABLE';
      const text=await voice.listenLocalCommand(globalThis.SpeechRecognition??globalThis.webkitSpeechRecognition,current,value=>{
        diagnostic=value;
        if(current()&&value==='LISTENING')status.textContent='Ouvindo localmente (PT-BR)...';
      });
      if(!current())return;
      if(text===null){
        const messages={UNSUPPORTED:'Este navegador não oferece reconhecimento local compatível.',PROBE_TIMEOUT:'A verificação de voz local excedeu o tempo limite.',LANGUAGE_UNAVAILABLE:'Pacote de voz local PT-BR indisponível.',PERMISSION_DENIED:'Permissão de microfone negada.',MICROPHONE_UNAVAILABLE:'Microfone indisponível.',NO_SPEECH:'Nenhuma fala reconhecida.',CAPTURE_TIMEOUT:'Tempo de escuta encerrado.',PROBE_FAILED:'Falha ao consultar a voz local.',CAPTURE_FAILED:'Falha na captura local.'};
        status.textContent=(messages[diagnostic]||'Reconhecimento local indisponível ou encerrado.')+' Digite a consulta. Nenhum áudio será enviado a serviços externos.';
        return;
      }
      const reply=await voice.freshAutonomousReply(text,context.read,current);
      if(reply!==null&&current())status.textContent=reply;
    }catch{if(current())status.textContent='Reconhecimento local indisponível. Digite a consulta.';}
    finally{delete host.dataset.listening;}
  },
  'autonomous-approve-suggestion':async d=>{
    const host=autonomousAccount();
    if(!confirm('Salvar a sugestão vinculada aos recibos atuais como habilidade pessoal? Não ativa nenhuma missão.'))return;
    if(host.dataset.approvalFingerprint!==d.fingerprint){host.dataset.approvalFingerprint=d.fingerprint;host.dataset.approvalSkillId=crypto.randomUUID();}
    await run(()=>api('autonomous.update',{action:'APPROVE_SUGGESTION',accountId:host.dataset.account,suggestionId:d.id,fingerprint:d.fingerprint,skillId:host.dataset.approvalSkillId,confirmed:true}),'Habilidade aprovada.');
    renderView();
  },
  'autonomous-save-skill':async()=>{
    const host=autonomousAccount(),title=$('#autonomous-title').value,days=Number($('#autonomous-days').value),cadenceMinutes=Number($('#autonomous-cadence').value);
    if(!confirm('Salvar este formulário como modelo reutilizável, sem ativar missão?'))return;
    const signature=JSON.stringify([title,days,cadenceMinutes]);
    if(host.dataset.skillSignature!==signature){host.dataset.skillSignature=signature;host.dataset.skillId=crypto.randomUUID();}
    await run(()=>api('autonomous.update',{action:'SAVE_SKILL',accountId:host.dataset.account,skillId:host.dataset.skillId,expectedRevision:null,title,days,cadenceMinutes,confirmed:true}),'Habilidade salva.');
    renderView();
  },
  'autonomous-delete-skill':async d=>{
    const host=autonomousAccount();
    if(!confirm('Excluir o modelo? Missões já autorizadas não serão alteradas.'))return;
    await run(()=>api('autonomous.update',{action:'DELETE_SKILL',accountId:host.dataset.account,skillId:d.id,expectedRevision:d.revision,confirmed:true}),'Habilidade excluída.');
    renderView();
  },
  'autonomous-profile':async()=>{
    const host=autonomousAccount();
    await run(()=>api('autonomous.update',{action:'PROFILE',accountId:host.dataset.account,expectedRevision:host.dataset.revision||null,preferences:{name:$('#autonomous-name').value,tone:$('#autonomous-tone').value,focus:$('#autonomous-focus').value},confirmed:true}),'Preferências salvas.');
    renderView();
  },
  'autonomous-reset':async()=>{
    const host=autonomousAccount();
    if(!confirm('Restaurar preferências padrão?'))return;
    await run(()=>api('autonomous.update',{action:'RESET_PROFILE',accountId:host.dataset.account,expectedRevision:host.dataset.revision,confirmed:true}),'Preferências restauradas.');
    renderView();
  },
  'autonomous-create':async()=>{
    const host=autonomousAccount(),title=$('#autonomous-title').value,listingIds=$('#autonomous-listings').value.split(',').map(x=>x.trim()).filter(Boolean),days=Number($('#autonomous-days').value),cadenceMinutes=Number($('#autonomous-cadence').value);
    const browserRead=$('#autonomous-browser-read').checked;
    if(!confirm(browserRead?'Autorizar análises recorrentes e coleta de leitura somente nas rotas verificadas do Director até encerrar a missão?':'Autorizar análises locais recorrentes nesta loja até encerrar a missão? Nenhuma publicação será realizada.'))return;
    const signature=JSON.stringify([title,listingIds,days,cadenceMinutes,browserRead,host.dataset.policy]);
    if(host.dataset.missionSignature!==signature){host.dataset.missionSignature=signature;host.dataset.missionId=crypto.randomUUID();host.dataset.missionStart=new Date().toISOString();}
    await run(()=>api('autonomous.update',{action:'CREATE',accountId:host.dataset.account,mission:{missionId:host.dataset.missionId,title,listingIds,days,cadenceMinutes,startsAt:host.dataset.missionStart,expectedRevision:host.dataset.policy,browserRead},confirmed:true}),'Missão registrada.');
    renderView();
  },
  'autonomous-recover-browser':async d=>{
    const host=autonomousAccount();
    if(!confirm('Retomar somente a coleta pendente, após comprovar uma nova rota da mesma loja? A análise anterior não será repetida.'))return;
    await run(()=>api('autonomous.update',{action:'RECOVER_BROWSER',accountId:host.dataset.account,missionId:d.id,confirmed:true}),'Coleta recuperada.');
    renderView();
  },
  'autonomous-stop':async d=>{
    const host=autonomousAccount();
    if(!confirm('Encerrar a missão e cancelar seus planos locais pendentes?'))return;
    await run(()=>api('autonomous.update',{action:'STOP',accountId:host.dataset.account,missionId:d.id,confirmed:true}),'Missão encerrada.');
    renderView();
  },
  'director-save': async()=>{
    const accountId=directorAccount(),expectedRevision=$('#director-config').dataset.revision||null;
    const objectives=[...document.querySelectorAll('[data-director-goal]:checked')].map(el=>({goal:el.dataset.directorGoal,weight:Number(document.querySelector('[data-director-weight="'+el.dataset.directorGoal+'"]').value)}));
    await run(()=>api('director.policy.set',{accountId,expectedRevision,policy:{enabled:$('#director-enabled').checked,automatic:$('#director-automatic').checked,collectEvidence:$('#director-collect').checked,officialApiEvidence:$('#director-official-api').checked,objectives,maxSpecialists:Number($('#director-max').value)},confirmed:true}),'Política salva.');
    renderView();
  },
  'director-create':async()=>{
    const accountId=directorAccount(),expectedRevision=$('#director-config').dataset.revision;
    const listingIds=$('#director-listings').value.split(',').map(x=>x.trim()).filter(Boolean),days=Number($('#director-days').value);
    const automatic=$('#director-plan-automatic').checked;
    const signature=JSON.stringify([accountId,expectedRevision,listingIds,days,automatic]);
    // Persist the request key in this view until acknowledgement; a lost reply can be retried.
    const host=$('#director-config');
    if(host.dataset.requestSignature!==signature){host.dataset.requestSignature=signature;host.dataset.requestId=crypto.randomUUID();}
    await run(()=>api('director.plan.create',{accountId,expectedRevision,listingIds,days,automatic,requestId:host.dataset.requestId,confirmed:true}),'Plano criado.');
    renderView();
  },
  'director-detail':async d=>{
    const accountId=directorAccount(),result=await api('director.plan.get',{accountId,planId:d.id});
    if(state.accountId===accountId&&$('#director-detail'))$('#director-detail').innerHTML='<h3>Prioridades por evidência</h3>'+table(['Anúncio','Prioridade','Contribuição histórica','Estoque (dias)'],(result.priorities||[]).map(x=>'<tr><td>'+esc(x.listingId)+'</td><td>'+esc(x.tier)+'</td><td>'+ (Number.isSafeInteger(x.historical?.profitCents)?brl(x.historical.profitCents):'Não conciliada')+'</td><td>'+ (typeof x.stockDays==='number'?num(x.stockDays,1):'Não observado')+'</td></tr>'),'Nenhuma análise concluída.')+directorReceiptMarkup(result)+'<p class="muted small">Contribuição histórica não é ganho previsto. Coletas adicionais devem seguir o agente de navegação autorizado.</p><button type="button" class="btn" data-act="nav" data-view="browserSync">Coletas e recuperação</button><details><summary>Recibos e decisões completas</summary><pre class="json">'+esc(JSON.stringify(result,null,2))+'</pre></details>'+directorObservationMarkup(result);
  },
  'director-observe':async d=>{
    const accountId=directorAccount(),form=$('#director-observation');
    if(!form||form.dataset.plan!==d.id)throw Error('Plano mudou; recarregue.');
    const choice=form.querySelector('[data-director-rec]'),baseline=choice.selectedOptions[0]?.dataset.baseline;
    if(!baseline||!confirm('Confirma que a ação foi realizada na data informada? A comparação não prova causalidade.'))return;
    const appliedAt=new Date(form.querySelector('[data-director-applied]').value).toISOString();
    const result=await run(()=>api('director.learning.observe',{accountId,planId:d.id,recommendationId:choice.value,beforeSnapshotId:baseline,afterSnapshotId:form.querySelector('[data-director-after]').value.trim(),appliedAt,metric:form.querySelector('[data-director-metric]').value,confirmed:true}),'Observação conciliada.');
    if(form.isConnected)form.querySelector('[data-director-observation-result]').textContent=JSON.stringify(result,null,2);
  },
  'director-step':async d=>{
    const accountId=directorAccount();
    await run(()=>api('director.plan.step',{accountId,planId:d.id,stepId:d.step,confirmed:true}),'Etapa local confirmada.');
    renderView();
  },
  'director-cancel':async d=>{
    const accountId=directorAccount();
    if(!confirm('Cancelar etapas pendentes deste plano? Os resultados anteriores serão preservados.'))return;
    await run(()=>api('director.plan.cancel',{accountId,planId:d.id,confirmed:true}),'Plano cancelado.');
    renderView();
  },
  'analysis-run': async () => {
    const mode = $('#analysis-mode').value;
    const listingId = $('#analysis-listing').value.trim();
    const catalogProductId = $('#analysis-product').value.trim();
    if (listingId && catalogProductId) throw new Error('Escolha um anúncio ou produto, não ambos.');
    const result = await run(() => api('analysis.run', { mode, accountId: state.accountId || undefined, ...(listingId ? { listingId } : {}), ...(catalogProductId ? { catalogProductId } : {}), days: Number($('#analysis-days').value) || 30,offset:Number($('#analysis-offset').value)||0 }), 'Análise concluída.');
    $('#analysis-out').innerHTML = `<pre class="json">${esc(JSON.stringify(result, null, 2))}</pre>`;
  },

  'own-add': async () => {
    const attrs = {};
    ($('#op-attrs').value || '').split(';').forEach((pair) => {
      const [k, v] = pair.split('=');
      if (k && v) attrs[k.trim()] = v.trim();
    });
    const price = $('#op-price').value;
    const r = await run(() => api('competitor.ownProduct.upsert', {
      accountId: state.accountId,
      marketplace: $('#op-mp').value.trim() || 'mercado_livre',
      title: $('#op-title').value.trim(),
      brand: $('#op-brand').value.trim() || null,
      model: $('#op-model').value.trim() || null,
      category: $('#op-category').value.trim() || null,
      priceCents: price ? Math.round(Number(price) * 100) : null,
      url: $('#op-url').value.trim() || null,
      attributes: attrs,
      variations: ($('#op-vars').value || '').split(',').map((s) => s.trim()).filter(Boolean),
    }), 'Produto próprio cadastrado.');
    if (r && r.id) state.ownProductId = r.id;
    renderView();
  },

  'own-select': (d) => { state.ownProductId = d.id; toast('Produto selecionado.'); renderView(); },

  'search-demo': () => {
    $('#search-out').innerHTML='<p class="muted small">Exemplo ilustrativo, sem gravação no banco.</p>'+table(['Título fictício','Marketplace','Preço fictício'],['<tr><td>Capacete demonstrativo</td><td>Mercado Livre</td><td>R$ 439,00</td></tr>'],'');
    initializeTables($('#search-out'));
  },
  'autocomp-research':async()=>{
    const accountId=state.accountId,title=$('#autocomp-title').value.trim(),brand=$('#autocomp-brand').value.trim(),marketplaces=$$('.autocomp-mp').filter(c=>c.checked).map(c=>c.value);
    const cycles=Number($('#autocomp-cycles').value),intervalMinutes=Number($('#autocomp-interval').value);
    if(!accountId||title.length<2||!marketplaces.length)throw Error('Informe loja, produto e marketplace.');
    const reference=await api('competitor.ownProduct.upsert',{accountId,marketplace:marketplaces[0],title,brand:brand||null,researchOnly:true});
    await api('competitor.autonomous',{action:'enqueue',accountId,ownProductId:reference.id,marketplaces,cycles,intervalMinutes});
    state.ownProductId=reference.id;toast('Pesquisa registrada.');await renderView();
  },
  'autocomp-selected':async()=>{
    const accountId=state.accountId,ownProductId=state.ownProductId,marketplaces=$$('.autocomp-mp').filter(c=>c.checked).map(c=>c.value);
    await api('competitor.autonomous',{action:'enqueue',accountId,ownProductId,marketplaces,cycles:Number($('#autocomp-cycles').value),intervalMinutes:Number($('#autocomp-interval').value)});
    toast('Pesquisa registrada.');await renderView();
  },
  'autocomp-catalog':async()=>{
    const accountId=state.accountId,marketplaces=$$('.autocomp-mp').filter(c=>c.checked).map(c=>c.value);
    const result=await api('competitor.autonomous',{action:'enqueue',accountId,marketplaces,maxProducts:Number($('#autocomp-limit').value),cycles:Number($('#autocomp-cycles').value),intervalMinutes:Number($('#autocomp-interval').value)});
    toast(result.queued+' produtos na fila'+(result.truncated?' · limite atingido':''));await renderView();
  },
  'autocomp-pause':async(d)=>{await api('competitor.autonomous',{action:'pause',accountId:state.accountId,id:d.id});await renderView();},
  'autocomp-resume':async(d)=>{await api('competitor.autonomous',{action:'resume',accountId:state.accountId,id:d.id});await renderView();},
  'autocomp-refresh':renderView,
  'search-plan':async()=>{
    const accountId=state.accountId,ownProductId=state.ownProductId,generation=viewRenderSequence,host=$('#search-plan-out'),marketplaces=$$('.mp-chk').filter(c=>c.checked).map(c=>c.value);
    const r=await api('competitor.searchPlan',{accountId,ownProductId,marketplaces});
    if(generation!==viewRenderSequence||state.accountId!==accountId||state.ownProductId!==ownProductId||host!==$('#search-plan-out'))return;
    host.innerHTML='<p>'+esc(r.note)+'</p>'+table(['Marketplace','Critério','Termo','Abrir busca'],r.links.map(row=>'<tr><td>'+esc(row.marketplace)+'</td><td>'+esc(row.kind)+'</td><td>'+esc(row.term)+'</td><td><a href="'+esc(row.url)+'" target="_blank" rel="noopener noreferrer">Abrir resultados</a></td></tr>'),'Sem termos disponíveis.');
    initializeTables(host);
  },
  search: async () => {
    const accountId = state.accountId, ownProductId = state.ownProductId, generation = viewRenderSequence;
    if (!ownProductId) { toast('Cadastre e selecione um produto próprio primeiro.', 'bad'); return; }
    let candidates = [];
    const raw = $('#search-candidates').value.trim();
    if (raw) {
      try { candidates = JSON.parse(raw); } catch { toast('JSON de candidatos inválido.', 'bad'); return; }
    }
    const mps = $$('.mp-chk').filter((c) => c.checked).map((c) => c.value);
    if (!mps.length) { toast('Escolha pelo menos um marketplace.', 'bad'); return; }
    // O serviço exige `marketplaces` (lista) e valida cada candidato: normaliza
    // o que veio da tela para não perder a linha inteira por um campo faltando.
    const normalized = (Array.isArray(candidates) ? candidates : []).map((c) => ({
      marketplace: c.marketplace || mps[0],
      title: String(c.title || c.name || '').trim(),
      brand: c.brand ?? null,
      model: c.model ?? null,
      category: c.category ?? null,
      priceCents: typeof c.priceCents === 'number' ? c.priceCents : (typeof c.price === 'number' ? Math.round(c.price * 100) : null),
      url: c.url ?? null,
      externalId: c.externalId ?? null,attributes:c.attributes??null,rating:c.rating??null,reviews:c.reviews??null,imageHash:c.imageHash??null,
      seller: c.seller ?? null,
    })).filter((c) => c.title);
    const r = await run(() => api('competitor.search', {
      ownProductId,
      marketplaces: mps,
      candidates: normalized,
      discoveryMethod: 'BUSCA_ASSISTIDA',
      sourceClass: 'F_USER_INPUT',
    }), 'Busca concluída.');
    const sameScope = () => state.view === 'competition' && state.accountId === accountId && state.ownProductId === ownProductId;
    if (r && generation === viewRenderSequence && sameScope()) {
      // Refresh the persisted candidates first; rendering replaces the old output node.
      if (!(await renderView()) || !sameScope()) return;
      const host = $('#search-out');
      if (!host) return;
      host.innerHTML = `<pre class="json">${esc(JSON.stringify(r, null, 2))}</pre>`;
      if (!candidates.length) toast('Sem candidatos capturados: abra a página de busca no navegador e capture pela extensão.', 'bad');
    }
  },

  tab: (d) => {
    state.relationsStatus = d.status;
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.status === d.status));
    loadRelations();
  },

  approve: async (d) => { await run(() => api('competitor.approve', { relationId: d.id }), 'Aprovado e em monitoramento.'); renderView(); },
  reject: async (d) => {
    const reason = prompt('Motivo da rejeição (ajuda o aprendizado):') || '';
    await run(() => api('competitor.reject', { relationId: d.id, reason }), 'Rejeitado e registrado.');
    renderView();
  },
  edit: async (d) => {
    const title = prompt('Título correto do anúncio:');
    if (!title) return;
    const price = prompt('Preço em R$ (vazio mantém):') || '';
    await run(() => api('competitor.edit', {
      relationId: d.id, actorRole: 'super_admin', title,
      ...(price ? { priceCents: Math.round(Number(price) * 100) } : {}),
    }), 'Informações atualizadas.');
    renderView();
  },
  recat: async (d) => {
    const kind = prompt('Classificação: DIRETO, SIMILAR ou INDIRETO', 'SIMILAR');
    if (!kind) return;
    await run(() => api('competitor.edit', { relationId: d.id, actorRole: 'super_admin', relationKind: kind.toUpperCase() }), 'Recategorizado.');
    renderView();
  },
  change: async (d) => {
    const id = prompt('ID do produto próprio correto:');
    if (!id) return;
    await run(() => api('competitor.changeCandidate', { relationId: d.id, actorRole: 'super_admin', candidateId: id }), 'Produto relacionado alterado.');
    renderView();
  },
  reanalyze: async (d) => {
    const r = await run(() => api('competitor.reanalyze', { relationId: d.id }));
    if (r) toast(`Nova análise: ${Math.round(r.similarityPct)}% · ${r.kind}`);
    renderView();
  },
  monitor: async (d) => {
    const next = d.state === 'ATIVO' ? 'PAUSADO' : 'ATIVO';
    await run(() => api('competitor.monitoring.set', { relationId: d.id, actorRole: 'super_admin', state: next }), `Monitoramento ${next.toLowerCase()}.`);
    renderView();
  },
  history: async (d) => {
    const generation=viewRenderSequence,accountId=state.accountId,productId=state.ownProductId,status=state.relationsStatus;
    const out=document.querySelector(`[data-out="${CSS.escape(d.id)}"]`);
    if(!out)return;
    const [h,evidence]=await run(()=>Promise.all([
      api('competitor.monitoring.history',{relationId:d.id,accountId}),
      api('competitor.evidence.compare',{relationId:d.id,accountId}).catch(()=>null),
    ]))||[];
    if(!h||generation!==viewRenderSequence||accountId!==state.accountId||productId!==state.ownProductId||
       status!==state.relationsStatus||!out.isConnected)return;
    const difference=(value,format)=>value==null?'—':format(value);
    const comparison=evidence?table(['Indicador','Valor observado'],[
      ['Diferença de preço (concorrente menos próprio)',difference(evidence.priceDifferenceCents,brl)],
      ['Diferença de frete',difference(evidence.shippingDifferenceCents,brl)],
      ['Prazo mínimo',difference(evidence.deliveryDaysMinDifference,value=>num(value,1)+' dias')],
      ['Prazo máximo',difference(evidence.deliveryDaysMaxDifference,value=>num(value,1)+' dias')],
      ['Anúncio concorrente patrocinado',evidence.sponsored==null?'—':evidence.sponsored?'Sim':'Não'],
      ['Arquivos de imagem idênticos',num(evidence.images.identicalHashes)],
      ['Nota concorrente',num(evidence.competitorRating,2)],['Avaliações concorrente',num(evidence.competitorReviews)],['Posição capturada',num(evidence.position)],['Termos adicionais do concorrente',(evidence.catalogComparison?.rivalOnlyTerms||[]).join(', ')||'—'],['Atributos divergentes/ausentes',(evidence.catalogComparison?.attributeDifferences||[]).map(r=>r.attribute+': '+(r.own??'—')+' × '+r.rival).join(' | ')||'—'],
    ].map(([label,value])=>`<tr><td>${esc(label)}</td><td>${esc(value)}</td></tr>`),'Sem evidências comparáveis.')+
    `<p class="muted small">${evidence.observedAt?'Captura: '+dt(evidence.observedAt)+' · ':''}${esc(evidence.images.explanation)} · ${esc(evidence.catalogComparison?.note||'')}</p>`:'<p class="muted small">Comparativo de evidências indisponível.</p>';
    const pts = h.points || [];
    const max = Math.max(...pts.map((p) => p.price_cents || 0), h.ownPriceCents || 0, 1);
    out.innerHTML = `
      ${comparison}
      ${contentEvidenceView(evidence?.content,d.id)}
      <div class="small">Preço atual: ${brl(h.competitorPriceCents)} · mínimo: ${brl(h.minPriceCents)} · meu preço: ${brl(h.ownPriceCents)}</div>
      <div class="spark">${pts.map((p) => `<div class="bar" style="height:${Math.max(4, ((p.price_cents || 0) / max) * 60)}px" title="${brl(p.price_cents)} · ${dt(p.captured_at)}"></div>`).join('')}</div>
      ${table(['Quando', 'Preço', 'Posição', 'Nota', 'Avaliações'],
        pts.map((p) => `<tr><td>${dt(p.captured_at)}</td><td>${brl(p.price_cents)}</td>
          <td>${p.position ?? '—'}</td><td>${p.rating ?? '—'}</td><td>${p.reviews ?? '—'}</td></tr>`), 'Sem pontos coletados.')}
      <h3>Resultados de busca pública observados</h3>${table(['Data','Marketplace','Ordem nos cartões reconhecidos','Preço','Patrocinado'],(h.publicObservations||[]).map(r=>`<tr><td>${dt(r.observed_at)}</td><td>${esc(r.marketplace)}</td><td>${num(r.observed_order)}</td><td>${brl(r.price_cents)}</td><td>${r.sponsored==null?'—':r.sponsored?'Sim':'Não'}</td></tr>`),'Nenhuma captura pública para este candidato.')}
      ${h.note ? `<div class="muted small">${esc(h.note)}</div>` : ''}`;
  },
  'content-save':async d=>{
    const accountId=state.accountId,ownProductId=state.ownProductId,generation=viewRenderSequence;
    const out=document.querySelector(`[data-out="${CSS.escape(d.id)}"]`);
    if(!out||!accountId||!ownProductId)return;
    const side=out.querySelector('[data-content-side]').value;
    const description=out.querySelector('[data-content-description]').value.trim();
    const promoText=out.querySelector('[data-content-promotions]').value.trim(),promoKnown=out.querySelector('[data-content-promo-known]').checked;
    const promotions=promoKnown||promoText?promoText.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):undefined;
    const files=Array.from(out.querySelector('[data-content-files]').files||[]);
    if(files.length>20)throw Error('Limite de 20 imagens.');
    if(!description&&promotions===undefined&&!files.length)throw Error('Informe ao menos uma evidência.');
    const images=[];for(const file of files)images.push(await localImageFingerprint(file));
    if(generation!==viewRenderSequence||accountId!==state.accountId||ownProductId!==state.ownProductId||!out.isConnected)return;
    await api('competitor.content.record',{accountId,ownProductId,side,...(side==='RIVAL'?{relationId:d.id}:{}),sourceClass:'F_USER_INPUT',...(description?{description}:{}),...(promotions!==undefined?{promotions}:{}),...(images.length?{images}:{})});
    toast('Evidência manual registrada.');
    if(generation===viewRenderSequence&&out.isConnected)await ACTIONS.history(d);
  },
  'rebuild-rules': async () => {
    if (!state.ownProductId) { toast('Selecione um produto próprio.', 'bad'); return; }
    const r = await run(() => api('competitor.stats', { ownProductId: state.ownProductId }));
    if (r) toast(`${(r.learningRules || []).length} regra(s) derivadas de ${r.feedbackEvents} evento(s) de feedback.`);
    renderView();
  },

  'assisted-limits-save': async()=>{
    const keys=['maxCampaignDailyBudgetCents','minVariationPriceCents','maxVariationPriceCents','maxVariationStock','maxVariationPriceChangePct'];
    const limits=Object.fromEntries(keys.map(k=>{const raw=$('#assisted-'+k).value.trim();if(!raw)throw Error('Informe todos os limites explicitamente.');return [k,Number(raw)];}));
    if(!confirm('Confirma estes limites para a loja selecionada?'))return;
    await run(()=>api('operation.limits.set',{accountId:state.accountId,limits,confirmed:true}),'Limites salvos.');await renderView();
  },
  'listing-browser-verify': async d=>{
    const observedExternalId=prompt('ID externo observado na captura posterior (novo anúncio ou variação):');if(!observedExternalId)return;
    const result=await api('listing.browser.verify',{accountId:state.accountId,proposalId:d.id,observedExternalId:observedExternalId.trim()});toast(result.status+' — observação, não causalidade comprovada');await renderView();
  },
  'product-preview': async()=>{
    const accountId=state.accountId,id=$('#product-media').value,host=$('#product-preview-out'),generation=viewRenderSequence;
    if(!id)throw Error('Escolha uma imagem da loja.');
    const item=await api('media.get',{id,accountId});
    if(generation!==viewRenderSequence||host!==$('#product-preview-out')||state.accountId!==accountId)return;
    const image=document.createElement('img');image.alt=item.alt_text||item.filename;image.style.maxWidth='100%';image.style.maxHeight='280px';
    const note=document.createElement('p');note.className='muted small';note.textContent='Decodificando imagem…';
    host.replaceChildren(image,note);
    image.onload=()=>{const w=image.naturalWidth,h=image.naturalHeight;note.textContent=w+' × '+h+' px. '+(Math.min(w,h)<800?'Considere resolução maior para manter detalhes. ':'')+(Math.abs(w/h-1)>0.15?'Considere um enquadramento mais próximo de quadrado, se permitido. ':'')+(!item.alt_text?'Adicione texto alternativo descritivo quando suportado. ':'')+'Confira fundo, legibilidade e fidelidade do produto. Critérios de qualidade são sugestões, não regras oficiais.';};
    image.onerror=()=>{note.textContent='Não foi possível decodificar a imagem; revise o arquivo.';};
    image.src='data:'+item.mime_type+';base64,'+item.content_base64;
  },
  'product-prepare': async()=>{
    await run(()=>api('listing.change.prepare',{accountId:state.accountId,listingId:$('#product-listing').value.trim(),kind:$('#product-kind').value,mediaId:$('#product-media').value||undefined,reason:$('#product-reason').value.trim()}),'Rascunho local salvo.');await renderView();
  },
  'product-review': async d=>{
    const reason=prompt('Motivo da decisão (não executa alteração remota):');if(!reason)return;
    const p=d.kind==='VARIATION'?{accountId:state.accountId,id:d.id,decision:d.decision,reason}:{accountId:state.accountId,id:d.id,decision:d.decision,reason};
    await run(()=>api(d.kind==='VARIATION'?'offer.variation.review':'listing.change.review',p),'Revisão registrada.');await renderView();
  },
  'variation-save': async()=>{
    const id=$('#variation-id').value.trim(),options=JSON.parse($('#variation-options').value);
    const optionalInt=id=>{const v=$('#'+id).value.trim();if(!v)return undefined;const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw Error('Valor inteiro não negativo obrigatório.');return n;};
    const payload={accountId:state.accountId,variationName:$('#variation-name').value.trim(),options,proposedPriceCents:optionalInt('variation-price'),proposedStock:optionalInt('variation-stock')};
    await run(()=>api(id?'offer.variation.update':'offer.variation.prepare',id?{...payload,id}:{...payload,listingId:$('#variation-listing').value.trim()}),'Rascunho salvo.');await renderView();
  },
  'variation-api-create': async()=>{
    const accountId=state.accountId,selector=$('#variation-api-proposal'),proposalId=selector.value,field=$('#variation-api-token');
    const removeId=selector.selectedOptions[0]?.dataset?.remove,editId=selector.selectedOptions[0]?.dataset?.edit,upId=selector.selectedOptions[0]?.dataset?.up;
    const accessToken=field.value.trim();
    if(!proposalId||!accessToken)throw Error('Selecione a proposta e informe o token da loja.');
    if(!confirm(removeId?'Confirma remover definitivamente a variação '+removeId+' do anúncio?':editId?'Confirma editar o estoque da variação '+editId+'?':upId?'Confirma criar nova condição de venda do User Product '+upId+'?':'Confirma criar a variação aprovada no anúncio do Mercado Livre?'))return;
    field.value='';
    const result=await api(removeId?'variation.api.remove':editId?'variation.api.editStock':upId?'variation.api.createUpOffer':'variation.api.create',{accountId,proposalId,accessToken,confirmed:true});
    toast(result.remoteVerified?(removeId?'Remoção confirmada pela API.':editId?'Estoque editado e conferido.':upId?'Oferta User Product criada e conferida.':'Variação criada e conferida.'):'Envio registrado. Confira o resultado antes de nova ação.');
    await renderView();
  },
  'variation-api-verify': async d=>{
    const accountId=state.accountId,field=$('#variation-api-token'),accessToken=field.value.trim();
    if(!accessToken)throw Error('Informe o token OAuth da mesma loja.');
    field.value='';
    const result=await api('variation.api.verify',{accountId,proposalId:d.id,accessToken});
    toast(result.remoteVerified?'Operação conferida pela API.':'Conferência ainda pendente.');
    await renderView();
  },
  'variation-delete': async d=>{if(!confirm('Excluir este rascunho local?'))return;await run(()=>api('offer.variation.delete',{accountId:state.accountId,id:d.id}),'Rascunho excluído.');await renderView();},
  'operation-receipt': async d=>{
    const accountId=state.accountId;
    const performedAt=prompt('Data e hora reais da execução, com fuso horário (ex.: 2026-11-27T15:00:00-03:00):');
    if(!performedAt)return;const date=new Date(performedAt);if(!Number.isFinite(date.getTime()))throw Error('Data inválida.');
    const evidenceReference=prompt('Referência da confirmação ou relatório real, sem credenciais:');if(!evidenceReference)return;
    if(!confirm('Confirma que você executou manualmente a proposta aprovada na loja? O sistema não verificou o marketplace.'))return;
    await run(()=>api('operation.receipt.record',{accountId,proposalKind:d.kind,proposalId:d.id,performedAt:date.toISOString(),evidenceReference,confirmedManualExecution:true}),'Relato humano registrado.');await renderView();
  },
  'operation-receipt-verify': async d=>{
    const accountId=state.accountId;
    const observedExternalId=prompt('ID externo que aparece na captura feita após a operação');
    if(!observedExternalId?.trim())return;
    await run(()=>api('operation.receipt.verify',{accountId,proposalKind:d.kind,proposalId:d.id,observedExternalId:observedExternalId.trim()}),'Conferência registrada.');
    await renderView();
  },
  'operation-measure': async d=>{
    const generation=viewRenderSequence,host=$('#operation-measure-out');
    const result=await api('operation.measure',{accountId:state.accountId,proposalKind:d.kind,proposalId:d.id});
    if(generation!==viewRenderSequence||host!==$('#operation-measure-out')||!host)return;
    const apiMetrics=()=>'<h4>'+esc(result.measurementScope==='DUPLICATE_ORIGINAL_VS_COPY'?'Desempenho observado: original versus cópia':result.measurementScope==='USER_PRODUCT_ORIGINAL_VS_OFFER'?'Desempenho observado: anúncio original versus nova oferta UP':'Desempenho observado do anúncio inteiro')+'</h4><p>'+esc(result.measurementStatus||'')+'</p>'+
      (result.before&&result.after?'<p>'+esc(result.before.window.from)+' a '+esc(result.before.window.to)+' × '+esc(result.after.window.from)+' a '+esc(result.after.window.to)+'</p>':'')+
      table(['Métrica','Antes','Depois','Variação'],Object.entries(result.metrics||{}).map(([k,v])=>'<tr><td>'+esc(k)+'</td><td>'+num(v.before,2)+'</td><td>'+num(v.after,2)+'</td><td>'+pct(v.deltaPct)+'</td></tr>'),'Sem janelas ou métricas compatíveis.')+'<p class="muted small">A comparação não atribui causalidade à operação.</p>';
    if(result.duplicateObservation){
      const copy=result.duplicateObservation;
      host.innerHTML='<h4>Duplicação vinculada por confirmação da interface</h4><p>'+esc(copy.originalExternalId)+' → '+esc(copy.copyExternalId)+' · '+dt(copy.capturedAt)+'</p>'+apiMetrics();
      initializeTables(host);host.scrollIntoView({block:'nearest'});return;
    }
    if(result.editedVariation){
      const edited=result.editedVariation;
      host.innerHTML='<p>Estoque confirmado pela API: '+esc(edited.externalId)+' · '+esc(edited.beforeStock)+' → '+esc(edited.stock)+' · preço mantido '+brl(edited.priceCents)+'</p>'+apiMetrics();
      initializeTables(host);host.scrollIntoView({block:'nearest'});
      return;
    }
    if(result.removedVariation){
      const removed=result.removedVariation;
      host.innerHTML='<h4>Remoção da variação '+esc(removed.externalId)+' confirmada pela API</h4><p>'+dt(removed.confirmedAt)+'</p>'+apiMetrics();
      initializeTables(host);
      host.scrollIntoView({block:'nearest'});
      return;
    }
    if(result.createdOffer){
      const offer=result.createdOffer;
      host.innerHTML='<h4>Nova oferta User Product '+esc(offer.externalId)+' confirmada pela API</h4><p>'+dt(offer.confirmedAt)+' · Preço '+brl(offer.priceCents)+' · Estoque compartilhado '+num(offer.stock)+'</p>'+apiMetrics();
      initializeTables(host);host.scrollIntoView({block:'nearest'});return;
    }
    const created=result.createdVariation;
    if(created){
      host.innerHTML='<h4>Variação '+esc(created.externalId)+' confirmada pela API</h4><p>'+dt(created.confirmedAt)+
        ' · Preço '+brl(created.priceCents)+' · Estoque '+num(created.stock)+'</p>'+apiMetrics();
      initializeTables(host);
      host.scrollIntoView({block:'nearest'});
      return;
    }
    const v=result.variationObservation;
    const variation=v?'<h4>Variação '+esc(v.externalId)+'</h4><p>'+dt(v.before.capturedAt)+' → '+dt(v.after.capturedAt)+'</p>'+
      table(['Estado observado','Antes','Depois'],[
        '<tr><td>Preço</td><td>'+brl(v.before.priceCents)+'</td><td>'+brl(v.after.priceCents)+'</td></tr>',
        '<tr><td>Estoque disponível</td><td>'+num(v.before.stock)+'</td><td>'+num(v.after.stock)+'</td></tr>',
      ],'Sem capturas comparáveis.'):'';
    const c=result.candidateObservation;
    if(c){
      host.innerHTML='<h4>Candidato observado '+esc(c.externalId)+'</h4><p>'+dt(c.capturedAt)+
        ' · Preço '+brl(c.priceCents)+' · Estoque '+num(c.stock)+'</p><p class="muted small">Captura compatível. O vínculo com a operação ainda precisa ser comprovado.</p>';
      host.scrollIntoView({block:'nearest'});
      return;
    }
    host.innerHTML='<p>'+esc(result.status)+'</p>'+variation+(result.before&&result.after?'<p>'+esc(result.measurementScope==='CAMPAIGN'?'Campanha':'Anúncio inteiro')+' · '+esc(result.before.window.from)+' a '+esc(result.before.window.to)+' × '+esc(result.after.window.from)+' a '+esc(result.after.window.to)+'</p>':'')+table(['Métrica','Antes','Depois','Variação'],Object.entries(result.metrics||{}).map(([k,v])=>'<tr><td>'+esc(k)+'</td><td>'+num(v.before,2)+'</td><td>'+num(v.after,2)+'</td><td>'+pct(v.deltaPct)+'</td></tr>'),'Sem janelas ou métricas compatíveis.')+'<p class="muted small">Mudança observada; execução e causalidade não verificadas.</p>';
    initializeTables(host);
    host.scrollIntoView({block:'nearest'});
  },
  'ads-reconcile': async()=>{
    const accountId=state.accountId,snapshotId=$('#ads-reconcile-snapshot').value,sourceReference=$('#ads-source').value.trim();
    const cents=id=>{const v=$('#'+id).value.trim();if(!/^\d+(?:[.,]\d{1,2})?$/.test(v))throw Error('Todos os valores devem ser explícitos, inclusive zero.');const n=Math.round(Number(v.replace(',','.'))*100);if(!Number.isSafeInteger(n)||n<0)throw Error('Valor inválido.');return n;};
    if(!snapshotId||!sourceReference)throw Error('Selecione o snapshot e informe a referência.');
    const netAttributedRevenueCents=cents('ads-net'),costs=Object.fromEntries(REALIZED_FIELDS.filter(([key])=>!['netRevenueCents','adSpendCents'].includes(key)).map(([key])=>[key,cents('ads-cost-'+key)]));
    if(!confirm('Confirma que os valores conciliados pertencem à campanha e à janela do snapshot, sem custos duplicados?'))return;
    const out=await api('ads.reconcile',{accountId,snapshotId,netAttributedRevenueCents,costs,sourceReference,confirmedSameScope:true});toast('Lucro atribuído informado: '+brl(out.profitCents));await renderView();
  },
  'ads-filter': async()=>{opFilters.ads={...operationInterval('ads'),kind:$('#ads-kind').value,externalId:$('#ads-external').value.trim()};await renderView();},
  'profit-filter': async()=>{opFilters.profit=operationInterval('profit');await renderView();},
  'inventory-filter': async()=>{opFilters.inventory.days=Number($('#inventory-days').value);await renderView();},
  'campaign-prepare': async()=>{
    if(!state.accountId)throw Error('Selecione uma loja.');
    const obj=id=>{const v=JSON.parse($('#'+id).value);if(!v||Array.isArray(v)||typeof v!=='object')throw Error('Informe um objeto JSON.');return v;};
    await run(()=>api('campaign.change.prepare',{accountId:state.accountId,marketplace:$('#campaign-market').value,campaignRef:$('#campaign-ref').value.trim(),baseline:obj('campaign-baseline'),changes:obj('campaign-changes'),reason:$('#campaign-reason').value.trim()}),'Proposta local salva. Nenhuma alteração remota.');await renderView();
  },
  'campaign-review': async d=>{const reason=prompt('Motivo da decisão (não executa alteração remota):');if(!reason)return;await run(()=>api('campaign.change.review',{accountId:state.accountId,proposalId:d.id,decision:d.decision,reason}),'Revisão registrada; execução remota bloqueada.');await renderView();},
  'finance-realized-save': async()=>{
    const accountId=state.accountId,generation=viewRenderSequence,host=$('#rp-out');
    const payload=realizedPayload(id=>$('#'+id).value,accountId);
    if(!confirm('Registrar os valores informados nesta loja? Confirme a conciliação e evite períodos duplicados.'))return;
    const result=await api('finance.realized.upsert',payload);
    if(generation!==viewRenderSequence||state.accountId!==accountId||host!==$('#rp-out')||!host)return;
    host.textContent='Lucro registrado: '+brl(result.realizedProfitCents)+' · fonte informada pelo usuário. Consulte o executivo para verificar conflitos.';
  },
  'exec-filter': async()=>{state.execFilters=normalizeLayoutFilters({marketplace:$('#exec-market').value,days:Number($('#exec-days').value),listingId:$('#exec-listing').value.trim(),skuId:$('#exec-sku').value.trim(),comparisonDays:Number($('#exec-compare-days').value)});await renderView();},
  'exec-reset': async () => {
    state.execFilters = normalizeLayoutFilters(null);
    await renderView();
  },
  'kpi-drilldown': async (d) => {
    const metric = d.metric;
    const generation=viewRenderSequence, accountId=state.accountId, host=$('#kpi-drilldown-out');
    if(!host)return;
    const supported = new Set(['gmv','netRevenue','orders','visits','cvr','aov','acos','roas','returnRate']);
    if (!supported.has(metric)) throw new Error('Detalhamento ainda não disponível para este indicador.');
    const request = Symbol(metric);
    host.kpiRequest = request;
    const comparisonDays=state.execFilters.comparisonDays||7;
    const [primaryFrom,primaryTo,comparisonFrom,comparisonTo]=comparisonPreset(String(comparisonDays));
    const result = await run(() => api('kpi.compare.detail', {
      primaryFrom, primaryTo, comparisonFrom, comparisonTo,
      groupBy: 'listing', ...(state.accountId ? { accountId: state.accountId } : {}),...(state.execFilters.marketplace?{marketplace:state.execFilters.marketplace}:{}),...(state.execFilters.listingId?{listingId:state.execFilters.listingId}:{}),...(state.execFilters.skuId?{skuId:state.execFilters.skuId}:{}),
    }));
    if(generation!==viewRenderSequence||accountId!==state.accountId||host!==$('#kpi-drilldown-out')||host.kpiRequest!==request)return;
    const metricLabel = { gmv:'Faturamento bruto', netRevenue:'Receita líquida', orders:'Pedidos', visits:'Visitas', cvr:'Conversão', aov:'Ticket médio', acos:'ACoS', roas:'ROAS', returnRate:'Taxa de devolução' }[metric] || metric;
    const format = (value) => value == null ? '—' : ['gmv','netRevenue','aov'].includes(metric) ? brl(Math.round(value * 100)) : ['cvr','acos','returnRate'].includes(metric) ? pct(value) : metric === 'roas' ? num(value, 2) : num(value);
    const rows = (result.rows || []).filter((row) => row.current?.metrics?.[metric] != null || row.previous?.metrics?.[metric] != null).slice(0, 100);
    host.innerHTML = `<section class="card"><header><h2>Detalhamento: ${esc(metricLabel)}</h2></header><div class="card-body"><p class="muted small">Últimos ${comparisonDays} dias completos UTC (${esc(result.primary.start.slice(0,10))} a ${esc(result.primary.end.slice(0,10))}) versus os ${comparisonDays} dias anteriores (${esc(result.comparison.start.slice(0,10))} a ${esc(result.comparison.end.slice(0,10))}). Valores ausentes permanecem sem preenchimento.</p>${renderComparisonVisual(rows,metric,format)}${renderParticipationTreemap(rows,metric,format)}${table(['Anúncio','Atual','Anterior','Variação observada','Variação com filtros compatíveis'], rows.map((row) => { const delta = row.deltaPct?.[metric]; return `<tr><td>${esc(row.label || row.id)}</td><td>${esc(format(row.current?.metrics?.[metric]))}</td><td>${esc(format(row.previous?.metrics?.[metric]))}</td><td>${delta == null ? '—' : `${num(delta,1)}%`}</td><td>${row.verifiedDeltaPct?.[metric] == null ? 'Não comprovada' : `${num(row.verifiedDeltaPct[metric],1)}%`}</td></tr>`; }), 'Sem snapshots suficientes para detalhar este KPI.')}</div></section>`;
    initializeTables(host);
    host.scrollIntoView({ block: 'nearest' });
  },

  'kpi-listing': async () => {
    const id = $('#kpi-listing-id').value.trim();
    if (!id) { toast('Informe o ID do anúncio.', 'bad'); return; }
    const generation=viewRenderSequence,accountId=state.accountId,target=$('#kpi-listing-out');
    if(!target)return;
    const result = await api('kpi.listing', { listingId: id, accountId: accountId || undefined });
    if(generation!==viewRenderSequence||accountId!==state.accountId||target!==$('#kpi-listing-out')||id!==$('#kpi-listing-id')?.value.trim())return;
    if (!result) { target.textContent = 'Nenhum snapshot disponível para este anúncio.'; return; }
    const { conversion_cro: visits, revenue_profit: revenue, operational_health: stock, acquisition_ads: ads } = result.pillars;
    const money = (value) => brl(value == null ? null : Math.round(value * 100));
    const rows = [
      ['Visitas', num(visits.visits)], ['Pedidos', num(visits.orders)], ['Unidades', num(visits.units)],
      ['Conversão', pct(visits.cvr.value)], ['Faturamento bruto', money(revenue.gmv)],
      ['Receita líquida', money(revenue.netRevenue)], ['Investimento em Ads', money(ads.adSpend)],
      ['ROAS', num(ads.roas.value, 2)], ['Estoque disponível', num(stock.stockAvailable)],
      ['Cobertura de estoque em dias', num(stock.stockCoverageDays.value, 1)],
    ];
    target.innerHTML = `<p class="muted small">${dt(result.periodStart)} a ${dt(result.periodEnd)} · ${num(result.missingInputs.length)} dados de origem ausentes</p>
      ${table(['Indicador','Valor'], rows.map(([label,value]) => `<tr><td>${esc(label)}</td><td>${esc(value)}</td></tr>`))}`;
    initializeTables(target);
  },

  'finance-simulate': async () => {
    const v = (id) => Number($(id).value) || 0;
    const r = await run(() => api('finance.simulate', {
      priceCents: Math.round(v('#fs-price') * 100),
      quantity: 1,
      unitCostCents: Math.round(v('#fs-cost') * 100),
      packagingCents: Math.round(v('#fs-packaging') * 100),
      commissionPct: v('#fs-commission'),
      fixedFeeCents: Math.round(v('#fs-fixed') * 100),
      shippingCents: Math.round(v('#fs-shipping') * 100),
      taxPct: v('#fs-tax'),
      discountPct: v('#fs-discount'),
      adSpendCents: Math.round(v('#fs-ads') * 100),
      returnRatePct: v('#fs-returns'),
      minMarginPct: 20,
    }));
    const rows = Object.entries(r || {}).map(([k, val]) => `<tr><td>${esc(k)}</td><td>${
      typeof val === 'number' && k.toLowerCase().includes('cents') ? brl(val) : esc(typeof val === 'object' ? JSON.stringify(val) : val)}</td></tr>`);
    $('#finance-out').innerHTML = table(['Campo', 'Valor'], rows);
    initializeTables($('#finance-out'));
  },
  'finance-cost': async () => {
    const accountId=state.accountId,sku=$('#fc-sku').value.trim(),raw=$('#fc-cost').value.trim();
    if(!accountId||!sku)throw Error('Selecione uma loja e informe o SKU.');
    if(!/^\d+(?:\.\d{1,2})?$/.test(raw))throw Error('Informe o custo unitário; use 0 somente se confirmado.');
    const costCents=Math.round(Number(raw)*100);
    if(!Number.isSafeInteger(costCents)||costCents<0)throw Error('Custo unitário inválido.');
    await run(() => api('finance.costs.upsert', {accountId,sku,costCents}), 'Custo registrado (versão preservada).');
  },

  'bundle-simulate': async () => {
    let components;
    try { components = JSON.parse($('#bundle-json').value); } catch { throw new Error('JSON dos componentes está inválido'); }
    const result = await run(() => api('finance.bundle.simulate', {
      components,
      bundleDiscountPct: Number($('#bundle-discount').value) || 0,
      adSpendCents: Math.round((Number($('#bundle-ads').value) || 0) * 100),
    }), 'Simulação do kit calculada.');
    const rows = Object.entries(result.total || {}).map(([key,value]) => `<tr><td>${esc(key)}</td><td>${key.toLowerCase().includes('cents') ? brl(value) : esc(value ?? '—')}</td></tr>`);
    $('#bundle-out').innerHTML = table(['Indicador','Valor'],rows) + `<pre class="json">${esc(JSON.stringify(result.components,null,2))}</pre>`;
    initializeTables($('#bundle-out'));
  },

  'seo-config-save':async()=>{const password=$('#seo-config-password'),login=$('#seo-config-login').value.trim(),enableSchedules=$('#seo-config-schedules').checked;if(!login||!password.value)throw Error('Informe login e senha da API.');if(enableSchedules&&!confirm('Permitir agendamentos tarifados previamente autorizados?'))return;const value=password.value;password.value='';await run(()=>api('seo.config.save',{login,password:value,enableSchedules}),'Conexão salva com proteção local.');await renderView();},
  'seo-config-clear':async()=>{if(!confirm('Desconectar e desativar todos os monitoramentos SEO?'))return;await run(()=>api('seo.config.clear',{}),'Conexão removida.');await renderView();},
  'seo-external-research':async()=>{
    const accountId=state.accountId,host=$('#seo-external-out'),generation=viewRenderSequence,button=document.querySelector('[data-act="seo-external-research"]');
    const query=$('#seo-external-query').value.trim(),mode=$('#seo-external-mode').value,limit=Number($('#seo-external-limit').value),device=$('#seo-external-device').value;
    if(!query||!Number.isInteger(limit)||limit<1||limit>100)throw Error('Informe termo/domínio e limite de 1 a 100.');
    if(!confirm('Autoriza uma consulta externa DataForSEO possivelmente tarifada? Não há retentativa automática.'))return;
    if(button)button.disabled=true;
    host.textContent='Consultando DataForSEO…';
    try{
      const locationName=$('#seo-external-location').value.trim()||undefined;
      const result=mode==='googleVolume'?await api('seo.external.volume',{accountId,terms:query.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),confirmed:true}):await api('seo.external.research',{accountId,query,mode,limit,device,locationName,confirmed:true});
      if(generation!==viewRenderSequence||state.accountId!==accountId||host!==$('#seo-external-out'))return;
      const keys=[...new Set((result.rows||[]).flatMap(row=>Object.keys(row)))];
      const labels={keyword:'Palavra-chave',searchVolume:'Volume Google estimado',cpc:'CPC (USD)',paidCompetition:'Concorrência paga',competitionIndex:'Índice Google Ads (0–100)',monthlyHistory:'Histórico mensal',keywordDifficulty:'Dificuldade SEO Google (0–100)',intent:'Intenção Google',latestMonth:'Último mês informado',latestMonthVolume:'Volume no mês',monthlyChangePct:'Variação mensal (%)',position:'Posição absoluta',estimatedTraffic:'Tráfego estimado',organicKeywords:'Palavras-chave orgânicas',domain:'Domínio',url:'URL',title:'Título',type:'Tipo',backlinks:'Backlinks',referringDomains:'Domínios de referência',rank:'Rank DataForSEO (0–100)',brokenBacklinks:'Backlinks quebrados',averagePosition:'Posição média',medianPosition:'Posição mediana',visibility:'Visibilidade DataForSEO',keywordsCount:'Termos',targetUrl:'URL de destino',anchor:'Âncora',spamScore:'Spam score',dofollow:'Dofollow',referringPages:'Páginas de referência',metric:'Indicador',value:'Valor',unit:'Unidade',question:'Pergunta',answer:'Resposta observada',aiSearchVolume:'Volume IA estimado',citedSources:'Fontes citadas',firstSeen:'Primeira observação',lastSeen:'Última observação'};
      host.innerHTML='<p>'+esc(result.status)+' · '+esc(result.scope)+' · '+dt(result.capturedAt)+' · Custo informado pelo provedor (USD): '+esc(result.costUsd??'desconhecido')+'</p>'+
        (result.providerCode!=null?'<p class="muted small">Código do provedor: '+esc(result.providerCode)+'</p>':'')+
        table(keys.map(k=>labels[k]||k),(result.rows||[]).map(row=>'<tr>'+keys.map(k=>'<td>'+esc(row[k]??'—')+'</td>').join('')+'</tr>'),'Nenhum dado externo disponível.')+
        '<p class="muted small">Dados externos não são importados automaticamente como métricas do marketplace. Custo desconhecido não significa gratuito.</p>';
      initializeTables(host);
    }catch(error){if(generation===viewRenderSequence&&host===$('#seo-external-out'))host.textContent=String(error?.message||error);throw error;}
    finally{if(button)button.disabled=false;}
  },
  'seo-run-show':async d=>{
    const accountId=state.accountId,host=$('#seo-history-out'),generation=viewRenderSequence;
    const r=await api('seo.external.get',{accountId,id:d.id});
    if(generation!==viewRenderSequence||accountId!==state.accountId||host!==$('#seo-history-out'))return;
    const keys=[...new Set(r.rows.flatMap(row=>Object.keys(row)))];
    host.innerHTML='<p>'+esc(r.query)+' · '+esc(r.scope)+' · '+esc(r.status)+'</p>'+table(keys,r.rows.map(row=>'<tr>'+keys.map(k=>'<td>'+esc(row[k]??'—')+'</td>').join('')+'</tr>'),'Sem resultados.');
    initializeTables(host);
  },
  'seo-run-groups':async d=>{
    const accountId=state.accountId,host=$('#seo-history-out'),generation=viewRenderSequence;
    const r=await api('seo.external.groups',{accountId,id:d.id});
    if(generation!==viewRenderSequence||accountId!==state.accountId||host!==$('#seo-history-out'))return;
    host.innerHTML='<p>'+esc(r.note)+'</p>'+table(['Grupo','Termo','Volume Google','Dificuldade','Aderência lexical (%)','Sinal exploratório'],r.groups.flatMap(g=>g.members.map(row=>'<tr><td>'+esc(g.label)+'</td><td>'+esc(row.keyword)+'</td><td>'+num(row.searchVolume)+'</td><td>'+num(row.keywordDifficulty)+'</td><td>'+num(row.catalogFit)+'</td><td>'+num(row.opportunitySignal)+'</td></tr>')),'Sem grupos.');
    initializeTables(host);
  },
  'seo-gap':async()=>{
    const accountId=state.accountId,host=$('#seo-history-out'),generation=viewRenderSequence;
    const r=await api('seo.external.gap',{accountId,ownId:$('#seo-gap-own').value,otherId:$('#seo-gap-other').value});
    if(generation!==viewRenderSequence||accountId!==state.accountId||host!==$('#seo-history-out'))return;
    host.innerHTML='<p>'+esc(r.ownDomain)+' ('+num(r.ownSample)+') × '+esc(r.otherDomain)+' ('+num(r.otherSample)+') · '+esc(r.note)+'</p>'+table(['Termo não observado na amostra própria','Volume Google','KD','Posição concorrente'],r.rows.map(row=>'<tr><td>'+esc(row.keyword)+'</td><td>'+num(row.searchVolume)+'</td><td>'+num(row.keywordDifficulty)+'</td><td>'+num(row.position)+'</td></tr>'),'Nenhuma lacuna observada nas amostras.');
    initializeTables(host);
  },
  'seo-opportunities':async()=>{
    const accountId=state.accountId,host=$('#seo-history-out'),generation=viewRenderSequence,id=$('#seo-opportunities-run').value,from=$('#seo-opportunities-from').value,to=$('#seo-opportunities-to').value;
    if(!id||!from||!to||from>to)throw Error('Selecione uma pesquisa e período financeiro.');
    const r=await api('seo.external.opportunities',{accountId,id,periodStart:from+'T00:00:00.000Z',periodEnd:to+'T23:59:59.999Z'});
    if(generation!==viewRenderSequence||accountId!==state.accountId||host!==$('#seo-history-out'))return;
    host.innerHTML='<p>'+esc(r.note)+'</p>'+table(['Termo','Volume Google','KD','Anúncio relacionado','Aderência (%)','Margem (%)','Lucro (R$)','Estoque','Unidades observadas','Ads (R$)','Captura','Sinal'],r.rows.flatMap(row=>row.matches.length?row.matches.map(match=>'<tr><td>'+esc(row.keyword)+'</td><td>'+num(row.searchVolume)+'</td><td>'+num(row.keywordDifficulty)+'</td><td>'+esc(match.title||match.externalId)+'</td><td>'+num(match.lexicalFitPct)+'</td><td>'+num(match.marginPct,2)+'</td><td>'+brl(match.profitCents)+'</td><td>'+num(match.stock)+'</td><td>'+num(match.units)+'</td><td>'+num(match.adSpend,2)+'</td><td>'+dt(match.capturedAt)+'</td><td>'+esc(match.status)+'</td></tr>'):['<tr><td>'+esc(row.keyword)+'</td><td>'+num(row.searchVolume)+'</td><td>'+num(row.keywordDifficulty)+'</td><td colspan="9">Sem correspondência lexical suficiente</td></tr>']),'Sem resultados.');
    initializeTables(host);
  },
  'seo-watch-create':async()=>{
    const accountId=state.accountId,keyword=$('#seo-watch-keyword').value.trim(),domain=$('#seo-watch-domain').value.trim(),device=$('#seo-watch-device').value,locationName=$('#seo-watch-location').value.trim()||undefined;
    const intervalDays=Number($('#seo-watch-interval').value),maxRuns=Number($('#seo-watch-max').value);
    if(!Number.isInteger(maxRuns)||maxRuns<1||maxRuns>30||!Number.isInteger(intervalDays)||intervalDays<1||intervalDays>30)throw Error('Limite e intervalo entre 1 e 30.');
    if(!confirm('Autoriza até '+maxRuns+' consultas tarifadas, uma a cada '+intervalDays+' dias, quando o agente estiver habilitado?'))return;
    await run(()=>api('seo.watch.create',{accountId,keyword,domain,device,locationName,intervalDays,maxRuns,confirmedPaidSchedule:true}),'Monitoramento registrado.');await renderView();
  },
  'seo-watch-disable':async d=>{await run(()=>api('seo.watch.disable',{accountId:state.accountId,id:d.id}),'Monitoramento desativado.');await renderView();},
  'seo-watch-history':async d=>{
    const accountId=state.accountId,host=$('#seo-watch-out'),generation=viewRenderSequence;
    const r=await api('seo.watch.history',{accountId,id:d.id});
    if(generation!==viewRenderSequence||accountId!==state.accountId||host!==$('#seo-watch-out'))return;
    host.innerHTML=table(['Data','Posição Google','URL','Evidência','Consulta','Custo USD'],r.map(row=>'<tr><td>'+dt(row.at)+'</td><td>'+num(row.position)+'</td><td>'+esc(row.url??'—')+'</td><td>'+esc(row.status)+'</td><td>'+esc(row.requestStatus)+'</td><td>'+esc(row.costUsd??'—')+'</td></tr>'),'Nenhuma execução registrada.');initializeTables(host);
  },
  'kw-add': async () => {
    await run(() => api('keyword.upsert', {
      term: $('#kw-term').value.trim(),
      intent: $('#kw-intent').value,
      marketplace: $('#kw-mp').value.trim() || 'mercado_livre',
    }), 'Termo adicionado.');
    renderView();
  },
  'kw-suggest': async () => {
    if (!state.accountId) throw new Error('selecione uma conta ativa');
    const result = await run(() => api('keyword.suggest', { accountId: state.accountId, limit: 100 }));
    $('#kw-intelligence-out').innerHTML = table(['Termo sugerido','Frequência local','Títulos','Origem','Confiança'], result.map((r) => `<tr><td>${esc(r.term)}</td><td>${num(r.localFrequency)}</td><td>${num(r.sourceTitles)}</td><td>${esc(r.source)}</td><td>${pct(r.confidence * 100)}</td></tr>`), 'Não há novos termos sugeridos a partir dos títulos cadastrados.') + `<p class="muted small">${esc(result[0]?.note || 'Frequência local não representa volume de busca.')}</p>`;
    initializeTables($('#kw-intelligence-out'));
  },
  'kw-cluster': async () => {
    const result = await run(() => api('keyword.cluster', { marketplace: $('#kw-mp').value.trim() || 'mercado_livre' }), 'Agrupamentos locais atualizados.');
    $('#kw-intelligence-out').innerHTML = `<pre class="json">${esc(JSON.stringify(result,null,2))}</pre>`;
  },
  'kw-visibility': async () => {
    if (!state.accountId) throw new Error('selecione uma conta ativa');
    const accountId=state.accountId,generation=viewRenderSequence,host=$('#kw-intelligence-out');
    const result = await run(() => api('keyword.visibility', { accountId, days: 30 }));
    if(!result||generation!==viewRenderSequence||state.accountId!==accountId||host!==$('#kw-intelligence-out'))return;
    host.innerHTML = table(['Termo','Amostras','Top 3','Top 10','Top 20','Share observado'], result.terms.map((r) => `<tr><td>${esc(r.term)}</td><td>${num(r.sampleSize)}</td><td>${pct(r.top3PresencePct)}</td><td>${pct(r.top10PresencePct)}</td><td>${pct(r.top20PresencePct)}</td><td>${pct(r.ownVisibilitySharePct)}</td></tr>`), 'Nenhuma SERP com resultados utilizáveis no período.') + `<p class="muted small">${esc(result.note)}</p>` + (result.excludedSnapshots?`<p class="muted small">${num(result.excludedSnapshots)} captura(s) sem posições válidas ou com posições repetidas no Top 20.</p>`:'');
    initializeTables($('#kw-intelligence-out'));
  },
  'kw-cannibal': async () => {
    if (!state.accountId) throw new Error('selecione uma conta ativa');
    const result = await run(() => api('keyword.cannibalization', { accountId: state.accountId, days: 90 }));
    $('#kw-intelligence-out').innerHTML = `<pre class="json">${esc(JSON.stringify(result,null,2))}</pre>`;
  },
  'rk-add': async () => {
    // Do not turn a missing observation into an explicit zero.
    const raw=$('#rk-pos').value.trim();
    if(raw==='')throw Error('Informe a posição observada antes de registrar.');
    await run(() => api('rank.record', {
      listingId: $('#rk-listing').value.trim(),
      keywordId: null,
      position: Number(raw),
      isSponsored: false,
    }), 'Posição registrada.');
  },
  'rk-hist': async () => {
    const r = await run(() => api('rank.history', { listingId: $('#rk-listing').value.trim(), limit: 100 }));
    $('#rk-out').innerHTML = `<pre class="json">${esc(JSON.stringify(r, null, 2))}</pre>`;
  },

  'mk-snapshot': async () => {
    const accountId=state.accountId,host=$('#mk-result');
    if(!accountId)throw Error('Selecione uma loja.');
    const n=id=>$(id).value.trim()===''?null:Number($(id).value);
    const cents=id=>{const v=n(id);return v===null?null:Math.round(v*100);};
    const result=await api('market.categorySnapshot.record',{accountId,marketplace:$('#mk-mp').value,category:$('#mk-cat').value.trim(),minPriceCents:cents('#mk-min'),medianPriceCents:cents('#mk-med'),maxPriceCents:cents('#mk-max'),observedListings:n('#mk-count'),evidenceRef:$('#mk-evidence').value.trim(),confirmed:true});
    if(!result.ok||!result.id)throw Error('Registro não confirmado; consulte a auditoria antes de repetir.');
    if(host?.isConnected&&state.accountId===accountId)host.textContent='Registrado localmente: '+result.id+' — fonte manual não verificada.';
    toast('Snapshot de categoria registrado.');
  },
  'op-add': async () => {
    const accountId=state.accountId,host=$('#op-result');
    if(!accountId)throw Error('Selecione uma loja.');
    const n=id=>$(id).value.trim()===''?null:Number($(id).value);
    const result=await api('market.opportunity.record',{accountId,marketplace:$('#mk-mp').value,term:$('#op-term').value.trim(),demand:n('#op-demand'),competition:n('#op-comp'),marginPct:n('#op-margin'),evidenceRef:$('#op-evidence').value.trim(),confirmed:true});
    if(!result.ok||!result.id)throw Error('Registro não confirmado; consulte a auditoria antes de repetir.');
    if(host?.isConnected&&state.accountId===accountId)host.textContent='Registrado localmente: '+result.id+' — score não verificado.';
    toast('Oportunidade registrada.');
  },

  'price-calc': async () => {
    const v = (id) => Number($(id).value) || 0;
    const cost = Math.round(v('#pr-cost') * 100);
    const comm = v('#pr-comm') / 100;
    const fixed = Math.round(v('#pr-fixed') * 100);
    const tax = v('#pr-tax') / 100;
    const ship = Math.round(v('#pr-ship') * 100);
    const minMargin = v('#pr-min') / 100;
    const denom = 1 - comm - tax - minMargin;
    const floor = denom > 0 ? Math.ceil((cost + fixed + ship) / denom) : null;
    const comp = Math.round(v('#pr-comp') * 100);
    const cur = Math.round(v('#pr-cur') * 100);
    $('#price-out').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi"><div class="l">Piso (margem mínima)</div><div class="v">${floor ? brl(floor) : 'impossível'}</div></div>
        <div class="kpi"><div class="l">Preço atual</div><div class="v">${brl(cur)}</div></div>
        <div class="kpi"><div class="l">Concorrente</div><div class="v">${brl(comp)}</div></div>
        <div class="kpi"><div class="l">Diferença vs. concorrente</div><div class="v">${comp && cur ? pct(((cur - comp) / comp) * 100) : '—'}</div></div>
      </div>
      ${floor && cur && cur < floor ? '<div class="note warn">O preço atual está abaixo do piso de margem mínima.</div>' : ''}
      <p class="muted small">Cálculo local, sem alterar preço. Toda mudança exige limites, guard e aprovação.</p>`;
  },

  'voc-add': async () => {
    await run(() => api('voc.ingest', {
      accountId: state.accountId || 'local:default',
      listingId: null,
      kind: ($('#voc-type').value || 'REVIEW').toUpperCase(),
      rating: Number($('#voc-rating').value) || null,
      text: $('#voc-text').value.trim(),
    }), 'Item registrado com dados pessoais removidos.');
    renderView();
  },

  'metric-tree': async () => {
    const r = await run(() => api('growth.metricTree', {}));
    $('#tree-out').innerHTML = `<pre class="json">${esc(JSON.stringify(r, null, 2))}</pre>`;
  },
  'gi-add': async () => {
    const title = $('#gi-title').value.trim(); const hypothesis = $('#gi-hyp').value.trim();
    if (!title || !hypothesis) throw new Error('Informe título e hipótese verificável.');
    await run(() => api('growth.initiative.upsert', { accountId: state.accountId || null, title, hypothesis, pillar: 'GROWTH', reach: Number($('#gi-reach').value)||0, impact: Number($('#gi-impact').value)||1, confidence: Number($('#gi-conf').value)||0.5, effort: Number($('#gi-effort').value)||1, iceImpact: Number($('#gi-impact').value)||5, iceConfidence: Math.round((Number($('#gi-conf').value)||0.5)*10), iceEase: Math.max(1, 10-(Number($('#gi-effort').value)||1)), urgency: 0 }), 'Iniciativa registrada e priorizada.'); renderView();
  },
  'ex-add': async () => {
    const baseline = Number($('#ex-baseline').value) || 0;
    await run(() => api('experiment.create', {
      accountId: state.accountId || 'local:default',
      title: $('#ex-hyp').value.trim() || 'Experimento sem título',
      design: $('#ex-design').value,
      variable: $('#ex-var').value,
      primaryMetric: $('#ex-metric').value || 'CVR',
      guardrailMetrics: ['MARGEM', 'DEVOLUCAO'],
      // taxa base em fração (2% = 0.02); o serviço recusa 0.
      baselineRate: baseline > 0 ? baseline / 100 : 0.02,
      mde: 0.05,
      plannedDays: Number($('#ex-days').value) || 14,
    }), 'Experimento criado.');
    renderView();
  },
  'ex-result': async (d) => {
    const r = await run(() => api('experiment.result', { experimentId: d.id }));
    alert(JSON.stringify(r, null, 2));
  },

  'agent-run':async()=>{
    const context=agentContext(),host=$('#agent-out'),generation=viewRenderSequence;
    const r=await run(()=>api('analysis.run',{...context,mode:'PADRAO',agents:[$('#ag-key').value]}),'Análise local executada.');
    if(generation!==viewRenderSequence||context.accountId!==state.accountId||host!==$('#agent-out'))return;
    host.innerHTML='<pre class="json">'+esc(JSON.stringify(r,null,2))+'</pre>';
  },
  'agent-all':async()=>{
    const context=agentContext(),host=$('#agent-out'),generation=viewRenderSequence;
    const r=await run(()=>api('analysis.run',{...context,mode:'360'}),'14 agentes executados sobre evidências locais.');
    if(generation!==viewRenderSequence||context.accountId!==state.accountId||host!==$('#agent-out'))return;
    host.innerHTML='<pre class="json">'+esc(JSON.stringify(r,null,2))+'</pre>';
  },
  debate: async ({compare}={}) => {
    const q = $('#debate-q').value.trim();
    if (!q) { toast('Escreva a pergunta.', 'bad'); return; }
    const accountId=state.accountId,generation=viewRenderSequence,host=$('#debate-out');
    if(!accountId)throw Error('Selecione uma loja.');
    const credentialIds=compare==='1'?[...document.querySelectorAll('[data-ai-compare]:checked')].map(e=>e.value):undefined;
    if(credentialIds&&(credentialIds.length<2||credentialIds.length>3))throw Error('Selecione 2 ou 3 credenciais.');
    if(!confirm('Autoriza enviar a pergunta e evidências agregadas desta loja '+(credentialIds?'a '+credentialIds.length+' credenciais selecionadas':'à IA')+', sujeito ao custo da API?'))return;
    const r=await run(()=>api('agent.workspace.ask',{accountId,topic:q,...(credentialIds?{credentialIds}:{}),confirmedExternal:true}));
    if(generation!==viewRenderSequence||state.accountId!==accountId||host!==$('#debate-out'))return;
    host.innerHTML='<pre class="json">'+esc(JSON.stringify(r,null,2))+'</pre>'+(r.ok&&r.id?'<div class="form-row"><label>Corrigir resposta<select id="ai-evidence-correction"><option value="MISSING_EVIDENCE">Faltaram evidências</option><option value="WRONG_METRIC">Métrica incorreta</option><option value="EXCESS_HYPOTHESES">Excesso de hipóteses</option></select></label><label>Nota local (opcional)<input id="ai-feedback-note" maxlength="500"></label><label>Snapshot ID (opcional)<input id="ai-feedback-snapshot"></label><label>Métrica<input id="ai-feedback-metric"></label><label>Valor comprovado<input id="ai-feedback-value" type="number" step="any"></label><button class="btn" data-act="ai-evidence-feedback" data-id="'+esc(r.id)+'">Registrar correção</button></div>':'');
  },

  'task-refresh': async () => { if (await renderView()) toast('Progresso atualizado.'); },
  'task-add': async () => {
    const listingId = $('#tk-listing').value.trim();
    if (!listingId) { toast('Informe o anúncio (MLB...).', 'bad'); return; }
    // Contrato real do serviço: nome, tipo, modo, perfil de digitação e itens.
    const item = {
      listingId,
      marketplace: $('#tk-mp').value.trim() || 'mercado_livre',
      accountId: state.accountId || 'local:default',
      copies: 1,
    };
    const title = $('#tk-title').value.trim();
    const desc = $('#tk-desc').value.trim();
    if ($('#tk-type').value === 'edit_title' && !title) { toast('Informe o novo título.', 'bad'); return; }
    if ($('#tk-type').value === 'edit_description' && !desc) { toast('Informe o acréscimo de descrição.', 'bad'); return; }
    if ($('#tk-type').value === 'edit_title') item.title = title;
    if ($('#tk-type').value === 'edit_description') item.descriptionAdditions = desc;
    await run(() => api('task.create', {
      name: $('#tk-name').value.trim() || `${$('#tk-type').value} · ${listingId}`,
      kind: $('#tk-type').value,
      accountId: item.accountId,
      mode: $('#tk-mode').value,
      scheduleAt: $('#tk-when').value ? new Date($('#tk-when').value).toISOString() : null,
      recurrence: $('#tk-rec').value || null,
      typing: {
        mode: 'set_value',
        charDelayMs: Number($('#tk-delay').value) || 0,
        settleDelayMs: 400,
        verifyAfterTyping: true,
      },
      items: [item],
    }), 'Tarefa criada.');
    renderView();
  },
  'task-create-filtered': async () => {
    if (!state.accountId) throw new Error('Selecione uma conta antes de criar tarefas por desempenho.');
    const numberOrUndefined = (id, scale = 1) => { const raw = $(`#${id}`).value.trim(); if (!raw) return undefined; const value = Number(raw); if (!Number.isFinite(value) || value < 0) throw new Error(`Valor inválido: ${id}`); return value * scale; };
    const kind = $('#tkf-type').value;
    const payload = {
      name: $('#tkf-name').value.trim() || `Tarefa por desempenho · ${kind}`,
      accountId: state.accountId,
      kind,
      charDelayMs: Number($('#tkf-delay').value) || 0,
      filters: {
        ...(numberOrUndefined('tkf-min-gmv', 1) !== undefined ? { minGmv: numberOrUndefined('tkf-min-gmv', 1) } : {}),
        ...(numberOrUndefined('tkf-max-gmv', 1) !== undefined ? { maxGmv: numberOrUndefined('tkf-max-gmv', 1) } : {}),
        ...(numberOrUndefined('tkf-min-orders') !== undefined ? { minOrders: numberOrUndefined('tkf-min-orders') } : {}),
        ...(numberOrUndefined('tkf-min-visits') !== undefined ? { minVisits: numberOrUndefined('tkf-min-visits') } : {}),
        ...(numberOrUndefined('tkf-max-cvr') !== undefined ? { maxCvrPct: numberOrUndefined('tkf-max-cvr') } : {}),
        ...(numberOrUndefined('tkf-max-stock') !== undefined ? { maxStockAvailable: numberOrUndefined('tkf-max-stock') } : {}),
      },
      ...(kind === 'edit_title' ? { draftTitle: $('#tkf-title').value.trim() } : { descriptionAdditions: $('#tkf-desc').value.trim() }),
    };
    const result = await run(() => api('task.createByFilter', payload));
    const out = $('#tkf-result'); if (out) out.textContent = result?.created ? `${result.matched} anúncios enfileirados de ${result.totalMatched ?? result.matched} encontrados${result.truncated ? ' (limite de 100 por tarefa)' : ''} · tarefa ${result.taskId}` : (result?.note || 'Nenhum anúncio corresponde aos filtros.');
    if (result?.created) { toast('Rascunho por desempenho criado. Nada foi publicado.'); renderView(); }
  },
  'task-run': async (d) => { await run(() => api('task.runNow', { taskId: d.id }), 'Tarefa enfileirada. Abra a tela de edição do anúncio na conta correspondente; somente rascunhos serão preenchidos, sem salvar/publicar.'); renderView(); },
  'task-approve-publish': async (d) => {
    const count = Number(d.count);
    if (!Number.isInteger(count) || count < 1 || count > 10) throw new Error('aprovação limitada a 1–10 anúncios');
    const confirmation = window.prompt(`A publicação altera anúncios reais. Revise a tarefa e os ${count} anúncios antes de continuar.\n\nPara autorizar, digite exatamente: PUBLICAR ${count}`);
    if (confirmation === null) return;
    const reason = window.prompt('Motivo da autorização (obrigatório):');
    if (reason === null) return;
    const result = await run(() => api('task.approvePublish', { taskId: d.id, confirmation, reason }), 'Aprovação registrada por 15 minutos. Agora abra e deixe ativa a tela de edição de cada anúncio correspondente; o marketplace ainda pedirá confirmação individual.');
    if (result?.ok) toast('Aprovação de uso único registrada. Abra a aba ativa do anúncio para continuar.');
    renderView();
  },
  'task-rollback': async (d) => {
    const result = await run(() => api('task.rollbackPrepare', { approvalId: d.id }), 'Rascunho de reversão criado; revise e execute separadamente.');
    if (result?.taskId) toast(`Rascunho de reversão ${result.taskId} criado. Nada foi alterado remotamente.`);
    renderView();
  },
  'compare-detail': async () => {
    const generation=viewRenderSequence,originalHost=$('#compare-detail-out'),requestId=++compareRequestSequence;
    const value = (id) => $(`#${id}`).value;
    const payload = {
      accountId: value('cmp-account') || undefined,
      marketplace: value('cmp-marketplace') || undefined,
      listingId: value('cmp-listing-id').trim() || undefined,
      skuId: value('cmp-sku-id').trim() || undefined,
      groupBy: value('cmp-group'),
      primaryFrom: value('cmp-primary-from'), primaryTo: value('cmp-primary-to'),
      comparisonFrom: value('cmp-previous-from'), comparisonTo: value('cmp-previous-to'),
    };
    const result = await run(() => api('kpi.compare.detail', payload), 'Comparação calculada a partir dos snapshots disponíveis.');
    if(requestId!==compareRequestSequence||generation!==viewRenderSequence||originalHost!==$('#compare-detail-out')||!result)return;
    const rows = result?.rows || [];
    const delta = (n) => n == null ? '—' : `${n >= 0 ? '+' : ''}${num(n,1)}%`;
    const output = table(['Item','Marketplace','GMV atual','GMV anterior','Variação observada','Compatibilidade dos filtros','Pedidos atuais','Pedidos anteriores','ROAS atual','ROAS anterior'], rows.map((row) => `<tr><td>${esc(row.label)}</td><td>${esc(row.marketplace)}</td><td>${row.current.metrics.gmv == null ? '—' : brl(row.current.metrics.gmv * 100)}</td><td>${row.previous.metrics.gmv == null ? '—' : brl(row.previous.metrics.gmv * 100)}</td><td>${delta(row.deltaPct.gmv)}</td><td>${row.comparisonQuality?.comparable ? delta(row.verifiedDeltaPct.gmv)+' · cobertura não comprovada' : 'Não comprovada'}</td><td>${num(row.current.metrics.orders)}</td><td>${num(row.previous.metrics.orders)}</td><td>${num(row.current.metrics.roas,2)}</td><td>${num(row.previous.metrics.roas,2)}</td></tr>`), 'Nenhum snapshot encontrado nos períodos escolhidos.');
    const host=$('#compare-detail-out');
    if(!host||!result)return;
    const signals=rows.flatMap(row=>(row.diagnostics||[]).map(d=>({label:row.label,...d})));
    const diagnostics=card('Diagnósticos de desempenho', '<p class="muted small">'+esc(result.diagnosticPolicy||'')+'</p>'+table(['Item','Indicador','Atual','Anterior','Sinal observado'],signals.map(d=>'<tr><td>'+esc(d.label)+'</td><td>'+esc(d.metric)+'</td><td>'+num(d.current,2)+'</td><td>'+num(d.previous,2)+'</td><td>'+esc(d.note)+'</td></tr>'),'Nenhum sinal com evidência suficiente. Isso não comprova ausência de problemas.'));
    const campaigns=card('Campanhas para revisar',table(['Campanha','Marketplace','Investimento','Receita atribuída','Evidência'],(result.campaigns||[]).map(d=>'<tr><td>'+esc(d.label||d.campaignId)+'</td><td>'+esc(d.marketplace)+'</td><td>'+brl(d.spend*100)+'</td><td>'+brl(d.attributedRevenue*100)+'</td><td>'+esc(d.note)+' · '+dt(d.capturedAt)+'</td></tr>'),'Nenhuma campanha com sinal e período comprováveis. Não equivale a lucro confirmado.'));
    host.innerHTML = `<p class="muted small">${esc(result.method || '')}</p>${output}${diagnostics}${campaigns}`;
    initializeTables(host);
  },

  'task-recover-draft': async (d) => {
    if (!confirm('Feche todas as abas anteriores de edição deste anúncio antes de recuperar. Nenhuma publicação será repetida. Confirma que as abas foram fechadas?')) return;
    await run(() => api('task.recoverDraft', { itemId: d.id, accountId: d.accountId, closedOldTabs: true }), 'Rascunho recuperado. Reabra a aba do anúncio e retome se necessário.');
    renderView();
  },
  'task-pause': async (d) => { await run(() => api('task.pause', { taskId: d.id }), 'Pausada.'); renderView(); },
  'task-resume': async (d) => { await run(() => api('task.resume', { taskId: d.id }), 'Retomada.'); renderView(); },
  'task-skip': async (d) => { await run(() => api('task.skipItem', { taskId: d.id }), 'Próximo item pendente pulado.'); renderView(); },
  'task-cancel': async (d) => { await run(() => api('task.cancel', { taskId: d.id }), 'Cancelada.'); renderView(); },

  'media-add': async () => {
    const file = $('#media-file').files?.[0]; if (!file) throw new Error('Escolha uma imagem.');
    if (file.size > 2_500_000) throw new Error('Imagem acima do limite de 2,5 MB.');
    const base64 = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Falha ao ler imagem.')); reader.readAsDataURL(file); });
    await run(() => api('media.add', { accountId: state.accountId || null, filename: file.name, mimeType: file.type, base64, altText: $('#media-alt').value.trim() }), 'Imagem salva na biblioteca local.'); renderView();
  },
  'media-preview': async (d) => {
    const item = await run(() => api('media.get', { id: d.id, accountId: d.accountId || null }));
    const out = document.querySelector(`#media-${CSS.escape(d.id)}`); if (out) out.innerHTML = `<img alt="${esc(item.alt_text || item.filename)}" style="max-width:100%;max-height:240px;border-radius:10px" src="data:${esc(item.mime_type)};base64,${item.content_base64}">`;
  },
  'media-delete': async (d) => { if (!confirm('Excluir esta imagem da biblioteca?')) return; await run(() => api('media.delete', { id: d.id, accountId: d.accountId || null }), 'Imagem excluída.'); renderView(); },
  'connector-toggle': async (d) => { await run(() => api('connector.setEnabled', { connectorId: d.id, enabled: d.enabled !== '1' }), 'Conector atualizado.'); renderView(); },
  'connector-configure': async () => {
    const id=$('#co-provider').value,target=$('#co-target').value.trim(),accountId=state.accountId;
    if(!accountId||!target)throw Error('Selecione a loja e informe a propriedade ou ID autorizado.');
    const provider=id==='google_analytics4'?'GOOGLE_ANALYTICS4':id==='google_search_console'?'GOOGLE_SEARCH_CONSOLE':'MARKETPLACE_SERVICE';
    const publicConfig={accountId,...(id==='google_analytics4'?{propertyId:target}:id==='google_search_console'?{siteUrl:target}:id==='shopee_official_api'?{shopId:target,partnerId:$('#co-partner').value.trim()}:{sellerId:target})};
    const fields={accessToken:'#co-token',refreshToken:'#co-refresh',clientId:'#co-client',clientSecret:'#co-secret',partnerKey:'#co-key'},secrets={};
    for(const [key,selector] of Object.entries(fields)){const value=$(selector).value.trim();if(value)secrets[key]=value;}
    if(!confirm('Vincular esta propriedade à loja selecionada e substituir a configuração anterior deste provedor?'))return;
    await api('connector.configure',{connectorId:id,provider,publicConfig,secrets});
    Object.values(fields).forEach(selector=>{const input=$(selector);if(input)input.value='';});
    toast('Configuração salva. Teste a conexão.');await renderView();
  },
  'connector-sync':async ({id})=>{
    const accountId=state.accountId,generation=viewRenderSequence;
    if(!accountId||!confirm('Consultar a API externa autorizada? Sujeito a limites e condições do provedor.'))return;
    const google=['google_analytics4','google_search_console'].includes(id);
    const from=google?($('#co-from')?.value||undefined):undefined,to=google?($('#co-to')?.value||undefined):undefined;
    const result=await api('connector.sync',{connectorId:id,accountId,from,to,confirmedExternal:true});
    toast(result.ok?'Leitura registrada: '+result.rowCount+' linhas'+(result.partial?' (parcial)':''):result.message,result.ok?'ok':'bad');
    if(generation===viewRenderSequence&&accountId===state.accountId)await renderView();
  },
  'trends-import':async ()=>{
    const file=$('#trends-file').files?.[0],accountId=state.accountId,generation=viewRenderSequence;
    if(!file||!accountId||file.size>2*1024*1024)throw Error('Selecione loja e CSV de até 2 MB.');
    if(!confirm('Confirma que o arquivo foi exportado do Google Trends e corresponde ao recorte escolhido?'))return;
    const csvText=await file.text();
    const result=await api('connector.trends.import',{accountId,csvText,confirmedSource:true});
    toast(result.duplicate?'Exportação já registrada.':'Exportação registrada: '+result.rowCount+' observações.');
    if(generation===viewRenderSequence&&accountId===state.accountId)await renderView();
  },
  'connector-next':async ({id,runId})=>{
    const accountId=state.accountId,generation=viewRenderSequence;
    if(!accountId||!confirm('Consultar a próxima página do mesmo provedor?'))return;
    const result=await api('connector.sync',{connectorId:id,accountId,continueRunId:runId,confirmedExternal:true});
    toast(result.ok?'Página registrada: '+result.rowCount+' linhas':result.message,result.ok?'ok':'bad');
    if(generation===viewRenderSequence&&accountId===state.accountId)await renderView();
  },
  'external-import':async ()=>{
    const file=$('#ex-file').files?.[0],accountId=state.accountId,generation=viewRenderSequence;
    if(!file||!accountId||file.size>2*1024*1024)throw Error('Selecione loja e arquivo CSV/XLSX de até 2 MB.');
    const fileType=file.name.toLowerCase().split('.').at(-1);
    if(!['csv','xlsx'].includes(fileType))throw Error('Formato inválido.');
    const providerLabel=$('#ex-provider').value.trim(),datasetLabel=$('#ex-dataset').value.trim(),connectorId=$('#ex-kind').value,referenceDate=$('#ex-date').value||undefined;
    if(!providerLabel||!datasetLabel||!confirm('Confirma que a exportação foi obtida com autorização e corresponde à loja selecionada?'))return;
    const content=fileType==='csv'?{csvText:await file.text()}:{base64:await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Falha ao ler arquivo'));reader.readAsDataURL(file);})};
    const result=await api('connector.external.import',{accountId,connectorId,providerLabel,datasetLabel,fileName:file.name,fileType,referenceDate,confirmedSource:true,...content});
    toast(result.duplicate?'Exportação já registrada.':'Exportação registrada: '+result.rowCount+' linhas.');
    if(generation===viewRenderSequence&&accountId===state.accountId)await renderView();
  },
  'connector-sync-get':async ({id,offset})=>{
    const accountId=state.accountId,generation=viewRenderSequence,host=$('#co-out');
    const result=await api('connector.sync.get',{accountId,runId:id,offset:Number(offset||0),limit:100});
    if(generation!==viewRenderSequence||accountId!==state.accountId||host!==$('#co-out'))return;
    const pre=document.createElement('pre');pre.className='json';pre.textContent=JSON.stringify(result,null,2);host.replaceChildren(pre);for(const [label,value] of [['Anterior',result.offset>0?Math.max(0,result.offset-100):null],['Próximas 100',result.nextOffset]]){if(value==null)continue;const btn=document.createElement('button');btn.className='btn tiny';btn.dataset.act='connector-sync-get';btn.dataset.id=id;btn.dataset.offset=String(value);btn.textContent=label;host.append(btn);}
  },
  'connector-test': async ({ id }) => {
    const result = await api('connector.test', { connectorId: id });
    toast(result.message, result.ok ? 'ok' : 'bad');
    await renderView();
  },
  'connector-disconnect': async (d) => {
    if (!confirm(`Desconectar ${d.label || d.id}? Os tokens e credenciais guardados para este conector serão removidos.`)) return;
    await run(() => api('connector.disconnect', { connectorId: d.id }), 'Conector desconectado e credenciais locais removidas.');
    renderView();
  },
  import: async () => {
    const accountId=state.accountId,generation=viewRenderSequence;
    const file = $('#im-file').files?.[0];
    const pasted = $('#im-csv').value;
    if (!state.accountId) throw new Error('Selecione a conta que receberá os dados antes de importar.');
    if (!file && !pasted.trim()) throw new Error('Escolha um arquivo ou cole o conteúdo CSV.');
    if (file && file.size > 2 * 1024 * 1024) throw new Error('Arquivo acima do limite de 2 MB.');
    let fileName = file?.name || `${$('#im-kind').value.toLowerCase()}-${Date.now()}.csv`;
    const fileType = fileName.toLowerCase().split('.').at(-1);
    if (!['csv','xlsx','pdf'].includes(fileType)) throw new Error('Selecione CSV, XLSX ou PDF digital.');
    const payload = { fileName, fileType, accountId: state.accountId || undefined, ...(fileType==='pdf'&&$('#im-ocr').checked?{ocr:true}:{}) };
    if (fileType !== 'csv' && file) {
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || '')); reader.onerror = () => reject(new Error('Falha ao ler o arquivo.')); reader.readAsDataURL(file); });
      payload.base64 = dataUrl.split(',')[1] || '';
    } else {
      payload.csvText = file ? await file.text() : pasted;
    }
    const r = await run(() => api('connector.import', payload), 'Arquivo interpretado e salvo para validação.');
    if(generation!==viewRenderSequence||accountId!==state.accountId)return;
    if(r) renderImportPreview(r,fileType,accountId);
  },
  'import-resume':async ({id,offset})=>{
    const accountId=state.accountId,generation=viewRenderSequence;
    const job=await api('connector.import.get',{accountId,jobId:id,offset:Number(offset||0),limit:20});
    if(generation!==viewRenderSequence||accountId!==state.accountId)return;
    renderImportPreview({jobId:job.id,rowCount:job.rows_total,status:job.status,previewRows:job.rows.map(row=>row.data),warnings:job.report_json?.warnings??[],note:'Prévia do arquivo armazenado. A promoção valida todas as linhas.'},job.file_type,accountId);
    const host=$('#import-out');
    for(const [label,value] of [['Anterior',job.offset>0?Math.max(0,job.offset-20):null],['Próximas 20',job.nextOffset]]){if(value==null)continue;const btn=document.createElement('button');btn.className='btn tiny';btn.dataset.act='import-resume';btn.dataset.id=id;btn.dataset.offset=String(value);btn.textContent=label;host.append(btn);}
  },
  'import-commit': async () => {
    if (!activeImportJobId) throw new Error('Não há importação pendente para mapear.');
    if (!state.accountId||state.accountId!==activeImportAccountId) throw new Error('Selecione a mesma conta usada para preparar o arquivo.');
    const generation=viewRenderSequence,accountId=state.accountId;
    const externalId = $('#im-map-external').value;
    if (!externalId) throw new Error('Selecione a coluna que contém o ID externo do anúncio.');
    const metrics = {};
    $$('.im-map-metric').forEach((control) => { if (control.value) metrics[control.dataset.metric] = control.value; });
    if (!Object.keys(metrics).length) throw new Error('Mapeie pelo menos um indicador.');
    const capturedAt = $('#im-map-date').value || undefined;
    const result = await run(() => api('connector.import.commit', { jobId: activeImportJobId, accountId: state.accountId, mapping: { externalId, capturedAt, metrics } }), 'Dados validados e adicionados ao histórico de KPIs.');
    if(generation!==viewRenderSequence||accountId!==state.accountId)return;
    $('#import-out').innerHTML = `<p>${num(result?.snapshotsCreated || 0)} snapshots importados · origem ${esc(result?.sourceClass || 'F_USER_INPUT')} · status ${esc(result?.status || '—')}</p><p class="muted small">${esc(result?.note || 'Proveniência registrada.')}</p>`;
    activeImportJobId = '';
  },

  'ai-provider-add':async()=>{
    const key=$('#ai-key').value.trim(),input=$('#ai-input-price').value,output=$('#ai-output-price').value;
    if(!key||input===''||output===''){toast('Informe a chave e as estimativas de preço.', 'bad');return;}
    const provider=$('#ai-provider').value,text=$('#ai-text').checked,vision=$('#ai-vision').checked;
    if(!confirm('Autorizar envio aos serviços selecionados dentro dos limites configurados? A gratuidade não é garantida.'))return;
    if(text&&!confirm('Autorizar envio de texto comercial ao provedor externo?'))return;
    await api('ai.providers.add',{provider,label:$('#ai-label').value,apiKey:key,model:$('#ai-model').value,quotaGroup:$('#ai-group').value,priority:Number($('#ai-priority').value),inputPrice:Number(input),outputPrice:Number(output),dailyTokens:Number($('#ai-daily-tokens').value),dailyRequests:Number($('#ai-daily-requests').value),dailyUsd:Number($('#ai-daily-usd').value),text,vision,...(provider==='cloudflare'?{cloudAccount:$('#ai-cloud').value.trim()}:{})});
    $('#ai-key').value='';toast('API cadastrada e cifrada.');await renderView();
  },
  'ai-provider-edit-save':async({id})=>{
    const form=document.getElementById('ai-edit-'+id);if(!form)return;
    const patch={};for(const el of form.querySelectorAll('[data-ai-field]')){
      const k=el.dataset.aiField;if(k==='apiKey'&&!el.value.trim())continue;
      if(el.type==='number'&&el.value===''){toast('Preencha os limites e preços.', 'bad');return;}
      patch[k]=el.type==='checkbox'?el.checked:el.type==='number'?Number(el.value):el.value.trim();
    }
    if(!confirm('Confirmar alterações da credencial e permissões de envio externo?'))return;
    await api('ai.providers.update',{id,patch,confirmed:true});form.querySelector('[data-ai-field="apiKey"]').value='';toast('Credencial atualizada.');await renderView();
  },
  'ai-monitor-save':async()=>{if(!confirm('Autorizar política de consulta recorrente de catálogos?'))return;await api('ai.providers.monitor.set',{enabled:$('#ai-monitor-enabled').checked,intervalMinutes:Number($('#ai-monitor-interval').value),confirmed:true});toast('Monitoramento salvo.');await renderView();},
  'ai-benchmark-schedule':async()=>{const id=$('#ai-benchmark-id').value;if(!id||!confirm('Autoriza inferências sintéticas recorrentes sujeitas a cotas e cobrança?'))return;await api('ai.providers.benchmark.schedule',{id,task:$('#ai-benchmark-task').value,intervalMinutes:Number($('#ai-benchmark-interval').value),...(id==='legacy'?{legacyModel:$('#ai-benchmark-model').value}:{}),confirmed:true});toast('Benchmark agendado.');await renderView();},
  'ai-benchmark-remove':async({id})=>{if(!confirm('Remover agendamento?'))return;await api('ai.providers.benchmark.remove',{id,confirmed:true});await renderView();},
  'ai-adaptive-save':async()=>{await api('ai.providers.adaptive.set',{policy:{costOptimization:$('#ai-cost-opt').checked,recovery:$('#ai-recovery').checked,qualityFloor:Number($('#ai-quality-floor').value),degradationPoints:Number($('#ai-degradation-points').value),minimumSamples:Number($('#ai-ops-samples').value)},confirmed:true});toast('Política salva.');await renderView();},
  'ai-score-save':async()=>{await api('ai.providers.scoring.set',{policy:{enabled:$('#ai-score-enabled').checked,quality:Number($('#ai-score-quality').value),cost:Number($('#ai-score-cost').value),speed:Number($('#ai-score-speed').value)},confirmed:true});toast('Pesos salvos.');await renderView();},
  'ai-benchmark-run':async()=>{const id=$('#ai-benchmark-id').value;if(!id||!confirm('Executar inferência sintética? Pode consumir cota e gerar custo.'))return;const host=$('#ai-benchmark-out');const r=await api('ai.providers.benchmark',{id,task:$('#ai-benchmark-task').value,repeats:Number($('#ai-benchmark-repeats').value),...(id==='legacy'?{legacyModel:$('#ai-benchmark-model').value}:{}),confirmed:true});if(host=== $('#ai-benchmark-out'))host.textContent=JSON.stringify(r,null,2);},
  'ai-evidence-feedback':async({id})=>{const accountId=state.accountId,correction=$('#ai-evidence-correction')?.value;if(!accountId||!id||!correction||!confirm('Registrar correção para melhorar futuras perguntas nesta loja?'))return;const note=$('#ai-feedback-note').value,snapshotId=$('#ai-feedback-snapshot').value.trim(),metric=$('#ai-feedback-metric').value.trim(),raw=$('#ai-feedback-value').value;const hasNumber=!!(snapshotId||metric||raw);if(hasNumber&&(!snapshotId||!metric||!raw))throw Error('Preencha snapshot, métrica e valor juntos.');await api('agent.workspace.feedback',{sessionId:id,accountId,correction,detail:{note,...(hasNumber?{snapshotId,metric,expectedValue:Number(raw)}:{})},confirmed:true});toast('Correção registrada.');},
  'ai-catalog-refresh':async({id})=>{if(!confirm('Consultar catálogo do provedor com a credencial configurada?'))return;const r=await api('ai.providers.catalog.refresh',{id,confirmed:true});toast('Catálogo: '+r.status+' · '+r.models.length+' modelos');await renderView();},
  'ai-catalog-use':async({id})=>{const model=document.getElementById('ai-free-'+id)?.value;if(!model||!confirm('Alterar para este modelo de preço zero informado? A cota e a compatibilidade real dependem do provedor.'))return;await api('ai.providers.catalog.useFree',{id,model,confirmed:true});toast('Modelo selecionado; valide com teste de conexão.');await renderView();},
  'ai-routing-save':async()=>{await api('ai.providers.routing.set',{adaptive:$('#ai-adaptive').checked,minimumSamples:Number($('#ai-min-samples').value),confirmed:true});toast('Política de roteamento salva.');await renderView();},
  'ai-provider-remove':async({id})=>{if(!confirm('Remover esta credencial?'))return;await api('ai.providers.remove',{id,confirmed:true});await renderView();},
  'ai-provider-toggle':async({id,enabled})=>{await api('ai.providers.toggle',{id,enabled:enabled==='1',confirmed:true});await renderView();},
  'ai-provider-test':async({id,vision})=>{if(!confirm('Enviar consulta de teste ao provedor? Pode consumir cota.'))return;const r=await api('ai.providers.test',{id,vision:vision==='1'});toast(r.ok?'Resposta recebida: '+r.model:r.error||'Falha no teste',r.ok?'ok':'bad');await renderView();},
  'gemini-key': async () => {
    const key = $('#gk').value.trim();
    if (!key) { toast('Informe a chave.', 'bad'); return; }
    await run(() => api('gemini.setKey', { apiKey: key }), 'Chave salva cifrada.');
    $('#gk').value = '';
  },
  'gemini-clear':async()=>{if(!confirm('Remover a chave Gemini armazenada localmente?'))return;await api('gemini.clearKey',{confirmed:true});toast('Chave removida; dados locais preservados.');await renderView();},
  'limits-restore':async({id})=>{const accountId=state.accountId;if(!confirm('Restaurar limites anteriores desta loja?'))return;await api('operation.limits.restore',{accountId,revisionId:id,confirmed:true});toast('Limites restaurados.');await renderView();},
  'audit-rollback':async({id})=>{const accountId=state.accountId;if(!confirm('Criar rascunho para reverter a mudança? Nenhuma alteração remota será feita agora.'))return;const r=await api('audit.rollback',{accountId,changeSetId:id,confirmed:true});toast('Rascunho '+r.taskId+' criado. Revise em Tarefas.');await renderView();},
  'gemini-test': async () => {
    const r = await run(() => api('gemini.testKey', {}));
    toast(r && r.ok ? 'Chave válida.' : `Falha: ${JSON.stringify(r)}`, r && r.ok ? 'ok' : 'bad');
  },
  'backup-create': async () => { await run(() => api('backup.create', {}), 'Backup criado.'); renderView(); },
  'backup-restore': async (d) => {
    if (!d.id || !confirm('Restaurar este backup? O banco atual será salvo em um arquivo .pre-restore.bak antes da troca. Operações recentes posteriores à data do backup serão substituídas. As sessões serão revogadas e autorizações antigas de publicação precisarão de revisão.')) return;
    await run(() => api('backup.restore', { backupId: d.id, confirmed: true }), 'Backup restaurado e integridade verificada. Reinicie o serviço local e reabra o painel para renovar a sessão.');
    state.token = ''; sessionStorage.removeItem('mi.token');
  },
  'au-propose': async () => {
    const module=$('#au-mod').value.trim(),symptoms=$('#au-sym').value.trim(),currentCode=$('#au-code').value;
    if(!module||symptoms.length<5||!currentCode.trim())throw Error('Informe módulo, sintoma e código.');
    if(!confirm('Enviar o código e o sintoma ao Gemini? Confirme que não há credenciais ou dados pessoais.'))return;
    const result=await api('autoupgrade.propose',{module,symptoms,currentCode,confirmedExternal:true});
    if(!result?.ok)throw Error(result?.message||'Proposta não gerada.');
    toast(result.message);renderView();
  },
  'au-propose-local':async()=>{
    const module=$('#au-mod').value.trim(),symptoms=$('#au-sym').value.trim(),localDiff=$('#au-local-diff').value;
    if(!module||symptoms.length<5||!localDiff.trim())throw Error('Informe módulo, sintoma e diff local.');
    if(!confirm('Registrar somente uma proposta local não testada, sem alterar arquivos?'))return;
    const result=await api('autoupgrade.propose',{module,symptoms,localDiff,confirmedLocal:true});
    if(!result?.ok)throw Error(result?.message||'Proposta local não registrada.');
    toast(result.message);renderView();
  },
  'au-inspect': async d=>{
    const generation=viewRenderSequence,host=$('#au-out');
    const result=await api('autoupgrade.inspect',{proposalId:d.id});
    if(generation!==viewRenderSequence||host!==$('#au-out'))return;
    host.replaceChildren();
    const info=document.createElement('p');info.textContent=result.note+' · '+result.checksum+' · '+result.risk+' · sintaxe: '+(result.syntaxValid?'válida':'inválida');
    const patch=document.createElement('textarea');patch.readOnly=true;patch.rows=12;patch.value=result.diff;
    const download=document.createElement('button');download.className='btn';download.textContent='Exportar diff para revisão';download.addEventListener('click',()=>{const url=URL.createObjectURL(new Blob([result.diff],{type:'text/plain'}));const a=document.createElement('a');a.href=url;a.download='upgrade-'+result.id+'.diff';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
    host.append(info,patch,download);
  },
  'forecast-run': async () => {
    const accountId = state.accountId;
    const host = $('#forecast-out');
    if (!accountId || !host) throw new Error('Selecione uma conta antes de gerar a previsão.');
    const r = await api('forecast.run', { accountId, metric: $('#fcst-metric').value, horizonDays: Number($('#fcst-horizon').value) });
    if (!host.isConnected || accountId !== state.accountId) return;
    if (!r?.ok) {
      host.innerHTML = `<p class="muted">${esc(r?.error || 'Previsão indisponível.')}</p>`;
      return;
    }
    const pts = (r.points || []).map((p) => `<tr><td>${p.week}</td><td>${num(p.value, 2)}</td><td>${num(p.low, 2)} – ${num(p.high, 2)}</td></tr>`);
    host.innerHTML = `<p>Modelo linear semanal · ${r.observations.length} observações · Variação estimada por semana: ${num(r.trendPerWeek, 2)} · Erro percentual médio: ${r.mape == null ? 'indisponível' : pct(r.mape)}</p>${renderForecastVisual(r.points)}${table(['Semana futura', 'Estimativa', 'Faixa heurística'], pts)}<p class="muted small">${esc(r.interval)}</p>`;
    initializeTables(host);
  },
  'schedule-create': async () => {
    const kind = $('#sc-kind').value;
    const cadence = $('#sc-cadence').value;
    const payload = { accountId: state.accountId || null, cadence, ...(cadence === 'custom' ? { intervalMinutes: Number($('#sc-interval').value) } : {}) };
    if (cadence === 'custom' && (!Number.isInteger(payload.intervalMinutes) || payload.intervalMinutes < 15 || payload.intervalMinutes > 43200)) {
      throw new Error('Intervalo personalizado deve ser um número inteiro entre 15 e 43200 minutos.');
    }
    if (kind === 'analysis') {
      await run(() => api('analysis.schedule.create', { ...payload, mode: $('#sc-mode').value, days: Number($('#sc-days').value) || 30 }), 'Análise agendada.');
    } else {
      await run(() => api('report.schedule.create', { ...payload, reportType: $('#sc-report-type').value, format: 'json' }), 'Relatório agendado.');
    }
    renderView();
  },
  'schedule-toggle': async (d) => {
    const method = d.kind === 'analysis' ? 'analysis.schedule.setEnabled' : 'report.schedule.setEnabled';
    await run(() => api(method, { id: d.id, enabled: d.enabled !== '1' }), d.enabled === '1' ? 'Agendamento pausado.' : 'Agendamento ativado.');
    renderView();
  },
  'schedule-runs': async (d) => {
    const isAnalysis = d.kind === 'analysis';
    const runs = await api(isAnalysis ? 'analysis.schedule.runs' : 'report.schedule.runs', { scheduleId: d.id, limit: 50 });
    const target = $(isAnalysis ? '#analysis-schedule-runs' : '#report-schedule-runs');
    if (!target) return;
    if (isAnalysis) {
      target.innerHTML = card('Histórico de análises', table(['Início','Duração','Estado','Erro/resultado'], (runs || []).map((r) => `<tr><td>${dt(r.started_at)}</td><td>${num(r.duration_ms)} ms</td><td>${badge(r.status,r.status==='COMPLETED'?'ok':r.status==='FAILED'?'bad':'warn')}</td><td>${esc(r.error || (r.result_json ? 'Resultado registrado' : '—'))}</td></tr>`), 'Nenhuma execução registrada.'));
    } else {
      target.innerHTML = card('Histórico de relatórios', table(['Gerado em','Linhas','Estado','Erro','Arquivo'], (runs || []).map((r) => `<tr><td>${dt(r.generated_at)}</td><td>${num(r.row_count)}</td><td>${badge(r.status,r.status==='COMPLETED'?'ok':'bad')}</td><td>${esc(r.error || '—')}</td><td>${r.status === 'COMPLETED' ? `<button class="btn tiny" data-act="schedule-run-download" data-id="${esc(r.id)}">Baixar JSON</button>` : '—'}</td></tr>`), 'Nenhum relatório gerado.'));
    }
    initializeTables(target);
  },
  'schedule-run-download': async (d) => {
    const result = await api('report.schedule.run.get', { runId: d.id });
    const pages=[JSON.parse(result.reportJson)];
    for(let page=1;page<result.pageCount;page++){const part=await api('report.schedule.run.get',{runId:d.id,page});pages.push(JSON.parse(part.reportJson));}
    const output=result.pageCount===1?{...pages[0],storedPartial:result.partial}:{runId:d.id,partial:result.partial,pageCount:pages.length,rowCount:pages.reduce((n,p)=>n+(p.rowCount||0),0),pages};
    const blob = new Blob([JSON.stringify(output,null,2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `relatorio-agendado-${d.id}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  report: async (d={}) => {
    const generation=viewRenderSequence,selectedAccount=state.accountId,host=$('#report-out');
    const type=$('#rp-type').value,fmt=$('#rp-fmt').value;
    const accountId=type==='AUDITORIA'||$('#rp-scope').value==='all'?undefined:selectedAccount||undefined;
    if(type!=='AUDITORIA'&&$('#rp-scope').value==='account'&&!accountId)throw Error('Selecione uma loja.');
    const input={type,format:fmt,accountId,marketplace:type==='AUDITORIA'?undefined:$('#rp-market').value||undefined,days:$('#rp-days').value?Number($('#rp-days').value):undefined,listingId:$('#rp-listing').value.trim()||undefined,skuId:$('#rp-sku').value.trim()||undefined,publicSearchRunId:$('#rp-public-run')?.value.trim()||undefined,limit:Number($('#rp-limit').value),offset:Number(d.offset||0)};
    const previous=reportPaging;
    const baseInput={...input,offset:0};
    if(input.offset&&(!previous||previous.generation!==generation||JSON.stringify(previous.baseInput)!==JSON.stringify(baseInput)))throw Error('Filtros alterados; gere o relatório novamente desde a primeira parte.');
    if(input.offset&&previous.auditThroughId!==null)input.auditThroughId=previous.auditThroughId;
    const r=await api('report.export',input);
    const offsets=input.offset&&previous?[...previous.offsets.filter(x=>x<input.offset),input.offset]:[0];
    reportPaging={generation,baseInput,auditThroughId:r.auditThroughId,offsets};
    if(generation!==viewRenderSequence||selectedAccount!==state.accountId||host!==$('#report-out'))return;
    const rows=r.rows||[],name='relatorio-'+type.toLowerCase()+'-'+Date.now()+'-parte-'+r.offset+'.'+fmt;
    let blob;
    if(fmt==='pdf'){const bytes=Uint8Array.from(atob(r.pdfBase64),ch=>ch.charCodeAt(0));blob=new Blob([bytes],{type:'application/pdf'});}
    else if(fmt==='xlsx'){blob=createXlsxReport(r);}
    else if(fmt==='csv'){
      const escCsv=(v)=>{let t=v==null?'':typeof v==='object'?JSON.stringify(v):String(v);if(/^[\s]*[=+\-@\t\r]/.test(t)&&typeof v!=='number')t="'"+t;return /[",\n\r;]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;};
      const metadata={_tipo:r.type,_escopo:r.scope,_gerado:r.generatedAt,_filtros:r.filters,_parte:r.offset,_proxima:r.nextOffset,_nota:r.note};
      const records=[{...metadata,_registro:'RESUMO',_resumo:r.summary},...rows.map(row=>({...metadata,_registro:'DADO',...row}))];
      const cols=[...new Set(records.flatMap(Object.keys))];
      blob=new Blob(['\uFEFF'+[cols.map(escCsv).join(';'),...records.map(row=>cols.map(c=>escCsv(row[c])).join(';'))].join('\n')],{type:'text/csv;charset=utf-8'});
    }else{blob=new Blob([JSON.stringify(r,null,2)],{type:'application/json'});}
    if(host.dataset.objectUrl)URL.revokeObjectURL(host.dataset.objectUrl);
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);host.dataset.objectUrl=link.href;link.download=name;link.textContent='Baixar '+name;link.className='link';
    const note=document.createElement('p');note.className='muted small';note.textContent=rows.length+' registros nesta parte. '+(r.partial?'Relatório paginado; confira todas as partes. ':'')+r.note;
    host.replaceChildren(link,note);
    for(const [label,offset] of [['Parte anterior',offsets.length>1?offsets.at(-2):null],['Próxima parte',r.nextOffset]]){if(offset===null)continue;const button=document.createElement('button');button.className='btn tiny';button.dataset.act='report';button.dataset.offset=String(offset);button.textContent=label;host.append(button);}
    if(r.summary!==null){const pre=document.createElement('pre');pre.className='json';pre.textContent=JSON.stringify(r.summary,null,2);host.append(pre);}
    toast('Relatório gerado.');
  },
  'prestart-refresh': async () => {
    if (await renderView()) toast('Ambiente verificado.', 'ok');
  },
  'adapter-diag': async () => {
    const r = await run(() => api('adapter.diagnostics', { marketplace: $('#diag-market').value, observed: {} }));
    $('#adapter-out').innerHTML = `<pre class="json">${esc(JSON.stringify(r, null, 2))}</pre>`;
  },
};

document.addEventListener('input', (e) => {
  const search = e.target.closest('[data-table-search]');
  if (!search) return;
  const wrapper = search.closest('[data-table-id]');
  if (wrapper) { wrapper.dataset.page = '0'; updateTableView(wrapper); }
});

document.addEventListener('click', (e) => {
  const action = e.target.closest('[data-table-action], [data-table-sort]');
  if (!action) return;
  const wrapper = action.closest('[data-table-id]');
  if (!wrapper) return;
  if (action.dataset.tableAction) {
    const page = Number(wrapper.dataset.page || 0);
    wrapper.dataset.page = String(action.dataset.tableAction === 'next' ? page + 1 : Math.max(0, page - 1));
  } else {
    const column = Number(action.dataset.tableSort);
    const current = Number(wrapper.dataset.sortColumn || -1);
    const direction = current === column && wrapper.dataset.sortDirection === 'asc' ? 'desc' : 'asc';
    wrapper.dataset.sortColumn = String(column);
    wrapper.dataset.sortDirection = direction;
    wrapper.dataset.page = '0';
  }
  updateTableView(wrapper);
});

document.addEventListener('change', (e) => {
  if(e.target?.id==='cmp-preset'&&e.target.value!=='custom'){
    const dates=comparisonPreset(e.target.value);
    if(!dates){e.target.value='custom';toast('Ainda não há dia completo neste mês. Selecione datas manualmente.','bad');return;}
    ['cmp-primary-from','cmp-primary-to','cmp-previous-from','cmp-previous-to'].forEach((id,i)=>{const input=$('#'+id);if(input)input.value=dates[i];});
  }
  if(['cmp-primary-from','cmp-primary-to','cmp-previous-from','cmp-previous-to'].includes(e.target?.id)&&$('#cmp-preset'))$('#cmp-preset').value='custom';
  if (['history-metric','history-chart-mode','history-zoom'].includes(e.target?.id)) {
    if(e.target.id==='history-metric')state.historyMetric=e.target.value;
    else if(e.target.id==='history-zoom')state.historyZoom=e.target.value;
    else state.historyChartMode=e.target.value;
    const host = $('#history-chart');
    if (host) host.innerHTML = renderHistoryChart(state.historyPoints, state.historyMetric || 'gmvCents',state.historyChartMode || 'line',state.historyZoom||'all');
  }
});

document.addEventListener('change', async (e) => {
  if (e.target?.id === 'browser-sync-cadence') $('#browser-sync-interval-wrap')?.toggleAttribute('hidden', e.target.value !== 'custom');
  if (e.target?.id === 'sc-kind') {
    const report = e.target.value === 'report';
    $('#sc-mode-wrap')?.toggleAttribute('hidden', report);
    $('#sc-days-wrap')?.toggleAttribute('hidden', report);
    $('#sc-report-wrap')?.toggleAttribute('hidden', !report);
  }
  if (e.target?.id === 'sc-cadence') $('#sc-interval-wrap')?.toggleAttribute('hidden', e.target.value !== 'custom');
  const el = e.target.closest('[data-act=\"initiative-status\"]');
  if (!el) return;
  try { await api('growth.initiative.setStatus', { id: el.dataset.id, status: el.value }); toast('Status da iniciativa atualizado.'); }
  catch (err) { toast(err.message, 'bad'); }
});

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn || el.dataset.busy === 'true') return;
  const protectedAction = ['ai-benchmark-schedule','ai-benchmark-remove','ai-adaptive-save','ai-score-save','ai-benchmark-run','debate','ai-monitor-save','ai-evidence-feedback','alert-ack','forecast-run','kpi-drilldown','browser-sync-request', 'browser-sync-advanced', 'browser-sync-schedule', 'browser-sync-retry','finance-realized-save','compare-detail','content-save','connector-configure','connector-test','connector-sync','connector-next','connector-toggle','connector-disconnect','trends-import','external-import','import','import-commit','report','limits-restore','audit-rollback','gemini-clear','ai-provider-add','ai-provider-remove','ai-provider-toggle','ai-provider-test','ai-provider-edit-save','ai-routing-save','ai-catalog-refresh','ai-catalog-use','assisted-limits-save','schedule-run-download'].includes(el.dataset.act);
  if (protectedAction) { el.dataset.busy = 'true'; el.disabled = true; }
  try {
    await fn(el.dataset);
  } catch (err) {
    if (err.message !== 'UNAUTHORIZED') toast(err.message, 'bad');
  } finally {
    if (protectedAction && el.isConnected) { delete el.dataset.busy; el.disabled = false; }
  }
});

function selectAccount(id) {
  if (id === state.accountId) return;
  state.accountId = id;
  state.ownProductId = '';
  state.execFilters = {...state.execFilters,marketplace:'',listingId:'',skuId:''};
  activeImportJobId = '';
  activeImportAccountId = '';
  reportPaging = null;
}

async function bootAccountSelector() {
  const accounts = await api('account.list', {});
  const active = (accounts || []).filter(a => a.is_active !== 0);
  state.activeAccounts = active;
  if (!state.accountId || !active.some(a => a.id === state.accountId)) { selectAccount(active[0]?.id || ''); }
  const sel = $('#account');
  const names = { mercado_livre: 'Mercado Livre', shopee: 'Shopee', amazon: 'Amazon' };
  sel.innerHTML = active.length ? active.map(a => `<option value="${esc(a.id)}" ${a.id === state.accountId ? 'selected' : ''}>${esc(a.display_name || a.id)} · ${esc(names[a.marketplace] || a.marketplace)}</option>`).join('') : '<option value="">Nenhuma conta ativa</option>';
  sel.disabled = !active.length;
}

// ------------------------------------------------------------------ boot
async function boot() {
  renderNav();
  const search = $('#nav-search');
  const focus = $('#lord-focus');
  function setFocusMode(enabled) {
    document.body.classList.toggle('lord-focus-mode',enabled);
    focus?.setAttribute('aria-pressed',String(enabled));
    if(focus)focus.textContent=enabled?'Sair do modo foco':'Modo foco';
  }
  focus?.addEventListener('click',()=>setFocusMode(!document.body.classList.contains('lord-focus-mode')));
  search.addEventListener('input', filterNav);
  search.addEventListener('keydown', event => {
    if (event.isComposing || !search.value.trim()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      search.value = '';
      filterNav();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      $('#nav-result-items .nav-item')?.click();
    }
  });
  const menu = $('.nav-toggle');
  menu.addEventListener('click', () => menu.setAttribute('aria-expanded', menu.getAttribute('aria-expanded') === 'false' ? 'true' : 'false'));
  function openModuleSearch(){
    setFocusMode(false);
    if (window.matchMedia('(max-width: 920px)').matches) menu.setAttribute('aria-expanded', 'true');
    search.focus();
    search.select();
  }
  $('#cockpit-search')?.addEventListener('click',openModuleSearch);
  document.addEventListener('keydown', event => {
    if (!event.isComposing && !event.altKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openModuleSearch();
      return;
    }
    if (event.key === 'Escape' && document.body.classList.contains('lord-focus-mode')) { setFocusMode(false); focus?.focus(); return; }
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
      menu.setAttribute('aria-expanded', 'false');
      menu.focus();
    }
  });
  window.matchMedia('(max-width: 600px)').addEventListener('change', () => {
    const metric = $('#history-metric');
    if (metric && !metric.disabled) $('#history-chart').innerHTML = renderHistoryChart(state.historyPoints, metric.value,state.historyChartMode || 'line',state.historyZoom||'all');
  });

  // A escolha de mostrar o Pré-Start é do servidor (rota `/`), não do navegador:
  // quem chegou em /app veio porque já escolheu ir ao painel.

  try {
    const response = await fetch('/api/health');
    const health = await response.json();
    if (!response.ok || !health.ok) throw new Error('Serviço indisponível');
    $('#health').textContent = 'Serviço local conectado';
    $('#app-version').textContent = health.version ? `Versão ${health.version} · Local First` : 'Local First';
    $('#dot').className = 'dot ok';
  } catch {
    $('#health').textContent = 'Serviço local indisponível';
    $('#dot').className = 'dot bad';
    $('#view').innerHTML = '<div class="empty bad-text" role="alert">Falha na conexão com o serviço local. Inicie o serviço e recarregue o painel.</div>';
    return;
  }

  try {
    const s = await api('settings.get', {});
    if (s && s.activeAccountId) state.accountId = s.activeAccountId;
  } catch { /* primeiro uso */ }

  try {
    const saved = await api('ui.preferences.get');
    dashboardPrefs = normalizeDashboardPrefs(saved);
    dashboardPrefsAvailable = true;
    applyDashboardTheme();
  } catch { /* no persistence without a verified session */ }
  try { const session=await api('auth.session',{token:state.token,includePermissions:true}); state.allowedMethods=session?.ok&&Array.isArray(session.allowedMethods)?session.allowedMethods:null; } catch { state.allowedMethods=null; }
  await bootAccountSelector();
  $('#account').addEventListener('change', () => { selectAccount($('#account').value); renderView(); });

  await renderView();
  setInterval(() => { if (state.view === 'exec' && !document.hidden) void refreshExecutivePulse($('#view')); },60000);
  setInterval(async () => {
    const detail = $('#browser-sync-detail');
    if (state.view !== 'browserSync' || detail?.dataset.active !== 'true' || loadingSyncProgress) return;
    loadingSyncProgress = true;
    try { await showBrowserSyncBatch(); }
    catch (err) {
      if (detail.isConnected) {
        let warning = detail.querySelector('[data-sync-error]');
        if (!warning) { warning = document.createElement('p'); warning.dataset.syncError = ''; warning.className = 'bad-text'; detail.prepend(warning); }
        warning.textContent = `Falha ao atualizar progresso: ${err.message}. Tentaremos novamente.`;
      }
    }
    finally { loadingSyncProgress = false; }
  }, 4000);
}

boot().catch((err) => {
  $('#view').innerHTML = `<div class="empty bad-text">Falha ao inicializar o painel: ${esc(err.message)}</div>`;
});

// Local-only Lord Profit simulator; state never enters a marketplace IPC.
globalThis.LordProfit?.bind(document, () => state.accountId);
