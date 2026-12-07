import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const worker = readFileSync(new URL('../packages/extension/service-worker.js', import.meta.url), 'utf8');
const continuationRule=worker.slice(worker.indexOf('function canContinueAfterCapture('),worker.indexOf('function captureDiagnostic('));
const visionPreview = worker.slice(worker.indexOf('async function readCaptureWithVision('), worker.indexOf('async function captureTabCore('));
const dashboard = readFileSync(new URL('../packages/local-agent/panel/src/app.js', import.meta.url), 'utf8');
const root = 'https://seller.shopee.com.br/datacenter';
const orders = 'https://seller.shopee.com.br/order';

function scanFixture({ captureOk = true, emptyRoot=false, links = [], current = root, next = {}, pageInfo = {}, learned = [], graph = [] } = {}) {
  const captured = [], progress = [], created = [];
  let tabUrl = current;
  const info = (url) => ({ ok: true, url, accountId: 'store-a', pageKind: url === root ? 'seller_dashboard' : 'seller_orders', authorizedAreaLinks: url === root ? links : [], nextPageUrl: next[url], ...(pageInfo[url] || {}) });
  const ctx = vm.createContext({ URL, URLSearchParams, setTimeout: (fn) => fn(),
    marketplaceOf: () => 'shopee',
    callService: async (method) => method==='navigation.list'?{ok:true,result:learned}:method==='navigation.graph'?{ok:true,result:graph}:{ok:false},
    captureTab: async (id, expected) => { captured.push(expected.url); return emptyRoot&&expected.url===root?{ok:false,error:'nenhum dado visível para capturar nesta página'}:{ ok: captureOk, error: captureOk ? undefined : 'offline' }; },
    readCapturePageInfo: async () => info(tabUrl),
    waitForTabComplete: async () => {},
    chrome: { tabs: { get: async (id) => ({ id, url: id === 1 ? current : tabUrl, windowId: 1 }),
      sendMessage: async () => info(current), create: async () => { created.push(true); return { id: 2 }; },
      update: async (_, { url }) => { tabUrl = url; }, remove: async () => {} } },
    opts: { onProgress: async (value) => progress.push(structuredClone(value)) },
  });
  vm.runInContext(continuationRule+'\n'+visionPreview + '\n' + worker.slice(worker.indexOf('const AUTHORIZED_AREA_KINDS'), worker.indexOf('/**\n * Executor DRAFT')), ctx);
  return { ctx, captured, progress, created, scan: (max, resumeState) => {
    ctx.opts.resumeState = resumeState; ctx.max = max;
    return vm.runInContext('captureAuthorizedAreas(1, max, opts)', ctx);
  } };
}

test('falha da página inicial fica pendente e impede avanço indevido', async () => {
  const f = scanFixture({ captureOk: false, links: [{ url: orders, pageKind: 'seller_orders' }] });
  const result = await f.scan(2);
  assert.equal(result.ok, false);
  assert.equal(result.pendingPages, 2);
  assert.deepEqual(f.captured, [root]);
  assert.equal(f.created.length, 0);
  assert.equal(f.progress.at(-1).pendingLinks[0].url, root);
});

test('resumo vazio permite visitar outra área autorizada sem fingir sucesso da raiz',async()=>{
 const f=scanFixture({emptyRoot:true,links:[{url:orders,pageKind:'seller_orders'}]});
 const result=await f.scan(2);
 assert.deepEqual(f.captured,[root,orders]);
 assert.equal(result.pagesScanned,2);
 assert.equal(result.pagesSucceeded,1);
 assert.equal(result.pages[0].ok,false);
 assert.equal(result.unsupportedLinks,true);
});
test('retomada substitui a tentativa falha mesmo no limite de páginas', async () => {
  const f = scanFixture();
  const result = await f.scan(1, { maxPages: 1, pages: [{ page: 1, url: root, pageKind: 'seller_dashboard', ok: false }], pendingLinks: [{ url: root }], seenUrls: [] });
  assert.equal(result.pagesScanned, 1);
  assert.equal(result.pagesSucceeded, 1);
  assert.equal(result.pendingPages, 0);
  assert.deepEqual(f.captured, [root]);
  assert.equal(f.created.length, 0);
});

test('retomada de área secundária usa o registro existente sem recapturar a raiz', async () => {
  const f = scanFixture();
  const result = await f.scan(2, { maxPages: 2, pages: [{ page: 1, url: root, pageKind: 'seller_dashboard', ok: true }, { page: 2, url: orders, pageKind: 'seller_orders', ok: false }], pendingLinks: [{ url: orders }], seenUrls: [root] });
  assert.equal(result.pagesScanned, 2);
  assert.equal(result.pagesSucceeded, 2);
  assert.equal(result.pendingPages, 0);
  assert.deepEqual(f.captured, [orders]);
});

test('coleta geral segue paginação de uma área e preserva filtros conhecidos', async () => {
  const first = orders + '?page=1&start_date=2026-11-01&end_date=2026-11-30';
  const second = orders + '?page=2&start_date=2026-11-01&end_date=2026-11-30';
  const f = scanFixture({ current: first, next: { [first]: second } });
  const result = await f.scan(20);
  assert.deepEqual(f.captured, [first, second]);
  assert.equal(result.pagesSucceeded, 2);
  assert.equal(result.pendingPages, 0);
});
test('varredura percorre mais de doze páginas sem recapturar a raiz', async () => {
  const urls = Array.from({length: 16}, (_, i) => orders + '?page=' + (i+1));
  const next = Object.fromEntries(urls.slice(0,-1).map((url,i)=>[url,urls[i+1]]));
  const f = scanFixture({ current: urls[0], next });
  const result = await f.scan(20);
  assert.deepEqual(f.captured, urls);
  assert.equal(result.pagesSucceeded, 16);
});
test('filtro opaco não é removido silenciosamente e não gera conclusão integral', async () => {
  const f = scanFixture({ links: [{url: orders + '?token=not-a-real-token', pageKind:'seller_orders'}] });
  const result = await f.scan(20);
  assert.deepEqual(f.captured, [root]);
  assert.equal(result.unsupportedLinks, true);
});
test('CAPTCHA ou alteração de conta impede captura da próxima página', async () => {
  for (const pageInfo of [{challenge:true}, {accountId:'other'}]) {
    const f = scanFixture({ links: [{url:orders,pageKind:'seller_orders'}], pageInfo:{[orders]:pageInfo} });
    const result = await f.scan(20);
    assert.deepEqual(f.captured,[root]);
    assert.equal(result.pendingPages,1);
  }
});
test('continuação amplia o orçamento quando a janela anterior está concluída', async () => {
  const f = scanFixture({links:[{url:orders,pageKind:'seller_orders'}]});
  const result = await f.scan(1, {maxPages:1,pages:[{page:1,url:root,pageKind:'seller_dashboard',ok:true}],seenUrls:[root],pendingLinks:[{url:orders}]});
  assert.deepEqual(f.captured,[orders]);
  assert.equal(result.pagesSucceeded,2);
});

test('continuação de loja com 205 páginas não perde histórico nem recaptura páginas anteriores', async () => {
  const urls = Array.from({length:205},(_,i)=>orders+'?page='+(i+1));
  const next = Object.fromEntries(urls.slice(199,-1).map((url,i)=>[url,urls[200+i]]));
  const f = scanFixture({current:urls[0],next});
  const pages=urls.slice(0,200).map((url,i)=>({page:i+1,url,pageKind:'seller_orders',ok:true}));
  const result=await f.scan(50,{maxPages:200,pages,seenUrls:urls.slice(0,200),pendingLinks:[{url:urls[200]}]});
  assert.equal(result.pagesSucceeded,205);
  assert.deepEqual(f.captured,urls.slice(200));
});
test('controle de próxima página sem URL não permite conclusão silenciosa', async () => {
  const f=scanFixture({pageInfo:{[root]:{paginationUnsupported:true}}});
  const result=await f.scan(50);
  assert.equal(result.unsupportedLinks,true);
});

test('paginação não descarta filtro presente na URL',async()=>{
  const first=orders+'?page=1&start_date=2026-11-01',second=orders+'?page=2';
  const f=scanFixture({current:first,next:{[first]:second}});
  const result=await f.scan(50);
  assert.deepEqual(f.captured,[first]);assert.equal(result.unsupportedLinks,true);
});
test('paginação pausa quando filtro visível muda sem alterar a URL de filtro',async()=>{
  const first=orders+'?page=1',second=orders+'?page=2';
  const f=scanFixture({current:first,next:{[first]:second},pageInfo:{[first]:{filterSignature:'period=last 7 days'},[second]:{filterSignature:'period=last 30 days'}}});
  const result=await f.scan(50);
  assert.deepEqual(f.captured,[first]);assert.equal(result.pendingPages,1);
  assert.equal(f.progress.at(-1).pendingLinks[0].filterSignature,'period=last 7 days');
});
test('tabela virtualizada impede conclusão integral',async()=>{
  const f=scanFixture({pageInfo:{[root]:{coverageWarnings:['TABELA_VIRTUALIZADA']}}});
  const result=await f.scan(50);
  assert.equal(result.unsupportedLinks,true);
  assert.deepEqual(f.progress.at(-1).pages[0].coverageWarnings,['TABELA_VIRTUALIZADA']);
});

function renderFixture() {
  const pending = [];
  const host = { innerHTML: '', dataset: {}, querySelector: () => null }, title = { textContent: '' };
  const state = { view: 'exec', accountId: 'a' };
  const ctx = vm.createContext({ state, VIEWS: { exec: { label: 'Dashboard', render: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) } }, $: (sel) => sel === '#view' ? host : title, initializeTables: () => {}, mountDashboardWorkspace: () => {}, applyAgentActionPermissions: () => {}, esc: String });
  vm.runInContext(dashboard.slice(dashboard.indexOf('let viewRenderSequence'), dashboard.indexOf('// ------------------------------------------------------------------ ações')), ctx);
  return { pending, state, host, render: () => vm.runInContext('renderView()', ctx) };
}

