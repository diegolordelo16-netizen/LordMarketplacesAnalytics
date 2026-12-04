/** Load the actual packaged MV3 extension in an isolated Chromium profile. */
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
assert.ok(process.env.LORD_PLAYWRIGHT_MODULE,'LORD_PLAYWRIGHT_MODULE is required');
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const profile=mkdtempSync(join(tmpdir(),'lord-extension-e2e-'));
const extension=resolve('dist/extension');
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
let context,child;
const data=mkdtempSync(join(tmpdir(),'lord-extension-service-'));
try{
 context=await chromium.launchPersistentContext(profile,{...(process.env.LORD_CHROMIUM_PATH?{executablePath:process.env.LORD_CHROMIUM_PATH}:{channel:'chromium'}),headless:true,ignoreDefaultArgs:['--disable-extensions'],args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
 const id=new URL(worker.url()).host;
 const manifest=JSON.parse(readFileSync(join(extension,'manifest.json'),'utf8'));
 // The installed manifest's real extension ID is the only allowed origin.
 writeFileSync(join(data,'extension-id.txt'),id);
 child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']});
 child.stdout.resume();child.stderr.resume();
 const portFile=join(data,'port.txt');
 for(let i=0;i<150&&!existsSync(portFile);i++){if(child.exitCode!==null)throw Error('service exited');await sleep(200);}
 assert.ok(existsSync(portFile),'isolated service did not start');
 const port=Number(readFileSync(portFile,'utf8')),origin='http://127.0.0.1:'+port;
 const token=(await (await fetch(origin+'/api/token',{headers:{'sec-fetch-site':'same-origin'}})).json()).result.token;
 const page=await context.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.setViewportSize({width:390,height:844});
 await page.goto('chrome-extension://'+id+'/panel/panel.html');
 assert.equal(await page.locator('#version').innerText(),'v'+manifest.version);
 // Exercise the same manual credentials flow shown in the field report.
 await page.locator('#manual-port').fill(String(port));
 await page.locator('#manual-token').fill(token);
 await page.locator('#manual-save').click();
 await page.waitForFunction(()=>document.querySelector('#manual-out')?.textContent?.includes('sinal de vida confirmado'),{},{timeout:60000});
 const status=async(t)=> (await (await fetch(origin+'/api/prestart/extension',{headers:{authorization:'Bearer '+t}})).json()).result;
 const first=await status(token);
 assert.equal(first.connected,true);assert.equal(first.diagnosis.version,manifest.version);
 assert.equal(first.diagnosis.http.port,port);
 // Revoke the old session for real. Recovery must obtain the new token from the
 // trusted service and report another accepted heartbeat without manual intervention.
 const rotated=await (await fetch(origin+'/api/token/rotate',{method:'POST',headers:{origin,authorization:'Bearer '+token}})).json();
 assert.equal(rotated.ok,true);assert.notEqual(rotated.result.token,token);
 const report=await page.evaluate(()=>new Promise(resolve=>chrome.runtime.sendMessage({type:'MI_CALL',method:'mi.diagnose'},resolve)));
 assert.equal(report.ok,true);assert.equal(report.result.heartbeat.ok,true);assert.equal(report.result.http.authenticated,true);
 assert.equal((await status(rotated.result.token)).connected,true);
 assert.equal((await fetch(origin+'/api/prestart/extension',{headers:{authorization:'Bearer '+token}})).status,401);
 // Regression of the reported seller-summary issue: use an isolated synthetic
 // seller site, actual packaged content script/worker and actual local SQLite.
 // No external marketplace request or real account data is involved.
 const sellerOrigin='https://vendedores.mercadolivre.com.br';
 await context.route(sellerOrigin+'/**',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/anuncios'){await route.fulfill({status:302,headers:{location:sellerOrigin+'/resumo'}});return;}
   const sales=pathname==='/vendas';
   const body=sales
     ? '<main><h1>Vendas</h1><div><span>Pedidos confirmados</span><strong>7</strong></div></main>'
     : '<main><h1>Resumo</h1><div id="metrics"></div><nav><button type="button" data-route="/vendas">Vendas</button></nav></main><script>setTimeout(()=>{document.querySelector("#metrics").innerHTML=\'<section><h3>Vendas brutas</h3><div><strong>R$ 14.321</strong><span>▲ 42%</span></div><p>Últimos 7 dias</p></section>\';},2200)</script>';
   await route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8"></head><body><header><button data-testid="user-name">Loja CI Autônoma</button></header>'+body+'</body></html>'});
 });
 const seller=await context.newPage();
 await seller.goto(sellerOrigin+'/resumo#menu-user');
 const collection=await page.evaluate(()=>new Promise(resolve=>chrome.runtime.sendMessage({type:'MI_CALL',method:'capture.discoverSellerTabs',payload:{marketplace:'mercado_livre',scan:true}},resolve)));
 assert.equal(collection?.ok,true,JSON.stringify(collection));
 const outcome=collection.result.outcomes.find(o=>o.accountHandle==='Loja CI Autônoma');
 assert.ok(outcome?.accountId,JSON.stringify(collection));
 assert.ok(outcome.pagesSucceeded>=2,JSON.stringify(outcome));
 const db=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
 try{
   const snapshots=db.prepare('SELECT page_kind,metrics_json,evidence_json FROM account_snapshots WHERE account_id=?').all(outcome.accountId);
   const summary=snapshots.find(r=>r.page_kind==='seller_dashboard');
   const orders=snapshots.find(r=>r.page_kind==='seller_orders');
   assert.equal(JSON.parse(summary?.metrics_json??'{}').gmv,14321);
   assert.match(JSON.parse(summary.evidence_json).gmv,/Últimos 7 dias/i);
   assert.equal(JSON.parse(orders?.metrics_json??'{}').orders,7);
   const runs=db.prepare('SELECT records_written FROM data_source_runs WHERE account_id=? AND records_written>0').all(outcome.accountId);
   assert.ok(runs.length>=2,'Successful navigation must persist actual records');
 }finally{db.close();}
 await seller.close();
 // The actual dashboard button must queue a second scan without a seller tab.
 const dashboard=await context.newPage();
 await dashboard.goto(origin+'/app');
 await dashboard.locator('.workspace-directory').waitFor();
 await dashboard.keyboard.press('Control+k');
 await dashboard.locator('#nav-search').fill('extensao');
 await dashboard.locator('#nav-result-items [data-view=browserSync]').click();
 const queued=dashboard.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='sync.createAll');
 await dashboard.locator('[data-act=browser-sync-all-now]').click();
 const request=await (await queued).json();
 assert.equal(request.ok,true,JSON.stringify(request.error??request));
 const batchId=request.result.batchId;
 // Trigger the actual alarm handler's routine without waiting a full minute.
 await context.serviceWorkers()[0].evaluate(()=>processScheduledSyncs());
 const resultDb=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
 try{
   let result;
   for(let i=0;i<120;i++){
     result=resultDb.prepare('SELECT status,pages_succeeded FROM sync_batch_accounts WHERE batch_id=? AND account_id=?').get(batchId,outcome.accountId);
     if(['COMPLETED','PARTIAL','FAILED','SKIPPED'].includes(result?.status))break;
     await sleep(500);
   }
   assert.equal(result?.status,'COMPLETED',JSON.stringify(result));
   assert.equal(result.pages_succeeded,2);
   const runs=resultDb.prepare('SELECT page_url,status FROM sync_batch_page_runs WHERE batch_id=? AND account_id=?').all(batchId,outcome.accountId);
   assert.equal(runs.length,2);
   assert.ok(runs.every(r=>r.status==='COMPLETED'&&r.page_url.startsWith(sellerOrigin+'/')));
 }finally{resultDb.close();}
 // Public search fixture: real extension reads DOM and persists the observations.
 await context.route('https://lista.mercadolivre.com.br/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html lang="pt-BR"><meta charset="UTF-8"><body><ul><li class="ui-search-layout__item"><a href="https://produto.mercadolivre.com.br/MLB-123456-capacete"><h2 class="poly-component__title">Capacete CI Marca A</h2></a><span class="andes-money-amount">R$ 199,90</span><span>+100 vendidos</span><span>Patrocinado</span></li><li class="ui-search-layout__item"><a href="https://produto.mercadolivre.com.br/MLB-123457-capacete"><h2 class="poly-component__title">Capacete CI Marca B</h2></a><span class="andes-money-amount">R$ 249,90</span><span>+1 mil vendidos</span><span>4,8 de 5</span><span>30 avaliações</span></li></ul></body></html>'}));
 await dashboard.locator('#account').selectOption(outcome.accountId);
 await dashboard.keyboard.press('Control+k');
 await dashboard.locator('#nav-search').fill('concorr');
 await dashboard.locator('#nav-result-items [data-view=competition]').click();
 await dashboard.locator('#autocomp-title').fill('Capacete CI');
 await dashboard.locator('#autocomp-brand').fill('Marca');
 const researched=dashboard.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='competitor.autonomous'&&r.request().postDataJSON()?.payload?.action==='enqueue');
 await dashboard.locator('[data-act=autocomp-research]').click();
 assert.equal((await (await researched).json()).ok,true);
 await context.serviceWorkers()[0].evaluate(()=>dashboardCompetitorTick());
 const competitionDb=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
 try{
   let job;
   for(let i=0;i<120;i++){
     job=competitionDb.prepare('SELECT * FROM competitor_autonomous_jobs WHERE account_id=? ORDER BY created_at DESC LIMIT 1').get(outcome.accountId);
     if(['OBSERVED','NOT_VERIFIED'].includes(job?.status))break;
     await sleep(500);
   }
   assert.equal(job?.status,'OBSERVED',JSON.stringify(job));
   const rows=competitionDb.prepare('SELECT sold_lower_bound,observed_order FROM competitor_public_search_observations WHERE own_product_id=? ORDER BY sold_lower_bound DESC').all(job.own_product_id);
   assert.deepEqual(rows.map(r=>[r.sold_lower_bound,r.observed_order]),[[1000,2],[100,1]]);
 }finally{competitionDb.close();}
 await dashboard.locator('[data-act=autocomp-refresh]').click();
 await dashboard.getByText('+1 mil vendidos',{exact:true}).waitFor();
 console.log('DASHBOARD_COMPETITOR_EVIDENCE actual dashboard, browser search, persisted sales evidence and ranking PASS');
 // Search and detail analysis from Cockpit, through the real packaged extension.
 const benchRival='https://produto.mercadolivre.com.br/MLB-123465-capacete-norisk-_JM';
 const benchOwn='https://produto.mercadolivre.com.br/MLB-123466-capacete-proprio-_JM';
 const benchOwnAlias=benchOwn.replace('capacete-proprio','segundo-titulo');
 const titleOnly='https://produto.mercadolivre.com.br/MLB-123468-capacete-sem-ean-_JM';
 const wrongCode='https://produto.mercadolivre.com.br/MLB-123469-capacete-ean-divergente-_JM';
 const gtin='7891234567895', wrongGtin='7891234567888';
 const order=[];
 await context.route('https://lista.mercadolivre.com.br/'+gtin,route=>{
   order.push('ean');
   return route.fulfill({status:200,contentType:'text/html; charset=UTF-8',body:
    '<ul><li class="ui-search-layout__item"><a href="'+benchRival+'"><h2 class="poly-component__title">Capacete Razor Rival</h2></a></li>'+
    '<li class="ui-search-layout__item"><a href="'+wrongCode+'"><h2 class="poly-component__title">EAN divergente</h2></a></li></ul>'});
 });
 await context.route('https://lista.mercadolivre.com.br/capacete-norisk',route=>{order.push('title');return route.fulfill({status:200,contentType:'text/html; charset=UTF-8',body:
  '<ul><li class="ui-search-layout__item"><a href="'+benchRival+'"><h2 class="poly-component__title">Capacete Razor Rival</h2></a><span>+500 vendidos</span></li>'+
  '<li class="ui-search-layout__item"><a href="'+benchOwnAlias+'"><h2 class="poly-component__title">Capacete Norisk duplicado</h2></a><span>+1000 vendidos</span></li>'+
  '<li class="ui-search-layout__item"><a href="https://produto.mercadolivre.com.br/MLB-123467-outro-_JM"><h2 class="poly-component__title">Capacete anunciado como Norisk</h2></a><span>+900 vendidos</span></li>'+
  '<li class="ui-search-layout__item"><a href="'+titleOnly+'"><h2 class="poly-component__title">Capacete sem EAN</h2></a></li></ul>'});});
 const falseNorisk='https://produto.mercadolivre.com.br/MLB-123467-outro-_JM';
 for(const [uri,title,desc,brand] of [[benchRival,'Capacete Razor Rival','Como medir com fita métrica. Acompanha viseira.','Norisk'],[benchOwn,'Capacete Norisk próprio','Capacete com fecho.','Norisk'],[benchOwnAlias,'Capacete Norisk duplicado','Capacete com fecho.','Norisk'],[falseNorisk,'Capacete anunciado como Norisk','Capacete outra marca.','LS2'],[titleOnly,'Capacete sem EAN','Outra referência.','Norisk'],[wrongCode,'EAN divergente','Outro código.','Norisk']]){
   await context.route(uri,route=>route.fulfill({status:200,contentType:'text/html; charset=UTF-8',body:
    '<main id="root-app"><section class="ui-pdp-main-container"><h1 class="ui-pdp-title">'+title+'</h1>'+
    '<p class="ui-pdp-description__content">'+desc+'</p><section class="ui-pdp-gallery"><button aria-label="Imagem 1 de 4">Foto</button>'+
    (uri===benchRival?'<button aria-label="Reproduzir vídeo">Clipe</button>':'')+'</section>'+
    '<div class="ui-pdp-subtitle">Novo | '+(uri===benchRival?'+500':'+100')+' vendidos</div>'+
    '<a class="ui-pdp-seller-summary__link">'+(uri===benchRival?'Vendido por Moto Exemplo':'Minha Loja')+'</a>'+
    '<div class="ui-pdp-review__rating">4,8</div><div class="ui-pdp-review__amount">(1.234)</div>'+
    '<div class="ui-pdp-price"><div class="ui-pdp-price__second-line">R$ 649,90</div><div class="ui-pdp-price__subtitles">R$ '+
    (uri===benchRival?'589,90':'599,90')+' no Pix</div></div>'+
    '<table><tr><th>Marca</th><td>'+brand+'</td></tr><tr><th>Modelo</th><td>Razor Monocolor</td></tr>'+
    '<tr><th>Cor</th><td>Preto Fosco</td></tr><tr><th>Tamanho</th><td>58</td></tr><tr><th>Grafismo</th><td>Monocolor</td></tr><tr><th>Formato de venda</th><td>Unidade</td></tr>'+
    ([benchOwn,benchRival,wrongCode].includes(uri)?'<tr><th>Código universal</th><td>'+(uri===wrongCode?wrongGtin:gtin)+'</td></tr>':'')+'</table></section></main>'}));
 }
 await dashboard.keyboard.press('Control+k');
 await dashboard.locator('#nav-search').fill('cockpit');
 await dashboard.locator('#nav-result-items [data-view=exec]').click();
 await dashboard.locator('#cockpit-bench-product').fill('Capacete Norisk | marca: Norisk');
 await dashboard.locator('#cockpit-bench-own').fill(benchOwn);
 await dashboard.locator('#cockpit-bench-gtin').fill(gtin);
 await dashboard.getByRole('button',{name:'Buscar e analisar',exact:true}).click();
 await dashboard.getByText('Na fila.',{exact:false}).waitFor({timeout:10000});
 await context.serviceWorkers()[0].evaluate(()=>cockpitBenchmarkTick());
 const bench=dashboard.locator('#cockpit-benchmark-out');
 await bench.getByText('O que revisar primeiro',{exact:true}).waitFor({timeout:15000});
 assert.deepEqual(order,['ean','title']);
 assert.match(await bench.innerText(),/2 fichas confirmadas/);
 assert.match(await bench.innerText(),/1 ficha confirmou o código/);
 assert.match(await bench.innerText(),/Capacete sem EAN/);
 assert.doesNotMatch(await bench.innerText(),/EAN divergente/);
 assert.equal(await bench.locator('summary').filter({hasText:'Capacete Razor Rival'}).count(),1);
 assert.match(await bench.innerText(),/Capacete Razor Rival/);
 assert.doesNotMatch(await bench.innerText(),/Capacete anunciado como Norisk|Capacete Norisk duplicado/);
 assert.match(await bench.innerText(),/1 de outra marca; 0 sem confirmação de marca/);
 await bench.locator('summary').filter({hasText:'Capacete Razor Rival'}).click();
 assert.match(await bench.innerText(),/Sinal de clipe verificado/);
 assert.match(await bench.innerText(),/fita métrica/);
 assert.match(await bench.innerText(),/Moto Exemplo/);
 assert.match(await bench.innerText(),/Minha Loja/);
 assert.match(await bench.innerText(),/Mais barato só no Pix/);
 assert.match(await bench.innerText(),/1.234 avaliações/);
 assert.match(await bench.innerText(),/\+100 vendidos/);
 assert.equal(await bench.locator('.cockpit-offer-alert').count(),0);
 await bench.screenshot({path:join(output,'cockpit-benchmark.png')});
 console.log('COCKPIT_BENCHMARK_EVIDENCE actual browser, packaged extension, public fixtures, comparison and SQLite PASS');
 await dashboard.close();
 console.log('DASHBOARD_AUTONOMOUS_SCAN_EVIDENCE dashboard action, queued request, automatic portal opening, menu route discovery and two persisted page runs PASS');
 console.log('AUTONOMOUS_CAPTURE_EVIDENCE actual extension DOM, delayed seller summary, navigation, IPC and persisted SQLite rows PASS');
 // Radar: public Portuguese fixtures based on visible storefront/detail markup.
 const mlStore='https://lista.mercadolivre.com.br';
 const mlDetail='https://produto.mercadolivre.com.br';
 const mlCatalog='https://www.mercadolivre.com.br';
 const storeFixture='/loja/race-tech';
 const mlOffer=mlDetail+'/MLB-123456-capacete-ci-_JM';
 const catalogPdp=mlCatalog+'/capacete-ci/p/MLB123460';
 const card=(url,title,sold)=>'<article class="poly-card"><a class="poly-component__title" href="'+url+'">'+title+'</a><span class="poly-component__seller">Loja pública CI</span><div class="poly-price__current"><span class="andes-money-amount poly-price__amount"><span class="andes-money-amount__fraction">329</span><span class="andes-money-amount__cents">49</span></span></div><div class="poly-component__review-compacted"><span class="polylabel-label">4.8</span><span class="polylabel-label">| '+sold+'</span></div></article>';
 const publicHtml=body=>({status:200,contentType:'text/html',body:'<!doctype html><html lang="pt-BR"><meta charset="UTF-8"><body>'+body+'</body></html>'});
 await context.route(mlStore+'/loja/race-tech',route=>route.fulfill(publicHtml(card(mlOffer+'?user=drop-me','Capacete da Loja CI','+100 vendidos')+card(catalogPdp+'#wid=MLB123456','Capacete em Catálogo CI','+500 vendidos'))));
 await context.route(mlDetail+'/**',route=>route.fulfill(publicHtml('<header class="ui-pdp-header"><h1 class="ui-pdp-title">Capacete da Loja CI</h1><span class="ui-pdp-subtitle" aria-label="Novo. Mais de 100 vendidos">Novo | +100 vendidos</span><span class="ui-pdp-review__rating">4.9</span></header><div class="ui-pdp-price__second-line"><span class="andes-money-amount" aria-label="439 reais">R$ 439</span></div><a class="ui-pdp-seller-summary__link" href="https://www.mercadolivre.com.br/loja/loja-ci">Loja pública CI</a><a class="ui-pdp-outside_variations__thumbnails__item--SELECTED" aria-label="Botón 1 de 4, Selecionado, 56">56</a><section class="ui-pdp-gallery"><button aria-label="Reproduzir vídeo" class="clip-icon">Clipe</button></section><aside>+10 mil vendas da loja</aside>')));
 await context.route('https://shopee.com.br/search?keyword=capacete',route=>route.fulfill(publicHtml('<div data-sqe="item"><a href="/product/100/200"><span data-sqe="name">Capacete Shopee CI</span></a><span data-sqe="shop-name">Loja Shopee</span><span data-sqe="price">R$ 289,90</span><span data-sqe="sold">17 vendidos nos últimos 30 dias</span><span data-sqe="rating">4,7</span></div>')));
 const market=await context.newPage();
 const readRadar=async url=>{
   await market.goto(url);await market.bringToFront();
   await page.locator('#public-radar-read').evaluate(button=>button.click());
   await page.locator('#public-radar-current article').first().waitFor();
 };
 await readRadar(mlStore+storeFixture);
 const radarListing=page.locator('#public-radar-current article').filter({hasText:'Capacete da Loja CI'});
 const radarCatalog=page.locator('#public-radar-current article').filter({hasText:'Capacete em Catálogo CI'});
 assert.match(await radarListing.innerText(),/Loja pública CI[\s\S]*\+100 vendidos[\s\S]*329,49[\s\S]*4,8/);
 assert.equal(await radarListing.getByRole('link').getAttribute('href'),mlOffer);
 assert.match(await radarCatalog.innerText(),/Catálogo; não atribuir vendas ao lojista[\s\S]*Loja: Não exibido[\s\S]*\+500 vendidos/);
 assert.equal(await radarCatalog.getByRole('button',{name:'Comparar com o meu'}).isDisabled(),true);
 await radarListing.getByRole('button',{name:'Acompanhar'}).evaluate(button=>button.click());
 await page.locator('#public-radar-status').getByText('Observação salva.',{exact:false}).waitFor();
 await page.reload();await market.bringToFront();
 await page.locator('#public-radar-history summary').getByText('Capacete da Loja CI',{exact:false}).waitFor({state:'attached'});
 await readRadar(mlOffer+'?attributes=HELMET_SIZE%3ANTY%3D');
 assert.match(await radarListing.innerText(),/100 vendidos[\s\S]*439,00[\s\S]*4,9[\s\S]*Sinalizado na galeria[\s\S]*56/);
 assert.doesNotMatch(await radarListing.innerText(),/10 mil/);
 const ownProduct=await page.evaluate(async accountId=>await chrome.runtime.sendMessage({type:'MI_CALL',method:'competitor.ownProduct.upsert',payload:{accountId,marketplace:'mercado_livre',title:'Capacete Race de Teste'} }),outcome.accountId);
 assert.equal(ownProduct?.ok,true,JSON.stringify(ownProduct));
 await page.locator('#comp-refresh').click();
 await page.locator('#comp-account').selectOption(outcome.accountId);
 await page.locator('#comp-product').selectOption(ownProduct.result.id);
 await radarListing.getByRole('button',{name:'Comparar com o meu'}).evaluate(button=>button.click());
 assert.match(await page.locator('#public-radar-comparison').innerText(),/O preço observado não será enviado/);
 await page.getByRole('button',{name:'Enviar como candidato pendente'}).evaluate(button=>button.click());
 await page.locator('#public-radar-status').getByText('Candidato encaminhado.',{exact:false}).waitFor();
 const radarDb=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
 try{
   const relation=radarDb.prepare('SELECT c.external_id,c.price_cents,r.status FROM competitor_candidates c JOIN competitor_relations r ON r.candidate_id=c.id WHERE c.own_product_id=?').get(ownProduct.result.id);
   assert.deepEqual({...relation},{external_id:'MLB123456',price_cents:null,status:'PENDENTE'});
 }finally{radarDb.close();}
 await readRadar('https://shopee.com.br/search?keyword=capacete');
 assert.match(await page.locator('#public-radar-current').innerText(),/Capacete Shopee CI[\s\S]*17 vendidos nos últimos 30 dias[\s\S]*289,90[\s\S]*4,7/);
 await market.close();
 console.log('PUBLIC_RADAR_EVIDENCE packaged MV3, storefront/listing/catalog/Shopee fixtures, local retention, and pending real SQLite relation PASS');
 // Do not place credentials in the screenshot artifact.
 await page.locator('#manual-token').fill('');
 await page.locator('#section-search').fill('agente');
 await page.locator('#section-go').click();
 await page.getByRole('heading',{name:'Agente autônomo de navegação',exact:true}).waitFor();
 assert.equal(await page.locator('#agent-state').getAttribute('aria-live'),'polite');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Extension must fit a 390px panel');
 assert.deepEqual(errors,[],'Uncaught extension panel JavaScript errors');
 await page.screenshot({path:join(output,'extension-agent.png')});
 console.log('Packaged MV3 extension: real authenticated heartbeat, token rotation recovery, panel version, section search and narrow layout passed');
}finally{
 await context?.close();if(child&&child.exitCode===null){child.kill();await new Promise(resolve=>{child.once('exit',resolve);setTimeout(resolve,3000);});}rmSync(profile,{recursive:true,force:true});rmSync(data,{recursive:true,force:true});
}