test('resposta de loja anterior não substitui a loja atual', async () => {
  const f = renderFixture();
  const first = f.render(); f.state.accountId = 'b'; const second = f.render();
  f.pending[1].resolve('loja b'); assert.equal(await second, true);
  f.pending[0].resolve('loja a'); assert.equal(await first, false);
  assert.equal(f.host.innerHTML, 'loja b');
  assert.equal(f.host.dataset.renderState,'ready');
});

test('erro atrasado não apaga a tela atual', async () => {
  const f = renderFixture();
  const first = f.render(); const second = f.render();
  f.pending[1].resolve('atual'); await second;
  f.pending[0].reject(new Error('erro antigo')); assert.equal(await first, false);
  assert.equal(f.host.innerHTML, 'atual');
  assert.equal(f.host.dataset.renderState,'ready');
});

test('erro atual é exibido e não retorna sucesso', async () => {
  const f = renderFixture(); const call = f.render();
  f.pending[0].reject(new Error('serviço indisponível'));
  assert.equal(await call, false); assert.match(f.host.innerHTML, /serviço indisponível/);
  assert.equal(f.host.dataset.renderState,'error');
});

test('concorrência consulta o produto da loja atual, nunca o produto selecionado de outra loja', async () => {
  const state = { accountId: 'loja-b', ownProductId: 'produto-a' };
  const calls = [];
  const ctx = vm.createContext({ state, viewRenderSequence: 1, api: async (method, payload) => {
    calls.push([method, structuredClone(payload)]);
    return method === 'competitor.ownProduct.list' ? [{ id: 'produto-b' }] : {};
  } });
  const start = dashboard.indexOf('async function viewCompetition()');
  const end = dashboard.indexOf('  const s = stats || {};', start);
  await vm.runInContext(dashboard.slice(start, end) + '\n}\nviewCompetition()', ctx);
  assert.deepEqual(calls, [['competitor.ownProduct.list', { accountId: 'loja-b' }], ['competitor.stats', { accountId: 'loja-b', ownProductId: 'produto-b' }]]);
  assert.equal(state.ownProductId, 'produto-b');
});


test('coleta de anúncios SPA confirma conta, filtros, número de página e mudança de IDs',async()=>{
  const source='https://seller.shopee.com.br/portal/product/list';
  let page=1,closed=false;
  const info=()=>({ok:true,marketplace:'shopee',pageKind:'seller_listings',accountId:'store-a',url:source,filterSignature:'period=last 7 days',spaPagination:{page,canAdvance:page<2}});
  const snapshots=()=>({accountId:'store-a',url:source,filterSignature:'period=last 7 days',spaPage:page,listings:[{listingId:'L'+page}]});
  const captures=[];
  const ctx=vm.createContext({URL,URLSearchParams,setTimeout:fn=>fn(),marketplaceOf:()=> 'shopee',readCapturePageInfo:async()=>info(),captureTab:async(id,expected)=>{captures.push(expected);return {ok:true,snapshot:snapshots()}},chrome:{tabs:{get:async()=>({url:source,windowId:1}),create:async()=>({id:2}),remove:async()=>{closed=true},sendMessage:async(_,msg)=>{if(msg.type==='MI_CAPTURE_ADVANCE_SPA'){page++;return {ok:true}}if(msg.type==='MI_CAPTURE_REQUEST')return {ok:true,snapshot:snapshots()};return info()}}}});
  vm.runInContext(visionPreview + '\n' + worker.slice(worker.indexOf('async function captureListingPages'),worker.indexOf('async function captureAuthorizedAreas')),ctx);
  const result=await vm.runInContext('captureListingPages(1,5)',ctx);
  assert.equal(result.pagesSucceeded,2);assert.equal(result.complete,true);assert.equal(result.totalListings,2);
  assert.equal(captures[1].spaPage,2);assert.equal(closed,true);
});


test('coleta dedicada reaplica filtro reconhecido na aba temporária e verifica a seleção',async()=>{
  const source='https://seller.shopee.com.br/portal/product/list';
  let selected='period=last 30 days',restores=0;
  const info=()=>({ok:true,marketplace:'shopee',pageKind:'seller_listings',accountId:'store-a',url:source,filterSignature:selected});
  const snapshot=()=>({accountId:'store-a',url:source,filterSignature:selected,listings:[{listingId:'L1'}]});
  const ctx=vm.createContext({URL,URLSearchParams,setTimeout:fn=>fn(),marketplaceOf:()=> 'shopee',readCapturePageInfo:async()=>info(),captureTab:async()=>({ok:true,snapshot:snapshot()}),chrome:{tabs:{get:async()=>({url:source,windowId:1}),create:async()=>({id:2}),remove:async()=>{},sendMessage:async(id,msg)=>{if(id===1)return {...info(),filterSignature:'period=last 7 days'};if(msg.type==='MI_CAPTURE_REAPPLY_FILTERS'){selected=msg.targetSignature;restores++;return {ok:true}}if(msg.type==='MI_CAPTURE_REQUEST')return {ok:true,snapshot:snapshot()};return info()}}}});
  vm.runInContext(visionPreview + '\n' + worker.slice(worker.indexOf('async function captureListingPages'),worker.indexOf('async function captureAuthorizedAreas')),ctx);
  const result=await vm.runInContext('captureListingPages(1,5)',ctx);
  assert.equal(result.pagesSucceeded,1);assert.equal(restores,1);assert.equal(selected,'period=last 7 days');
});


test('retomada avançada revisita marcadores conhecidos e não recaptura páginas concluídas',async()=>{
  const source='https://seller.shopee.com.br/portal/product/list';
  let page=1;
  const info=()=>({ok:true,marketplace:'shopee',pageKind:'seller_listings',accountId:'store-a',url:source,filterSignature:'',spaPagination:{page,canAdvance:page<3}});
  const snapshot=()=>({accountId:'store-a',url:source,filterSignature:'',spaPage:page,listings:[{listingId:'L'+page}]});
  const captures=[],progress=[];
  const digest=async value=>[...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(v=>v.toString(16).padStart(2,'0')).join('');
  const known={page:1,pageKind:'seller_listings',url:source,spaPage:1,filterSignature:'',listingFingerprint:await digest(JSON.stringify(['L1'])),listingIds:['L1'],ok:true};
  const opts={logicalBatchId:'batch-a',expectedAccountId:'store-a',resumeState:{pages:[known]},onProgress:async state=>progress.push(structuredClone(state))};
  const ctx=vm.createContext({URL,URLSearchParams,crypto:globalThis.crypto,TextEncoder,setTimeout:fn=>fn(),marketplaceOf:()=> 'shopee',readCapturePageInfo:async()=>info(),captureTab:async(_,expected)=>{captures.push(expected.spaPage);return {ok:true,snapshot:snapshot()}},chrome:{tabs:{get:async()=>({url:source,windowId:1}),create:async()=>({id:2}),remove:async()=>{},sendMessage:async(_,msg)=>{if(msg.type==='MI_CAPTURE_ADVANCE_SPA'){page++;return {ok:true}}if(msg.type==='MI_CAPTURE_REQUEST')return {ok:true,snapshot:snapshot()};return info()}}},opts});
  vm.runInContext(visionPreview + '\n' + worker.slice(worker.indexOf('async function captureListingPages'),worker.indexOf('async function captureAuthorizedAreas')),ctx);
  const result=await vm.runInContext('captureListingPages(1,5,opts)',ctx);
  assert.deepEqual(captures,[2,3]);assert.equal(result.pagesSucceeded,3);assert.equal(result.complete,true);assert.equal(progress.at(-1).unsupportedLinks,false);
});

function generalSpaFixture({repeat=false,changeAccount=false}={}){
  const captures=[],progress=[];
  const url='https://seller.shopee.com.br/ratings';
  let page=1,closed=false;
  const info=()=>({ok:true,url,marketplace:'shopee',accountId:changeAccount&&page===2?'other':'store-a',pageKind:'seller_reputation',filterSignature:'',spaPagination:{page,canAdvance:page<2},paginationUnsupported:page<2,authorizedAreaLinks:[]});
  const snapshot=()=>({...info(),spaPage:page,customerVoice:[{kind:'REVIEW',externalRef:'R'+(repeat?1:page),text:'review'}]});
  const opts={logicalBatchId:'batch-1',onProgress:async v=>progress.push(structuredClone(v))};
  const ctx=vm.createContext({URL,URLSearchParams,crypto:globalThis.crypto,TextEncoder,setTimeout:fn=>fn(),marketplaceOf:()=> 'shopee',readCapturePageInfo:async()=>info(),waitForTabComplete:async()=>{},captureTab:async(_,expected)=>{captures.push(expected);return {ok:true,snapshot:snapshot()}},chrome:{tabs:{get:async()=>({url,windowId:1}),create:async()=>({id:2}),update:async()=>{page=1},remove:async()=>{closed=true},sendMessage:async(_,msg)=>{if(msg.type==='MI_CAPTURE_ADVANCE_SPA'){page++;return {ok:true}}if(msg.type==='MI_CAPTURE_REQUEST')return {ok:true,snapshot:snapshot()};return info()}}},opts});
  vm.runInContext(visionPreview + '\n' + worker.slice(worker.indexOf('const AUTHORIZED_AREA_KINDS'),worker.indexOf('/**\n * Executor DRAFT')),ctx);
  return {captures,progress,closed:()=>closed,scan:async(max,resumeState)=>{page=1;ctx.max=max;opts.resumeState=resumeState;return vm.runInContext('captureAuthorizedAreas(1,max,opts)',ctx)}};
}
test('SPA geral distingue avaliações na mesma URL, retoma sem recaptura e preserva totais',async()=>{
  const f=generalSpaFixture();
  const first=await f.scan(1);
  assert.equal(first.pagesSucceeded,1);assert.equal(first.pendingPages,1);
  const second=await f.scan(1,f.progress.at(-1));
  assert.equal(second.pagesSucceeded,2);assert.equal(second.pendingPages,0);assert.equal(second.unsupportedLinks,false);
  assert.deepEqual(f.captures.map(x=>x.spaPage),[1,2]);
  assert.notEqual(f.captures[0].captureKey,f.captures[1].captureKey);
  assert.equal(f.captures[1].skipAreaTotals,true);assert.equal(f.closed(),true);
});
test('SPA geral interrompe registros repetidos e mudança de conta',async()=>{
  for(const options of [{repeat:true},{changeAccount:true}]){
    const f=generalSpaFixture(options);
    const result=await f.scan(5);
    assert.equal(result.pagesSucceeded,1);assert.equal(result.pendingPages,1);assert.equal(result.unsupportedLinks,true);
    assert.equal(f.captures.length,1);assert.equal(f.closed(),true);
  }
});

test('memória prioriza apenas rotas visíveis, sem introduzir links ocultos',async()=>{
  const ratings='https://seller.shopee.com.br/ratings';
  const f=scanFixture({links:[{url:orders,pageKind:'seller_orders'},{url:ratings,pageKind:'seller_reputation'}],pageInfo:{[ratings]:{pageKind:'seller_reputation'}},learned:[{route:'/ratings',page_kind:'seller_reputation'},{route:'/inventory',page_kind:'seller_inventory'}]});
  const result=await f.scan(5);
  assert.equal(result.pagesSucceeded,3);
  assert.deepEqual(f.captured,[root,ratings,orders]);
});

test('grafo prioriza transições conhecidas da página atual sem inventar caminhos',async()=>{
  const ratings='https://seller.shopee.com.br/ratings';
  const f=scanFixture({links:[{url:orders,pageKind:'seller_orders'},{url:ratings,pageKind:'seller_reputation'}],pageInfo:{[ratings]:{pageKind:'seller_reputation'}},learned:[{route:'/order',page_kind:'seller_orders'}],graph:[{from_route:'/datacenter',to_route:'/ratings'},{from_route:'/datacenter',to_route:'/inventory'}]});
  const result=await f.scan(5);
  assert.equal(result.pagesSucceeded,3);
  assert.deepEqual(f.captured,[root,ratings,orders]);
});

test('atalhos de comparação usam dias UTC completos e meses de duração equivalente',()=>{
  const ctx=vm.createContext({Date});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function comparisonPreset('),dashboard.indexOf('async function viewCompare()')),ctx);
  const dates=(preset,at)=>JSON.parse(JSON.stringify(vm.runInContext('comparisonPreset('+JSON.stringify(preset)+',new Date('+JSON.stringify(at)+'))',ctx)));
  assert.deepEqual(dates('7','2026-03-01T02:00:00Z'),['2026-02-22','2026-02-28','2026-02-15','2026-02-21']);
  assert.deepEqual(dates('today','2026-01-01T01:00:00Z'),['2026-01-01','2026-01-01','2025-12-31','2025-12-31']);
  assert.deepEqual(dates('month','2026-03-31T12:00:00Z'),['2026-03-01','2026-03-28','2026-02-01','2026-02-28']);
  assert.equal(dates('month','2026-03-01T12:00:00Z'),null);
});

test('gráfico histórico mantém distância temporal e não conecta dias sem evidência',()=>{
  const ctx=vm.createContext({esc:String,brl:String,num:String,Date});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function historyMetricConfig('),dashboard.indexOf('function dt(')),ctx);
  const html=vm.runInContext("renderHistoryChart([{date:'2026-11-01',gmvCents:100},{date:'2026-11-02',gmvCents:null},{date:'2026-11-04',gmvCents:150},{date:'2026-11-05',gmvCents:200}])",ctx);
  const path=html.match(/class="trend-path" d="([^"]+)"/)[1];
  assert.equal((path.match(/M /g)||[]).length,2);
  assert.equal((path.match(/L /g)||[]).length,1);
});

test('gráfico histórico oferece métricas adicionais e mantém zero distinto de ausência',()=>{
  const ctx=vm.createContext({esc:String,brl:String,num:String,pct:String,Date});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function historyMetricConfig('),dashboard.indexOf('function dt(')),ctx);
  const keys=vm.runInContext('Object.keys(historyMetricConfig())',ctx);
  for(const key of ['units','stockAvailable','cvr','roas','aovCents','reviewRating','returnsCount'])assert.ok(keys.includes(key));
  const html=vm.runInContext("renderHistoryChart([{date:'2026-11-01',units:0},{date:'2026-11-02',units:2}],'units')",ctx);
  assert.ok(html.includes('trend-path'));
});

test('executivo usa os mesmos filtros em KPIs, histórico e diagnóstico sem misturar lucro da loja',async()=>{
  const calls=[];
  const ctx=vm.createContext({
    state:{accountId:'store-a',execFilters:{marketplace:'shopee',days:7,listingId:'L1',skuId:'S1'},historyPoints:[]},viewRenderSequence:1,
    api:async(method,payload)=>{calls.push({method,payload});if(method==='kpi.dashboard')return {totals:{gmvCents:100}};if(method==='kpi.history')return {points:[]};if(method==='kpi.compare.detail')return {rows:[],campaigns:[]};return [];},
    comparisonPreset:()=>['2026-11-01','2026-11-07','2026-10-25','2026-10-31'],
    esc:String,brl:String,num:String,pct:String,dt:String,badge:String,card:(a,b)=>a+b,table:()=>'',historyMetricConfig:()=>({}),renderHistoryChart:()=>'',renderWorkspaceDirectory:()=>'',Array
  });
  vm.runInContext(dashboard.slice(dashboard.indexOf('const COCKPIT_PATHS ='),dashboard.indexOf('// ------------------------------------------------------------------ ANÚNCIOS / CAPTURA')),ctx);
  const html=await vm.runInContext('viewExec()',ctx);
  const scope={accountId:'store-a',marketplace:'shopee',days:7,listingId:'L1',skuId:'S1'};
  for(const method of ['kpi.dashboard','kpi.history'])assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c=>c.method===method).payload)),scope);
  const diagnostic=calls.find(c=>c.method==='kpi.compare.detail').payload;
  assert.equal(diagnostic.accountId,'store-a');assert.equal(diagnostic.listingId,'L1');assert.equal(diagnostic.skuId,'S1');
  assert.equal(calls.some(c=>c.method.startsWith('finance.realized.')),false);
  assert.ok(html.includes('Diagnósticos automáticos'));assert.ok(html.includes('Aplicar filtros'));
});

test('cadastro financeiro exige evidência e todos os valores explícitos, inclusive zero',()=>{
  const ctx=vm.createContext({Date,Number,Math});
  vm.runInContext(dashboard.slice(dashboard.indexOf('const REALIZED_FIELDS='),dashboard.indexOf('async function viewFinance()')),ctx);
  const fields=vm.runInContext('REALIZED_FIELDS',ctx);
  const inputs={'rp-from':'2026-10-01','rp-to':'2026-10-31','rp-evidence':'Relatório conciliado','rp-listing':''};
  for(const [key] of fields)inputs['rp-'+key]='0';
  inputs['rp-netRevenueCents']='123,45';
  ctx.inputs=inputs;
  const payload=()=>vm.runInContext("realizedPayload(id=>inputs[id],'store-a')",ctx);
  assert.equal(payload().netRevenueCents,12345);
  assert.equal(payload().productCostCents,0);
  assert.equal(payload().sourceClass,'F_USER_INPUT');
  inputs['rp-productCostCents']='';
  assert.throws(payload,/Informe Custo/);
  inputs['rp-productCostCents']='0';
  inputs['rp-from']='2026-02-30';
  assert.throws(payload,/período válido/);
});

test('publicidade distingue receita ausente de zero e protege divisões',()=>{
  const ctx=vm.createContext({Number});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function observedAdsMetrics('),dashboard.indexOf('async function viewAds()')),ctx);
  const m=vm.runInContext('observedAdsMetrics({adSpend:100,adAttributedRevenue:0,adClicks:10,paidImpressions:200})',ctx);
  assert.equal(m.roas,0);assert.equal(m.acos,null);assert.equal(m.ctr,5);assert.equal(m.cpc,10);
  assert.equal(m.signal,'INVESTIMENTO_SEM_RECEITA_ATRIBUIDA');
  const unknown=vm.runInContext('observedAdsMetrics({adSpend:100})',ctx);
  assert.equal(unknown.revenue,null);assert.equal(unknown.roas,null);assert.equal(unknown.signal,null);
});

test('executor orçamento exige formulário exclusivo, confirmação e autorização sem replay',async()=>{
  const src=readFileSync(new URL('../packages/extension/content/mercado-livre.js',import.meta.url),'utf8');
  const snippet=src.slice(src.indexOf('let budgetDocumentNonce='),src.indexOf('async function publishApprovedChange'));
  let preflightAllowed=true;
  let clicks=0,consent=true,ambiguous=false,challenge=false,accountId='store-a',extraField=false,target='',buttonOverride=false;
  class Input {
    constructor(){this.raw='10.00';}
    get value(){return this.raw;}
    set value(v){this.raw=v;}
    getAttribute(n){return n==='aria-label'?'Orçamento diário (R$)':null;}
    closest(selector){return selector==='[data-campaign-id]'?row:form;}
    get form(){return form;}
    get type(){return 'number';}
    dispatchEvent(){}
    checkValidity(){return true;}
  }
  const field=new Input(),button={textContent:'Salvar',disabled:false,getAttribute:()=>null,hasAttribute:name=>buttonOverride&&name==='formtarget',get form(){return form;},click:()=>clicks++};
  const form={action:'https://vendedores.mercadolivre.com.br/publicidade',get target(){return target;},get elements(){return extraField?[field,{type:'email'}]:[field];},querySelector:()=>null,querySelectorAll:()=>[button]};
  class StatusSelect {
    get value(){return this.current??'active';}
    set value(v){this.current=v;}
    getAttribute(key){return key==='aria-label'?'Status da campanha':null;}
    hasAttribute(){return false;}
    closest(selector){return selector==='form'?statusForm:row;}
    get form(){return statusForm;}
    get type(){return 'select-one';}
    get options(){return [{textContent:'Ativa',value:'active',getAttribute:()=>null},{textContent:'Pausada',value:'paused',getAttribute:()=>null}];}
    dispatchEvent(){}
    checkValidity(){return true;}
  }
  const statusField=new StatusSelect();
  const statusButton={...button,get form(){return statusForm;}};
  const statusForm={...form,elements:[statusField],querySelectorAll:()=>[statusButton]};
  class RoasInput extends Input {
    constructor(){super();this.raw='5.00';}
    getAttribute(n){return n==='aria-label'?'ROAS objetivo (x)':null;}
    closest(selector){return selector==='[data-campaign-id]'?row:roasForm;}
    get form(){return roasForm;}
  }
  const roasField=new RoasInput();
  const roasButton={...button,get form(){return roasForm;}};
  const roasForm={...form,elements:[roasField],querySelectorAll:()=>[roasButton]};
  const row={getAttribute:n=>n==='data-campaign-id'?'C1':null,querySelectorAll:selector=>selector==='select'?[statusField]:[field,roasField],contains:el=>el===form||el===statusForm||el===roasForm};
  const document={visibilityState:'visible',querySelector:()=>null,querySelectorAll:()=>ambiguous?[row,row]:[row]};
  const ctx=vm.createContext({URL,Date,chrome:{runtime:{sendMessage:async m=>({ok:preflightAllowed,result:{allowed:preflightAllowed,executionId:m.id,expiresAt:new Date(Date.now()+5000).toISOString()}})}},crypto:{randomUUID:()=> 'doc-1'},document,location:new URL(form.action),window:{MI_DOM:{isVisible:()=>true,hasChallenge:()=>challenge},confirm:()=>consent},currentPageKind:()=> 'seller_ads',visibleAccountIdentity:()=>({accountId}),isEditableVisible:()=>true,HTMLInputElement:Input,HTMLSelectElement:StatusSelect,Event:class{},setTimeout:fn=>fn()});
  vm.runInContext(snippet,ctx);
  const grant=(id)=>({id,accountId:'store-a',campaignRef:'C1',sourcePath:form.action,documentNonce:'doc-1',beforeCents:1000,targetCents:1200,expiresAt:new Date(Date.now()+60000).toISOString()});
  const apply=async id=>{ctx.grant=grant(id);return vm.runInContext('applyCampaignBudget(grant)',ctx);};
  ambiguous=true;assert.equal((await apply('ambiguous')).outcome,'FAILED');ambiguous=false;
  challenge=true;assert.equal((await apply('challenge')).outcome,'FAILED');challenge=false;
  extraField=true;assert.equal((await apply('multiple')).outcome,'FAILED');extraField=false;
  target='_blank';assert.equal((await apply('target')).outcome,'FAILED');target='';
  buttonOverride=true;assert.equal((await apply('override')).outcome,'FAILED');buttonOverride=false;
  accountId='other';assert.equal((await apply('wrong')).outcome,'FAILED');accountId='store-a';
  consent=false;assert.equal((await apply('cancel')).outcome,'CANCELLED');consent=true;
  assert.equal(clicks,0);assert.equal(field.value,'10.00');
  preflightAllowed=false;const denied=await apply('preflight-denied');assert.notEqual(denied.clicked,true);assert.equal(clicks,0);field.value='10.00';preflightAllowed=true;
  assert.equal((await apply('valid')).outcome,'NEEDS_VERIFICATION');assert.equal(field.value,'12.00');assert.equal(clicks,1);
  assert.equal((await apply('valid')).outcome,'FAILED');assert.equal(clicks,1);
  ctx.grant={...grant('pause'),beforeCents:1200,targetCents:1200,beforeStatus:'ACTIVE',targetStatus:'PAUSED'};
  assert.equal((await vm.runInContext('applyCampaignBudget(grant)',ctx)).clicked,true);
  assert.equal(statusField.value,'paused');assert.equal(field.value,'12.00');assert.equal(clicks,2);
  ctx.grant={...grant('roas'),beforeCents:1200,targetCents:1200,beforeRoas:500,targetRoas:650};
  assert.equal((await vm.runInContext('applyCampaignBudget(grant)',ctx)).clicked,true);
  assert.equal(roasField.value,'6.50');assert.equal(field.value,'12.00');assert.equal(clicks,3);
});

test('variação simples e duplicação assistidas recusam ambiguidade e repetição',async()=>{
  const src=readFileSync(new URL('../packages/extension/content/mercado-livre.js',import.meta.url),'utf8');
  const snippet=src.slice(src.indexOf('let budgetDocumentNonce='),src.indexOf('async function publishApprovedChange'));
  const listing='MLB1234567',editUrl='https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/'+listing,listUrl='https://vendedores.mercadolivre.com.br/vendas/anuncios';
  let preflightAllowed=true;
  let clicks=0,consent=true,ambiguous=false,kind='seller_listing_edit',accountId='store-a',challenge=false,nestedOther=false,duplicateAlert='';
  class Input{
    constructor(label,type,value=''){this.label=label;this.type=type;this.raw=value;this.tagName='INPUT';}
    get value(){return this.raw;}set value(v){this.raw=v;}
    getAttribute(k){return k==='aria-label'?this.label:null;}
    dispatchEvent(){}checkValidity(){return true;}
  }
  const fields=[new Input('Nome da variação','text'),new Input('Opção da variação','text'),new Input('Preço (R$)','number'),new Input('Estoque','number','0')];
  const save={textContent:'Criar variação',disabled:false,getAttribute:()=>null,click:()=>clicks++};
  const form={action:editUrl,elements:fields,getAttribute:()=>null,querySelectorAll:()=>[save],querySelector:()=>null};
  fields.forEach(f=>f.form=form);
  save.form=form;
  const dup={textContent:'Duplicar anúncio',disabled:false,getAttribute:()=>null,closest:selector=>selector==='form'?null:nestedOther?{}:row,click:()=>{clicks++;duplicateAlert='Anúncio MLB1234567 duplicado com sucesso. Novo anúncio: MLB9876543';}};
  const row={getAttribute:k=>k==='data-item-id'?listing:null,querySelectorAll:()=>[dup]};
  const document={visibilityState:'visible',querySelector:()=>null,querySelectorAll:s=>s==='form'?(ambiguous?[form,form]:[form]):s==='[data-item-id],[data-listing-id]'?(ambiguous?[row,row]:[row]):s.startsWith('[role="alert"]')&&duplicateAlert?[{textContent:duplicateAlert}]:[]};
  const ctx=vm.createContext({URL,Date,chrome:{runtime:{sendMessage:async m=>({ok:preflightAllowed,result:{allowed:preflightAllowed,executionId:m.id,expiresAt:new Date(Date.now()+5000).toISOString()}})}},MAX_LISTINGS:100,captureListingList:()=>({accountId,listings:[{listingId:listing,title:'Teste'}]}),crypto:{randomUUID:()=> 'doc-1'},document,location:new URL(editUrl),window:{MI_DOM:{isVisible:()=>true,hasChallenge:()=>challenge,collectionFilterState:()=>({signature:'',warnings:[]})},confirm:()=>consent},currentPageKind:()=>kind,currentExternalListingId:()=>listing,visibleAccountIdentity:()=>({accountId}),isEditableVisible:()=>true,HTMLInputElement:Input,Event:class{},setTimeout:fn=>fn()});
  vm.runInContext(snippet,ctx);
  const apply=(id,action,url,plan)=>{ctx.grant={id,context:{accountId:'store-a',externalListingId:listing,sourcePath:url,documentNonce:'doc-1',action},plan,expiresAt:new Date(Date.now()+60000).toISOString()};return vm.runInContext('applyListingOperation(grant)',ctx);};
  const plan={name:'Cor',option:'Azul',priceCents:1200,stock:5};
  ambiguous=true;assert.equal((await apply('ambiguous','CREATE_VARIATION',editUrl,plan)).outcome,'FAILED');ambiguous=false;
  consent=false;assert.equal((await apply('cancel','CREATE_VARIATION',editUrl,plan)).outcome,'CANCELLED');consent=true;
  assert.equal(clicks,0);
  assert.equal((await apply('create','CREATE_VARIATION',editUrl,plan)).outcome,'NEEDS_VERIFICATION');
  assert.deepEqual(fields.map(f=>f.value),['Cor','Azul','12.00','5']);assert.equal(clicks,1);
  assert.equal((await apply('create','CREATE_VARIATION',editUrl,plan)).outcome,'FAILED');assert.equal(clicks,1);
  kind='seller_listings';ctx.location=new URL(listUrl);
  accountId='other';assert.equal((await apply('wrong','DUPLICATE',listUrl,{originalTitle:'Teste'})).outcome,'FAILED');accountId='store-a';
  challenge=true;assert.equal((await apply('challenge','DUPLICATE',listUrl,{originalTitle:'Teste'})).outcome,'FAILED');challenge=false;
  nestedOther=true;assert.equal((await apply('nested','DUPLICATE',listUrl,{originalTitle:'Teste'})).outcome,'FAILED');nestedOther=false;
  const duplicate=await apply('dup','DUPLICATE',listUrl,{originalTitle:'Teste'});
  assert.equal(duplicate.outcome,'NEEDS_VERIFICATION');
  assert.equal(duplicate.clicked,true);assert.equal(duplicate.baseline.listingIds[0],listing);assert.equal(duplicate.duplicateReceipt.newId,'MLB9876543');assert.equal(clicks,2);
  assert.equal((await apply('dup','DUPLICATE',listUrl,{originalTitle:'Teste'})).outcome,'FAILED');assert.equal(clicks,2);
  preflightAllowed=false;assert.notEqual((await apply('dup-denied','DUPLICATE',listUrl,{originalTitle:'Teste'})).clicked,true);assert.equal(clicks,2);
});

test('conferência automática de orçamento lê documento distinto da mesma conta e fecha a aba temporária',async()=>{
  const src=readFileSync(new URL('../packages/extension/service-worker.js',import.meta.url),'utf8');
  const snippet=src.slice(src.indexOf('async function verifyCampaignInFreshTab'),src.indexOf('async function readCapturePageInfo'));
  const sourcePath='https://vendedores.mercadolivre.com.br/publicidade';
  const tab={id:10,url:sourcePath,windowId:1};
  const grant={campaignRef:'C1',accountId:'store-a',sourcePath,documentNonce:'old',targetCents:1200};
  let info={ok:true,campaignRef:'C1',accountId:'store-a',sourcePath,documentNonce:'new',budgetCents:1200};
  const calls=[],removed=[];
  const ctx=vm.createContext({
    tab,grant,chrome:{tabs:{
      create:async options=>{assert.equal(options.active,false);assert.equal(options.url,sourcePath);return {id:11};},
      sendMessage:async(id,message)=>{assert.equal(id,11);assert.equal(message.type,'MI_CAMPAIGN_BUDGET_CONTEXT');return info;},
      remove:async id=>removed.push(id),
    }},
    waitForTabComplete:async(id,url)=>{assert.equal(id,11);assert.equal(url,sourcePath);},
    callService:async(method,payload)=>{calls.push({method,payload});return {ok:true,result:{status:'UI_READBACK_MATCHED'}};},
  });
  vm.runInContext(snippet,ctx);
  const verify=()=>vm.runInContext('verifyCampaignInFreshTab(tab,grant,"proposal")',ctx);
  assert.equal((await verify()).result.status,'UI_READBACK_MATCHED');
  assert.equal(calls[0].method,'campaign.budget.verify');
  assert.equal(calls[0].payload.proposalId,'proposal');
  for(const mismatch of [{accountId:'another-store'},{budgetCents:1000},{documentNonce:'old'}]){
    const original=info;
    info={...info,...mismatch};
    assert.equal(await verify(),null);
    info=original;
  }
  assert.equal(calls.length,1);
  assert.deepEqual(removed,[11,11,11,11]);
});

test('edição de variação só registra a releitura em documento novo e da mesma loja',async()=>{
  const start=worker.indexOf('async function verifyVariationInFreshTab');
  const end=worker.indexOf('async function readCapturePageInfo',start);
  assert.ok(start>=0&&end>start);
  const url='https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/MLB1234567';
  const context={accountId:'store-a',externalListingId:'MLB1234567',variationId:'V1',sourcePath:url,documentNonce:'original'};
  const grant={context,plan:{name:'Azul',priceCents:1200,stock:0}};
  const matched={ok:true,action:'EDIT_VARIATION',...context,documentNonce:'fresh',variationLabel:'Azul',beforePriceCents:1200,beforeStock:0};
  let observed=matched,ingested=1;
  const calls=[],removed=[];
  const ctx=vm.createContext({grant,tab:{url,windowId:3},waitForTabComplete:async()=>{},captureAccepted:r=>r.ok,
    chrome:{tabs:{create:async opts=>{assert.equal(opts.active,false);return {id:26};},
      remove:async id=>removed.push(id),sendMessage:async(id,message)=>{assert.equal(id,26);assert.equal(message.type,'MI_LISTING_OPERATION_CONTEXT');return observed;}}},
    callService:async(method,payload)=>{calls.push({method,payload});return {ok:true,result:method==='capture.ingest'?{detailRowsIngested:ingested}:{status:'UI_READBACK_MATCHED'}};}
  });
  vm.runInContext(worker.slice(start,end),ctx);
  const verify=()=>vm.runInContext('verifyVariationInFreshTab(tab,grant,"proposal")',ctx);
  assert.equal((await verify()).result.status,'UI_READBACK_MATCHED');
  assert.equal(calls[0].payload.details[0].metrics.stockAvailable,0);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].payload)),{accountId:'store-a',proposalId:'proposal',observedExternalId:'V1'});
  for(const mismatch of [{accountId:'other'},{externalListingId:'MLB9999999'},{documentNonce:'original'},{beforeStock:1}]){
    observed={...matched,...mismatch};
    assert.equal(await verify(),null);
  }
  assert.equal(calls.length,2);
  ingested=0;
  observed=matched;
  assert.equal(await verify(),null);
  assert.equal(calls.length,3);
  assert.deepEqual(removed,[26,26,26,26,26,26]);
});

test('criação assistida apenas registra um candidato único em nova leitura',async()=>{
  const start=worker.indexOf('async function verifyVariationInFreshTab');
  const end=worker.indexOf('async function readCapturePageInfo',start);
  const externalListingId='MLB1234567';
  const url='https://vendedores.mercadolivre.com.br/vendas/anuncios/editar/'+externalListingId;
  const accountId='store-a',grant={context:{action:'CREATE_VARIATION',accountId,externalListingId,sourcePath:url},plan:{option:'Azul',priceCents:1200,stock:0}};
  const row={kind:'LISTING_VARIANT',parentExternalId:externalListingId,externalId:'V1',label:'Azul',metrics:{price:12,stockAvailable:0},evidence:{price:'R$ 12',stockAvailable:'0'}};
  const snapshot={accountId,marketplace:'mercado_livre',url,pageKind:'seller_listing_edit',details:[row]};
  const calls=[];
  const ctx=vm.createContext({grant,tab:{url},captureAccepted:r=>r.ok,waitForTabComplete:async()=>{},chrome:{tabs:{
    create:async()=>({id:27}),remove:async()=>{},sendMessage:async(_,request)=>{assert.equal(request.type,'MI_CAPTURE_REQUEST');return {ok:true,snapshot};},
  }},callService:async(method,payload)=>{calls.push({method,payload});return {ok:true,result:method==='capture.ingest'?{detailRowsIngested:1}:{status:'CANDIDATE_OBSERVED',remoteVerified:false}};}});
  vm.runInContext(worker.slice(start,end),ctx);
  const verify=()=>vm.runInContext('verifyVariationInFreshTab(tab,grant,"proposal")',ctx);
  snapshot.details=[row,{...row,externalId:'V2'}];
  assert.equal(await verify(),null);
  assert.equal(calls.length,0);
  snapshot.details=[row];
  assert.equal((await verify()).result.remoteVerified,false);
  assert.equal(calls[1].payload.observedExternalId,'V1');
});

test('duplicação assistida procura apenas um novo candidato no mesmo recorte da loja',async()=>{
  const start=worker.indexOf('async function observeDuplicateInFreshTab');
  const end=worker.indexOf('async function readCapturePageInfo',start);
  const url='https://vendedores.mercadolivre.com.br/anuncios',accountId='store-a',externalListingId='MLB1234567';
  const source={listingId:externalListingId,title:'Produto'};
  const existing={listingId:'MLB2345678',title:'Produto'};
  const candidate={listingId:'MLB3456789',title:'Produto'};
  const snapshot={accountId,marketplace:'mercado_livre',url,pageKind:'seller_listings',filterSignature:'status=all',listings:[source,existing,candidate]};
  const grant={context:{accountId,sourcePath:url,externalListingId},plan:{originalTitle:source.title}};
  const baseline={listingIds:[source.listingId,existing.listingId],filterSignature:'status=all'};
  const calls=[],removed=[];
  const ctx=vm.createContext({grant,baseline,tab:{url},captureAccepted:r=>r.ok,waitForTabComplete:async()=>{},chrome:{tabs:{
    create:async()=>({id:29}),remove:async id=>removed.push(id),sendMessage:async()=>({ok:true,snapshot}),
  }},callService:async(method,payload)=>{calls.push({method,payload});return {ok:true,result:method==='capture.ingest'
    ?{listingsIngested:1}:{status:'CANDIDATE_OBSERVED',remoteVerified:false}};}});
  vm.runInContext(worker.slice(start,end),ctx);
  const observe=()=>vm.runInContext('observeDuplicateInFreshTab(tab,grant,"proposal",baseline)',ctx);
  snapshot.filterSignature='status=active';
  assert.equal(await observe(),null);
  snapshot.filterSignature=baseline.filterSignature;
  snapshot.listings.push({listingId:'MLB4567890',title:'Produto'});
  assert.equal(await observe(),null);
  assert.equal(calls.length,0);
  snapshot.listings.pop();
  assert.equal((await observe()).result.remoteVerified,false);
  assert.equal(calls[0].payload.listings[0].listingId,candidate.listingId);
  assert.equal(calls[1].payload.observedExternalId,candidate.listingId);
  assert.deepEqual(removed,[29,29,29]);
});

import { parsePort, readyUrl } from '../installer/scripts/start-panel.mjs';

test('launcher aceita exclusivamente portas numéricas válidas', () => {
  for (const raw of ['0','65536','1e3','http://example.org','47811&whoami','']) assert.equal(parsePort(raw),null);
  assert.equal(parsePort('47811\r\n'),47811);
});
test('launcher usa health check sem token e abre rota correta', async () => {
  const observed=[];
  const health=async (url, options)=>{observed.push([url,options.redirect]);return {ok:true,json:async()=>({ok:true,protocolVersion:1,version:'3.19.0'})};};
  assert.equal(await readyUrl(47811,'prestart',health),'http://127.0.0.1:47811/prestart');
  assert.equal(await readyUrl(47811,'panel',health),'http://127.0.0.1:47811/');
  assert.deepEqual(observed,[['http://127.0.0.1:47811/api/health','error'],['http://127.0.0.1:47811/api/health','error']]);
});
test('launcher rejeita respostas HTTP inválidas, serviços incompatíveis e falhas', async () => {
  assert.equal(await readyUrl(47811,'panel',async()=>({ok:false})),null);
  assert.equal(await readyUrl(47811,'panel',async()=>({ok:true,json:async()=>({ok:true})})),null);
  assert.equal(await readyUrl(47811,'panel',async()=>{throw Error('offline');}),null);
  assert.equal(await readyUrl(0,'panel',async()=>{throw Error('não deve chamar');}),null);
});
test('serviço não persiste nem imprime token na URL do launcher', () => {
  const main=readFileSync(new URL('../packages/local-agent/src/main.ts',import.meta.url),'utf8');
  assert.ok(!main.includes('/?token=\${fresh}'));
  assert.ok(!main.includes('?token=\${app.token}'));
  assert.ok(main.includes("const panelUrl = app.url ?? '';"));
});

test('manifesto Windows registra arquivo real do host e instalador inclui o wrapper', () => {
  const register=readFileSync(new URL('../packages/native-host/src/register-cli.ts',import.meta.url),'utf8');
  const build=readFileSync(new URL('../scripts/build-native-host.mjs',import.meta.url),'utf8');
  const iss=readFileSync(new URL('../installer/marketplace-intelligence.iss',import.meta.url),'utf8');
  assert.ok(register.includes("const hostPath = join(hostDir, 'native-host.bat')"));
  assert.ok(register.includes("!existsSync(hostPath)"));
  assert.ok(build.includes("writeFileSync(join(outdir, 'native-host.bat')"));
  assert.ok(iss.includes('native-host\\native-host.bat'));
});

test('ordenação usa valor monetário, percentual, data e mantém ausência no fim',()=>{
  const ctx=vm.createContext({Date,Number,Math});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function compareTableCells('),dashboard.indexOf('function updateTableView(')),ctx);
  const cmp=(a,b,d)=>{ctx.a=a;ctx.b=b;ctx.d=d;return vm.runInContext('compareTableCells(a,b,d)',ctx);};
  assert.equal(cmp('R$ 1.000,00','R$ 99,99',1),1);
  assert.equal(cmp('9,9%','10,1%',1),-1);
  assert.equal(cmp('31/10/2026, 23:00:00','01/11/2026, 00:00:00',1),-1);
  assert.equal(cmp('—','0',-1),1);
});
test('troca de conta limpa filtros de entidade e estados de importação e relatório',()=>{
  const ctx=vm.createContext({state:{accountId:'A',ownProductId:'P',execFilters:{marketplace:'shopee',days:30,listingId:'L',skuId:'S'}},activeImportJobId:'job',activeImportAccountId:'A',reportPaging:{offsets:[0]}});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function selectAccount('),dashboard.indexOf('async function bootAccountSelector(')),ctx);
  vm.runInContext("selectAccount('B')",ctx);
  assert.equal(ctx.state.accountId,'B');assert.equal(ctx.state.ownProductId,'');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.state.execFilters)),{marketplace:'',days:30,listingId:'',skuId:''});
  assert.equal(ctx.activeImportJobId,'');assert.equal(ctx.activeImportAccountId,'');assert.equal(ctx.reportPaging,null);
});
test('detalhamento de KPI ignora resposta depois de troca de conta e usa dias UTC completos',async()=>{
  let resolve;const pending=new Promise(r=>resolve=r), host={innerHTML:''},calls=[];
  const ctx=vm.createContext({state:{accountId:'A',execFilters:{}},viewRenderSequence:1,$:()=>host,comparisonPreset:()=>['2026-11-01','2026-11-07','2026-10-25','2026-10-31'],run:fn=>fn(),api:async(method,payload)=>{calls.push(payload);return pending;}});
  const start=dashboard.indexOf("  'kpi-drilldown':"),end=dashboard.indexOf("  'kpi-listing':",start);
  vm.runInContext('const actions={'+dashboard.slice(start,end)+'};',ctx);
  const promise=vm.runInContext("actions['kpi-drilldown']({metric:'gmv'})",ctx);
  ctx.state.accountId='B';ctx.viewRenderSequence=2;resolve({rows:[]});await promise;
  assert.equal(host.innerHTML,'');assert.equal(calls[0].accountId,'A');assert.equal(calls[0].primaryTo,'2026-11-07');
});


test('funil lê apenas contagens explícitas e não converte percentuais em eventos',()=>{
  const dom=readFileSync(new URL('../packages/extension/content/dom-utils.js',import.meta.url),'utf8');
  const start=dom.indexOf('function observedExtraMetrics('),end=dom.indexOf('// Detailed rows',start);
  const context=vm.createContext({explicitPercent:()=>null,findValueByLabel:(root,labels)=>{
    for(const label of labels)if(Object.hasOwn(root,label))return {label,text:root[label]};
    return null;
  },parseNumberPtBr:v=>Number(v)});
  vm.runInContext(dom.slice(start,end),context);
  const observed=vm.runInContext("observedExtraMetrics({'impressões totais':'1200','checkouts iniciados':'30','adições ao carrinho':'12%','impressões pagas':'500'},true)",context);
  assert.equal(observed.metrics.totalImpressions,1200);
  assert.equal(observed.metrics.checkoutStarts,30);
  assert.equal(observed.metrics.paidImpressions,500);
  assert.equal(observed.metrics.addToCart,undefined);
  assert.match(observed.metrics.funnelEvidence.checkoutStarts,/30/);
  assert.equal(vm.runInContext("observedExtraMetrics({'impressões totais':'1200'},false).metrics.totalImpressions",context),undefined);
});

test('painel Growth utiliza o escopo da conta e preserva valores ausentes',async()=>{
  const calls=[];
  const ctx=vm.createContext({state:{accountId:'loja-b'},renderObservedFunnel:()=>'',comparisonPreset:()=>['2025-01-08','2025-01-14','2025-01-01','2025-01-07'],api:async(method,payload)=>{
    calls.push([method,structuredClone(payload)]);
    if(method==='control.policy.get')return {policy:{paused:false,days:7,modules:{funnel:{enabled:true,level:1}},recoveryPct:[25,50,100],minVisits:100,minOrders:10}};
    return {rows:[{id:'one',accountId:'loja-b',label:'Anúncio B',comparisonQuality:{comparable:true},growthOpportunity:{funnel:{visits:100,orders:10,conversionPct:10},scenarios:[],best:null},funnelDetails:{totalImpressions:200,checkout:12}},{id:'two',accountId:'loja-a',label:'Não exibir',comparisonQuality:{comparable:true},growthOpportunity:{funnel:{},scenarios:[]}}]};
  },card:(title,body)=>title+body,table:(headers,rows,empty)=>headers.join('|')+(rows.length?rows.join(''):empty),esc:String,num:v=>v==null?'—':String(v),pct:v=>v==null?'—':String(v)+'%',brl:String});
  const start=dashboard.indexOf('const CONTROL_MODULE_LABELS='),end=dashboard.indexOf('const VIEWS = {',start);
  const html=await vm.runInContext(dashboard.slice(start,end)+'\nviewGrowthOpportunities()',ctx);
  assert.equal(calls[0][0],'control.policy.get');
  assert.equal(calls[1][0],'kpi.compare.detail');
  assert.equal(calls[1][1].accountId,'loja-b');
  assert.match(html,/Anúncio B/);assert.doesNotMatch(html,/Não exibir/);
  assert.match(html,/<td>200<\/td>/);assert.match(html,/<td>12<\/td>/);
});

test('preflight do navegador vincula reserva à aba ativa, quadro principal e uso único',async()=>{
  const src=readFileSync(new URL('../packages/extension/service-worker.js',import.meta.url),'utf8');
  const snippet=src.slice(src.indexOf('const pendingBrowserClicks=new Map()'),src.indexOf('let processingPublishTasks = false;'));
  assert.ok(snippet.includes('authorizeBrowserClick'));
  const url='https://vendedores.mercadolivre.com.br/publicidade';
  let active=true,tabUrl=url,calls=0;
  const ctx=vm.createContext({Date,chrome:{runtime:{id:'extension-id'},tabs:{get:async()=>({active,url:tabUrl})}},callService:async(method,payload)=>{calls++;assert.equal(method,'control.browser.preflight');assert.equal(payload.token,'token-bound-to-claim');return {ok:true,result:{allowed:true,executionId:payload.id,expiresAt:new Date(Date.now()+5000).toISOString()}};}});
  vm.runInContext(snippet,ctx);
  vm.runInContext("pendingBrowserClicks.set('grant',{tabId:10,url:'"+url+"',kind:'CAMPAIGN',id:'grant',token:'token-bound-to-claim',used:false})",ctx);
  const message={id:'grant',kind:'CAMPAIGN'};
  const sender={id:'extension-id',frameId:0,tab:{id:10},url};
  ctx.message=message;ctx.sender={...sender,frameId:1};
  await assert.rejects(vm.runInContext('authorizeBrowserClick(message,sender)',ctx));
  ctx.sender={...sender,tab:{id:11}};
  await assert.rejects(vm.runInContext('authorizeBrowserClick(message,sender)',ctx));
  ctx.sender=sender;active=false;
  await assert.rejects(vm.runInContext('authorizeBrowserClick(message,sender)',ctx));
  active=true;tabUrl=url+'?changed=1';
  await assert.rejects(vm.runInContext('authorizeBrowserClick(message,sender)',ctx));
  tabUrl=url;assert.equal((await vm.runInContext('authorizeBrowserClick(message,sender)',ctx)).ok,true);
  await assert.rejects(vm.runInContext('authorizeBrowserClick(message,sender)',ctx));
  assert.equal(calls,1);
});


test('prévia semântica integrada percorre duas páginas SPA, mantém aviso parcial e reaproveita perfil',async()=>{
  const source='https://seller.shopee.com.br/portal/product/list';let page=1,closed=false,changed=false;
  const captures=[];
  const info=()=>({ok:true,marketplace:'shopee',pageKind:'seller_listings',accountId:'store-a',url:source,filterSignature:'',spaPagination:{page,canAdvance:page<2}});
  const snapshot=profile=>({...info(),spaPage:page,listings:profile?[{listingId:'10000'+page,price:changed?99:42}]:[],...(profile?{visionProfile:profile,coverageWarnings:['COBERTURA_VISUAL_PARCIAL']}:{})});
  const ctx=vm.createContext({URL,URLSearchParams,setTimeout:fn=>fn(),marketplaceOf:()=> 'shopee',readCapturePageInfo:async()=>info(),prepareVisualFallback:async()=>({...info(),layoutHash:'h'}),visualContext:async()=>({...info(),layoutHash:'h'}),automaticVisualDiagnosis:async()=>({diagnosis:'TABLE_LAYOUT_CHANGED',rule:'SEMANTIC_GRID'}),captureTab:async(_,expected)=>{captures.push(expected);return {ok:true,snapshot:snapshot(expected.visionRecovery.rule)}},chrome:{tabs:{get:async()=>({url:source,windowId:1}),create:async()=>({id:2}),remove:async()=>{closed=true},sendMessage:async(_,msg)=>{if(msg.type==='MI_CAPTURE_ADVANCE_SPA'){page++;return {ok:true}}if(msg.type==='MI_CAPTURE_REQUEST'){if(msg.visionProfile==='SEMANTIC_TABLE')return {ok:false};return {ok:true,snapshot:snapshot(msg.visionProfile)}}return info()}}}});
  vm.runInContext(visionPreview+'\n'+worker.slice(worker.indexOf('async function captureListingPages'),worker.indexOf('async function captureAuthorizedAreas')),ctx);
  const result=await vm.runInContext('captureListingPages(1,5)',ctx);
  assert.equal(result.pagesSucceeded,2);assert.equal(result.totalListings,2);assert.equal(result.complete,false);assert.equal(result.unsupportedLinks,true);assert.equal(closed,true);assert.deepEqual(captures.map(x=>x.visionRecovery.rule),['SEMANTIC_GRID','SEMANTIC_GRID']);
});

test('diretório do dashboard contém todas as telas registradas, sem duplicar a visão executiva', () => {
  const registry = dashboard.slice(dashboard.indexOf('const VIEWS = {'), dashboard.indexOf('function renderNav()'));
  const ctx = vm.createContext({ esc: String });
  for (const [, name] of registry.matchAll(/render:\s*(view\w+)/g)) ctx[name] = () => '';
  vm.runInContext(registry, ctx);
  const ids = vm.runInContext('Object.keys(VIEWS).filter(key => key !== "exec").sort()', ctx);
  const markup = vm.runInContext('renderWorkspaceDirectory()', ctx);
  const found = [...markup.matchAll(/data-view="([^"]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(found, Array.from(ids));
  assert.ok(dashboard.includes('${renderWorkspaceDirectory()}'));
  vm.runInContext('VIEWS.futureModule = { label: "Novo", icon: "+", render: () => "" }', ctx);
  assert.match(vm.runInContext('renderWorkspaceDirectory()', ctx), /data-view="futureModule"/);
});

test('atalho de pesquisa reutiliza a busca e abre o menu em telas estreitas', () => {
  assert.ok(dashboard.includes("search.focus();"));
  assert.ok(dashboard.includes("search.select();"));
  assert.ok(dashboard.includes("event.key.toLowerCase() === 'k'"));
});

test('preferências normalizam chaves e mantêm todos os widgets, com ordem acessível', () => {
  const code = dashboard.slice(dashboard.indexOf('const DASH_WIDGETS ='),dashboard.indexOf('function mountDashboardWorkspace('));
  const ctx = vm.createContext({});
  vm.runInContext(code,ctx);
  const result = JSON.parse(vm.runInContext('JSON.stringify(normalizeDashboardPrefs({theme:"invalid",order:["alerts","alerts","unknown"],hidden:["history","unknown"],compact:["forecast"]}))',ctx));
  assert.equal(result.theme,'dark');assert.equal(vm.runInContext('normalizeDashboardPrefs({theme:"light"}).theme',ctx),'light');assert.equal(result.order.length,8);assert.equal(result.order[0],'alerts');
  assert.deepEqual(result.hidden,['history']);assert.deepEqual(result.compact,['forecast']);
  assert.equal(vm.runInContext('moveDashboardWidget(["history","alerts","forecast"],"history","forecast").join(",")',ctx),'alerts,forecast,history');
});

test('favoritos são únicos, limitados e não aceitam identificadores inválidos',()=>{
  const code=dashboard.slice(dashboard.indexOf('const DASH_WIDGETS ='),dashboard.indexOf('function mountDashboardWorkspace('));
  const ctx=vm.createContext({});vm.runInContext(code,ctx);
  assert.equal(vm.runInContext('normalizeDashboardPrefs({favorites:["agents","agents","<script>","finance"]}).favorites.join(",")',ctx),'agents,finance');
});

test('modos de gráfico preservam lacunas, zero e observações reais',()=>{
  const ctx=vm.createContext({esc:String,brl:String,num:String,pct:String});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function historyMetricConfig('),dashboard.indexOf('function dt(')),ctx);
  const result=vm.runInContext(`(() => {const points=[{date:'2026-11-01',orders:0},{date:'2026-11-02',orders:2},{date:'2026-11-04',orders:4},{date:'inválida',orders:5}];return {bar:renderHistoryChart(points,'orders','bar'),area:renderHistoryChart(points,'orders','area'),table:renderHistoryChart(points,'orders','table')};})()`,ctx);
  assert.equal((result.bar.match(/class="trend-bar"/g)||[]).length,3);
  assert.equal((result.area.match(/opacity="\.16"/g)||[]).length,1);
  assert.match(result.table,/<td>0<\/td>/);
  assert.doesNotMatch(result.table,/inválida/);
});

test('impacto de recomendações é estimativa validada e confiança ausente não vira zero',()=>{
  const ctx=vm.createContext({pct:n=>String(n)+'%',brl:String});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function reportedConfidence('),dashboard.indexOf('function agentCommandSummary(')),ctx);
  assert.equal(vm.runInContext('reportedConfidence(null)',ctx),'—');
  assert.equal(vm.runInContext('reportedConfidence(0)',ctx),'0%');
  assert.equal(vm.runInContext('reportedImpact({lowCents:10,highCents:20,unit:"BRL_PER_PERIOD"})',ctx),'10 a 20 / período (estimativa)');
  assert.equal(vm.runInContext('reportedImpact({lowCents:20,highCents:10,unit:"BRL_PER_PERIOD"})',ctx),'—');
});


test('named layouts keep independent widget lists and reject duplicate names',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(dashboard.slice(dashboard.indexOf('const DASH_WIDGETS ='),dashboard.indexOf('function mountDashboardWorkspace(')),ctx);
  const value=JSON.parse(vm.runInContext('JSON.stringify(normalizeDashboardPrefs({accent:"teal",layouts:[{name:"Financeiro",order:["financial"],hidden:["history"]},{name:"financeiro"},{name:"Marketing",order:["history"],compact:["history"]}]}))',ctx));
  assert.equal(value.layouts.length,2);assert.equal(value.layouts[0].order[0],'financial');assert.equal(value.layouts[1].order[0],'history');assert.equal(value.accent,'teal');
});
test('history zoom is based on calendar days, preserving gaps',()=>{
  const ctx=vm.createContext({});vm.runInContext(dashboard.slice(dashboard.indexOf('function sliceHistoryPoints('),dashboard.indexOf('function renderHistoryChart(')),ctx);
  assert.equal(vm.runInContext('sliceHistoryPoints([{date:"2026-11-01"},{date:"2026-11-20"},{date:"2026-11-25"}],7).length',ctx),2);
  assert.equal(vm.runInContext('sliceHistoryPoints([{date:"2026-02-25"},{date:"2026-02-30"},{date:"2026-03-01"}],7).map(p=>p.date).join(",")',ctx),'2026-02-25,2026-03-01');
});
test('opportunity ranking does not treat unknown impact as zero and filters by observed confidence',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(dashboard.slice(dashboard.indexOf('function recommendationImpactRange('),dashboard.indexOf('function renderOpportunityPreview(')),ctx);
  const result=vm.runInContext('filterOpportunities([{id:"missing",confidence:.9},{id:"observed",confidence:.8,impact_range_json:{unit:"BRL_PER_PERIOD",lowCents:-10,highCents:-5}},{id:"unknown",confidence:null}],"impact","all","",.5).map(r=>r.id).join(",")',ctx);
  assert.equal(result,'observed,missing');
});

 test('classificações pessoais ordenam valores desconhecidos por último sem inventar categoria',()=>{
 const ctx=vm.createContext({});vm.runInContext(dashboard.slice(dashboard.indexOf('function recommendationImpactRange('),dashboard.indexOf('function renderOpportunityPreview(')),ctx);
 assert.equal(vm.runInContext('filterOpportunities([{id:"unknown"},{id:"low",classification_json:{priority:"LOW"}},{id:"high",classification_json:{priority:"HIGH"}}],"priority","all","",0).map(x=>x.id).join(",")',ctx),'high,low,unknown');
 assert.equal(vm.runInContext('opportunityClassification({classification_json:"bad"}).risk',ctx),null);
 });

test('layouts preserve validated filters and all ten named templates',()=>{
  const ctx=vm.createContext({});vm.runInContext(dashboard.slice(dashboard.indexOf('const DASH_WIDGETS ='),dashboard.indexOf('function mountDashboardWorkspace(')),ctx);
  const result=JSON.parse(vm.runInContext('JSON.stringify(normalizeSavedLayouts([{name:"Comercial",accountId:"a",filters:{days:90,comparisonDays:30,marketplace:"shopee",listingId:"x"}}]))',ctx));
  assert.equal(result[0].filters.days,90);assert.equal(result[0].filters.comparisonDays,30);assert.equal(result[0].accountId,'a');
  assert.equal(vm.runInContext('Object.keys(DASH_PRESETS).length',ctx),10);
  assert.equal(vm.runInContext('Object.values(DASH_PRESETS).every(p=>p.length===8&&new Set(p).size===8)',ctx),true);
});

test('specialized charts preserve unknown observations and do not synthesize stages',()=>{
 const ctx=vm.createContext({esc:String,brl:String,num:String,pct:String});vm.runInContext(dashboard.slice(dashboard.indexOf('function historyMetricConfig('),dashboard.indexOf('function dt(')),ctx);
 const heat=vm.runInContext('renderHistoryChart([{date:"2026-11-01",orders:0},{date:"2026-11-03",orders:8}],"orders","heatmap")',ctx);
 assert.match(heat,/2026-11-02 · Sem observação/);assert.match(heat,/2026-11-01 · 0/);
 const spark=vm.runInContext('renderHistoryChart([{date:"2026-11-01",orders:0},{date:"2026-11-03",orders:8}],"orders","sparkline")',ctx);
 assert.equal((spark.match(/M /g)||[]).length,2);
 const funnel=vm.runInContext('renderObservedFunnel({label:"A",growthOpportunity:{funnel:{visits:10,orders:0}},funnelDetails:{checkout:3}})',ctx);
 assert.match(funnel,/Sem observação/);assert.match(funnel,/<strong>0<\/strong>/);assert.match(funnel,/<strong>3<\/strong>/);
 assert.equal(vm.runInContext('renderParticipationTreemap([{current:{metrics:{gmv:-10}}}],"gmv",String)',ctx),'');
 assert.equal(vm.runInContext('renderForecastVisual([{week:1,low:8,value:4,high:9}])',ctx),'');
});

test('voz de bordo prefere voz local pt-BR e nunca usa voz remota',async()=>{
  const {chooseBrazilianVoice}=await import('../packages/local-agent/panel/src/cockpit-voice.js');
  const remote={name:'Remota',lang:'pt-BR',localService:false,default:true};
  const portugal={name:'Portugal',lang:'pt-PT',localService:true};
  const brasil={name:'Brasil',lang:'pt_BR',localService:true};
  assert.equal(chooseBrazilianVoice([remote,portugal]),null);
  assert.equal(chooseBrazilianVoice([remote,portugal,brasil]),brasil);
});

test('voz de bordo distingue zero, dado ausente e consulta em andamento',async()=>{
  const {buildBoardBrief}=await import('../packages/local-agent/panel/src/cockpit-voice.js');
  assert.match(buildBoardBrief({health:'Crítico',extension:'Sem sinal',tasks:'0'}),/estado crítico.*sem sinal.*Não há tarefas/);
  assert.doesNotMatch(buildBoardBrief({tasks:'—'}),/Não há tarefas/);
  assert.match(buildBoardBrief({tasks:'1'}),/uma tarefa em execução/);
  assert.match(buildBoardBrief({loading:true}),/Ainda estou consultando/);
});

test('mascote do cockpit anima apenas durante atividade e respeita a preferência de movimento',async()=>{
 const {mascotState}=await import('../packages/local-agent/panel/src/cockpit-mascot.js');
 assert.deepEqual(mascotState({activity:'idle'}),{label:'Em espera',animated:false});
 assert.deepEqual(mascotState({activity:'unknown'}),{label:'Status das tarefas indisponível',animated:false});
 assert.deepEqual(mascotState({activity:'checking'}),{label:'Consultando o painel',animated:true});
 assert.deepEqual(mascotState({activity:'working'}),{label:'Tarefas em execução',animated:true});
 assert.deepEqual(mascotState({activity:'idle',speaking:true}),{label:'Jarvis narrando',animated:true});
 for(const flag of ['hidden','paused','reducedMotion']){
  assert.equal(mascotState({activity:'working',[flag]:true}).animated,false);
 }
 const atlas=readFileSync(new URL('../packages/local-agent/panel/src/mini-zeus.webp',import.meta.url));
 assert.equal(atlas.toString('ascii',0,4),'RIFF');
 assert.equal(atlas.toString('ascii',8,12),'WEBP');
 assert.ok(atlas.length<300*1024,'mascote não deve inchar o instalador');
});

test('comando de bordo aceita intenções conhecidas, não ações arbitrárias',async()=>{
  const {resolveVoiceCommand}=await import('../packages/local-agent/panel/src/cockpit-voice.js');
  assert.deepEqual(resolveVoiceCommand('Jarvis, abra o estoque, por favor.'),{kind:'navigate',view:'inventory'});
  assert.deepEqual(resolveVoiceCommand('Atualize o painel'),{kind:'refresh'});
  assert.deepEqual(resolveVoiceCommand('Fale o status'),{kind:'brief'});
  for(const phrase of ['execute código','mude o preço','abra estoque e publique anúncios','desabilitar segurança','abra constructor','https://example.org','JARVIS'])assert.equal(resolveVoiceCommand(phrase),null);
});

test('Director never invokes external vision even when both account fallbacks are enabled',async()=>{
 const external=[],local=[];
 const ctx=vm.createContext({visionRunning:false,automaticDiagnosisImage:async()=>({base64:'fixture'}),sameVisionContext:()=>true,visualContext:async()=>({}),callHttp:async(method)=>{if(method==='capture.vision.local'){local.push(method);return {ok:true,result:{ok:true,diagnosis:null,detectorStatus:'UNAVAILABLE'}};}external.push(method);throw Error('external call');},chrome:{storage:{local:{get:async()=>{external.push('storage');throw Error('external path');}}},tabs:{create:async()=>{external.push('tab');throw Error('external path');}}}});
 vm.runInContext(worker.slice(worker.indexOf('async function automaticVisualDiagnosis('),worker.indexOf('function sameVisionContext(')),ctx);
 const input={directorJobId:'job',accountId:'store-a',origin:root,pageKind:'seller_listings',layoutHash:'h',localOcr:true,automatic:true,apiFallback:true,diagnosis:'LABELS_CHANGED',rule:'SEMANTIC_GRID'};
 ctx.input=input;
 const result=await vm.runInContext('automaticVisualDiagnosis(input)',ctx);
 assert.equal(result.diagnosis,null);assert.equal(result.rule,null);assert.equal(result.automatic,false);assert.equal(result.apiFallback,false);assert.deepEqual(local,['capture.vision.local']);assert.deepEqual(external,[]);
 ctx.input={...input,localOcr:false};
 const noOcr=await vm.runInContext('automaticVisualDiagnosis(input)',ctx);
 assert.equal(noOcr.diagnosis,null);assert.deepEqual(external,[]);
});
test('Director visual hypothesis cannot enter commercial capture without independent confirmation',async()=>{
 let attempts=0;const info={accountId:'store-a',url:root,filterSignature:'period-a',pageKind:'seller_listings'};
 const ctx=vm.createContext({chrome:{tabs:{sendMessage:async()=>{attempts++;return {ok:true,snapshot:{...info,listings:[]}};}}},prepareVisualFallback:async()=>({...info}),automaticVisualDiagnosis:async()=>({diagnosis:'LABELS_CHANGED',rule:'SEMANTIC_GRID',directorAdvice:{state:'CONSULTED'}}),info});
 vm.runInContext(visionPreview,ctx);
 const result=await vm.runInContext("readCaptureWithVision(1,info,false,'job')",ctx);
 assert.equal(result.snapshot.listings.length,0);assert.equal(result.visionRecovery,undefined);assert.equal(attempts,3);assert.equal(result.visual.directorAdvice.state,'CONSULTED');
});

test('Director prefers a persisted reader after ordinary DOM fails, but returns only a candidate for field reconciliation',async()=>{
 const info={accountId:'store-a',url:root,filterSignature:'period-a',pageKind:'seller_listings',marketplace:'shopee'};
 const calls=[];
 const ctx=vm.createContext({info,chrome:{tabs:{sendMessage:async(_,m)=>{calls.push(m.visionProfile??'BASELINE');return {ok:true,snapshot:{...info,listings:m.visionProfile?[{listingId:'123456',sku:'sku',price:42}]:[],...(m.visionProfile?{visionProfile:m.visionProfile}:{})}};}}},prepareVisualFallback:async()=>({...info,layoutHash:'h',directorRule:{profile:'SEMANTIC_TABLE'}}),visualContext:async()=>({...info,layoutHash:'h'}),automaticVisualDiagnosis:async()=>{throw Error('model should not be called');}});
 vm.runInContext(visionPreview,ctx);
 const result=await vm.runInContext("readCaptureWithVision(1,info,false,'job')",ctx);
 assert.deepEqual(calls,['BASELINE','SEMANTIC_TABLE','SEMANTIC_TABLE']);
 assert.equal(result.directorRecovery.usedLearnedRule,true);
 assert.equal(result.directorRecovery.readerProfile,'SEMANTIC_TABLE');
 assert.equal(result.visionRecovery,undefined);
});
