
/** Chromium end-to-end against the built local service, using an isolated temporary SQLite DB.
 * No marketplace account, external API or production credential is used. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
const playwrightPath=process.env.LORD_PLAYWRIGHT_MODULE;
assert.ok(playwrightPath,'LORD_PLAYWRIGHT_MODULE is required');
const {chromium}=await import(pathToFileURL(playwrightPath).href);
const data=mkdtempSync(join(tmpdir(),'lord-browser-e2e-'));
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{
  env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']
});
let browser, page, processError;
child.on('error',error=>{processError=error;});
child.stdout.resume();child.stderr.resume();
try{
  const portFile=join(data,'port.txt');
  for(let attempt=0;attempt<150&&!existsSync(portFile);attempt++){
    if(processError)throw processError;
    if(child.exitCode!==null)throw Error('Local service exited: '+child.exitCode);
    await sleep(200);
  }
  assert.ok(existsSync(portFile),'Local service port was not written');
  const origin='http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'));
  browser=await chromium.launch({headless:true});
  page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.addInitScript(()=>{
    window.__boardVoice={calls:[],stopped:0,local:true};
    const fixture=window.__boardVoice;
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
      speaking:false,pending:false,getVoices:()=>[
        {name:'Remota',lang:'pt-BR',localService:false,default:true},
        ...(fixture.local?[{name:'Fixture local',lang:'pt-BR',localService:true}]:[]),
      ],
      speak(utterance){fixture.calls.push({lang:utterance.lang,local:utterance.voice?.localService,rate:utterance.rate,text:utterance.text});},
      cancel(){fixture.stopped++;},
    }});
    Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:class{constructor(text){this.text=text;}}});
    window.__boardRecognition={starts:0,aborts:0,available:'available'};
    class LocalRecognition {
      get processLocally(){return this.local;}
      set processLocally(value){this.local=value;}
      static async available(options){window.__boardRecognition.options=options;return window.__boardRecognition.available;}
      start(){window.__boardRecognition.starts++;window.__boardRecognition.active=this;this.onstart?.();}
      abort(){window.__boardRecognition.aborts++;}
    }
    Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:LocalRecognition});

  });
  await page.goto(origin+'/app');
  await page.locator('.workspace-directory').waitFor();
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
  assert.equal(await page.locator('.workspace-module').count(),56);
  assert.equal(await page.evaluate(()=>window.__boardVoice.calls.length),0,'No autoplay');
  await page.getByRole('button',{name:'Ouvir briefing',exact:true}).click();
  const spoken=await page.evaluate(()=>window.__boardVoice.calls[0]);
  assert.equal(spoken.lang,'pt-BR');assert.equal(spoken.local,true);assert.equal(spoken.rate,.91);
  assert.match(spoken.text,/Central de bordo do Lord Analytics/);
  await page.getByRole('button',{name:'Parar briefing',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__boardVoice.stopped),1);
  await page.evaluate(()=>{window.__boardVoice.local=false;});
  await page.getByRole('button',{name:'Ouvir briefing',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__boardVoice.calls.length),1,'Do not fall back to a remote voice');
  assert.match(await page.locator('.lord-voice-status').innerText(),/voz local/);
  assert.ok(await page.locator('.lord-voice-transcript').isVisible());

  const mic=page.getByRole('button',{name:'Dar comando',exact:true});
  await mic.click();
  assert.equal(await page.evaluate(()=>window.__boardRecognition.starts),0,'No microphone until explicitly requested');
  await page.getByRole('button',{name:'Falar agora',exact:true}).click();
  await page.getByText('Ouvindo um comando…',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>({options:window.__boardRecognition.options,local:window.__boardRecognition.active.processLocally})),{options:{langs:['pt-BR'],processLocally:true},local:true});
  await page.evaluate(()=>window.__boardRecognition.active.onresult({resultIndex:0,results:[{isFinal:true,0:{transcript:'Jarvis, abra o estoque.'}}]}));
  await page.locator('#view[data-render-view=inventory][data-render-state=ready]').waitFor();
  assert.equal(await page.locator('#lord-command-dialog').isVisible(),false);
  await mic.click();
  await page.locator('#lord-command-dialog input').fill('publique todos os anúncios');
  await page.getByRole('button',{name:'Executar comando',exact:true}).click();
  await page.getByText('Não reconheci um comando disponível.',{exact:false}).waitFor();
  assert.equal(await page.locator('#view').getAttribute('data-render-view'),'inventory');
  await page.locator('#lord-command-dialog input').fill('abrir painel');
  await page.getByRole('button',{name:'Executar comando',exact:true}).click();
  await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();

  assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark','New users get the cockpit theme');
  assert.ok(await page.locator('.exec-hero img').evaluate(img=>img.complete&&img.naturalWidth>0),'Cockpit art must be served locally');
  assert.deepEqual(await page.locator('.lord-cockpit-links [data-view]').evaluateAll(nodes=>nodes.map(n=>n.dataset.view)),['finance','inventory','ads','agents']);
  await page.getByRole('button',{name:'Buscar módulo',exact:true}).click();
  assert.equal(await page.locator('#nav-search').evaluate(el=>el===document.activeElement),true);
  await page.locator('#nav-search').fill('taxas');
  assert.ok(await page.locator('#nav-result-items [data-view=finance]').isVisible());
  await page.locator('#nav-search').press('Escape');
  await page.locator('.lord-cockpit-link[data-view=finance]').click();
  await page.locator('#view[data-render-view=finance][data-render-state=ready]').waitFor();

  const profit = page.locator('#lord-profit-form');
  const profitSubmit = profit.getByRole('button', { name: 'Simular Lord Profit' });
  await profitSubmit.click();
  assert.match(await profit.getByRole('status').innerText(), /Comissão/);
  await profit.locator('[name=commission]').fill('15');
  await profit.locator('[name=fixedFee]').fill('5');
  await profit.locator('[name=sku]').fill('=1+1');
  await profitSubmit.click();
  assert.match(await profit.getByRole('row', { name:/Contribuição por venda direta/ }).innerText(), /75,92/);
  await profit.getByRole('button', { name:'Salvar cenário neste navegador' }).click();
  assert.match(await profit.getByRole('status').innerText(), /Cenário salvo/);
  const [profitCsv] = await Promise.all([
    page.waitForEvent('download'), profit.getByRole('button', { name:'Exportar CSV' }).click(),
  ]);
  const profitCsvText = readFileSync(await profitCsv.path(), 'utf8');
  assert.ok(profitCsvText.includes(`"SKU";"'=1+1"`));
  assert.match(profitCsvText, /75,92/);
  await profit.locator('[name=commission]').fill('10');
  await profit.getByRole('button', { name:'Carregar último cenário' }).click();
  assert.equal(await profit.locator('[name=commission]').inputValue(), '15');
  assert.match(await profit.getByRole('row', { name:/Contribuição por venda direta/ }).innerText(), /75,92/);
  await profit.locator('[name=mode]').selectOption('v15');
  assert.equal(await profit.locator('[name=fixedFee]').isDisabled(), true);
  await profitSubmit.click();
  assert.ok(await profit.getByRole('row', { name:/^TikTok Shop/ }).isVisible());

  await page.locator('#nav-groups [data-view=exec]').click();
  await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
  assert.equal(await page.locator('.lord-widget').count(),8);
  assert.ok(await page.locator('[data-opp-results]').isVisible());
  await page.locator('#exec-compare-days').selectOption('30');
  await page.locator('[data-act=exec-filter]').click();
  await page.locator('.lord-widget').first().waitFor({state:'attached'});
  await page.getByRole('button',{name:'Personalizar',exact:true}).click();
  await page.locator('[data-custom=theme]').selectOption('dark');
  assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark');
  await page.locator('[data-custom=preset]').selectOption('finance');
  assert.equal(await page.locator('.lord-widget').first().getAttribute('data-widget'),'financial');
  await page.locator('[data-widget-key=history] [data-pref=visible]').uncheck();
  assert.equal(await page.locator('.lord-widget[data-widget=history]').isVisible(),false);
  await page.locator('[data-widget-key=financial] [data-pref=compact]').check();
  assert.ok(await page.locator('.lord-widget[data-widget=financial].compact').isVisible());
  await page.locator('[data-widget-key=financial] [data-move=down]').click();
  assert.equal(await page.locator('.lord-widget').first().getAttribute('data-widget'),'extra');
  const favorite=page.locator('.workspace-module[data-view=agents]').locator('..');
  await favorite.locator('xpath=ancestor::details[1]/summary').click();
  await favorite.locator('.lord-star').click();
  assert.equal(await favorite.locator('.lord-star').getAttribute('aria-pressed'),'true');
  await page.locator('[data-custom=layout-name]').fill('Financeiro semanal');
  await page.locator('[data-custom=accent]').selectOption('teal');
  await page.locator('[data-custom=layout-store]').click();
  const response=page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method==='ui.preferences.set');
  await page.locator('[data-custom=save]').click();
  assert.equal((await (await response).json()).ok,true);
  await page.getByText('Preferências carregadas.',{exact:true}).waitFor();
  await page.reload();
  await page.locator('.lord-widget').first().waitFor({state:'attached'});
  assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark');
  assert.equal(await page.locator('.lord-widget[data-widget=history]').isVisible(),false);
  assert.equal(await page.locator('.lord-widget').first().getAttribute('data-widget'),'extra');
  assert.ok(await page.locator('.lord-quick [data-view=agents]').isVisible());
  assert.equal(await page.locator('html').getAttribute('data-lord-accent'),'teal');
  await page.getByRole('button',{name:'Personalizar',exact:true}).click();
  await page.locator('[data-custom=layout-choice]').selectOption('Financeiro semanal');
  await page.locator('[data-custom=preset]').selectOption('marketing');
  await page.locator('[data-custom=theme]').selectOption('light');
  await page.locator('[data-custom=accent]').selectOption('blue');
  await page.locator('[data-custom=layout-load]').click();
  await page.locator('.lord-widget').first().waitFor({state:'attached'});
  assert.equal(await page.locator('#exec-compare-days').inputValue(),'30');
  assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark');
  assert.equal(await page.locator('html').getAttribute('data-lord-accent'),'teal');
  assert.equal(await page.locator('.lord-widget').first().getAttribute('data-widget'),'extra');
  await page.getByRole('button',{name:'Personalizar',exact:true}).click();
  await page.getByRole('heading',{name:'Diagnósticos automáticos — 30 dias completos',exact:true}).waitFor();
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:join(output,'dashboard-dark.png'),fullPage:true});
  await page.getByRole('button',{name:'Modo foco',exact:true}).click();
  assert.equal(await page.locator('.sidebar').isVisible(),false);
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#nav-search').evaluate(el=>el===document.activeElement),true);
  await page.locator('#nav-search').fill('agentes de ia');
  await page.locator('#nav-result-items [data-view=agents]').click();
  await page.getByRole('heading',{name:'Central de inteligência artificial',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Supervisão operacional de tarefas',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Agente de navegação — eventos e decisões registrados',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Decisões de roteamento e fallback',exact:true}).waitFor();
  await page.keyboard.press('Control+k');
  await page.locator('#nav-search').fill('financeiro');
  assert.ok(await page.locator('#nav-result-items [data-view=finance]').isVisible());
  await page.locator('#nav-result-items [data-view=finance]').click();
  await page.locator('#view-title').filter({hasText:'Financeiro'}).waitFor();
  await page.keyboard.press('Control+k');
  await page.locator('#nav-search').fill('visao executiva');
  await page.locator('#nav-result-items [data-view=exec]').click();
  await page.locator('.workspace-directory').waitFor();
  await page.getByRole('button',{name:'Personalizar',exact:true}).click();
  await page.locator('[data-custom=reset]').click();
  await page.locator('[data-custom=save]').click();
  await page.getByText('Preferências carregadas.',{exact:true}).waitFor();
  // Seed only the isolated temporary database. All UI writes go through real IPC.
  const fixture=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  try{
    fixture.exec('PRAGMA busy_timeout=5000;');
    const at=new Date().toISOString();
    fixture.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run('premium-e2e','mercado_livre','seller-premium','Loja CI','ci',1,1,1,at,at);
    fixture.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('premium-director-listing','premium-e2e','mercado_livre','MLB123456789','Anúncio Director CI','ACTIVE',at,at);
    fixture.prepare('INSERT INTO agent_runs(id,agent_key,account_id,started_at,status) VALUES(?,?,?,?,?)').run('premium-run','seo_demand','premium-e2e',at,'OK');
    fixture.prepare('INSERT INTO agent_recommendations(id,agent_run_id,account_id,diagnosis,evidence_json,confidence,status,created_at) VALUES(?,?,?,?,?,?,?,?)').run('premium-opp','premium-run','premium-e2e','Oportunidade sintética CI','[]',.8,'PROPOSTA',at);
  }finally{fixture.close();}
  await page.reload();
  await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
  const opportunity=page.locator('.lord-opportunity').filter({hasText:'Oportunidade sintética CI'});
  await opportunity.getByText('Classificação pessoal',{exact:true}).click();
  await opportunity.locator('[data-opp-field=priority]').selectOption('HIGH');
  await opportunity.locator('[data-opp-field=category]').fill('SEO CI');
  await page.locator('[data-opp-query]').fill('não corresponde');
  await page.locator('[data-opp-query]').clear();
  assert.equal(await opportunity.locator('[data-opp-field=priority]').inputValue(),'HIGH');
  assert.equal(await opportunity.locator('[data-opp-field=category]').inputValue(),'SEO CI');
  const classificationResponse=page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method==='agent.opportunity.classify');
  await opportunity.getByRole('button',{name:'Salvar classificação',exact:true}).click();
  const classified=await (await classificationResponse).json();
  assert.equal(classified.ok,true,JSON.stringify(classified.error??classified));
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
  await page.reload();
  await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
  await opportunity.getByText('Classificação pessoal',{exact:true}).click();
  assert.equal(await opportunity.locator('[data-opp-field=priority]').inputValue(),'HIGH');
  assert.equal(await opportunity.locator('[data-opp-field=category]').inputValue(),'SEO CI');
  await opportunity.locator('[data-opp-field=category]').fill('descartar');
  await opportunity.getByRole('button',{name:'Descartar alterações',exact:true}).click();
  await opportunity.getByText('Classificação pessoal',{exact:true}).click();
  assert.equal(await opportunity.locator('[data-opp-field=category]').inputValue(),'SEO CI');
  for(const mode of ['line','area','bar','heatmap','sparkline','table']){
    await page.locator('#history-chart-mode').selectOption(mode);
    assert.ok(await page.locator('#history-chart').isVisible());
  }
  await page.locator('#history-chart-mode').selectOption('line');
  // Director integration: local policy, plan and observed analysis via the actual UI.
  await page.locator('#account').selectOption('premium-e2e');
  await page.locator('#nav-groups [data-view=agents]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
  await page.locator('#view[data-render-view=agents][data-render-state=ready]').waitFor();
  const director=page.locator('section.card').filter({has:page.getByRole('heading',{name:'Lord Director AI',exact:true})});
  await director.locator('#director-enabled').check();
  await director.locator('[data-director-goal=PROFIT]').check();
  await director.locator('#director-max').fill('1');
  const ipcResponse=method=>page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method===method);
  const savePolicy=ipcResponse('director.policy.set');
  await director.getByRole('button',{name:'Salvar política',exact:true}).click();
  assert.equal((await (await savePolicy).json()).ok,true);
  await director.locator('#director-config[data-revision]:not([data-revision=""])').waitFor();
  assert.equal(await director.locator('#director-automatic').isChecked(),false);
  await director.locator('#director-listings').fill('premium-director-listing');
  const createPlan=ipcResponse('director.plan.create');
  await director.getByRole('button',{name:'Criar plano',exact:true}).click();
  const created=await (await createPlan).json();
  assert.equal(created.ok,true,JSON.stringify(created.error??created));
  assert.equal(created.result.automatic,false);
  await director.getByRole('button',{name:'Executar próxima',exact:true}).waitFor();
  const executeStep=ipcResponse('director.plan.step');
  await director.getByRole('button',{name:'Executar próxima',exact:true}).click();
  const executed=await (await executeStep).json();
  assert.equal(executed.ok,true,JSON.stringify(executed.error??executed));
  assert.equal(executed.result.plan.status,'COMPLETED');
  assert.equal(executed.result.plan.priorities[0].tier,'COLLECT_EVIDENCE');
  await director.getByRole('button',{name:'Executar próxima',exact:true}).waitFor({state:'detached'});
  const details=ipcResponse('director.plan.get');
  await director.getByRole('button',{name:'Evidências',exact:true}).click();
  const receipt=await (await details).json();
  assert.equal(receipt.ok,true);
  assert.equal(receipt.result.steps[0].result.analyses[0].directorRouting.externalCallsMade,0);
  await director.getByRole('heading',{name:'Prioridades por evidência',exact:true}).waitFor();
  assert.ok(await director.getByText('COLLECT_EVIDENCE',{exact:true}).isVisible());
  await page.screenshot({path:join(output,'director-real-ipc.png'),fullPage:true});
  await page.reload();
  await page.locator('#account').selectOption('premium-e2e');
  await page.locator('#nav-groups [data-view=agents]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
  await director.getByRole('button',{name:'Evidências',exact:true}).waitFor();
  assert.equal(await director.locator('#director-enabled').isChecked(),true);
  assert.equal(await director.getByRole('button',{name:'Executar próxima',exact:true}).count(),0);
  console.log('DIRECTOR_BROWSER_EVIDENCE policy, local plan, receipt, priority and persistence PASS');
  // Verify the actual downloads from one immutable, synthetic public-search run.
  // The later capture deliberately differs; it must never leak into these files.
  const reportToken=await page.evaluate(()=>sessionStorage.getItem('mi.token'));
  assert.ok(reportToken,'Authenticated test session required');
  const reportIpc=async(method,payload)=>{
    const response=await page.request.post(origin+'/api/ipc',{headers:{authorization:'Bearer '+reportToken},data:{id:'report-e2e-'+method,method,protocolVersion:1,token:reportToken,payload}});
    const body=await response.json();
    assert.equal(body.ok,true,method+': '+JSON.stringify(body.error??null));
    assert.notEqual(body.result?.ok,false,method+' rejected');
    return body.result;
  };
  const ownReport=await reportIpc('competitor.ownProduct.upsert',{accountId:'premium-e2e',marketplace:'mercado_livre',title:'Helmet Report CI',brand:'Fixture CI',researchOnly:true});
  const publicFixture={accountId:'premium-e2e',ownProductId:ownReport.id,marketplace:'mercado_livre',sourceUrl:'https://lista.mercadolivre.com.br/capacete',observedAt:new Date().toISOString(),candidates:[
    {externalId:'MLB987654',title:'Helmet Zero CI',url:'https://produto.mercadolivre.com.br/MLB-987654-capacete',priceCents:0,sponsored:null,observedOrder:1},
    {externalId:'MLB987655',title:'Helmet Unknown CI',url:'https://produto.mercadolivre.com.br/MLB-987655-capacete',priceCents:null,sponsored:null,observedOrder:2}
  ]};
  const publicRun=await reportIpc('competitor.capturePublicSearch',publicFixture);
  await reportIpc('competitor.capturePublicSearch',{...publicFixture,observedAt:new Date().toISOString(),candidates:[{...publicFixture.candidates[0],priceCents:12000}]});
  await page.locator('#nav-groups [data-view=admin]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
  await page.locator('#view[data-render-view=admin][data-render-state=ready]').waitFor();
  await page.locator('#rp-type').selectOption('CONCORRENCIA');
  await page.locator('#rp-scope').selectOption('account');
  await page.locator('#rp-public-run').fill(publicRun.runId);
  const files={};
  for(const format of ['json','xlsx','pdf']){
    await page.locator('#rp-fmt').selectOption(format);
    const response=page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method==='report.export');
    await page.locator('[data-act=report]').click();
    const result=await (await response).json();
    assert.equal(result.ok,true,JSON.stringify(result.error??null));
    const link=page.locator('#report-out a[download$=".'+format+'"]');
    await link.waitFor();
    const [download]=await Promise.all([page.waitForEvent('download'),link.click()]);
    files[format]=readFileSync(await download.path());
  }
  const reference=JSON.parse(files.json.toString('utf8'));
  assert.equal(reference.scope,'premium-e2e');
  assert.equal(reference.summary.publicSearchRunId,publicRun.runId);
  assert.equal(reference.summary.coverageVerified,false);
  assert.deepEqual(reference.rows.map(r=>[r.external_id,r.price_cents]),[['MLB987654',0],['MLB987655',null]]);
  // Parse the real stored ZIP worksheet entries, not just the IPC response.
  const zipEntries={};
  let zipOffset=0;
  while(files.xlsx.readUInt32LE(zipOffset)===0x04034b50){
    assert.equal(files.xlsx.readUInt16LE(zipOffset+8),0,'Expected stored XLSX entries');
    const size=files.xlsx.readUInt32LE(zipOffset+18),nameLen=files.xlsx.readUInt16LE(zipOffset+26),extraLen=files.xlsx.readUInt16LE(zipOffset+28);
    const start=zipOffset+30+nameLen+extraLen;
    assert.ok(start+size<=files.xlsx.length);
    const name=files.xlsx.subarray(zipOffset+30,zipOffset+30+nameLen).toString('utf8');
    zipEntries[name]=files.xlsx.subarray(start,start+size).toString('utf8');
    zipOffset=start+size;
  }
  assert.match(zipEntries['xl/workbook.xml'],/name="Dados"/);
  const parseSheet=async xml=>page.evaluate(xml=>{
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    if(doc.getElementsByTagName('parsererror').length)throw Error('Invalid worksheet XML');
    return Array.from(doc.getElementsByTagNameNS('*','row'),row=>Array.from(row.getElementsByTagNameNS('*','c'),cell=>{
      const t=cell.getAttribute('t');
      const v=cell.getElementsByTagNameNS('*','v')[0]?.textContent;
      if(t==='b')return v==='1';
      if(t==='inlineStr')return cell.getElementsByTagNameNS('*','t')[0]?.textContent??'';
      return Number(v);
    }));
  },xml);
  const sheet=await parseSheet(zipEntries['xl/worksheets/sheet3.xml']);
  const [headers,...dataRows]=sheet;
  const normalized=value=>value==null?'':typeof value==='object'?JSON.stringify(value):value;
  assert.deepEqual(dataRows,reference.rows.map(row=>headers.map(key=>normalized(row[key]))));
  assert.deepEqual(new Set(headers),new Set(Object.keys(reference.rows[0])));
  const summarySheet=await parseSheet(zipEntries['xl/worksheets/sheet2.xml']);
  assert.deepEqual(Object.fromEntries(summarySheet.slice(1)),Object.fromEntries(Object.entries(reference.summary).map(([k,v])=>[k,normalized(v)])));
  const scopeSheet=await parseSheet(zipEntries['xl/worksheets/sheet1.xml']);
  assert.equal(Object.fromEntries(scopeSheet.slice(1)).escopo,reference.scope);
  const pdf=files.pdf.toString('ascii');
  assert.ok(pdf.startsWith('%PDF-'));
  assert.ok(pdf.includes('(Escopo: premium-e2e) Tj'));
  assert.deepEqual([...pdf.matchAll(/\(external_id: (MLB\d+)\) Tj/g)].map(m=>m[1]),reference.rows.map(r=>r.external_id));
  assert.deepEqual([...pdf.matchAll(/\(price_cents: ([^\r\n]+)\) Tj/g)].map(m=>m[1]),['0',String.raw`\227 \(n\343o informado\)`]);
  assert.equal([...pdf.matchAll(/\(Registro \d+\) Tj/g)].length,reference.rows.length);
  assert.ok(pdf.includes('(run_id: '+publicRun.runId+') Tj'));
  const {writeFileSync:writeReportEvidence}=await import('node:fs');
  for(const format of ['json','xlsx','pdf'])writeReportEvidence(join(output,'public-report-parity.'+format),files[format]);
  writeReportEvidence(join(output,'public-report-parity.json-evidence'),JSON.stringify({fixture:'synthetic-public-search',runId:publicRun.runId,rows:reference.rows.length,xlsxAllCells:true,xlsxSummary:true,pdfIdsAndPrices:true,pdfNullDistinctFromZero:true,commercialStoreTested:false},null,2));
  console.log('REPORT_DOWNLOAD_PARITY_EVIDENCE actual JSON, XLSX and PDF downloads; scoped immutable run, zero vs unknown, synthetic fixture PASS');
  // Audit one actual command through the existing Control Center, scoped to
  // its exact correlation. Never execute any marketplace action here.
  const auditDb=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  let auditCorrelation;
  try{
    auditCorrelation=auditDb.prepare("SELECT correlation_id FROM audit_log WHERE action='IPC_COMMAND' AND entity_id='report.export' AND account_id=? AND result='COMPLETED' ORDER BY id DESC LIMIT 1").get('premium-e2e')?.correlation_id;
  }finally{auditDb.close();}
  assert.ok(auditCorrelation,'A real scoped command must have a completed audit receipt');
  await page.locator('#nav-groups [data-view=controlCenter]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
  await page.locator('#view[data-render-view=controlCenter][data-render-state=ready]').waitFor();
  await page.locator('#control-audit-method').fill('report.export');
  await page.locator('#control-audit-correlation').fill(auditCorrelation);
  const auditResponse=page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method==='control.audit.list');
  await page.locator('[data-act=control-audit]:not([data-export])').click();
  const auditBody=await (await auditResponse).json();
  assert.equal(auditBody.ok,true);
  assert.equal(auditBody.result.length,3);
  assert.deepEqual(auditBody.result.map(r=>r.result).sort(),['COMPLETED','REQUESTED','STARTED']);
  assert.ok(auditBody.result.every(r=>r.account_id==='premium-e2e'&&r.entity_id==='report.export'&&r.correlation_id===auditCorrelation));
  await page.locator('#control-audit-output tbody tr').first().waitFor();
  assert.equal(await page.locator('#control-audit-output tbody tr').count(),3);
  writeReportEvidence(join(output,'single-command-audit.json'),JSON.stringify({fixture:'synthetic',method:'report.export',correlationId:auditCorrelation,accountId:'premium-e2e',events:auditBody.result.map(r=>({result:r.result,at:r.at})),commercialStoreTested:false},null,2));
  console.log('SINGLE_COMMAND_AUDIT_EVIDENCE real Control Center query; exact store, method and correlation, three lifecycle events PASS');
  // Exercise the audit result filter and actual browser download separately.
  await page.locator('#control-audit-status').fill('COMPLETED');
  const filteredResponse=page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method==='control.audit.list');
  await page.locator('[data-act=control-audit]:not([data-export])').click();
  const filteredAudit=await (await filteredResponse).json();
  assert.equal(filteredAudit.ok,true);
  assert.equal(filteredAudit.result.length,1);
  assert.equal(filteredAudit.result[0].result,'COMPLETED');
  assert.equal(filteredAudit.result[0].account_id,'premium-e2e');
  assert.equal(filteredAudit.result[0].correlation_id,auditCorrelation);
  await page.waitForFunction(()=>document.querySelectorAll('#control-audit-output tbody tr').length===1);
  const [auditDownload]=await Promise.all([page.waitForEvent('download'),page.locator('[data-act=control-audit][data-export="1"]').click()]);
  assert.equal(auditDownload.suggestedFilename(),'lord-audit-page.json');
  const exportedAudit=JSON.parse(readFileSync(await auditDownload.path(),'utf8'));
  assert.equal(exportedAudit.pageSize,100);
  assert.deepEqual(exportedAudit.rows,filteredAudit.result);
  assert.equal(exportedAudit.nextBeforeId,filteredAudit.result[0].id);
  writeReportEvidence(join(output,'control-audit-filter-export.json'),JSON.stringify({fixture:'synthetic',view:'controlCenter',method:'control.audit.list',filter:'COMPLETED',matchingRows:1,downloadParity:true,commercialStoreTested:false},null,2));
  console.log('CONTROL_AUDIT_FILTER_EXPORT_EVIDENCE actual filtered query and JSON download parity PASS');
  await page.locator('#control-audit-status').fill('');
  // Exercise each registered navigation target and check actual render completion.
  const targets=await page.locator('#nav-groups [data-view]').evaluateAll(els=>[...new Set(els.map(el=>el.dataset.view))]);
  assert.equal(targets.length,57);
  const results=[];
  // Real navigation IPC evidence, not action coverage. Do not persist request
  // bodies, tokens, response data or customer identifiers.
  let activeModule=null;
  const observedRequests=new Map(), observedByView=new Map(), responseReads=[];
  const observeRequest=req=>{
    if(!activeModule||!req.url().endsWith('/api/ipc'))return;
    let method;
    try{method=req.postDataJSON()?.method;}catch{return;}
    if(typeof method!=='string')return;
    const item={method,httpStatus:null,result:'NO_RESPONSE_OBSERVED'};
    observedByView.get(activeModule).push(item);observedRequests.set(req,item);
  };
  const observeResponse=res=>{
    const item=observedRequests.get(res.request());if(!item)return;
    item.httpStatus=res.status();
    responseReads.push(res.json().then(body=>{item.result=body.ok===true?(body.result?.ok===false?'HANDLER_REJECTED':'ACCEPTED'):'IPC_REJECTED';}).catch(()=>{item.result='NON_JSON_OR_UNREADABLE';}));
  };
  page.on('request',observeRequest);page.on('response',observeResponse);
  for(const key of targets){
    activeModule=key;observedByView.set(key,[]);
    await page.locator('#nav-groups [data-view="'+key+'"]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
    const view=page.locator('#view[data-render-view="'+key+'"]');
    await view.waitFor({state:'attached'});
    await page.waitForFunction(k=>{const el=document.querySelector('#view');return el?.dataset.renderView===k&&['ready','error'].includes(el.dataset.renderState);},key);
    const status=await view.getAttribute('data-render-state');
    // renderView marks exec ready before its independent pulse IPCs finish.
    // Capture the original inventory only after the same synthetic recommendation
    // and all seven pulse navigation controls have actually been rendered.
    if(key==='exec'&&status==='ready'){
      await view.locator('.lord-pulse-grid[aria-busy=false]').waitFor({timeout:15000});
      await view.locator('.lord-opportunity').filter({hasText:'Oportunidade sintética CI'}).waitFor({timeout:15000});
      assert.equal(await view.locator('.lord-pulse-grid .lord-pulse-item').count(),7);
    }
    const variants=[];
    for(const [mode,width,height,theme] of [['desktop-light',1440,1000,'light'],['desktop-dark',1440,1000,'dark'],['mobile-light',390,844,'light']]){
      await page.setViewportSize({width,height});
      await page.evaluate(theme=>{document.documentElement.dataset.lordTheme=theme;window.scrollTo(0,0);document.querySelector('#view')?.scrollTo(0,0);},theme);
      await page.evaluate(()=>document.fonts.ready);
      const metrics=await view.evaluate(el=>{
        const rect=el.getBoundingClientRect(),doc=document.documentElement;
        const visible=node=>node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden';
        const controls=[...el.querySelectorAll('button,input:not([type=hidden]),select,textarea,a[href]')].filter(visible);
        const unnamed=controls.filter(n=>!((n.getAttribute('aria-label')||n.getAttribute('aria-labelledby')||n.title||n.textContent||n.getAttribute('placeholder')||[...(n.labels||[])].map(l=>l.textContent).join(' ')).trim())).map(n=>({tag:n.tagName,id:n.id,action:n.dataset.act||null}));
        return {title:document.querySelector('#view-title')?.textContent?.trim(),width:Math.round(rect.width),bodyWidth:doc.scrollWidth,viewport:doc.clientWidth,overflow:Math.max(0,doc.scrollWidth-doc.clientWidth),visibleControls:controls.length,controlInventory:controls.map((n,index)=>({index,tag:n.tagName.toLowerCase(),type:n.getAttribute('type'),id:n.id||null,action:n.dataset.act||null,view:n.dataset.view||null,name:(n.getAttribute('aria-label')||n.getAttribute('aria-labelledby')||n.title||n.textContent||n.getAttribute('placeholder')||[...(n.labels||[])].map(l=>l.textContent).join(' ')).trim().slice(0,160),disabled:!!n.disabled||n.getAttribute('aria-disabled')==='true',functionalCoverage:'NOT_ESTABLISHED_BY_NAVIGATION'})),unnamedControls:unnamed,contentChars:el.innerText.trim().length};
      });
      const file=key+'-'+mode+'.png';
      await page.screenshot({path:join(output,file),fullPage:true,animations:'disabled'});
      variants.push({mode,file,...metrics,automatedChecks:status==='ready'&&!!metrics.title&&metrics.width>0&&metrics.contentChars>0&&metrics.overflow<=2?'PASS':'REVIEW'});
    }
    results.push({view:key,status,variants,...(status==='error'?{error:await view.innerText()}:{} )});
    await page.setViewportSize({width:1440,height:1000});
  }
  // Cover the three navigation-only gaps where the underlying action is
  // available today. All inputs are synthetic, all requests stay on loopback.
  activeModule=null;
  const targetedActions=[];
  const openModule=async key=>{
    await page.locator('#nav-groups [data-view="'+key+'"]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
    await page.locator('#view[data-render-view="'+key+'"][data-render-state=ready]').waitFor();
  };
  const exerciseIpc=async(action,method,out)=>{
    const pending=page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method===method);
    await page.locator('[data-act="'+action+'"]').click();
    const response=await pending,body=await response.json();
    assert.equal(body.ok,true,method+' rejected');
    assert.notEqual(body.result?.ok,false,method+' handler rejected');
    await page.locator(out+' tbody tr').first().waitFor();
    targetedActions.push({view:'finance',action,method,result:'PASS'});
  };
  await openModule('finance');
  await exerciseIpc('finance-simulate','finance.simulate','#finance-out');
  await exerciseIpc('bundle-simulate','finance.bundle.simulate','#bundle-out');
  // Real browser regression: a missing cost is not an explicit zero.
  const costFixture=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  try{
    costFixture.exec('PRAGMA busy_timeout=5000');
    const at=new Date().toISOString();
    costFixture.prepare('INSERT INTO accounts(id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run('finance-other-ci','mercado_livre','seller-other-ci','Outra loja CI','other-ci',1,1,1,at,at);
    for(const [id,account] of [['cost-sku-ci','premium-e2e'],['cost-sku-other-ci','finance-other-ci']])costFixture.prepare('INSERT INTO skus(id,account_id,sku_code,created_at) VALUES(?,?,?,?)').run(id,account,'COST-CI',at);
  }finally{costFixture.close();}
  await page.locator('#fc-sku').fill('COST-CI');
  await page.locator('#fc-cost').fill('');
  await page.locator('[data-act=finance-cost]').click();
  await page.getByText('Informe o custo unitário; use 0 somente se confirmado.',{exact:true}).waitFor();
  const costDb=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  try{
    const costs=id=>costDb.prepare('SELECT version,unit_cost_cents FROM sku_costs WHERE sku_id=? ORDER BY version').all(id).map(row=>({...row}));
    assert.deepEqual(costs('cost-sku-ci'),[]);
    for(const [value,expected] of [['89.50',8950],['0',0],['92.00',9200]]){
      await page.locator('#fc-cost').fill(value);
      const pending=ipcResponse('finance.costs.upsert');
      await page.locator('[data-act=finance-cost]').click();
      const body=await (await pending).json();
      assert.equal(body.ok,true,JSON.stringify(body.error));assert.equal(body.result.ok,true);
      assert.equal(costs('cost-sku-ci').at(-1).unit_cost_cents,expected);
    }
    assert.deepEqual(costs('cost-sku-ci'),[{version:1,unit_cost_cents:8950},{version:2,unit_cost_cents:0},{version:3,unit_cost_cents:9200}]);
    assert.deepEqual(costs('cost-sku-other-ci'),[]);
  }finally{costDb.close();}
  targetedActions.push({view:'finance',action:'finance-cost',method:'finance.costs.upsert',result:'PASS',blankRejected:true,explicitZeroPreserved:true,versionHistory:true,accountIsolation:true});
  // Exercise the existing financial reconciliation control independently.
  for(const [key,value] of Object.entries({listing:'',from:'2026-11-01',to:'2026-11-02',evidence:'Conciliação sintética CI',netRevenueCents:'200',productCostCents:'80',packagingCents:'5',shippingCents:'10',marketplaceFeesCents:'20',taxesCents:'5',adSpendCents:'10',refundsCents:'0',returnLogisticsCents:'0',cancellationLossCents:'0',otherCostsCents:'0'}))await page.locator('#rp-'+key).fill(value);
  await page.locator('#rp-refundsCents').fill('');
  await page.locator('[data-act=finance-realized-save]').click();
  await page.getByText('Informe Reembolsos; use 0 somente se confirmado.',{exact:true}).waitFor();
  await page.locator('#rp-refundsCents').fill('0');
  const realizedDb=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  try{
    const count=()=>realizedDb.prepare('SELECT count(*) n FROM realized_profit_snapshots WHERE account_id=?').get('premium-e2e').n;
    assert.equal(count(),0);
    await Promise.all([page.waitForEvent('dialog').then(d=>d.dismiss()),page.locator('[data-act=finance-realized-save]').click()]);
    assert.equal(count(),0);
    for(let repeat=0;repeat<2;repeat++){
      const pending=ipcResponse('finance.realized.upsert');
      await Promise.all([page.waitForEvent('dialog').then(d=>d.accept()),page.locator('[data-act=finance-realized-save]').click()]);
      const body=await (await pending).json();assert.equal(body.ok,true,JSON.stringify(body.error));assert.equal(body.result.realizedProfitCents,7000);
      await page.waitForFunction(()=>document.querySelector('#rp-out')?.textContent.includes('Lucro registrado:'));
      assert.equal(count(),1);
    }
    const row=realizedDb.prepare('SELECT account_id,source_class,refunds_cents,net_revenue_cents,created_by FROM realized_profit_snapshots WHERE account_id=?').get('premium-e2e');
    assert.equal(row.source_class,'F_USER_INPUT');assert.equal(row.refunds_cents,0);assert.equal(row.net_revenue_cents,20000);assert.ok(row.created_by);
  }finally{realizedDb.close();}
  targetedActions.push({view:'finance',action:'finance-realized-save',method:'finance.realized.upsert',result:'PASS',blankRejected:true,cancelNoWrite:true,repeatNoDuplicate:true,persisted:true});
  console.log('FINANCE_CONTROL_PERSISTENCE_EVIDENCE explicit cost, version history, scoped SKU, reconciled profit, cancel and duplicate guards PASS');
  await openModule('pricing');
  for(const [id,value] of [['pr-cost','100'],['pr-min','15'],['pr-comm','16'],['pr-fixed','5'],['pr-tax','6'],['pr-ship','0'],['pr-comp','180'],['pr-cur','200']])await page.locator('#'+id).fill(value);
  await page.locator('[data-act=price-calc]').click();
  const floor=await page.locator('#price-out .kpi').first().innerText();
  assert.match(floor,/166,67/,'Local price floor must round upward to 16667 cents');
  targetedActions.push({view:'pricing',action:'price-calc',result:'PASS',transport:'LOCAL'});
  await page.locator('#pr-min').fill('90');
  await page.locator('[data-act=price-calc]').click();
  assert.match(await page.locator('#price-out .kpi').first().innerText(),/impossível/);
  targetedActions.push({view:'pricing',action:'price-calc-impossible-margin',result:'PASS',transport:'LOCAL'});
  await openModule('prestart');
  const environment=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/prestart'&&res.status()===200);
  const extension=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/prestart/extension'&&res.status()===200);
  await page.locator('[data-act=prestart-refresh]').click();
  await Promise.all([environment,extension]);
  await page.locator('#view[data-render-view=prestart][data-render-state=ready]').waitFor();
  assert.ok(await page.locator('#view').getByText('Heartbeat autenticado:',{exact:false}).isVisible());
  targetedActions.push({view:'prestart',action:'prestart-refresh',result:'PASS',transport:'HTTP',routes:['/api/prestart','/api/prestart/extension']});
  await openModule('market');
  assert.equal(await page.locator('#mk-mp').inputValue(),'mercado_livre');
  for(const [id,value] of [['mk-cat','Capacetes Radar CI'],['mk-min','0'],['mk-max','150'],['mk-count','3'],['mk-evidence','Relatorio sintetico CI'],['op-term','Nicho Radar CI'],['op-demand','0'],['op-margin','-5'],['op-evidence','Premissas sinteticas CI']])await page.locator('#'+id).fill(value);
  const radarRecord=async(action,method,outputId)=>{
    const pending=page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method===method);
    await page.locator('[data-act="'+action+'"]').click();
    const body=await (await pending).json();
    assert.equal(body.ok,true,JSON.stringify(body.error));assert.equal(body.result.ok,true);assert.ok(body.result.id);
    await page.waitForFunction(id=>document.querySelector(id)?.textContent.includes('Registrado localmente:'),outputId);
    return body.result.id;
  };
  const snapshotId=await radarRecord('mk-snapshot','market.categorySnapshot.record','#mk-result');
  const opportunityId=await radarRecord('op-add','market.opportunity.record','#op-result');
  const radarDb=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  try{
    const snap=radarDb.prepare('SELECT * FROM category_snapshots WHERE id=?').get(snapshotId);
    assert.equal(snap.account_id,'premium-e2e');assert.equal(snap.source_class,'F_USER_INPUT');
    const metrics=JSON.parse(snap.data_json);assert.equal(metrics.minPriceCents,0);assert.equal(metrics.medianPriceCents,null);
    const opp=radarDb.prepare('SELECT * FROM product_opportunities WHERE id=?').get(opportunityId);
    assert.equal(opp.account_id,'premium-e2e');const evidence=JSON.parse(opp.validation_plan_json);assert.equal(evidence.demand,0);assert.equal(evidence.competition,null);
    const score=radarDb.prepare('SELECT score,confidence FROM opportunity_scores WHERE product_opportunity_id=?').get(opportunityId);assert.equal(score.score,null);assert.equal(score.confidence,null);
    for(const id of [snapshotId,opportunityId]){
      const audit=radarDb.prepare("SELECT account_id,actor_user_id,correlation_id FROM audit_log WHERE entity_id=? AND action IN ('MARKET_CATEGORY_RECORD','MARKET_OPPORTUNITY_RECORD')").get(id);
      assert.equal(audit.account_id,'premium-e2e');assert.ok(audit.actor_user_id&&audit.correlation_id);
    }
  }finally{radarDb.close();}
  targetedActions.push({view:'market',action:'mk-snapshot',method:'market.categorySnapshot.record',result:'PASS',persisted:true});
  targetedActions.push({view:'market',action:'op-add',method:'market.opportunity.record',result:'PASS',persisted:true});
  console.log('MARKET_RADAR_PERSISTENCE_EVIDENCE real UI, authenticated IPC, SQLite rows and scoped audit PASS');
  // Batch 2: promote the ten passing isolated handler scenarios to actual UI.
  // A disposable fixture only; never invoke sync.createAll or external SEO.
  const localControls=[];
  const checked=async(view,action,scenario,fn)=>{
    try{await fn();localControls.push({view,action,scenario,result:'PASS'});}
    catch(error){localControls.push({view,action,scenario,result:'FAIL',reason:String(error).slice(0,500)});throw error;}
    finally{writeReportEvidence(join(output,'batch2-control-evidence.json'),JSON.stringify(localControls,null,2));}
  };
  const batchDb=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  try{
    batchDb.exec('PRAGMA busy_timeout=5000');
    const at=new Date().toISOString();
    batchDb.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('batch2-listing-a','premium-e2e','mercado_livre','MLB234567890','Capacete esportivo laranja','ACTIVE',at,at);
    batchDb.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('batch2-listing-b','finance-other-ci','mercado_livre','MLB234567891','Luva impermeavel azul','ACTIVE',at,at);
    const batches=()=>batchDb.prepare('SELECT count(*) n FROM sync_batches').get().n;
    const initialBatches=batches();
    const clickIpc=async(action,method,selector='[data-act="'+action+'"]')=>{
      const pending=ipcResponse(method);
      await page.locator(selector).click();
      return (await (await pending).json());
    };
    const accepted=async(action,method,selector)=>{
      const body=await clickIpc(action,method,selector);
      assert.equal(body.ok,true,method+': '+JSON.stringify(body.error??null));
      assert.notEqual(body.result?.ok,false);
      return body.result;
    };
    await page.reload();
    await page.locator('#account').selectOption('premium-e2e');
    await openModule('browserSync');
    await checked('browserSync','browser-operation-save','profile saved without remote publishing',async()=>{
      await page.locator('#browser-operation-mode').selectOption('AUTO_ASSISTED');
      const result=await accepted('browser-operation-save','operation.mode.set');
      assert.equal(result.remoteWritesEnabled,false);
      await page.getByText('Perfil global salvo.',{exact:true}).waitFor();
      const read=await reportIpc('operation.mode.get',{});
      assert.equal(read.mode,'AUTO_ASSISTED');assert.equal(read.policy.publish,false);assert.equal(read.policy.changeCampaigns,false);assert.equal(read.policy.requireHumanApproval,true);
      await page.locator('#view[data-render-view=browserSync][data-render-state=ready]').waitFor();
      assert.equal(await page.locator('#browser-operation-mode').inputValue(),'AUTO_ASSISTED');
    });
    const initialSchedules=batchDb.prepare('SELECT count(*) n FROM sync_schedules').get().n;
    await page.locator('#browser-sync-scope').selectOption('ACCOUNT');
    await page.locator('#browser-sync-cadence').selectOption('custom');
    await page.locator('#browser-sync-interval').fill('14');
    await checked('browserSync','browser-sync-schedule','invalid interval no write',async()=>{
      // An invalid number may be rejected by the UI or by the real IPC.
      await page.locator('[data-act=browser-sync-schedule]').click();
      await page.locator('#toasts .bad').last().waitFor();
      assert.equal(batchDb.prepare('SELECT count(*) n FROM sync_schedules').get().n,initialSchedules);
    });
    let scheduleId;
    await checked('browserSync','browser-sync-schedule','future selected-store schedule persisted',async()=>{
      await page.locator('#browser-sync-interval').fill('60');
      const result=await accepted('browser-sync-schedule','sync.schedule.create');
      scheduleId=result.id;assert.ok(scheduleId);
      const row=batchDb.prepare('SELECT * FROM sync_schedules WHERE id=?').get(scheduleId);
      assert.equal(row.account_id,'premium-e2e');assert.equal(row.scope,'ACCOUNT');assert.equal(row.interval_minutes,60);assert.ok(Date.parse(row.next_run_at)>Date.now());assert.ok(row.created_by);assert.equal(batches(),initialBatches);
      await page.locator('[data-act=browser-sync-toggle][data-id="'+scheduleId+'"]').waitFor();
    });
    const toggle='[data-act=browser-sync-toggle][data-id="'+scheduleId+'"]';
    await checked('browserSync','browser-sync-toggle','pause reactivate and leave paused',async()=>{
      for(const [before,after] of [[1,0],[0,1],[1,0]]){
        await page.locator(toggle+'[data-enabled="'+before+'"]').waitFor();
        await accepted('browser-sync-toggle','sync.schedule.setEnabled',toggle+'[data-enabled="'+before+'"]');
        assert.equal(batchDb.prepare('SELECT enabled FROM sync_schedules WHERE id=?').get(scheduleId).enabled,after);
      }
      await page.locator(toggle+'[data-enabled="0"]').waitFor();
    });
    await checked('browserSync','browser-sync-runs','no fabricated history',async()=>{
      const result=await accepted('browser-sync-runs','sync.schedule.runs','[data-act=browser-sync-runs][data-id="'+scheduleId+'"]');
      assert.deepEqual(result,[]);await page.locator('#browser-sync-runs').getByRole('heading',{name:'Histórico do agendamento'}).waitFor();assert.equal(batches(),initialBatches);
    });
    await openModule('keywords');
    await checked('keywords','kw-add','normalized term deduplicates in database',async()=>{
      let first;
      for(const term of ['Capacete Urbano','CAPACETE URBANO','Capacete Urbano Leve']){
        await page.locator('#kw-term').fill(term);
        const result=await accepted('kw-add','keyword.upsert');
        if(!first)first=result.id;else if(term==='CAPACETE URBANO')assert.equal(result.id,first);
        await page.locator('#view[data-render-view=keywords][data-render-state=ready]').waitFor();
        await page.waitForFunction(()=>document.querySelector('#kw-term')?.value==='');
      }
      assert.equal(batchDb.prepare('SELECT count(*) n FROM keywords').get().n,2);
    });
    await checked('keywords','kw-cluster','cluster actually persisted',async()=>{
      const result=await accepted('kw-cluster','keyword.cluster');assert.equal(result.clustersCreated,1);assert.equal(result.keywordsAssigned,2);
      await page.locator('#kw-intelligence-out pre').waitFor();
      const rows=batchDb.prepare('SELECT cluster_id FROM keywords').all();assert.ok(rows[0].cluster_id);assert.equal(rows[0].cluster_id,rows[1].cluster_id);
    });
    await checked('keywords','kw-suggest','selected store only, not external demand',async()=>{
      const a=await accepted('kw-suggest','keyword.suggest');assert.ok(a.some(r=>r.term.includes('laranja')));assert.ok(a.every(r=>r.source==='LOCAL_CATALOG_TITLES'&&!r.term.includes('luva')));
      await page.locator('#kw-intelligence-out').getByText('laranja',{exact:false}).first().waitFor();
      await page.locator('#account').selectOption('finance-other-ci');await openModule('keywords');
      const b=await accepted('kw-suggest','keyword.suggest');assert.ok(b.some(r=>r.term.includes('luva')));assert.ok(b.every(r=>!r.term.includes('capacete')));
      await page.locator('#kw-intelligence-out').getByText('luva',{exact:false}).first().waitFor();
      await page.locator('#account').selectOption('premium-e2e');await openModule('keywords');
    });
    await checked('keywords','kw-visibility','unknown visibility is not fabricated',async()=>{
      const result=await accepted('kw-visibility','keyword.visibility');assert.deepEqual(result.terms,[]);await page.locator('#kw-intelligence-out').getByText('Nenhuma SERP com resultados utilizáveis no período.',{exact:true}).waitFor();
    });
    await checked('keywords','kw-cannibal','no invented conflict',async()=>{
      const result=await accepted('kw-cannibal','keyword.cannibalization');assert.deepEqual(result,[]);await page.locator('#kw-intelligence-out pre').filter({hasText:'[]'}).waitFor();
    });
    assert.equal(batches(),initialBatches);
  }finally{batchDb.close();}
  console.log('BATCH2_CONTROL_EVIDENCE '+JSON.stringify({passed:localControls.filter(r=>r.result==='PASS').length,failed:localControls.filter(r=>r.result==='FAIL').length,commercialStoreTested:false}));
  // Batch 3: individual controls from the 1284-control matrix, on the same isolated fixture.
  // Do not execute marketplace operations, retries, or remote requests.
  const batch3Evidence=[];
  const persistBatch3=()=>writeReportEvidence(join(output,'batch3-control-evidence.json'),JSON.stringify({baselineCommit:'7d0d83bc2070a4ae83205246afbc34b14917bcd5',baselineCi:48910137676,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch3Evidence},null,2));
  const case3=async(controlIds,scenario,method,fn)=>{
    try{const evidence=await fn();batch3Evidence.push({controlIds,scenario,method,result:'PASS',evidence});}
    catch(error){batch3Evidence.push({controlIds,scenario,method,result:'FAIL',reason:String(error).slice(0,800)});}
    finally{persistBatch3();}
  };
  const blocked3=(controlIds,scenario,reason)=>{batch3Evidence.push({controlIds,scenario,result:'BLOCKED',reason});persistBatch3();};
  const db3=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  try{
    const invoke3=async(selector,method)=>{
      const pending=ipcResponse(method);
      await page.locator(selector).click();
      return await (await pending).json();
    };
    const ok3=async(selector,method)=>{
      const body=await invoke3(selector,method);assert.equal(body.ok,true,method+': '+JSON.stringify(body.error??null));assert.notEqual(body.result?.ok,false);return body.result;
    };
    const ranks=id=>db3.prepare('SELECT position,is_sponsored FROM rank_observations WHERE listing_id=? ORDER BY observed_at').all(id).map(r=>({...r}));
    await openModule('keywords');
    await case3(['keywords:034','keywords:035','keywords:036'],'valid rank persisted for exact listing','rank.record',async()=>{
      const before=ranks('batch2-listing-a').length;
      await page.locator('#rk-listing').fill('batch2-listing-a');
      await page.locator('#rk-pos').fill('7');
      await ok3('[data-act=rk-add]','rank.record');
      assert.equal(ranks('batch2-listing-a').length,before+1);
      assert.deepEqual(ranks('batch2-listing-a').at(-1),{position:7,is_sponsored:0});
      return {persisted:true,listing:'batch2-listing-a',position:7};
    });
    await case3(['keywords:034','keywords:037'],'history displays persisted observation','rank.history',async()=>{
      await page.locator('#rk-listing').fill('batch2-listing-a');
      const rows=await ok3('[data-act=rk-hist]','rank.history');
      assert.ok(rows.some(r=>r.listing_id==='batch2-listing-a'&&r.position===7));
      assert.ok(rows.every(r=>r.listing_id==='batch2-listing-a'));
      await page.locator('#rk-out pre').waitFor();
      await page.waitForFunction(()=>document.querySelector('#rk-out pre')?.textContent.includes('"position": 7'));
      return {exactListing:true,positionDisplayed:7,rows:rows.length};
    });
    await case3(['keywords:034','keywords:037'],'different listing does not inherit rank','rank.history',async()=>{
      await page.locator('#rk-listing').fill('batch2-listing-b');
      const rows=await ok3('[data-act=rk-hist]','rank.history');
      assert.deepEqual(rows,[]);
      await page.waitForFunction(()=>document.querySelector('#rk-out pre')?.textContent.trim()==='[]');
      return {emptyHistoryDisplayed:true};
    });
    await case3(['keywords:035','keywords:036'],'out-of-range position rejected without persistence','rank.record',async()=>{
      const before=ranks('batch2-listing-a').length;
      await page.locator('#rk-listing').fill('batch2-listing-a');await page.locator('#rk-pos').fill('501');
      const body=await invoke3('[data-act=rk-add]','rank.record');
      assert.equal(body.ok,false);assert.equal(ranks('batch2-listing-a').length,before);
      return {rejected:true,noWrite:true};
    });
    await case3(['keywords:035','keywords:036'],'blank position must not become zero observation','rank.record',async()=>{
      const before=ranks('batch2-listing-a').length;
      await page.locator('#rk-pos').fill('');
      await page.locator('[data-act=rk-add]').click();
      await page.getByText('Informe a posição observada antes de registrar.',{exact:true}).waitFor({timeout:5000});
      assert.equal(ranks('batch2-listing-a').length,before,'Blank rank created an observation');
      return {noWrite:true,explicitRejection:true};
    });
    await openModule('accounts');
    const account3='batch3-manual-account';
    const accountFields=['accounts:000','accounts:001','accounts:002','accounts:003','accounts:004'];
    const accountRow=()=>db3.prepare('SELECT id,marketplace,display_name,handle,verified_by_user,is_active FROM accounts WHERE id=?').get(account3);
    const manual3=async(marketplace,name,handle)=>{
      await openModule('accounts');
      const field=page.locator('#ac-id');
      if(!await field.isVisible())await page.getByText('Mostrar cadastro manual',{exact:true}).click();
      await field.fill(account3);await page.locator('#ac-market').selectOption(marketplace);await page.locator('#ac-name').fill(name);await page.locator('#ac-handle').fill(handle);
    };
    await case3(accountFields,'manual synthetic account persisted with selected marketplace','account.upsert',async()=>{
      await manual3('shopee','Loja fictícia Lote 3','fixture-batch3');
      const result=await ok3('[data-act=account-save]','account.upsert');assert.equal(result.accountId,account3);
      const row=accountRow();assert.equal(row.marketplace,'shopee');assert.equal(row.display_name,'Loja fictícia Lote 3');assert.equal(row.handle,'fixture-batch3');assert.equal(row.verified_by_user,1);assert.equal(row.is_active,1);
      await page.locator('#account option[value="'+account3+'"]').waitFor({state:'attached'});
      await page.locator('#view').getByText('Loja fictícia Lote 3',{exact:true}).waitFor();
      return {persisted:true,accountId:account3,marketplace:'shopee',synthetic:true};
    });
    if(accountRow()){
      await case3(accountFields,'same marketplace updates only the same account','account.upsert',async()=>{
        await manual3('shopee','Loja fictícia Lote 3 atualizada','fixture-batch3-edit');
        await ok3('[data-act=account-save]','account.upsert');
        assert.equal(accountRow().display_name,'Loja fictícia Lote 3 atualizada');assert.equal(accountRow().handle,'fixture-batch3-edit');
        assert.equal(db3.prepare('SELECT count(*) n FROM accounts WHERE id=?').get(account3).n,1);
        await page.locator('#view').getByText('Loja fictícia Lote 3 atualizada',{exact:true}).waitFor();
        return {oneRow:true,updated:true};
      });
      await case3(accountFields,'same ID cannot change marketplace','account.upsert',async()=>{
        await manual3('amazon','Não sobrescrever','fixture-invalid');
        const before={...accountRow()};const body=await invoke3('[data-act=account-save]','account.upsert');assert.equal(body.ok,false);
        assert.deepEqual({...accountRow()},before);
        return {rejected:true,unchanged:true};
      });
      await case3(['accounts:conditional:account-toggle:'+account3],'deactivate and reactivate only synthetic account','account.setActive',async()=>{
        const beforeOther=db3.prepare('SELECT is_active FROM accounts WHERE id=?').get('premium-e2e').is_active;
        await openModule('accounts');
        for(const [before,after] of [[1,0],[0,1],[1,0]]){
          const selector='[data-act=account-toggle][data-id="'+account3+'"][data-enabled="'+before+'"]';
          await page.locator(selector).waitFor();
          await ok3(selector,'account.setActive');
          assert.equal(accountRow().is_active,after);
          await page.locator('[data-act=account-toggle][data-id="'+account3+'"][data-enabled="'+after+'"]').waitFor();
          assert.equal(db3.prepare('SELECT is_active FROM accounts WHERE id=?').get('premium-e2e').is_active,beforeOther);
        }
        await page.locator('#account option[value="'+account3+'"]').waitFor({state:'detached'});
        return {deactivatedAtEnd:true,otherAccountUnchanged:true};
      });
    }else{
      blocked3(accountFields,'account update and marketplace rejection','synthetic account creation not confirmed');
      blocked3(['accounts:conditional:account-toggle:'+account3],'toggle','synthetic account creation not confirmed');
    }
  }finally{db3.close();}
  persistBatch3();
  console.log('BATCH3_CONTROL_EVIDENCE '+JSON.stringify({passed:batch3Evidence.filter(r=>r.result==='PASS').length,failed:batch3Evidence.filter(r=>r.result==='FAIL').length,blocked:batch3Evidence.filter(r=>r.result==='BLOCKED').length,commercialStoreTested:false}));
  assert.deepEqual(batch3Evidence.filter(r=>r.result!=='PASS'),[],'Batch 3 requires actual successful assertions; inspect individual evidence before correcting');
  // Batch 4: exact inventory identities, actual Chromium actions, isolated database.
  // Directory navigation tests are explicitly separate from business operations.
  const batch4Evidence=[];
  const persistBatch4=()=>writeReportEvidence(join(output,'batch4-control-evidence.json'),JSON.stringify({baselineCommit:'5bdc99444a74dbcccc250c480e3297a8d8de2e8a',baselineCi:49004739484,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch4Evidence},null,2));
  const case4=async(controlIds,kind,scenario,method,fn)=>{
    try{const evidence=await fn();batch4Evidence.push({controlIds,kind,scenario,method,result:'PASS',evidence});}
    catch(error){batch4Evidence.push({controlIds,kind,scenario,method,result:'FAIL',reason:String(error).slice(0,800)});}
    finally{persistBatch4();}
  };
  const blocked4=(controlIds,scenario,reason)=>{batch4Evidence.push({controlIds,kind:'BUSINESS_CONTROL',scenario,result:'BLOCKED',reason});persistBatch4();};
  const db4=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  try{
    const invoke4=async(selector,method)=>{
      const pending=ipcResponse(method);await page.locator(selector).click();return await (await pending).json();
    };
    const ok4=async(selector,method)=>{
      const body=await invoke4(selector,method);assert.equal(body.ok,true,method+': '+JSON.stringify(body.error??null));assert.notEqual(body.result?.ok,false);return body.result;
    };
    const productFields=['accounts:015','accounts:016','accounts:017','accounts:018','accounts:019'];
    const skuFields=['accounts:020','accounts:021','accounts:022','accounts:023','accounts:024','accounts:025'];
    const productCount=()=>db4.prepare('SELECT count(*) n FROM catalog_products WHERE account_id=?').get('premium-e2e').n;
    const skuCount=()=>db4.prepare('SELECT count(*) n FROM skus WHERE account_id=?').get('premium-e2e').n;
    let product4,sku4;
    await page.locator('#account').selectOption('premium-e2e');await openModule('accounts');
    await case4(productFields,'BUSINESS_CONTROL','catalog product saved with exact manual fields','catalog.product.upsert',async()=>{
      const before=productCount();
      for(const [id,value] of Object.entries({'cp-name':'Produto fictício lote 4','cp-brand':'Marca CI','cp-model':'Modelo CI','cp-category':'Categoria CI'}))await page.locator('#'+id).fill(value);
      const result=await ok4('[data-act=catalog-product-add]','catalog.product.upsert');product4=result.id;assert.ok(product4);
      const row=db4.prepare('SELECT account_id,name,brand,model,category FROM catalog_products WHERE id=?').get(product4);
      assert.deepEqual({...row},{account_id:'premium-e2e',name:'Produto fictício lote 4',brand:'Marca CI',model:'Modelo CI',category:'Categoria CI'});
      assert.equal(productCount(),before+1);
      await page.locator('#view').getByText('Produto fictício lote 4',{exact:true}).waitFor();
      return {persisted:true,accountScoped:true,allFieldsMatched:true};
    });
    await case4(['accounts:015','accounts:019'],'BUSINESS_CONTROL','empty product name rejected without write',null,async()=>{
      await openModule('accounts');const before=productCount();await page.locator('#cp-name').fill('');
      await page.locator('[data-act=catalog-product-add]').click();
      await page.getByText('Informe o nome do produto.',{exact:true}).waitFor();
      assert.equal(productCount(),before);return {explicitRejection:true,noWrite:true};
    });
    const fillSku4=async(code,productId)=>{
      await openModule('accounts');
      for(const [id,value] of Object.entries({'sku-code':code,'sku-product-id':productId,'sku-ean':'7891234567895','sku-gtin':'07891234567895','sku-upc':'123456789012'}))await page.locator('#'+id).fill(value);
    };
    if(product4){
      await case4(skuFields,'BUSINESS_CONTROL','SKU linked to own product with exact identifiers','catalog.sku.upsert',async()=>{
        const before=skuCount();await fillSku4('BATCH4-SKU',product4);
        const result=await ok4('[data-act=catalog-sku-add]','catalog.sku.upsert');sku4=result.id;assert.ok(sku4);
        const row=db4.prepare('SELECT account_id,catalog_product_id,sku_code,ean,gtin,upc FROM skus WHERE id=?').get(sku4);
        assert.deepEqual({...row},{account_id:'premium-e2e',catalog_product_id:product4,sku_code:'BATCH4-SKU',ean:'7891234567895',gtin:'07891234567895',upc:'123456789012'});
        assert.equal(skuCount(),before+1);await page.locator('#view').getByText('BATCH4-SKU',{exact:true}).waitFor();
        return {persisted:true,accountScoped:true,allFieldsMatched:true};
      });
      await case4(['accounts:020','accounts:021','accounts:025'],'BUSINESS_CONTROL','same SKU code cannot duplicate within store','catalog.sku.upsert',async()=>{
        const before=skuCount();await fillSku4('BATCH4-SKU',product4);const body=await invoke4('[data-act=catalog-sku-add]','catalog.sku.upsert');
        assert.equal(body.ok,false);assert.equal(skuCount(),before);
        return {rejected:true,noDuplicate:true};
      });
      await case4(['accounts:021','accounts:025'],'BUSINESS_CONTROL','cross-store product linkage rejected','catalog.sku.upsert',async()=>{
        await page.locator('#account').selectOption('finance-other-ci');await fillSku4('BATCH4-CROSS',product4);
        const before=db4.prepare('SELECT count(*) n FROM skus').get().n;
        const body=await invoke4('[data-act=catalog-sku-add]','catalog.sku.upsert');assert.equal(body.ok,false);assert.equal(db4.prepare('SELECT count(*) n FROM skus').get().n,before);
        assert.equal(await page.locator('#view').getByText('Produto fictício lote 4',{exact:true}).count(),0);
        assert.equal(await page.locator('#view').getByText('BATCH4-SKU',{exact:true}).count(),0);
        return {rejected:true,noWrite:true,otherStoreDoesNotDisplayProductOrSku:true};
      });
    }else blocked4(skuFields,'SKU scenarios','product creation was not confirmed');
    await page.locator('#account').selectOption('premium-e2e');await openModule('inventory');
    await case4(['inventory:000','inventory:001'],'BUSINESS_CONTROL','inventory period filters invoke real scoped IPC','inventory.dashboard',async()=>{
      const captures=[];
      for(const days of [7,90]){
        await page.locator('#inventory-days').selectOption(String(days));
        const pending=ipcResponse('inventory.dashboard');await page.locator('[data-act=inventory-filter]').click();
        const response=await pending,body=await response.json();
        assert.equal(body.ok,true);assert.deepEqual(response.request().postDataJSON().payload,{accountId:'premium-e2e',days});
        assert.ok(body.result.items.some(r=>r.id==='batch2-listing-a'));assert.ok(body.result.items.every(r=>r.id!=='batch2-listing-b'));
        assert.equal(body.result.coverageVerified,false);
        assert.ok(Math.abs(Date.parse(body.result.cutoff)-(Date.now()-days*86400000))<60000);
        await page.locator('#view[data-render-view=inventory][data-render-state=ready]').waitFor();
        assert.equal(await page.locator('#inventory-days').inputValue(),String(days));
        await page.locator('#view').getByText('Capacete esportivo laranja',{exact:true}).waitFor();
        assert.equal(await page.locator('#view').getByText('Luva impermeavel azul',{exact:true}).count(),0);
        captures.push({days,scope:'premium-e2e',cutoff:body.result.cutoff});
      }
      return {filters:captures,accountIsolation:true};
    });
    // Original inventory includes one directory shortcut per non-executive module.
    // Map by original control identity and destination; use real click, not evaluation.
    const directoryKeys=['compare','browserSync','regionalIntelligence','listings','productOperations','inventory','accounts','tasks','connectors','finance','profitability','ads','pricing','pricingAnalytics','adsIntelligence','growthOpportunities','marketResearch','market','competition','keywords','contentIntelligence','competitiveBenchmark','commercialStrength','buyBox','shareSearch','searchSimulator','revenueRadar','growth','portfolioMatrix','expansionIntelligence','supplierIntelligence','immobilizedCapital','freightIntelligence','seasonality','launchIntelligence','strategyMemory','commercialGoals','digitalSimulator','lifecycle','assortment','kitAffinity','stockCapital','skuForecast','voc','cohorts','repeatPurchase','predictiveHealth','reputationIntelligence','agents','observedLearning','controlCenter','systemHealth','prestart','media','users','admin'];
    const executiveInventory=results.find(row=>row.view==='exec').variants[0].controlInventory;
    for(const [i,key] of directoryKeys.entries()){
      const index=75+2*i,controlId='exec:'+String(index).padStart(3,'0');
      await case4([controlId],'NAVIGATION_CONTROL','workspace shortcut opens '+key,null,async()=>{
        const original=executiveInventory.find(row=>row.index===index);
        assert.equal(original?.view,key,'Inventory identity changed; do not assign evidence to another control');
        assert.equal(original?.action,'nav');assert.ok(original?.name.includes('Abrir módulo'));
        await openModule('exec');await page.locator('.workspace-directory').waitFor();
        const shortcut=page.locator('.workspace-directory .workspace-module[data-view="'+key+'"]');
        assert.equal(await shortcut.count(),1);
        const group=shortcut.locator('xpath=ancestor::details[1]');
        if(await group.getAttribute('open')===null)await group.locator('summary').click();
        await shortcut.click();
        await page.locator('#view[data-render-view="'+key+'"][data-render-state=ready]').waitFor();
        const title=await page.locator('#view-title').innerText();assert.ok(title.trim().length>0);
        assert.ok((await page.locator('#view').innerText()).trim().length>0);
        return {destination:key,title,ready:true,navigationOnly:true};
      });
    }
  }finally{db4.close();}
  persistBatch4();
  console.log('BATCH4_CONTROL_EVIDENCE '+JSON.stringify({passed:batch4Evidence.filter(r=>r.result==='PASS').length,failed:batch4Evidence.filter(r=>r.result==='FAIL').length,blocked:batch4Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:new Set(batch4Evidence.flatMap(r=>r.controlIds)).size,commercialStoreTested:false}));
  assert.deepEqual(batch4Evidence.filter(r=>r.result!=='PASS'),[],'Batch 4 requires individual successful assertions');
  // Batch 5: business controls, actual UI with synthetic accounts, no external calls.
  // Resolve IDs from the captured inventory rather than assuming positions.
  const batch5Evidence=[];
  const persist5=()=>writeReportEvidence(join(output,'batch5-control-evidence.json'),JSON.stringify({baselineCommit:'677e3e0cae84685abb0e4a6355e05df22bb03917',baselineCi:49011622371,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch5Evidence},null,2));
  const id5=(view,identity)=>{
    const items=results.find(r=>r.view===view).variants[0].controlInventory.filter(r=>r.id===identity||r.action===identity);
    assert.equal(items.length,1,view+': ambiguous or missing identity '+identity);
    return view+':'+String(items[0].index).padStart(3,'0');
  };
  const ids5=(view,identities)=>identities.map(i=>id5(view,i));
  const case5=async(controlIds,scenario,method,fn)=>{
    try{const evidence=await fn();batch5Evidence.push({controlIds,kind:'BUSINESS_CONTROL',scenario,method,result:'PASS',evidence});}
    catch(error){batch5Evidence.push({controlIds,kind:'BUSINESS_CONTROL',scenario,method,result:'FAIL',reason:String(error).slice(0,800)});}
    finally{persist5();}
  };
  const skip5=(controlIds,scenario,reason)=>{batch5Evidence.push({controlIds,scenario,result:'BLOCKED',reason});persist5();};
  const db5=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  try{
    const invoke5=async(selector,method)=>{
      const pending=ipcResponse(method);await page.locator(selector).click();const response=await pending;
      return {body:await response.json(),payload:response.request().postDataJSON().payload};
    };
    const ok5=async(selector,method)=>{
      const r=await invoke5(selector,method);assert.equal(r.body.ok,true,method+' rejected');assert.notEqual(r.body.result?.ok,false);return r;
    };
    const mediaIds=ids5('media',['media-file','media-alt','media-add']);
    const countMedia=()=>db5.prepare('SELECT count(*) n FROM media_library').get().n;
    const png5=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfXcAAAAASUVORK5CYII=','base64');
    const {createHash:hash5}=await import('node:crypto');
    const expectedHash=hash5('sha256').update(png5).digest('hex');
    let media5;
    await page.locator('#account').selectOption('premium-e2e');await openModule('media');
    await case5(mediaIds,'missing file rejected with no local write',null,async()=>{
      const before=countMedia();await page.locator('#media-file').setInputFiles([]);await page.locator('[data-act=media-add]').click();
      await page.getByText('Escolha uma imagem.',{exact:true}).waitFor();assert.equal(countMedia(),before);return {noWrite:true};
    });
    await case5(mediaIds,'invalid image signature rejected','media.add',async()=>{
      const before=countMedia();await page.locator('#media-file').setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('not a PNG')});
      const r=await invoke5('[data-act=media-add]','media.add');assert.equal(r.body.ok,false);assert.equal(countMedia(),before);return {noWrite:true};
    });
    await case5(mediaIds,'local image preserves bytes, description and selected store','media.add',async()=>{
      const before=countMedia();await page.locator('#media-file').setInputFiles({name:'batch5.png',mimeType:'image/png',buffer:png5});await page.locator('#media-alt').fill('Imagem sintética lote 5');
      const r=await ok5('[data-act=media-add]','media.add');media5=r.body.result.id;assert.ok(media5);assert.equal(r.body.result.sha256,expectedHash);
      const row=db5.prepare('SELECT account_id,filename,mime_type,byte_size,sha256,content_base64,alt_text FROM media_library WHERE id=?').get(media5);
      assert.deepEqual({...row},{account_id:'premium-e2e',filename:'batch5.png',mime_type:'image/png',byte_size:png5.length,sha256:expectedHash,content_base64:png5.toString('base64'),alt_text:'Imagem sintética lote 5'});
      assert.equal(countMedia(),before+1);await page.locator('[data-act=media-preview][data-id="'+media5+'"]').waitFor();return {persisted:true,sha256:expectedHash,accountScoped:true};
    });
    if(media5){
      const preview='[data-act=media-preview][data-id="'+media5+'"]',remove='[data-act=media-delete][data-id="'+media5+'"]',previewId='media:conditional:preview:batch5',deleteId='media:conditional:delete:batch5';
      await case5([previewId],'preview uses persisted image and alt text','media.get',async()=>{
        const r=await ok5(preview,'media.get');assert.equal(r.body.result.sha256,expectedHash);assert.equal(r.payload.accountId,'premium-e2e');
        const img=page.locator('#media-'+media5+' img');await img.waitFor();assert.equal(await img.getAttribute('alt'),'Imagem sintética lote 5');
        await img.evaluate(el=>el.decode());assert.ok(await img.evaluate(el=>el.naturalWidth>0));return {decoded:true,hashMatched:true};
      });
      await case5([previewId],'image absent from other store', 'media.list',async()=>{
        await page.locator('#account').selectOption('finance-other-ci');await openModule('media');assert.equal(await page.locator(preview).count(),0);assert.equal(await page.locator(remove).count(),0);
        await page.locator('#account').selectOption('premium-e2e');await openModule('media');await page.locator(preview).waitFor();return {otherStoreHidden:true,ownStoreVisible:true};
      });
      await case5([deleteId],'cancel deletion preserves row',null,async()=>{
        await Promise.all([page.waitForEvent('dialog').then(d=>d.dismiss()),page.locator(remove).click()]);assert.ok(db5.prepare('SELECT id FROM media_library WHERE id=?').get(media5));return {noWrite:true};
      });
      await case5([deleteId],'confirmed deletion removes only fixture image','media.delete',async()=>{
        const before=countMedia(),pending=ipcResponse('media.delete');
        await Promise.all([page.waitForEvent('dialog').then(d=>d.accept()),page.locator(remove).click()]);
        const body=await (await pending).json();assert.equal(body.ok,true);assert.equal(countMedia(),before-1);
        assert.equal(db5.prepare('SELECT id FROM media_library WHERE id=?').get(media5),undefined);
        await page.locator(remove).waitFor({state:'detached'});return {deleted:true,onlyFixture:true};
      });
    }else skip5(['media:conditional:preview:batch5','media:conditional:delete:batch5'],'preview and delete','fixture image not confirmed');
    await openModule('users');
    const userIds=ids5('users',['us-name','us-email','us-password','us-role','us-save']);
    const email5='batch5-fixture@example.invalid';
    const userRow=()=>db5.prepare('SELECT id,email,display_name,role,is_active FROM users WHERE email=?').get(email5);
    const fillUser=async(password)=>{
      await page.locator('#us-name').fill('Usuário sintético lote 5');await page.locator('#us-email').fill(email5);
      await page.locator('#us-password').fill(password);await page.locator('#us-role').selectOption('visualizador');
    };
    await case5(userIds,'missing password rejects new local user','user.upsert',async()=>{
      await fillUser('');const r=await invoke5('[data-act=user-save]','user.upsert');assert.equal(r.body.ok,false);assert.equal(userRow(),undefined);return {noWrite:true};
    });
    await case5(userIds,'create synthetic viewer with correct role','user.upsert',async()=>{
      await fillUser('fixture-only-password-2026');const r=await ok5('[data-act=user-save]','user.upsert');assert.equal(r.body.result.created,true);
      const row=userRow();assert.equal(row.id,r.body.result.id);assert.equal(row.display_name,'Usuário sintético lote 5');assert.equal(row.role,'visualizador');assert.equal(row.is_active,1);
      await page.locator('[data-act=user-edit][data-id="'+row.id+'"]').waitFor();return {persisted:true,role:'visualizador'};
    });
    const createdUser=userRow();
    if(createdUser){
      const uid=createdUser.id,edit='[data-act=user-edit][data-id="'+uid+'"]',toggle='[data-act=user-toggle][data-id="'+uid+'"]';
      await case5(['users:conditional:edit:batch5'],'edit loads exact record, never password',null,async()=>{
        await page.locator(edit).click();assert.equal(await page.locator('#us-id').inputValue(),uid);assert.equal(await page.locator('#us-email').inputValue(),email5);
        assert.equal(await page.locator('#us-password').inputValue(),'');assert.equal(await page.locator('#us-role').inputValue(),'visualizador');assert.equal(await page.locator('#us-save').innerText(),'Salvar alterações');return {identityMatched:true,passwordEmpty:true};
      });
      await case5(userIds.concat('users:conditional:edit:batch5'),'update same local user without replacing password','user.upsert',async()=>{
        await page.locator(edit).click();await page.locator('#us-name').fill('Usuário sintético atualizado');
        const r=await ok5('[data-act=user-save]','user.upsert');assert.equal(r.body.result.id,uid);assert.equal(r.body.result.created,false);
        assert.equal(userRow().display_name,'Usuário sintético atualizado');assert.equal(db5.prepare('SELECT count(*) n FROM users WHERE email=?').get(email5).n,1);
        await page.locator('#view').getByText('Usuário sintético atualizado',{exact:true}).waitFor();return {oneRow:true,updated:true};
      });
      await case5(['users:conditional:toggle:batch5'],'deactivate and reactivate fixture viewer','user.setActive',async()=>{
        for(const [before,after] of [[1,0],[0,1],[1,0]]){
          const sel=toggle+'[data-enabled="'+before+'"]';await page.locator(sel).waitFor();await ok5(sel,'user.setActive');assert.equal(userRow().is_active,after);
          await page.locator(toggle+'[data-enabled="'+after+'"]').waitFor();
        }return {deactivatedAtEnd:true};
      });
    }else skip5(['users:conditional:edit:batch5','users:conditional:toggle:batch5'],'edit and toggle','synthetic user not confirmed');
    await openModule('compare');
    const dateFields=['cmp-primary-from','cmp-primary-to','cmp-previous-from','cmp-previous-to'];
    const compareFields=['cmp-account','cmp-marketplace','cmp-listing-id','cmp-sku-id','cmp-group',...dateFields,'compare-detail'];
    const compareIds=ids5('compare',compareFields);
    const d5=offset=>{const now=new Date();return new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+offset)).toISOString().slice(0,10);};
    for(const [preset,offsets] of [['7',[-7,-1,-14,-8]],['30',[-30,-1,-60,-31]],['today',[0,0,-1,-1]]]){
      await case5(ids5('compare',['cmp-preset',...dateFields]),'preset '+preset+' computes exact UTC date windows',null,async()=>{
        await page.locator('#cmp-preset').selectOption(preset);
        for(const [i,id] of dateFields.entries())assert.equal(await page.locator('#'+id).inputValue(),d5(offsets[i]));
        return {preset,utcWindows:offsets.map(d5)};
      });
    }
    const dates5=['2020-01-08','2020-01-14','2020-01-01','2020-01-07'];
    const compareSetup=async()=>{
      await page.locator('#cmp-account').selectOption('premium-e2e');await page.locator('#cmp-marketplace').selectOption('mercado_livre');
      await page.locator('#cmp-listing-id').fill('batch2-listing-a');await page.locator('#cmp-sku-id').fill('');
      for(const [i,id] of dateFields.entries())await page.locator('#'+id).fill(dates5[i]);
    };
    await case5(compareIds,'custom periods and exact filters reach real service','kpi.compare.detail',async()=>{
      await compareSetup();await page.locator('#cmp-group').selectOption('listing');assert.equal(await page.locator('#cmp-preset').inputValue(),'custom');
      const r=await ok5('[data-act=compare-detail]','kpi.compare.detail');
      assert.deepEqual(r.payload,{accountId:'premium-e2e',marketplace:'mercado_livre',listingId:'batch2-listing-a',groupBy:'listing',primaryFrom:dates5[0],primaryTo:dates5[1],comparisonFrom:dates5[2],comparisonTo:dates5[3]});
      assert.equal(r.body.result.primary.start,dates5[0]+'T00:00:00.000Z');assert.equal(r.body.result.comparison.start,dates5[2]+'T00:00:00.000Z');
      await page.locator('#compare-detail-out').getByText('Diagnósticos de desempenho',{exact:true}).waitFor();
      assert.equal(await page.locator('#compare-detail-out').getByText('Luva impermeavel azul',{exact:true}).count(),0);
      return {scopeMatched:true,datesMatched:true,otherStoreNotDisplayed:true};
    });
    for(const group of ['account','product','marketplace']){
      await case5(ids5('compare',['cmp-group','compare-detail']),'comparison grouping '+group,'kpi.compare.detail',async()=>{
        await page.locator('#cmp-group').selectOption(group);const r=await ok5('[data-act=compare-detail]','kpi.compare.detail');
        assert.equal(r.payload.groupBy,group);assert.ok(Array.isArray(r.body.result.rows));await page.locator('#compare-detail-out').getByText('Diagnósticos de desempenho',{exact:true}).waitFor();
        return {group,rows:r.body.result.rows.length};
      });
    }
    await case5(ids5('compare',['cmp-sku-id','compare-detail']),'nonexistent SKU filter does not manufacture rows','kpi.compare.detail',async()=>{
      await page.locator('#cmp-listing-id').fill('');await page.locator('#cmp-sku-id').fill('batch5-absent-sku');await page.locator('#cmp-group').selectOption('listing');
      const r=await ok5('[data-act=compare-detail]','kpi.compare.detail');assert.equal(r.payload.skuId,'batch5-absent-sku');assert.deepEqual(r.body.result.rows,[]);
      await page.locator('#compare-detail-out').getByText('Nenhum snapshot encontrado nos períodos escolhidos.',{exact:true}).waitFor();return {emptyResult:true};
    });
    await case5(ids5('compare',['cmp-primary-from','cmp-primary-to','compare-detail']),'reversed dates rejected','kpi.compare.detail',async()=>{
      await page.locator('#cmp-primary-from').fill('2020-01-15');const r=await invoke5('[data-act=compare-detail]','kpi.compare.detail');assert.equal(r.body.ok,false);return {rejected:true};
    });
  }finally{db5.close();}
  persist5();
  console.log('BATCH5_CONTROL_EVIDENCE '+JSON.stringify({passed:batch5Evidence.filter(r=>r.result==='PASS').length,failed:batch5Evidence.filter(r=>r.result==='FAIL').length,blocked:batch5Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:new Set(batch5Evidence.flatMap(r=>r.controlIds)).size,commercialStoreTested:false}));
  assert.deepEqual(batch5Evidence.filter(r=>r.result!=='PASS'),[],'Batch 5 requires individual successful assertions');
  // Batch 6: exercise actual table controls and each favorite, not mere rendering.
  // Keep conditional prerequisites explicit, and persist individual assertions.
  const batch6Evidence=[];
  const persist6=()=>writeReportEvidence(join(output,'batch6-control-evidence.json'),JSON.stringify({baselineCommit:'a5f4937e32f87df050612b77fff828ee3387198c',baselineCi:49027345090,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch6Evidence},null,2));
  const record6=(controlId,kind,scenario,result,evidence)=>{batch6Evidence.push({controlIds:[controlId],kind,scenario,result,...(result==='PASS'?{evidence}:{reason:String(evidence).slice(0,800)})});persist6();};
  const check6=async(id,kind,scenario,fn)=>{
    try{record6(id,kind,scenario,'PASS',await fn());}
    catch(error){record6(id,kind,scenario,'FAIL',error);}
  };
  const controlId6=(view,row)=>view+':'+String(row.index).padStart(3,'0');
  await page.locator('#account').selectOption('premium-e2e');
  await openModule('exec');await page.locator('.workspace-directory').waitFor();
  const favorites6=results.find(r=>r.view==='exec').variants[0].controlInventory.filter(r=>r.name.startsWith('Favoritar '));
  assert.equal(favorites6.length,56,'Expected original inventory of favorites');
  // Locate collapsed controls by DOM identity before expanding their category.
  const star6=row=>page.locator('.workspace-directory').getByRole('button',{name:row.name,exact:true,includeHidden:true});
  const expand6=async star=>{const group=star.locator('xpath=ancestor::details[1]');if(await group.getAttribute('open')===null)await group.locator('summary').click();};
  const prior6=new Map(), toggled6=new Map();
  for(const row of favorites6){
    const id=controlId6('exec',row),star=star6(row);
    try{
      assert.equal(await star.count(),1);await expand6(star);
      const before=await star.getAttribute('aria-pressed');assert.ok(['true','false'].includes(before));prior6.set(id,before);
      const key=await star.locator('..').locator('.workspace-module').getAttribute('data-view');assert.ok(key);
      // Exercise both states, then persist the enabled state across reload.
      if(before==='true'){await star.click();assert.equal(await star.getAttribute('aria-pressed'),'false');}
      await star.click();assert.equal(await star.getAttribute('aria-pressed'),'true');
      const quick=page.locator('.lord-quick .actions').first().locator('[data-view="'+key+'"]');assert.equal(await quick.count(),1);
      toggled6.set(id,key);
    }catch(error){record6(id,'PREFERENCE_CONTROL','toggle exact favorite','FAIL',error);}
  }
  const save6=async()=>{
    const save=page.locator('[data-custom=save]');
    if(!await save.isVisible())await page.locator('[data-custom=open]').click();
    assert.equal(await save.isEnabled(),true,'Preferences must be dirty before saving');
    const [response]=await Promise.all([ipcResponse('ui.preferences.set'),save.click({timeout:5000})]);
    const body=await response.json();assert.equal(body.ok,true);
    await page.getByText('Preferências salvas para o usuário.',{exact:true}).last().waitFor();
    await page.reload();await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();await page.locator('.lord-widget').first().waitFor({state:'attached'});
  };
  let saveError6;
  if(toggled6.size>0){try{await save6();}catch(error){saveError6=error;}}
  for(const row of favorites6){
    const id=controlId6('exec',row);if(!toggled6.has(id))continue;
    await check6(id,'PREFERENCE_CONTROL','favorite survives actual preference save and reload',async()=>{
      if(saveError6)throw saveError6;
      const star=star6(row),key=toggled6.get(id);await expand6(star);
      assert.equal(await star.getAttribute('aria-pressed'),'true');assert.equal(await page.locator('.lord-quick .actions').first().locator('[data-view="'+key+'"]').count(),1);
      return {key,enabledAfterReload:true,realIpc:'ui.preferences.set',baseline:prior6.get(id)};
    });
  }
  // Restore the baseline user's preferences; do not carry artificial favorites into later checks.
  for(const row of favorites6){
    const id=controlId6('exec',row);if(!prior6.has(id))continue;
    const star=star6(row);await expand6(star);
    if(await star.getAttribute('aria-pressed')!==prior6.get(id))await star.click();
  }
  // Saving the restored state is required; if not dirty no save is necessary.
  if(prior6.size>0&&await page.locator('[data-custom=save]').isEnabled())await save6();
  for(const row of favorites6){
    const id=controlId6('exec',row);if(prior6.has(id))assert.equal(await star6(row).getAttribute('aria-pressed'),prior6.get(id),'Favorite restoration '+id);
  }
  // Add synthetic rows only to the temporary CI database after all earlier batches.
  // Enough distinct account/listing rows to exercise previously disabled page controls.
  const fixture6=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  try{
    fixture6.exec('PRAGMA busy_timeout=5000');const at=new Date().toISOString();
    const insertAccount=fixture6.prepare('INSERT INTO accounts(id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
    const insertListing=fixture6.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
    for(let i=0;i<28;i++){
      const n=String(i).padStart(2,'0'),market=i%2?'shopee':'mercado_livre';
      insertAccount.run('batch6-account-'+n,market,'batch6-seller-'+n,'Loja fictícia paginação '+n,'batch6-'+n,(i+1)/30,i%2,1,at,at);
      insertListing.run('batch6-listing-'+n,'premium-e2e','mercado_livre','MLB600000'+n,'Produto fictício paginação '+n,'ACTIVE',at,at);
    }
  }finally{fixture6.close();}
  // Inventory identities are matched by full original table header signatures.
  // Ambiguous or absent tables and equal-valued columns remain BLOCKED.
  const tables6=[];
  for(const view of results){
    const items=view.variants[0].controlInventory;
    for(let i=0;i<items.length;i++){
      if(items[i].name!=='Pesquisar nesta tabela'||items[i+1]?.name!=='Anterior'||items[i+2]?.name!=='Próxima')continue;
      const sorts=[];let j=i+3;
      while(items[j]?.name.startsWith('Ordenar por ')){sorts.push(items[j]);j++;}
      if(sorts.length)tables6.push({view:view.view,search:items[i],prev:items[i+1],next:items[i+2],sorts});
    }
  }
  const readRows6=table=>table.locator('tbody tr').evaluateAll(rows=>rows.map(r=>({text:r.textContent,hidden:r.hidden,cells:Array.from(r.cells,c=>c.textContent.trim())})));
  const compare6=(a,b,dir)=>{
    const empty=v=>!v||/^(?:—|–|não informado|não comprovada|indisponível)$/i.test(v);
    if(empty(a)||empty(b))return empty(a)===empty(b)?0:empty(a)?1:-1;
    const number=v=>{const m=v.match(/^(R\$\s*)?(-?\d+(?:\.\d{3})*(?:,\d+)?)(?:\s*(%|d))?$/);return m?{n:Number(m[2].split('.').join('').replace(',','.')),u:m[1]?'BRL':m[3]||''}:null;};
    const date=v=>{const m=v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);if(!m)return null;const t=Date.UTC(+m[3],+m[2]-1,+m[1],+(m[4]||0),+(m[5]||0),+(m[6]||0));const d=new Date(t);return d.getUTCDate()===+m[1]&&d.getUTCMonth()===+m[2]-1&&d.getUTCFullYear()===+m[3]?t:null;};
    const x=number(a),y=number(b),da=date(a),db=date(b);
    if(x&&y&&x.u===y.u)return dir*(x.n-y.n);
    if(da!==null&&db!==null)return dir*(da-db);
    return dir*new Intl.Collator('pt-BR',{numeric:true,sensitivity:'base'}).compare(a,b);
  };
  for(const spec of tables6){
    const view=spec.view,signature=spec.sorts.map(r=>r.name),controls=[spec.search,spec.prev,spec.next,...spec.sorts];
    await openModule(view);
    const wrappers=page.locator('#view [data-table-id]');
    const candidates=await wrappers.evaluateAll((nodes,expected)=>nodes.map((n,i)=>({i,headers:Array.from(n.querySelectorAll('[data-table-sort]'),x=>x.getAttribute('aria-label'))})).filter(t=>JSON.stringify(t.headers)===JSON.stringify(expected)).map(t=>t.i),signature);
    if(candidates.length!==1){
      for(const row of controls)record6(controlId6(view,row),'TABLE_CONTROL','match exact original table','BLOCKED','Original header signature not unique or not present in current fixture');
      continue;
    }
    const table=wrappers.nth(candidates[0]),search=table.locator('[data-table-search]'),prev=table.locator('[data-table-action=prev]'),next=table.locator('[data-table-action=next]');
    const rows=await readRows6(table);
    if(!rows.length){
      for(const row of controls)record6(controlId6(view,row),'TABLE_CONTROL','exercise table','BLOCKED','No fixture rows');
      continue;
    }
    await check6(controlId6(view,spec.search),'TABLE_CONTROL','search filters actual rows and resets',async()=>{
      const token=rows[0].cells.find(v=>v&&v!=='—')||rows[0].text.trim();
      assert.ok(token);
      await search.fill(token);
      const actual=await readRows6(table),expected=actual.filter(r=>r.text.toLocaleLowerCase('pt-BR').includes(token.trim().toLocaleLowerCase('pt-BR'))).slice(0,25).map(r=>r.text);
      assert.deepEqual(actual.filter(r=>!r.hidden).map(r=>r.text),expected);
      await search.fill('zz_batch6_no_matching_row_zz');assert.equal((await readRows6(table)).filter(r=>!r.hidden).length,0);
      await search.fill('');assert.equal((await readRows6(table)).filter(r=>!r.hidden).length,Math.min(rows.length,25));
      return {positiveMatches:expected.length,negativeMatches:0,restoredRows:rows.length,tableHeaders:signature};
    });
    await search.fill('');
    if(rows.length>25){
      await check6(controlId6(view,spec.next),'TABLE_CONTROL','next page changes visible rows',async()=>{
        const before=await readRows6(table);assert.equal(await next.isEnabled(),true);await next.click();
        assert.equal(await table.getAttribute('data-page'),'1');const after=await readRows6(table);
        assert.deepEqual(after.filter(r=>!r.hidden).map(r=>r.text),before.slice(25,50).map(r=>r.text));
        assert.equal(await prev.isEnabled(),true);return {page:1,visibleRows:after.filter(r=>!r.hidden).length,total:rows.length};
      });
      await check6(controlId6(view,spec.prev),'TABLE_CONTROL','previous page restores first rows',async()=>{
        assert.equal(await prev.isEnabled(),true);await prev.click();assert.equal(await table.getAttribute('data-page'),'0');
        const after=await readRows6(table);assert.deepEqual(after.filter(r=>!r.hidden).map(r=>r.text),after.slice(0,25).map(r=>r.text));assert.equal(await prev.isEnabled(),false);return {page:0,total:rows.length};
      });
    }else for(const row of [spec.prev,spec.next])record6(controlId6(view,row),'TABLE_CONTROL','pagination prerequisite','BLOCKED','Requires more than 25 actual fixture rows; current rows='+rows.length);
    for(const [column,row] of spec.sorts.entries()){
      const id=controlId6(view,row);
      const current=await readRows6(table),values=current.map(r=>r.cells[column]||'');
      const nonMissing=values.filter(v=>v&&!/^(?:—|–|não informado|não comprovada|indisponível)$/i.test(v));
      if(!nonMissing.some(v=>compare6(v,nonMissing[0],1)!==0)){
        record6(id,'TABLE_CONTROL','sort ascending and descending','BLOCKED','No two distinct comparable non-missing values in this fixture column');continue;
      }
      await check6(id,'TABLE_CONTROL','sort actual rows both directions',async()=>{
        const button=table.getByRole('button',{name:row.name,exact:true});assert.equal(await button.count(),1);
        const original=await readRows6(table);
        // Current column may already be active; force the ascending direction by real clicks.
        await button.click();if(await table.getAttribute('data-sort-direction')!=='asc')await button.click();
        assert.equal(await table.getAttribute('data-sort-column'),String(column));
        for(const dir of [1,-1]){
          if(dir===-1)await button.click();
          assert.equal(await table.getAttribute('data-sort-direction'),dir===1?'asc':'desc');
          const sorted=await readRows6(table);
          assert.deepEqual(sorted.map(r=>r.text).sort(),original.map(r=>r.text).sort(),'Sorting lost or duplicated rows');
          const ordered=sorted.map(r=>r.cells[column]||'');
          assert.ok(ordered.slice(1).every((v,i)=>compare6(ordered[i],v,dir)<=0),'Rows not monotonic in requested direction');
          assert.deepEqual(sorted.filter(r=>!r.hidden).map(r=>r.text),sorted.slice(0,25).map(r=>r.text));
        }
        return {rows:original.length,column,ascending:true,descending:true,noRowLoss:true,tableHeaders:signature};
      });
    }
  }
  persist6();
  console.log('BATCH6_CONTROL_EVIDENCE '+JSON.stringify({passed:batch6Evidence.filter(r=>r.result==='PASS').length,failed:batch6Evidence.filter(r=>r.result==='FAIL').length,blocked:batch6Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:new Set(batch6Evidence.flatMap(r=>r.controlIds)).size,tableGroups:tables6.length,commercialStoreTested:false}));
  assert.deepEqual(batch6Evidence.filter(r=>r.result==='FAIL'),[],'Batch 6 actual assertion failures; blocked prerequisites are never marked approved');
  // Batch 7: validate actual local configuration controls by exact original identity.
  // Blank numeric fields are individually exercised, not credited as valid numeric updates.
  // Only synthetic accounts; never invoke any report run, remote connector or marketplace write.
  const batch7Evidence=[];
  const persist7=()=>writeReportEvidence(join(output,'batch7-control-evidence.json'),JSON.stringify({baselineCommit:'3ae957ae71e91e64c074983f1edf7642fe8667c2',baselineCi:49031586883,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch7Evidence},null,2));
  const rec7=(ids,kind,scenario,result,detail)=>{
    batch7Evidence.push({controlIds:ids,kind,scenario,result,...(result==='PASS'?{evidence:detail}:{reason:String(detail).slice(0,800)})});persist7();
  };
  const check7=async(ids,kind,scenario,fn)=>{
    try{rec7(ids,kind,scenario,'PASS',await fn());return true;}
    catch(error){rec7(ids,kind,scenario,'FAIL',error);return false;}
  };
  const specs7=[
    ['regionalIntelligence','regional','regional-save','growth.regional'],
    ['pricingAnalytics','pricing','pricing-save','growth.pricing'],
    ['adsIntelligence','ads-intelligence','ads-intelligence-save','growth.ads'],
    ['marketResearch','market','market-save','growth.market'],
    ['contentIntelligence','content-intelligence','content-intelligence-save','growth.content'],
    ['competitiveBenchmark','bench','bench-save','growth.benchmark'],
    ['commercialStrength','strength','strength-save','growth.strength'],
    ['buyBox','buy-box','buy-box-policy','growth.buyBox'],
    ['shareSearch','share-search','share-search-save','growth.shareSearch'],
    ['searchSimulator','search-sim','search-sim-save','growth.searchSimulator'],
    ['portfolioMatrix','portfolio','portfolio-save','growth.portfolio'],
    ['expansionIntelligence','expansion','expansion-save','growth.expansion'],
    ['supplierIntelligence','supplier','supplier-save','growth.suppliers'],
    ['immobilizedCapital','imm','imm-save','growth.immobilized'],
    ['freightIntelligence','freight','freight-save','growth.freight'],
    ['seasonality','season','season-save','growth.seasonality'],
    ['launchIntelligence','launch-intel','launch-intel-policy','growth.launchIntel'],
    ['strategyMemory','strategy','strategy-save-policy','growth.strategy'],
    ['commercialGoals','goals','goals-save-policy','growth.goals'],
    ['digitalSimulator','digital','digital-save','growth.digital'],
    ['lifecycle','life','life-save','growth.lifecycle'],
    ['assortment','assortment','assortment-save','growth.assortment'],
    ['kitAffinity','kit','kit-save','growth.kitAffinity'],
    ['stockCapital','stock-capital','stock-capital-save','growth.stockCapital'],
    ['skuForecast','sku-forecast','sku-forecast-save','growth.skuForecast'],
    ['cohorts','cohort','cohort-save','growth.cohorts'],
    ['repeatPurchase','repeat','repeat-save','growth.repeatPurchase'],
    ['predictiveHealth','hr','hr-save','growth.predictiveHealth'],
    ['reputationIntelligence','rep','rep-save','growth.reputation'],
    ['observedLearning','learning','learning-save','control.learning']
  ];
  const selected7='batch6-account-00',other7='batch6-account-01';
  // Refresh the account selector to observe the previously inserted synthetic fixtures.
  await page.reload();await page.locator('#account option[value="'+selected7+'"]').waitFor({state:'attached'});
  await page.locator('#account').selectOption(selected7);
  const state7=async(method,accountId)=>{
    const r=await reportIpc(method+'.get',{accountId});
    const cfg=r.config??r;assert.ok(cfg.policy&&Object.hasOwn(cfg,'revision'));
    return {revision:cfg.revision,policy:cfg.policy};
  };
  for(const [view,prefix,action,method] of specs7){
    const inventory=results.find(r=>r.view===view).variants[0].controlInventory;
    const numeric=inventory.filter(r=>r.type==='number'&&r.id?.startsWith(prefix+'-'));
    const saveRow=inventory.find(r=>r.action===action),enabledRow=inventory.find(r=>r.id===prefix+'-enabled');
    assert.ok(saveRow&&enabledRow,'Original policy controls missing: '+view);
    const saveId=controlId6(view,saveRow),enabledId=controlId6(view,enabledRow);
    const numericIds=numeric.map(r=>controlId6(view,r));
    const config=page.locator('#'+prefix+(prefix==='learning'?'-editor':'-config'));
    const save=config.locator('[data-act="'+action+'"]'),enabled=config.locator('#'+prefix+'-enabled');
    let baseline,other;
    try{
      await openModule(view);await config.waitFor({state:'visible',timeout:5000});
      assert.equal(await config.getAttribute('data-account'),selected7);
      baseline=await state7(method,selected7);other=await state7(method,other7);
      assert.equal(await enabled.isChecked(),baseline.policy.enabled);
    }catch(error){rec7([saveId,enabledId,...numericIds],'POLICY_CONTROL','establish exact synthetic policy fixture','BLOCKED',error);continue;}
    let setterRequests=0;
    const observe7=req=>{try{if(req.url().endsWith('/api/ipc')&&req.postDataJSON()?.method===method+'.set')setterRequests++;}catch{}};
    page.on('request',observe7);
    try{
      for(const row of numeric){
        const id=controlId6(view,row),field=config.locator('#'+row.id);
        if(await field.count()!==1||!await field.isVisible()||!await field.isEnabled()){
          rec7([id],'FIELD_VALIDATION','reject individually blank numeric field','BLOCKED','Field not uniquely available in original policy configuration');continue;
        }
        const original=await field.inputValue(),requestsBefore=setterRequests;
        await check7([id],'FIELD_VALIDATION','blank numeric field rejected before policy write',async()=>{
          assert.notEqual(original.trim(),'','Baseline must have a known numeric value');
          // Observe newly inserted error toast only; existing toasts cannot satisfy this assertion.
          await page.evaluate(()=>{
            window.__batch7Observer?.disconnect();window.__batch7Error=null;
            window.__batch7Observer=new MutationObserver(changes=>{
              for(const change of changes)for(const n of change.addedNodes)
                if(n instanceof HTMLElement&&n.matches('.toast.bad'))window.__batch7Error=n.textContent;
            });
            window.__batch7Observer.observe(document.querySelector('#toasts'),{childList:true});
          });
          try{
            await field.fill('');await save.click({timeout:3000});
            await page.waitForFunction(()=>typeof window.__batch7Error==='string',null,{timeout:3000});
            const message=await page.evaluate(()=>window.__batch7Error);
            assert.match(message,/Preencha.*limites|Preencha.*pesos/i);
            assert.equal(setterRequests,requestsBefore,'Invalid field issued a policy write');
            assert.deepEqual(await state7(method,selected7),baseline);
            return {field:row.id,explicitRejection:message,noSetterRequest:true,revisionUnchanged:true};
          }finally{
            await page.evaluate(()=>window.__batch7Observer?.disconnect());
            await field.fill(original);
          }
        });
      }
      // Test cancel independently of the write. If the current policy changed
      // unexpectedly, do not attempt additional writes for this module.
      const unchanged=await state7(method,selected7);
      if(JSON.stringify(unchanged)!==JSON.stringify(baseline)){
        rec7([saveId,enabledId],'POLICY_CONTROL','save and restore policy','BLOCKED','Unexpected policy change during invalid input checks; no further writes');continue;
      }
      const cancelled=await check7([saveId,enabledId],'POLICY_CONTROL','cancel confirmation leaves revision unchanged',async()=>{
        await enabled.setChecked(!baseline.policy.enabled);
        const before=setterRequests;
        await Promise.all([page.waitForEvent('dialog',{timeout:5000}).then(d=>d.dismiss()),save.click({timeout:5000})]);
        assert.equal(setterRequests,before);assert.deepEqual(await state7(method,selected7),baseline);
        return {noWrite:true,cancelled:true};
      });
      if(!cancelled){rec7([saveId,enabledId],'POLICY_CONTROL','confirmed policy change','BLOCKED','Cancel prerequisite failed; no further writes');continue;}
      const submit7=async(expected)=>{
        const [response]=await Promise.all([
          page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method===method+'.set',{timeout:10000}),
          page.waitForEvent('dialog',{timeout:5000}).then(d=>d.accept()),save.click({timeout:5000})
        ]);
        const body=await response.json();assert.equal(body.ok,true,JSON.stringify(body.error??null));
        const payload=response.request().postDataJSON().payload;
        assert.equal(payload.accountId,selected7);assert.equal(payload.confirmed,true);
        assert.equal(payload.expectedRevision,expected.revision);assert.deepEqual(payload.policy,{...expected.policy,enabled:!expected.policy.enabled});
        assert.ok(body.result.revision);assert.notEqual(body.result.revision,expected.revision);
        const stored=await state7(method,selected7);
        assert.deepEqual(stored,{revision:body.result.revision,policy:payload.policy});
        await page.locator('#view[data-render-view="'+view+'"][data-render-state=ready]').waitFor();
        await page.waitForFunction(([id,revision])=>document.getElementById(id)?.dataset.revision===revision,[prefix+(prefix==='learning'?'-editor':'-config'),stored.revision],{timeout:5000});
        assert.equal(await enabled.isChecked(),stored.policy.enabled);
        assert.deepEqual(await state7(method,other7),other);
        return stored;
      };
      let stored;
      const saved=await check7([saveId,enabledId],'POLICY_CONTROL','confirmed local policy save and scoped readback',async()=>{
        await enabled.setChecked(!baseline.policy.enabled);
        stored=await submit7(baseline);
        await openModule(view);assert.equal(await enabled.isChecked(),stored.policy.enabled);
        return {revision:stored.revision,enabled:stored.policy.enabled,readbackMatched:true,otherStoreUnchanged:true};
      });
      if(saved){
        await check7([saveId,enabledId],'POLICY_CONTROL','restore original policy on synthetic account',async()=>{
          await enabled.setChecked(baseline.policy.enabled);
          const restored=await submit7(stored);assert.deepEqual(restored.policy,baseline.policy);
          return {restored:true,otherStoreUnchanged:true};
        });
      }else rec7([saveId,enabledId],'POLICY_CONTROL','restore original policy','BLOCKED','Confirmed save not established; do not repeat an uncertain write');
    }finally{page.off('request',observe7);}
  }
  persist7();
  console.log('BATCH7_CONTROL_EVIDENCE '+JSON.stringify({passed:batch7Evidence.filter(r=>r.result==='PASS').length,failed:batch7Evidence.filter(r=>r.result==='FAIL').length,blocked:batch7Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:new Set(batch7Evidence.flatMap(r=>r.controlIds)).size,modules:specs7.length,commercialStoreTested:false}));
  assert.deepEqual(batch7Evidence.filter(r=>r.result==='FAIL'),[],'Batch 7 actual policy assertion failures');
  // Batch 8: strengthen numeric validation to actual distinct-value persistence.
  // Separate synthetic account from Batch 7. Policies stay disabled; no report/run/connectors.
  // Explicit schema rejection with unchanged state is a blocked candidate, not a pass.
  const batch8Evidence=[];
  const persist8=()=>writeReportEvidence(join(output,'batch8-control-evidence.json'),JSON.stringify({baselineCommit:'b702df098b1e21ad30cab1b3cd9b83c2422d0e90',baselineCi:49039666835,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch8Evidence},null,2));
  const rec8=(id,result,detail)=>{batch8Evidence.push({controlIds:[id],kind:'DISTINCT_POLICY_VALUE',scenario:'individual changed value and scoped persistence',result,...(result==='PASS'?{evidence:detail}:{reason:String(detail).slice(0,1000)})});persist8();};
  const own8='batch6-account-02',other8='batch6-account-03';
  await page.locator('#account').selectOption(own8);
  const special8={'stock-capital-age':['maxAgeHours'],'stock-capital-max':['maxSkus'],'stock-capital-review':['reviewThresholdCents'],'rep-days':['maxDays'],'portfolio-group':['groupBy'],'sku-forecast-baseline':['requireBeatBaseline'],'supplier-registry':['suppliers'],'content-attribute-keys':['attributeKeys'],'content-intent-purchase':['intentWords','purchase'],'content-intent-comparison':['intentWords','comparison'],'content-intent-information':['intentWords','information']};
  const path8=(prefix,id)=>{
    if(special8[id])return special8[id];
    if(prefix==='strength'){const m=id.match(/^strength-(conversion|margin|orderGrowth|returnBurden|buyBox)-(weightBps|poor|good)$/);if(m)return ['rules',m[1],m[2]];}
    if(prefix==='hr'&&id.startsWith('hr-weight-'))return ['weights',id.slice('hr-weight-'.length)];
    if(prefix==='rep'){const m=id.match(/^rep-(complaints|sellerCancellations|lateDispatch|responseWithinSla|rating)-(enabled|minSample|critical|minDeterioration)$/);if(m)return ['rules',m[1],m[2]];}
    return [id.startsWith(prefix+'-limit-')?id.slice((prefix+'-limit-').length):id.slice(prefix.length+1)];
  };
  const get8=(obj,path)=>path.reduce((v,k)=>v?.[k],obj);
  const set8=(obj,path,value)=>{const parent=get8(obj,path.slice(0,-1));assert.ok(parent&&Object.hasOwn(parent,path.at(-1)));parent[path.at(-1)]=value;};
  const arraySelectors8={'pricing':'data-pricing-feature','ads-intelligence':'data-ads-feature','market':'data-market-feature','content-intelligence':'data-content-feature','learning':'data-learning-source'};
  for(const [view,prefix,action,method] of specs7){
    const inventory=results.find(r=>r.view===view).variants[0].controlInventory;
    const cfgId=prefix+(prefix==='learning'?'-editor':'-config'),config=page.locator('#'+cfgId),save=config.locator('[data-act="'+action+'"]');
    const targets=inventory.filter(r=>(r.type==='number'&&r.id?.startsWith(prefix+'-'))||
      (r.type==='checkbox'&&r.id&&r.id!==prefix+'-enabled'&&(r.id==='sku-forecast-baseline'||/^rep-.*-enabled$/.test(r.id)))||
      (r.type==='checkbox'&&!r.id&&arraySelectors8[prefix])||
      (r.id&&Object.hasOwn(special8,r.id)&&r.type!=='number'));
    let other;
    try{await openModule(view);await config.waitFor({state:'visible',timeout:5000});assert.equal(await config.getAttribute('data-account'),own8);other=await state7(method,other8);assert.equal((await state7(method,own8)).policy.enabled,false);}
    catch(error){for(const row of targets)rec8(controlId6(view,row),'BLOCKED','Fixture not established: '+error);continue;}
    let uncertain=false;
    for(const row of targets){
      const id=controlId6(view,row);
      if(uncertain){rec8(id,'BLOCKED','Prior mutation or UI state uncertain; no further writes in this module');continue;}
      let baseline,expected,field,path,value,actualOriginal,submitted=false;
      try{
        baseline=await state7(method,own8);expected=structuredClone(baseline.policy);
        assert.equal(baseline.policy.enabled,false);
        if(row.id){
          field=config.locator('#'+row.id);path=path8(prefix,row.id);
        }else{
          const attr=arraySelectors8[prefix];
          field=config.locator('input['+attr+']').filter({visible:true});
          const matches=await field.evaluateAll((nodes,name)=>nodes.filter(n=>[...(n.labels||[])].map(l=>l.textContent).join(' ').trim()===name).map(n=>n.getAttribute([...n.attributes].find(a=>/^data-.*-(feature|source)$/.test(a.name))?.name)),row.name);
          if(matches.length!==1){rec8(id,'BLOCKED','Feature identity ambiguous');continue;}
          field=config.locator('input['+attr+'="'+matches[0]+'"]');path=[prefix==='learning'?'sources':'features'];
        }
        if(await field.count()!==1||!await field.isVisible()||!await field.isEnabled()){rec8(id,'BLOCKED','Original control not uniquely available');continue;}
        const old=get8(baseline.policy,path);
        if(old===undefined){rec8(id,'BLOCKED','No exact policy property mapping');continue;}
        if(row.type==='number'){
          // Weight totals are coupled; changing a single weight is not a valid independent test.
          if(path.includes('weightBps')||path[0]==='weights'){rec8(id,'BLOCKED','Coupled weights require a dedicated balanced multi-field scenario');continue;}
          actualOriginal=await field.inputValue();assert.equal(Number(actualOriginal),old);
          const min=await field.getAttribute('min'),max=await field.getAttribute('max'),step=await field.getAttribute('step');
          const delta=step&&step!=='any'&&Number(step)>0?Number(step):Number.isInteger(old)?1:0.01;
          value=Number((old+delta).toFixed(8));if(max!==null&&value>Number(max))value=Number((old-delta).toFixed(8));
          if((min!==null&&value<Number(min))||value===old){rec8(id,'BLOCKED','No distinct candidate within displayed numeric bounds');continue;}
          await field.fill(String(value));assert.equal(Number(await field.inputValue()),value);set8(expected,path,value);
        }else if(row.type==='checkbox'){
          actualOriginal=await field.isChecked();await field.setChecked(!actualOriginal);
          if(Array.isArray(old)){
            const attr=arraySelectors8[prefix];
            value=await config.locator('input['+attr+']:checked').evaluateAll((nodes,a)=>nodes.map(n=>n.getAttribute(a)),attr);
          }else{assert.equal(actualOriginal,old);value=!old;}
          set8(expected,path,value);
        }else if(row.id==='portfolio-group'){
          actualOriginal=await field.inputValue();assert.equal(actualOriginal,old);value=old==='listing'?'sku':'listing';await field.selectOption(value);set8(expected,path,value);
        }else if(row.id==='supplier-registry'){
          actualOriginal=await field.inputValue();assert.deepEqual(JSON.parse(actualOriginal),old);value=[...old,{id:'B8F01',name:'Fornecedor fictício lote 8',active:true}];await field.fill(JSON.stringify(value));set8(expected,path,value);
        }else if(row.tag==='textarea'){
          actualOriginal=await field.inputValue();assert.deepEqual(actualOriginal.split('\n').map(v=>v.trim()).filter(Boolean),old);
          value=[...old,'fixture-lote8'];await field.fill(value.join('\n'));set8(expected,path,value);
        }else{rec8(id,'BLOCKED','No explicit candidate for this control');continue;}
        assert.notDeepEqual(expected,baseline.policy);
        // One confirmed local write only. No retry if response is missing.
        submitted=true;
        const [response]=await Promise.all([
          page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method===method+'.set',{timeout:10000}),
          page.waitForEvent('dialog',{timeout:5000}).then(d=>d.accept()),save.click({timeout:5000})
        ]);
        const body=await response.json(),payload=response.request().postDataJSON().payload;
        assert.equal(payload.accountId,own8);assert.equal(payload.expectedRevision,baseline.revision);assert.equal(payload.confirmed,true);assert.deepEqual(payload.policy,expected,'UI payload differs from exact candidate');
        if(body.ok!==true){
          assert.deepEqual(await state7(method,own8),baseline,'Rejected candidate modified state');
          assert.deepEqual(await state7(method,other8),other);
          // Only an explicit rejection, not a timeout or ambiguous mutation, is recorded as blocked.
          rec8(id,'BLOCKED','Candidate explicitly rejected without write: '+JSON.stringify(body.error??body.result??null));
          await openModule(view);continue;
        }
        assert.ok(body.result.revision);assert.notEqual(body.result.revision,baseline.revision);
        const stored=await state7(method,own8);assert.deepEqual(stored,{revision:body.result.revision,policy:expected});
        assert.deepEqual(await state7(method,other8),other);
        await page.waitForFunction(([id,revision])=>document.getElementById(id)?.dataset.revision===revision,[cfgId,stored.revision],{timeout:5000});
        await openModule(view);
        assert.deepEqual(await state7(method,own8),stored);
        rec8(id,'PASS',{property:path,before:old,after:value,revision:stored.revision,exactPayload:true,scopedReadback:true,reopened:true,otherStoreUnchanged:true});
      }catch(error){
        rec8(id,'FAIL',error);
        // Don't repeat or issue additional writes in this module after uncertain state.
        if(submitted)uncertain=true;
        else {try{await openModule(view);}catch{uncertain=true;}}
      }
    }
  }
  persist8();
  console.log('BATCH8_CONTROL_EVIDENCE '+JSON.stringify({passed:batch8Evidence.filter(r=>r.result==='PASS').length,failed:batch8Evidence.filter(r=>r.result==='FAIL').length,blocked:batch8Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:new Set(batch8Evidence.flatMap(r=>r.controlIds)).size,modules:specs7.length,commercialStoreTested:false}));
  assert.deepEqual(batch8Evidence.filter(r=>r.result==='FAIL'),[],'Batch 8 actual assertion failures');
  // Batch 9: resolve specific, previously documented blocked policy candidates.
  // Different synthetic account; no commercial jobs, remote writes, or repeated uncertain submissions.
  const batch9Evidence=[];
  const persist9=()=>writeReportEvidence(join(output,'batch9-control-evidence.json'),JSON.stringify({baselineCommit:'c35ffba6f6cdea709ba854559cc9217686a56f0e',baselineCi:49043352760,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch9Evidence},null,2));
  const record9=(ids,kind,scenario,result,value)=>{
    batch9Evidence.push({controlIds:ids,kind,scenario,result,...(result==='PASS'?{evidence:value}:{reason:String(value).slice(0,1200)})});persist9();
  };
  const own9='batch6-account-04',other9='batch6-account-05';
  await page.locator('#account').selectOption(own9);
  const id9=(view,identity)=>{
    const items=results.find(r=>r.view===view).variants[0].controlInventory.filter(r=>r.id===identity||r.action===identity);
    assert.equal(items.length,1,view+': '+identity);
    return controlId6(view,items[0]);
  };
  const save9=async(view,prefix,action,method,baseline,expected,other)=>{
    const cfgId=prefix+(prefix==='learning'?'-editor':'-config');
    const cfg=page.locator('#'+cfgId);
    assert.equal(await cfg.getAttribute('data-account'),own9);
    const [response]=await Promise.all([
      page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method===method+'.set',{timeout:10000}),
      page.waitForEvent('dialog',{timeout:5000}).then(d=>d.accept()),
      cfg.locator('[data-act="'+action+'"]').click({timeout:5000})
    ]);
    const body=await response.json(),payload=response.request().postDataJSON().payload;
    assert.equal(payload.accountId,own9);assert.equal(payload.confirmed,true);assert.equal(payload.expectedRevision,baseline.revision);
    assert.deepEqual(payload.policy,expected);
    if(!body.ok){
      assert.deepEqual(await state7(method,own9),baseline);
      assert.deepEqual(await state7(method,other9),other);
      return {blocked:true,reason:JSON.stringify(body.error??null)};
    }
    assert.ok(body.result.revision);assert.notEqual(body.result.revision,baseline.revision);
    const stored=await state7(method,own9);
    assert.deepEqual(stored,{revision:body.result.revision,policy:expected});
    assert.deepEqual(await state7(method,other9),other);
    await page.waitForFunction(([id,revision])=>document.getElementById(id)?.dataset.revision===revision,[cfgId,stored.revision],{timeout:5000});
    await openModule(view);assert.deepEqual(await state7(method,own9),stored);
    return {revision:stored.revision,scopedReadback:true,otherStoreUnchanged:true};
  };
  const max9=['commercialStrength:005','freightIntelligence:003','seasonality:001','commercialGoals:002','cohorts:005','repeatPurchase:006'];
  for(const id of max9){
    const view=id.split(':')[0],spec=specs7.find(r=>r[0]===view),[,prefix,action,method]=spec;
    const row=results.find(r=>r.view===view).variants[0].controlInventory.find(r=>controlId6(view,r)===id);
    try{
      await openModule(view);const baseline=await state7(method,own9),other=await state7(method,other9);assert.equal(baseline.policy.enabled,false);
      const property=path8(prefix,row.id),old=get8(baseline.policy,property),value=old-1,expected=structuredClone(baseline.policy);
      assert.ok(Number.isFinite(old)&&value>=0);const field=page.locator('#'+row.id);assert.equal(Number(await field.inputValue()),old);
      await field.fill(String(value));set8(expected,property,value);
      const result=await save9(view,prefix,action,method,baseline,expected,other);
      if(result.blocked)record9([id],'DISTINCT_POLICY_VALUE','lower value after prior upper-bound rejection','BLOCKED',result.reason);
      else {assert.equal(Number(await page.locator('#'+row.id).inputValue()),value);record9([id],'DISTINCT_POLICY_VALUE','lower value after prior upper-bound rejection','PASS',{property,before:old,after:value,...result});}
    }catch(error){record9([id],'DISTINCT_POLICY_VALUE','lower value after prior upper-bound rejection','FAIL',error);}
  }
  const weightGroups9=[
    ['commercialStrength','strength','strength-save','growth.strength','rules',['conversion','margin','orderGrowth','returnBurden','buyBox']],
    ['predictiveHealth','hr','hr-save','growth.predictiveHealth','weights',['orders','conversion','returns']]
  ];
  for(const [view,prefix,action,method,group,keys] of weightGroups9){
    const fields=keys.map(k=>prefix==='strength'?'strength-'+k+'-weightBps':'hr-weight-'+k);
    const ids=fields.map(id=>id9(view,id));
    try{
      await openModule(view);const baseline=await state7(method,own9),other=await state7(method,other9);assert.equal(baseline.policy.enabled,false);
      const expected=structuredClone(baseline.policy),paths=keys.map(k=>group==='rules'?['rules',k,'weightBps']:['weights',k]);
      const old=paths.map(p=>get8(baseline.policy,p));assert.ok(old.every(Number.isFinite));
      // Preserve the exact sum while changing every component, including the last.
      const donor=old.indexOf(Math.max(...old));assert.ok(old[donor]>=keys.length);
      const next=old.map((v,i)=>i===donor?v-(keys.length-1):v+1);
      assert.equal(next.reduce((a,b)=>a+b,0),old.reduce((a,b)=>a+b,0));
      for(const [i,id] of fields.entries()){
        const field=page.locator('#'+id);assert.equal(Number(await field.inputValue()),old[i]);await field.fill(String(next[i]));set8(expected,paths[i],next[i]);
      }
      const result=await save9(view,prefix,action,method,baseline,expected,other);
      if(result.blocked)record9(ids,'COUPLED_POLICY_VALUES','balanced weight vector persistence','BLOCKED',result.reason);
      else{
        for(const [i,id] of fields.entries())assert.equal(Number(await page.locator('#'+id).inputValue()),next[i]);
        record9(ids,'COUPLED_POLICY_VALUES','balanced weight vector persistence','PASS',{fields,before:old,after:next,sumPreserved:true,...result});
      }
    }catch(error){record9(ids,'COUPLED_POLICY_VALUES','balanced weight vector persistence','FAIL',error);}
  }
  // Switch between nonempty source sets rather than removing the last source.
  const learningId='observedLearning:007';
  try{
    await openModule('observedLearning');
    const baseline=await state7('control.learning',own9),other=await state7('control.learning',other9),expected=structuredClone(baseline.policy);
    assert.equal(baseline.policy.enabled,false);
    const row=results.find(r=>r.view==='observedLearning').variants[0].controlInventory.find(r=>controlId6('observedLearning',r)===learningId);
    const controls=page.locator('#learning-editor input[data-learning-source]');
    const matching=await controls.evaluateAll((nodes,name)=>nodes.filter(n=>[...(n.labels||[])].map(l=>l.textContent).join(' ').trim()===name).map(n=>n.dataset.learningSource),row.name);
    assert.equal(matching.length,1);const target=page.locator('#learning-editor input[data-learning-source="'+matching[0]+'"]'),before=await target.isChecked();
    if(before&&baseline.policy.sources.length===1){
      const alternative=await controls.evaluateAll(nodes=>nodes.filter(n=>!n.checked).map(n=>n.dataset.learningSource));
      assert.ok(alternative.length);await page.locator('#learning-editor input[data-learning-source="'+alternative[0]+'"]').check();
    }
    await target.setChecked(!before);
    expected.sources=await page.locator('#learning-editor input[data-learning-source]:checked').evaluateAll(nodes=>nodes.map(n=>n.dataset.learningSource));
    assert.ok(expected.sources.length>0);
    const result=await save9('observedLearning','learning','learning-save','control.learning',baseline,expected,other);
    if(result.blocked)record9([learningId],'DISTINCT_POLICY_VALUE','nonempty learning source selection','BLOCKED',result.reason);
    else{assert.equal(await target.isChecked(),!before);record9([learningId],'DISTINCT_POLICY_VALUE','nonempty learning source selection','PASS',{before:baseline.policy.sources,after:expected.sources,...result});}
  }catch(error){record9([learningId],'DISTINCT_POLICY_VALUE','nonempty learning source selection','FAIL',error);}
  // New growth controls: actual local initiatives and experiment records, no execution.
  const growthIds=identities=>identities.map(id=>id9('growth',id));
  const scenario9=async(ids,kind,name,fn)=>{try{record9(ids,kind,name,'PASS',await fn());}catch(error){record9(ids,kind,name,'FAIL',error);}};
  const invoke9=async(selector,method)=>{
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method===method,{timeout:10000}),page.locator(selector).click({timeout:5000})]);
    return {body:await response.json(),payload:response.request().postDataJSON().payload};
  };
  const db9=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  try{
    await openModule('growth');
    await scenario9(growthIds(['metric-tree']),'BUSINESS_READ','metric tree readback equals rendered JSON',async()=>{
      const r=await invoke9('[data-act=metric-tree]','growth.metricTree');assert.equal(r.body.ok,true);
      const content=await page.locator('#tree-out pre').innerText();assert.deepEqual(JSON.parse(content),r.body.result);
      return {nodes:r.body.result.length,exactReadback:true};
    });
    const initiativeIds=growthIds(['gi-title','gi-reach','gi-impact','gi-conf','gi-effort','gi-hyp','gi-add']);
    let initiative;
    await scenario9(initiativeIds,'BUSINESS_PERSISTENCE','initiative RICE inputs and stored score',async()=>{
      const values={'gi-title':'Iniciativa fictícia lote 9','gi-reach':'240','gi-impact':'2','gi-conf':'0.75','gi-effort':'3','gi-hyp':'Hipótese sintética de revisão de conteúdo'};
      for(const [id,value] of Object.entries(values))await page.locator('#'+id).fill(value);
      const r=await invoke9('[data-act=gi-add]','growth.initiative.upsert');assert.equal(r.body.ok,true);assert.ok(r.body.result.id);initiative=r.body.result.id;
      assert.equal(r.payload.accountId,own9);assert.equal(r.payload.reach,240);assert.equal(r.payload.impact,2);assert.equal(r.payload.confidence,0.75);assert.equal(r.payload.effort,3);
      const row=db9.prepare('SELECT account_id,title,hypothesis,rice_reach,rice_impact,rice_confidence,rice_effort,status FROM growth_initiatives WHERE id=?').get(initiative);
      assert.deepEqual({...row},{account_id:own9,title:values['gi-title'],hypothesis:values['gi-hyp'],rice_reach:240,rice_impact:2,rice_confidence:0.75,rice_effort:3,status:'BACKLOG'});
      const read=(await reportIpc('growth.initiatives',{accountId:own9})).find(x=>x.id===initiative);assert.equal(read.rice_score,120);
      await page.locator('#view').getByText(values['gi-title'],{exact:true}).waitFor();
      return {id:initiative,rice:120,stored:true,accountMatched:true};
    });
    // Only exercise new draft controls if the prior operation is not uncertain.
    if(initiative){
      await scenario9(['growth:conditional:initiative-status:batch9'],'BUSINESS_PERSISTENCE','initiative state transitions preserve identity',async()=>{
        const field=page.locator('[data-act=initiative-status][data-id="'+initiative+'"]');
        for(const status of ['PLANNED','IN_PROGRESS','DONE']){
          const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='growth.initiative.setStatus',{timeout:10000}),field.selectOption(status)]);
          assert.equal((await response.json()).ok,true);
          assert.equal(db9.prepare('SELECT status FROM growth_initiatives WHERE id=?').get(initiative).status,status);
          await page.waitForFunction(([id,status])=>document.querySelector('[data-act=initiative-status][data-id="'+id+'"]')?.value===status,[initiative,status],{timeout:5000});
        }
        return {id:initiative,finalStatus:'DONE'};
      });
    }else record9(['growth:conditional:initiative-status:batch9'],'BUSINESS_PERSISTENCE','initiative status','BLOCKED','Initiative creation not confirmed');
    await openModule('growth');
    const expIds=growthIds(['ex-hyp','ex-var','ex-design','ex-metric','ex-baseline','ex-days','ex-add']);
    let experiment;
    await scenario9(expIds,'BUSINESS_PERSISTENCE','planned experiment exact baseline and design',async()=>{
      await page.locator('#ex-hyp').fill('Experimento fictício lote 9');await page.locator('#ex-var').selectOption('TITULO');await page.locator('#ex-design').selectOption('ANTES_DEPOIS');
      await page.locator('#ex-metric').fill('CVR');await page.locator('#ex-baseline').fill('3.5');await page.locator('#ex-days').fill('21');
      const r=await invoke9('[data-act=ex-add]','experiment.create');assert.equal(r.body.ok,true);experiment=r.body.result.id;assert.ok(experiment);
      const row=db9.prepare('SELECT account_id,title,design,variable,primary_metric,baseline_rate,planned_days,status FROM experiments WHERE id=?').get(experiment);
      assert.deepEqual({...row},{account_id:own9,title:'Experimento fictício lote 9',design:'ANTES_DEPOIS',variable:'TITULO',primary_metric:'CVR',baseline_rate:0.035,planned_days:21,status:'PLANEJADO'});
      assert.equal(r.payload.baselineRate,0.035);assert.equal(r.payload.accountId,own9);
      await page.locator('[data-act=ex-result][data-id="'+experiment+'"]').waitFor();
      return {id:experiment,baselineRate:0.035,plannedDays:21,stored:true,executed:false};
    });
    if(experiment){
      await scenario9(['growth:conditional:ex-result:batch9'],'BUSINESS_READ','unexecuted experiment shows no fabricated results',async()=>{
        let message;
        const [response]=await Promise.all([
          page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='experiment.result',{timeout:10000}),
          page.waitForEvent('dialog',{timeout:5000}).then(async d=>{message=d.message();await d.accept();}),
          page.locator('[data-act=ex-result][data-id="'+experiment+'"]').click({timeout:5000})
        ]);
        const body=await response.json();assert.equal(body.ok,true);assert.deepEqual(body.result,[]);assert.deepEqual(JSON.parse(message),[]);
        return {id:experiment,emptyResults:true};
      });
    }else record9(['growth:conditional:ex-result:batch9'],'BUSINESS_READ','experiment result','BLOCKED','Experiment creation not confirmed');
  }finally{db9.close();}
  persist9();
  console.log('BATCH9_CONTROL_EVIDENCE '+JSON.stringify({passed:batch9Evidence.filter(r=>r.result==='PASS').length,failed:batch9Evidence.filter(r=>r.result==='FAIL').length,blocked:batch9Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:new Set(batch9Evidence.flatMap(r=>r.controlIds)).size,commercialStoreTested:false}));
  assert.deepEqual(batch9Evidence.filter(r=>r.result==='FAIL'),[],'Batch 9 actual assertion failures');
  // Batch 10: local drafts, exact performance filters, competition and financial input parity.
  // All writes use isolated CI fixtures; no extension claims, publication, remote search or real credentials.
  const batch10Evidence=[];
  const persist10=()=>writeReportEvidence(join(output,'batch10-control-evidence.json'),JSON.stringify({baselineCommit:'da9c0cb13d2b7ff2ddb98c450b9fc9f3ccbdad36',baselineCi:49050356141,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch10Evidence},null,2));
  const ids10=(view,names)=>names.map(name=>id9(view,name));
  const record10=(ids,kind,scenario,result,value)=>{batch10Evidence.push({controlIds:ids,kind,scenario,result,...(result==='PASS'?{evidence:value}:{reason:String(value).slice(0,1000)})});persist10();};
  const case10=async(ids,kind,scenario,fn)=>{try{record10(ids,kind,scenario,'PASS',await fn());return true;}catch(error){record10(ids,kind,scenario,'FAIL',error);return false;}};
  const own10='batch6-account-06',other10='batch6-account-07';
  const fixture10=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  try{
    fixture10.exec('PRAGMA busy_timeout=5000');
    const at=new Date().toISOString();
    const listing=fixture10.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
    const snap=fixture10.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,quality_score) VALUES(?,?,?,?,?,?,?,?)');
    for(const [id,account,market,external,title,metrics] of [
      ['b10-match',own10,'mercado_livre','MLB61000001','Produto fictício elegível',{gmv:150,orders:4,visits:200,stockAvailable:5}],
      ['b10-missing',own10,'mercado_livre','MLB61000002','Produto fictício incompleto',{gmv:150,orders:4,visits:200}],
      ['b10-other',other10,'shopee','61000003','Produto fictício outra loja',{gmv:150,orders:4,visits:200,stockAvailable:5}]
    ]){
      listing.run(id,account,market,external,title,'ACTIVE',at,at);
      snap.run('snapshot-'+id,id,account,at,at,JSON.stringify(metrics),'F_USER_INPUT',0.55);
    }
  }finally{fixture10.close();}
  const db10=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  const fill10=async(values)=>{for(const [id,value] of Object.entries(values)){const field=page.locator('#'+id);if(await field.evaluate(n=>n.tagName==='SELECT'))await field.selectOption(String(value));else await field.fill(String(value));}};
  const invoke10=async(action,method,match=()=>true)=>{
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method===method&&match(r.request().postDataJSON()?.payload),{timeout:10000}),page.locator('[data-act="'+action+'"]').click({timeout:5000})]);
    return {body:await response.json(),payload:response.request().postDataJSON().payload};
  };
  const ok10=r=>{assert.equal(r.body.ok,true,JSON.stringify(r.body.error??null));assert.notEqual(r.body.result?.ok,false);return r.body.result;};
  const taskRows10=()=>reportIpc('task.list',{accountId:own10});
  const taskCount10=()=>db10.prepare('SELECT count(*) n FROM tasks').get().n;
  const verifyDraft10=async(id,expectedListing)=>{
    const task=(await taskRows10()).find(t=>t.id===id);assert.ok(task);
    assert.equal(task.mode,'DRAFT');assert.equal(task.items.length,1);assert.equal(task.items[0].listing_id,expectedListing);assert.equal(task.items[0].account_id,own10);
    assert.deepEqual(task.publish_approvals,[]);assert.equal(task.published_count,0);
    assert.ok(!(await reportIpc('task.list',{accountId:other10})).some(t=>t.id===id));
    const approve=page.locator('[data-act=task-approve-publish][data-id="'+id+'"]');
    await approve.waitFor({state:'attached'});assert.equal(await approve.isEnabled(),false);
    return task;
  };
  const pauseDraft10=async(id,requireTransition=false)=>{
    const initial=(await taskRows10()).find(t=>t.id===id);assert.ok(initial,'Draft must exist before pause');
    let transitioned=false;
    const button=page.locator('[data-act=task-pause][data-id="'+id+'"]');
    if(requireTransition){assert.notEqual(initial.status,'PAUSED','Must observe actual transition');assert.equal(await button.isEnabled(),true,'Pause action must be enabled');}
    if(await button.isEnabled()){
      const [response]=await Promise.all([ipcResponse('task.pause'),button.click({timeout:5000})]);assert.equal((await response.json()).ok,true);transitioned=true;
      await page.locator('[data-act=task-resume][data-id="'+id+'"]:enabled').waitFor({state:'attached'});
    }
    const final=(await taskRows10()).find(t=>t.id===id);assert.equal(final?.status,'PAUSED');
    if(requireTransition)assert.equal(transitioned,true);
    return {initialStatus:initial.status,finalStatus:final.status,transitioned,paused:final.status==='PAUSED'};
  };
  try{
    await page.locator('#account').selectOption(own10);await openModule('tasks');
    await case10(ids10('tasks',['task-refresh']),'BUSINESS_READ','refresh reads selected queue without write',async()=>{
      const count=taskCount10();const r=await invoke10('task-refresh','task.list');ok10(r);assert.equal(r.payload.accountId,own10);assert.equal(taskCount10(),count);return {scoped:true,noWrite:true};
    });
    const taskBase10={'tk-name':'Rascunho título fictício lote 10','tk-type':'edit_title','tk-mp':'mercado_livre','tk-listing':'MLB61000001','tk-mode':'DRAFT','tk-rec':'weekly','tk-when':'2030-01-02T12:00','tk-delay':'35','tk-title':'Título fictício revisado lote 10'};
    const titleIds10=ids10('tasks',[...Object.keys(taskBase10),'task-add']);
    let taskId10;
    await case10(titleIds10,'BUSINESS_PERSISTENCE','future title draft exact request and scoped queue',async()=>{
      await openModule('tasks');await fill10(taskBase10);const count=taskCount10();
      const r=await invoke10('task-add','task.create'),result=ok10(r);taskId10=result.taskId;assert.ok(taskId10);
      assert.deepEqual(r.payload,{name:taskBase10['tk-name'],kind:'edit_title',accountId:own10,mode:'DRAFT',scheduleAt:await page.evaluate(()=>new Date('2030-01-02T12:00').toISOString()),recurrence:'weekly',typing:{mode:'set_value',charDelayMs:35,settleDelayMs:400,verifyAfterTyping:true},items:[{listingId:'MLB61000001',marketplace:'mercado_livre',accountId:own10,copies:1,title:taskBase10['tk-title']}]});
      assert.equal(taskCount10(),count+1);const row=await verifyDraft10(taskId10,'b10-match');assert.equal(row.name,taskBase10['tk-name']);assert.equal(row.schedule_at,r.payload.scheduleAt);assert.equal(row.recurrence,'weekly');
      return {id:taskId10,mode:'DRAFT',scheduled:true,recurrence:'weekly',noApproval:true,otherStoreExcluded:true};
    });
    if(taskId10)await case10(['tasks:conditional:task-pause:batch10'],'BUSINESS_PERSISTENCE','pause confirmed synthetic scheduled draft',async()=>{return {id:taskId10,...await pauseDraft10(taskId10,true)};});
    await case10(ids10('tasks',['tk-listing','task-add']),'FIELD_VALIDATION','unknown listing rejected without creating draft',async()=>{
      await openModule('tasks');await fill10({...taskBase10,'tk-listing':'MLB61009999'});const count=taskCount10();
      const r=await invoke10('task-add','task.create');assert.equal(r.body.ok,false);assert.equal(taskCount10(),count);return {explicitRejection:true,noWrite:true};
    });
    let descTask10;
    await case10(ids10('tasks',['tk-type','tk-desc','task-add']),'BUSINESS_PERSISTENCE','description-only draft preserves title',async()=>{
      await openModule('tasks');await fill10({...taskBase10,'tk-name':'Descrição fictícia lote 10','tk-type':'edit_description','tk-rec':'','tk-desc':'Acréscimo fictício'});
      const r=await invoke10('task-add','task.create'),result=ok10(r);descTask10=result.taskId;assert.ok(descTask10);
      assert.equal(r.payload.items[0].descriptionAdditions,'Acréscimo fictício');assert.equal(Object.hasOwn(r.payload.items[0],'title'),false);
      await verifyDraft10(descTask10,'b10-match');await pauseDraft10(descTask10);return {id:descTask10,descriptionOnly:true,paused:true};
    });
    const filter10={'tkf-name':'Filtro fictício lote 10','tkf-type':'edit_title','tkf-min-gmv':'100','tkf-max-gmv':'200','tkf-min-orders':'3','tkf-min-visits':'100','tkf-max-cvr':'3','tkf-max-stock':'10','tkf-delay':'45','tkf-title':'CI {title} {externalId}'};
    const filterIds10=ids10('tasks',[...Object.keys(filter10),'task-create-filtered']);
    let filteredTask10;
    await case10(filterIds10,'BUSINESS_PERSISTENCE','all six filters require complete same-store snapshot',async()=>{
      await openModule('tasks');await fill10(filter10);const count=taskCount10();const r=await invoke10('task-create-filtered','task.createByFilter'),result=ok10(r);
      assert.deepEqual(r.payload.filters,{minGmv:100,maxGmv:200,minOrders:3,minVisits:100,maxCvrPct:3,maxStockAvailable:10});
      assert.equal(r.payload.accountId,own10);assert.equal(r.payload.charDelayMs,45);assert.equal(r.payload.draftTitle,filter10['tkf-title']);
      assert.equal(result.created,true);assert.equal(result.matched,1);filteredTask10=result.taskId;assert.ok(filteredTask10);assert.equal(taskCount10(),count+1);
      await verifyDraft10(filteredTask10,'b10-match');await pauseDraft10(filteredTask10);return {id:filteredTask10,matched:1,excludedIncomplete:true,excludedOtherStore:true,paused:true};
    });
    await case10(ids10('tasks',['tkf-min-gmv','tkf-max-gmv','task-create-filtered']),'FIELD_VALIDATION','reversed GMV range rejected without write',async()=>{
      await openModule('tasks');await fill10({...filter10,'tkf-min-gmv':'300'});const count=taskCount10();const r=await invoke10('task-create-filtered','task.createByFilter');assert.equal(r.body.ok,false);assert.equal(taskCount10(),count);return {explicitRejection:true,noWrite:true};
    });
    await case10(ids10('tasks',['tkf-type','tkf-desc','task-create-filtered']),'BUSINESS_PERSISTENCE','description-only filtered draft',async()=>{
      await openModule('tasks');await fill10({...filter10,'tkf-name':'Filtro descrição fictício lote 10','tkf-type':'edit_description','tkf-desc':'Descrição filtrada fictícia'});
      const r=await invoke10('task-create-filtered','task.createByFilter'),result=ok10(r);assert.equal(result.matched,1);assert.ok(result.taskId);
      assert.equal(r.payload.descriptionAdditions,'Descrição filtrada fictícia');assert.equal(Object.hasOwn(r.payload,'draftTitle'),false);
      await verifyDraft10(result.taskId,'b10-match');await pauseDraft10(result.taskId);return {id:result.taskId,descriptionOnly:true,paused:true};
    });
    await case10(ids10('tasks',['tkf-max-stock','task-create-filtered']),'BUSINESS_READ','no matching stock produces no draft',async()=>{
      await openModule('tasks');await fill10({...filter10,'tkf-max-stock':'0'});const count=taskCount10();const result=ok10(await invoke10('task-create-filtered','task.createByFilter'));assert.equal(result.created,false);assert.equal(result.matched,0);assert.equal(taskCount10(),count);return {matched:0,noWrite:true};
    });

    await openModule('competition');
    const product10={'op-title':'Capacete fictício lote 10','op-brand':'Marca CI','op-model':'B10','op-category':'Capacetes','op-price':'199.95','op-mp':'mercado_livre','op-url':'https://produto.mercadolivre.com.br/MLB-61000001','op-attrs':'material=ABS; cor=preto','op-vars':'Preto, Cinza'};
    let ownProduct10;
    await case10(ids10('competition',[...Object.keys(product10),'own-add']),'BUSINESS_PERSISTENCE','own product local fields exact SQLite record',async()=>{
      await fill10(product10);const r=await invoke10('own-add','competitor.ownProduct.upsert'),result=ok10(r);ownProduct10=result.id;assert.ok(ownProduct10);
      const row=db10.prepare('SELECT * FROM own_products WHERE id=?').get(ownProduct10);
      assert.equal(row.account_id,own10);assert.equal(row.title,product10['op-title']);assert.equal(row.brand,'Marca CI');assert.equal(row.model,'B10');assert.equal(row.category,'Capacetes');assert.equal(row.price_cents,19995);assert.equal(row.marketplace,'mercado_livre');assert.equal(row.url,product10['op-url']);assert.deepEqual(JSON.parse(row.attributes_json),{material:'ABS',cor:'preto'});assert.deepEqual(JSON.parse(row.variations_json),['Preto','Cinza']);
      assert.ok(!(await reportIpc('competitor.ownProduct.list',{accountId:other10})).some(p=>p.id===ownProduct10));
      await page.locator('[data-act=own-select][data-id="'+ownProduct10+'"]').waitFor();return {id:ownProduct10,allFieldsMatched:true,otherStoreExcluded:true};
    });
    const checkboxes10=Array.from({length:3},(_,i)=>'competition:'+String(43+i).padStart(3,'0'));
    const runCount10=()=>db10.prepare('SELECT count(*) n FROM competitor_search_runs').get().n;
    if(ownProduct10){
      await case10([...checkboxes10,...ids10('competition',['search-plan'])],'BUSINESS_READ','marketplace selection controls produce exact local search plan without requests',async()=>{
        const count=runCount10(),links=[];
        for(const markets of [['shopee','amazon'],['mercado_livre']]){
          for(const market of ['mercado_livre','shopee','amazon'])await page.locator('.mp-chk[value="'+market+'"]').setChecked(markets.includes(market));
          const r=await invoke10('search-plan','competitor.searchPlan'),result=ok10(r);
          assert.deepEqual(r.payload.marketplaces,markets);assert.equal(r.payload.ownProductId,ownProduct10);assert.equal(r.payload.accountId,own10);
          assert.ok(result.links.length>0);assert.deepEqual([...new Set(result.links.map(x=>x.marketplace))].sort(),[...markets].sort());
          await page.locator('#search-plan-out a').first().waitFor();
          assert.deepEqual(await page.locator('#search-plan-out a').evaluateAll(a=>a.map(x=>x.getAttribute('href'))),result.links.map(x=>x.url));
          links.push(result.links.length);
        }
        assert.equal(runCount10(),count);return {links,noSearchRun:true,externalLinksNotOpened:true};
      });
      await case10(ids10('competition',['search-candidates','search']),'BUSINESS_PERSISTENCE','manual candidate stays manually sourced and deduplicated',async()=>{
        const candidate={marketplace:'mercado_livre',externalId:'MLB61000999',title:'Capacete fictício concorrente B10',brand:'Marca CI',model:'B10',priceCents:18995};
        await page.locator('.mp-chk[value=mercado_livre]').check();
        await page.locator('#search-candidates').fill(JSON.stringify([candidate]));
        const r=await invoke10('search','competitor.search'),result=ok10(r);assert.equal(r.payload.sourceClass,'F_USER_INPUT');assert.equal(r.payload.ownProductId,ownProduct10);assert.equal(result.candidatesFound,1);
        const rows=db10.prepare('SELECT id,external_id,title,price_cents FROM competitor_candidates WHERE own_product_id=? AND external_id=?').all(ownProduct10,candidate.externalId);
        assert.equal(rows.length,1);assert.equal(rows[0].title,candidate.title);assert.equal(rows[0].price_cents,candidate.priceCents);
        await page.locator('#search-out pre').waitFor({state:'visible'});
        assert.deepEqual(JSON.parse(await page.locator('#search-out pre').innerText()),result);
        assert.equal(await page.locator('#view').getAttribute('data-render-state'),'ready');
        return {candidateId:rows[0].id,sourceClass:r.payload.sourceClass,oneRow:true,noRemoteSearch:true,exactVisibleReadback:true};
      });
    }else record10([...checkboxes10,...ids10('competition',['search-plan','search-candidates','search'])],'BUSINESS_CONTROL','competition plan and manual input','BLOCKED','Own product not confirmed');
    await case10(ids10('competition',['search-demo']),'BUSINESS_READ','demo shows fictitious example without persisting',async()=>{
      const before=runCount10();await page.locator('[data-act=search-demo]').click();await page.locator('#search-out').getByText('Capacete demonstrativo',{exact:true}).waitFor();
      assert.equal(runCount10(),before);return {demoOnly:true,noWrite:true};
    });
    await case10(ids10('competition',['autocomp-refresh']),'BUSINESS_READ','refresh reads queue, does not enqueue',async()=>{
      const count=db10.prepare('SELECT count(*) n FROM competitor_autonomous_jobs').get().n;
      const r=await invoke10('autocomp-refresh','competitor.autonomous',p=>p.action==='list');ok10(r);assert.equal(r.payload.accountId,own10);assert.equal(db10.prepare('SELECT count(*) n FROM competitor_autonomous_jobs').get().n,count);return {listOnly:true,noEnqueue:true};
    });
    await case10(ids10('competition',['lord-competitor-name','lord-competitor-handle','lord-competitor-marketplace','lord-competitor-kind','lord-competitor-add']),'BUSINESS_PERSISTENCE','competitor manual registry scoped to synthetic store',async()=>{
      await openModule('competition');await fill10({'lord-competitor-name':'Concorrente fictício lote 10','lord-competitor-handle':'ci-b10','lord-competitor-marketplace':'shopee','lord-competitor-kind':'SELLER'});
      const r=await invoke10('lord-competitor-add','competitor.upsert'),result=ok10(r);assert.ok(result.id);
      const row=db10.prepare('SELECT account_id,name,handle,marketplace,group_kind FROM competitors WHERE id=?').get(result.id);
      assert.deepEqual({...row},{account_id:own10,name:'Concorrente fictício lote 10',handle:'ci-b10',marketplace:'shopee',group_kind:'SELLER'});
      assert.ok(!(await reportIpc('competitor.list',{accountId:other10})).some(x=>x.id===result.id));await page.locator('[data-act=lord-competitor-history][data-id="'+result.id+'"]').waitFor();return {id:result.id,allFieldsMatched:true,otherStoreExcluded:true};
    });

    await openModule('finance');
    const margin10={'fs-price':'250','fs-cost':'75','fs-commission':'12','fs-fixed':'4','fs-shipping':'8','fs-tax':'5','fs-discount':'10','fs-ads':'15','fs-returns':'2','fs-packaging':'3'};
    await case10(ids10('finance',Object.keys(margin10)),'CALCULATION_INPUT','distinct financial inputs and result arithmetic',async()=>{
      await fill10(margin10);const r=await invoke10('finance-simulate','finance.simulate'),result=ok10(r);
      assert.deepEqual(r.payload,{priceCents:25000,quantity:1,unitCostCents:7500,packagingCents:300,commissionPct:12,fixedFeeCents:400,shippingCents:800,taxPct:5,discountPct:10,adSpendCents:1500,returnRatePct:2,minMarginPct:20});
      assert.equal(result.grossRevenueCents,25000);assert.equal(result.discountCents,2500);assert.equal(result.revenueAfterDiscountCents,22500);assert.equal(result.productCostCents,7500);assert.equal(result.packagingCents,300);assert.equal(result.shippingCents,800);assert.equal(result.adSpendCents,1500);
      await page.locator('#finance-out tbody tr').first().waitFor();return {exactPayload:true,grossRevenueCents:25000,discountCents:2500,productCostCents:7500,adSpendCents:1500};
    });
    await case10(ids10('finance',['bundle-json','bundle-discount','bundle-ads']),'CALCULATION_INPUT','bundle components quantity and discount aggregate exactly',async()=>{
      const components=[{name:'Componente fictício A',priceCents:10000,quantity:2,unitCostCents:3000,commissionPct:10},{name:'Componente fictício B',priceCents:5000,quantity:1,unitCostCents:1000,commissionPct:10}];
      await fill10({'bundle-json':JSON.stringify(components),'bundle-discount':'10','bundle-ads':'12.34'});
      const r=await invoke10('bundle-simulate','finance.bundle.simulate'),result=ok10(r);
      assert.deepEqual(r.payload,{components,bundleDiscountPct:10,adSpendCents:1234});
      assert.equal(result.total.grossRevenueCents,25000);assert.equal(result.total.discountCents,2500);assert.equal(result.total.totalUnits,3);assert.equal(result.total.adSpendCents,1234);assert.equal(result.total.operatingProfitCents,result.total.contributionCents-1234);assert.equal(result.total.realizedResultCents,null);
      await page.locator('#bundle-out pre').waitFor();assert.deepEqual(JSON.parse(await page.locator('#bundle-out pre').innerText()),result.components);
      return {exactPayload:true,totalUnits:3,grossRevenueCents:25000,discountCents:2500,adSpendCents:1234,realizedResultUnknown:true};
    });

    await openModule('systemHealth');
    await case10(ids10('systemHealth',['health-refresh']),'BUSINESS_READ','refresh reads local diagnostic without integrity scan',async()=>{
      const r=await invoke10('health-refresh','control.health.get');const result=ok10(r);assert.equal(r.payload.integrity,false);assert.ok(Array.isArray(result.checks));return {checks:result.checks.length,integrity:false};
    });
    await case10(ids10('systemHealth',['health-integrity']),'BUSINESS_READ','confirmed local integrity scan shows exact SQLite result',async()=>{
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='control.health.get'&&r.request().postDataJSON()?.payload?.integrity===true,{timeout:10000}),page.waitForEvent('dialog',{timeout:5000}).then(d=>d.accept()),page.locator('[data-act=health-integrity]').click({timeout:5000})]);
      const body=await response.json();assert.equal(body.ok,true);const check=body.result.checks.find(x=>x.key==='sqlite_integrity');assert.ok(check);
      await page.waitForFunction(expected=>document.querySelector('#health-integrity-result')?.textContent===expected,check.status+' — '+check.detail,{timeout:5000});
      return {status:check.status,detail:check.detail,exactReadback:true};
    });
  }finally{db10.close();}
  persist10();
  console.log('BATCH10_CONTROL_EVIDENCE '+JSON.stringify({passed:batch10Evidence.filter(r=>r.result==='PASS').length,failed:batch10Evidence.filter(r=>r.result==='FAIL').length,blocked:batch10Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:new Set(batch10Evidence.flatMap(r=>r.controlIds)).size,commercialStoreTested:false}));
  assert.deepEqual(batch10Evidence.filter(r=>r.result==='FAIL'),[],'Batch 10 actual assertion failures');

  // Batch 11A: retry the 81 specific table controls blocked in batch 6.
  // Fixtures are exclusively temporary local CI rows and simulated public captures.
  const target11A=new Set(["accounts:010","admin:061","admin:062","agents:025","agents:026","agents:027","agents:028","agents:029","agents:030","agents:079","agents:080","agents:085","agents:086","agents:087","agents:089","agents:090","agents:091","agents:092","agents:093","agents:094","agents:095","commercialStrength:007","commercialStrength:008","commercialStrength:010","commercialStrength:011","commercialStrength:012","compare:006","compare:007","compare:008","compare:009","compare:010","compare:011","compare:012","compare:013","competition:013","competition:014","competition:017","competition:018","competition:019","competition:020","competition:022","competition:023","competition:024","competition:036","competition:037","competition:038","competition:039","competition:040","competition:041","connectors:001","connectors:002","connectors:005","connectors:008","inventory:006","inventory:007","inventory:008","inventory:009","inventory:010","inventory:011","inventory:012","inventory:013","profitability:008","profitability:009","profitability:010","profitability:011","profitability:012","profitability:017","profitability:018","profitability:019","profitability:020","reputationIntelligence:003","reputationIntelligence:004","reputationIntelligence:006","reputationIntelligence:007","reputationIntelligence:008","reputationIntelligence:009","systemHealth:010","systemHealth:011","users:006","users:007","users:012"]);
  // The planned identities are stable even if an earlier run unlocks a control.
  const observed6=new Set(batch6Evidence.flatMap(r=>r.controlIds));
  assert.equal(target11A.size,81,'Planned table inventory');
  assert.ok([...target11A].every(id=>observed6.has(id)),'Every planned identity must exist in batch 6');
  const batch11AEvidence=[];
  const batch11BEvidence=[];
  const write11=(suffix,records)=>writeReportEvidence(join(output,'batch11'+suffix+'-control-evidence.json'),JSON.stringify({baselineCommit:'e1531d572c143a4bd8d895819746b252ccefb05b',baselineCi:49300113072,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:records},null,2));
  const record11A=(id,kind,scenario,result,value)=>{
    if(!target11A.has(id))return;
    batch11AEvidence.push({controlIds:[id],kind,scenario,result,...(result==='PASS'?{evidence:value}:{reason:String(value).slice(0,1000)})});write11('a',batch11AEvidence);
  };
  const check11A=async(id,kind,scenario,fn)=>{try{record11A(id,kind,scenario,'PASS',await fn());}catch(error){record11A(id,kind,scenario,'FAIL',error);}};
  const record11B=(ids,scenario,result,value)=>{batch11BEvidence.push({controlIds:ids,kind:'CONDITIONAL_BUSINESS_CONTROL',scenario,result,...(result==='PASS'?{evidence:value}:{reason:String(value).slice(0,1000)})});write11('b',batch11BEvidence);};
  const case11B=async(ids,scenario,fn)=>{try{record11B(ids,scenario,'PASS',await fn());}catch(error){record11B(ids,scenario,'FAIL',error);}};
  const store11=own10;
  const fixture11=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  try{
    fixture11.exec('PRAGMA busy_timeout=5000');
    // Establish the verified-account prerequisite exclusively for the isolated CI fixture.
    const before=fixture11.prepare('SELECT id,external_ref,is_active,verified_by_user FROM accounts WHERE id=?').get(store11);
    assert.equal(before?.id,'batch6-account-06');assert.equal(before.external_ref,'batch6-seller-06');assert.equal(before.is_active,1);
    fixture11.prepare('UPDATE accounts SET verified_by_user=1 WHERE id=? AND external_ref=?').run(store11,'batch6-seller-06');
    assert.equal(fixture11.prepare('SELECT verified_by_user FROM accounts WHERE id=?').get(store11).verified_by_user,1);
    const sku=fixture11.prepare('INSERT INTO skus(id,account_id,sku_code,created_at) VALUES(?,?,?,?)');
    const listing=fixture11.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,sku_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)');
    const snap=fixture11.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,quality_score) VALUES(?,?,?,?,?,?,?,?)');
    const groups=[[store11,28],['batch6-account-08',2],['batch6-account-09',3]];
    for(const [account,count] of groups){
      const marketplace=account.endsWith('09')?'shopee':'mercado_livre';
      for(let i=0;i<count;i++){
        const n=account.slice(-2)+'-'+String(i).padStart(2,'0'),id='b11-listing-'+n,skuId='b11-sku-'+n;
        const at=new Date(Date.now()-(i+1)*120000).toISOString(),external=marketplace==='shopee'?'71100'+n.replace('-',''):'MLB71100'+n.replace('-','');
        sku.run(skuId,account,'B11-'+n,at);
        listing.run(id,account,marketplace,external,'Produto fictício '+n,'ACTIVE',skuId,at,at);
        const factor=i+Number(account.slice(-2));
        const metrics={gmv:100+factor*17,netRevenue:75+factor*12,commission:10+factor,fixedFee:2+factor,orders:factor+1,visits:100+factor*5,units:factor+2,stockAvailable:i%3===0?0:20+factor,adSpend:5+factor,adAttributedRevenue:40+factor*factor,questionsPending:i%4};
        snap.run('b11-snapshot-'+n,id,account,at,at,JSON.stringify(metrics),'F_USER_INPUT',0.55);
      }
    }
  }finally{fixture11.close();}
  await page.reload();await page.locator('#account option[value="'+store11+'"]').waitFor({state:'attached'});
  await page.locator('#account').selectOption(store11);await openModule('competition');
  const stockProbe11=await reportIpc('inventory.dashboard',{accountId:store11,days:30});assert.ok(stockProbe11.items.some(row=>row.id==='b11-listing-06-00'));
  // Create many distinct own products via authenticated local IPC; no provider request.
  for(let i=0;i<28;i++){
    const market=i%2?'shopee':'mercado_livre';
    await reportIpc('competitor.ownProduct.upsert',{accountId:store11,marketplace:market,title:'Produto fictício B11 '+String(i).padStart(2,'0'),brand:'Marca CI',model:'B11-'+i,priceCents:10000+i*125});
  }
  // The same actual table assertions used in batch 6, now with extra distinct fixtures.
  for(const spec of tables6){
    const view=spec.view,signature=spec.sorts.map(r=>r.name),controls=[spec.search,spec.prev,spec.next,...spec.sorts];
    if(!controls.some(row=>target11A.has(controlId6(view,row))))continue;
    try{
      await page.locator('#nav-groups [data-view="'+view+'"]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
      const host=page.locator('#view[data-render-view="'+view+'"]');
      await page.waitForFunction(key=>{const node=document.querySelector('#view');return node?.dataset.renderView===key&&['ready','error'].includes(node.dataset.renderState);},view,{timeout:10000});
      assert.equal(await host.getAttribute('data-render-state'),'ready',await host.innerText());
    }catch(error){
      const detail=await page.locator('#view').innerText().catch(()=>'No rendered view');
      for(const row of controls)record11A(controlId6(view,row),'TABLE_CONTROL','render actual module','FAIL',String(error)+'; UI: '+detail.slice(0,500));
      continue;
    }
    const wrappers=page.locator('#view [data-table-id]');
    const candidates=await wrappers.evaluateAll((nodes,expected)=>nodes.map((n,i)=>({i,headers:Array.from(n.querySelectorAll('[data-table-sort]'),x=>x.getAttribute('aria-label'))})).filter(t=>JSON.stringify(t.headers)===JSON.stringify(expected)).map(t=>t.i),signature);
    if(candidates.length!==1){
      for(const row of controls)record11A(controlId6(view,row),'TABLE_CONTROL','match exact original table','BLOCKED','Original header signature not unique or not present in current fixture');
      continue;
    }
    const table=wrappers.nth(candidates[0]),search=table.locator('[data-table-search]'),prev=table.locator('[data-table-action=prev]'),next=table.locator('[data-table-action=next]');
    const rows=await readRows6(table);
    if(!rows.length){
      for(const row of controls)record11A(controlId6(view,row),'TABLE_CONTROL','exercise table','BLOCKED','No fixture rows');
      continue;
    }
    await check11A(controlId6(view,spec.search),'TABLE_CONTROL','search filters actual rows and resets',async()=>{
      const token=rows[0].cells.find(v=>v&&v!=='—')||rows[0].text.trim();
      assert.ok(token);
      await search.fill(token);
      const actual=await readRows6(table),expected=actual.filter(r=>r.text.toLocaleLowerCase('pt-BR').includes(token.trim().toLocaleLowerCase('pt-BR'))).slice(0,25).map(r=>r.text);
      assert.deepEqual(actual.filter(r=>!r.hidden).map(r=>r.text),expected);
      await search.fill('zz_batch6_no_matching_row_zz');assert.equal((await readRows6(table)).filter(r=>!r.hidden).length,0);
      await search.fill('');assert.equal((await readRows6(table)).filter(r=>!r.hidden).length,Math.min(rows.length,25));
      return {positiveMatches:expected.length,negativeMatches:0,restoredRows:rows.length,tableHeaders:signature};
    });
    await search.fill('');
    if(rows.length>25){
      await check11A(controlId6(view,spec.next),'TABLE_CONTROL','next page changes visible rows',async()=>{
        const before=await readRows6(table);assert.equal(await next.isEnabled(),true);await next.click();
        assert.equal(await table.getAttribute('data-page'),'1');const after=await readRows6(table);
        assert.deepEqual(after.filter(r=>!r.hidden).map(r=>r.text),before.slice(25,50).map(r=>r.text));
        assert.equal(await prev.isEnabled(),true);return {page:1,visibleRows:after.filter(r=>!r.hidden).length,total:rows.length};
      });
      await check11A(controlId6(view,spec.prev),'TABLE_CONTROL','previous page restores first rows',async()=>{
        assert.equal(await prev.isEnabled(),true);await prev.click();assert.equal(await table.getAttribute('data-page'),'0');
        const after=await readRows6(table);assert.deepEqual(after.filter(r=>!r.hidden).map(r=>r.text),after.slice(0,25).map(r=>r.text));assert.equal(await prev.isEnabled(),false);return {page:0,total:rows.length};
      });
    }else for(const row of [spec.prev,spec.next])record11A(controlId6(view,row),'TABLE_CONTROL','pagination prerequisite','BLOCKED','Requires more than 25 actual fixture rows; current rows='+rows.length);
    for(const [column,row] of spec.sorts.entries()){
      const id=controlId6(view,row);
      const current=await readRows6(table),values=current.map(r=>r.cells[column]||'');
      const nonMissing=values.filter(v=>v&&!/^(?:—|–|não informado|não comprovada|indisponível)$/i.test(v));
      if(!nonMissing.some(v=>compare6(v,nonMissing[0],1)!==0)){
        record11A(id,'TABLE_CONTROL','sort ascending and descending','BLOCKED','No two distinct comparable non-missing values in this fixture column');continue;
      }
      await check11A(id,'TABLE_CONTROL','sort actual rows both directions',async()=>{
        const button=table.getByRole('button',{name:row.name,exact:true});assert.equal(await button.count(),1);
        const original=await readRows6(table);
        // Current column may already be active; force the ascending direction by real clicks.
        await button.click();if(await table.getAttribute('data-sort-direction')!=='asc')await button.click();
        assert.equal(await table.getAttribute('data-sort-column'),String(column));
        for(const dir of [1,-1]){
          if(dir===-1)await button.click();
          assert.equal(await table.getAttribute('data-sort-direction'),dir===1?'asc':'desc');
          const sorted=await readRows6(table);
          assert.deepEqual(sorted.map(r=>r.text).sort(),original.map(r=>r.text).sort(),'Sorting lost or duplicated rows');
          const ordered=sorted.map(r=>r.cells[column]||'');
          assert.ok(ordered.slice(1).every((v,i)=>compare6(ordered[i],v,dir)<=0),'Rows not monotonic in requested direction');
          assert.deepEqual(sorted.filter(r=>!r.hidden).map(r=>r.text),sorted.slice(0,25).map(r=>r.text));
        }
        return {rows:original.length,column,ascending:true,descending:true,noRowLoss:true,tableHeaders:signature};
      });
    }
  }

  assert.equal(new Set(batch11AEvidence.flatMap(r=>r.controlIds)).size,target11A.size,'All targeted table controls must have a result');
  console.log('BATCH11A_CONTROL_EVIDENCE '+JSON.stringify({passed:batch11AEvidence.filter(r=>r.result==='PASS').length,failed:batch11AEvidence.filter(r=>r.result==='FAIL').length,blocked:batch11AEvidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:target11A.size,commercialStoreTested:false}));
  // Batch 11B: real disabled-state transitions, no mock response or forced DOM enablement.
  await page.locator('#account').selectOption(store11);
  await case11B(['exec:013'],'non-default dashboard filter resets to defaults',async()=>{
    await openModule('exec');await page.locator('#exec-days').selectOption('7');
    const [filtered]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='kpi.dashboard',{timeout:10000}),page.locator('[data-act=exec-filter]').click()]);
    assert.equal((await filtered.json()).ok,true);
    await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
    const reset=page.locator('[data-act=exec-reset]');assert.equal(await reset.isEnabled(),true);
    assert.equal(await page.locator('#exec-days').inputValue(),'7');
    const [restored]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='kpi.dashboard',{timeout:10000}),reset.click()]);
    assert.equal((await restored.json()).ok,true);
    await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
    assert.equal(await page.locator('#exec-days').inputValue(),'30');assert.equal(await reset.isEnabled(),false);
    assert.equal(await page.locator('#exec-market').inputValue(),'');assert.equal(await page.locator('#exec-listing').inputValue(),'');assert.equal(await page.locator('#exec-sku').inputValue(),'');
    return {beforeDays:7,afterDays:30,resetDisabledAtDefault:true,realDashboardResponse:true};
  });
  await case11B(['listings:002'],'selected synthetic listing KPI renders actual scoped response',async()=>{
    await openModule('listings');const listingId='b11-listing-06-00';
    await page.locator('#kpi-listing-id').selectOption(listingId);
    const control=page.locator('[data-act=kpi-listing]');assert.equal(await control.isEnabled(),true);
    const r=await invoke10('kpi-listing','kpi.listing');const result=ok10(r);
    assert.deepEqual(r.payload,{listingId,accountId:store11});
    assert.ok(result.pillars);assert.equal(result.pillars.conversion_cro.orders,7);
    const orderRow=page.locator('#kpi-listing-out tbody tr').filter({has:page.getByRole('cell',{name:'Pedidos',exact:true})});
    await orderRow.waitFor({state:'visible'});assert.equal(await orderRow.locator('td').last().innerText(),'7');
    return {listingId,accountId:store11,orders:7,exactVisibleReadback:true};
  });
  // Generate real local policy revisions to exercise history pagination.
  const regionalBefore11=await reportIpc('growth.regional.get',{accountId:store11});
  let regionalConfig11=regionalBefore11;
  for(let i=0;i<22;i++){
    await reportIpc('growth.regional.set',{accountId:store11,expectedRevision:regionalConfig11.revision||null,policy:{...regionalConfig11.policy,enabled:!regionalConfig11.policy.enabled},confirmed:true});
    regionalConfig11=await reportIpc('growth.regional.get',{accountId:store11});
  }
  await case11B(['regionalIntelligence:008','regionalIntelligence:009'],'real local history pagination changes offset and restores first page',async()=>{
    await openModule('regionalIntelligence');
    const prev=page.locator('[data-act=regional-prev]'),next=page.locator('[data-act=regional-next]');
    assert.equal(await prev.isEnabled(),false);assert.equal(await next.isEnabled(),true);
    const [forward]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='growth.regional.history'&&r.request().postDataJSON()?.payload?.offset===20,{timeout:10000}),next.click()]);
    const second=await forward.json();assert.equal(second.ok,true);assert.ok(second.result.rows.length>0);assert.equal(forward.request().postDataJSON().payload.accountId,store11);
    await page.locator('#view[data-render-view=regionalIntelligence][data-render-state=ready]').waitFor();assert.equal(await prev.isEnabled(),true);
    const [back]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='growth.regional.history'&&r.request().postDataJSON()?.payload?.offset===0,{timeout:10000}),prev.click()]);
    const first=await back.json();assert.equal(first.ok,true);assert.equal(first.result.rows.length,20);
    await page.locator('#view[data-render-view=regionalIntelligence][data-render-state=ready]').waitFor();assert.equal(await prev.isEnabled(),false);
    return {offsets:[0,20,0],firstRows:first.result.rows.length,secondRows:second.result.rows.length,accountId:store11};
  });
  // Restore the original policy values; synthetic history remains as evidence.
  await reportIpc('growth.regional.set',{accountId:store11,expectedRevision:regionalConfig11.revision||null,policy:regionalBefore11.policy,confirmed:true});

  // Additional 24 blocked history controls: real policy revisions on an isolated account.
  const histories11=[["competitiveBenchmark","growth.benchmark","bench","009","010"],["expansionIntelligence","growth.expansion","expansion","006","007"],["supplierIntelligence","growth.suppliers","supplier","013","014"],["immobilizedCapital","growth.immobilized","imm","008","009"],["freightIntelligence","growth.freight","freight","007","008"],["seasonality","growth.seasonality","season","009","010"],["strategyMemory","growth.strategy","strategy-history","008","009"],["commercialGoals","growth.goals","goals-history","005","006"],["cohorts","growth.cohorts","cohort","007","008"],["repeatPurchase","growth.repeatPurchase","repeat","008","009"],["predictiveHealth","growth.predictiveHealth","hr","019","020"],["reputationIntelligence","growth.reputation","rep","031","032"]];
  for(const [view,method,action,prevIndex,nextIndex] of histories11){
    const ids=[view+':'+prevIndex,view+':'+nextIndex];
    let original,config,uncertain=false;
    try{
      assert.deepEqual([id9(view,action+'-prev'),id9(view,action+'-next')],ids,'Original control identities');
      original=await reportIpc(method+'.get',{accountId:store11});config=original;
      for(let i=0;i<22;i++){
        await reportIpc(method+'.set',{accountId:store11,expectedRevision:config.revision||null,policy:{...config.policy,enabled:!config.policy.enabled},confirmed:true});
        config=await reportIpc(method+'.get',{accountId:store11});
      }
      const first=await reportIpc(method+'.history',{accountId:store11,offset:0,limit:20});
      const second=await reportIpc(method+'.history',{accountId:store11,offset:20,limit:20});
      if(first.rows.length!==20||second.rows.length===0){
        record11B(ids,'real history pagination','BLOCKED','Insufficient real history rows after isolated policy revisions');
        continue;
      }
      await case11B(ids,'real history pagination changes offset and restores first page',async()=>{
        await openModule(view);
        const prev=page.locator('[data-act="'+action+'-prev"]'),next=page.locator('[data-act="'+action+'-next"]');
        assert.equal(await prev.isEnabled(),false);assert.equal(await next.isEnabled(),true);
        const clickPage=async(control,offset)=>{
          const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method===method+'.history'&&r.request().postDataJSON()?.payload?.offset===offset,{timeout:10000}),control.click()]);
          assert.deepEqual(response.request().postDataJSON().payload,{accountId:store11,offset,limit:20});
          const body=await response.json();assert.equal(body.ok,true);
          await page.locator('#view[data-render-view="'+view+'"][data-render-state=ready]').waitFor();
          return body.result.rows;
        };
        const secondRows=await clickPage(next,20);assert.deepEqual(secondRows,second.rows);assert.equal(await prev.isEnabled(),true);
        const firstRows=await clickPage(prev,0);assert.deepEqual(firstRows,first.rows);assert.equal(await prev.isEnabled(),false);
        return {offsets:[0,20,0],firstRows:firstRows.length,secondRows:secondRows.length,exactScopedReadback:true,accountId:store11};
      });
    }catch(error){uncertain=true;record11B(ids,'isolated history fixture or identity','BLOCKED',error);}
    finally{
      // Never resend a write after an ambiguous response; this CI database is disposable.
      if(original&&config&&!uncertain){
        try{await reportIpc(method+'.set',{accountId:store11,expectedRevision:config.revision||null,policy:original.policy,confirmed:true});}
        catch(error){record11B(ids,'restore isolated policy','FAIL',error);}
      }
    }
  }
  // Additional conditional controls: local synthetic records only, no external service calls.
  await case11B([id9('buyBox','buy-box-history-prev'),id9('buyBox','buy-box-history-next')],'local Buy Box history changes and restores exact page',async()=>{
    const accountId=store11,otherBefore=await reportIpc('growth.buyBox.get',{accountId:other10});
    let cfg=await reportIpc('growth.buyBox.get',{accountId});const baseline=cfg.policy;
    await reportIpc('growth.buyBox.set',{accountId,expectedRevision:cfg.revision,policy:{...baseline,enabled:true},confirmed:true});
    cfg=await reportIpc('growth.buyBox.get',{accountId});
    for(let i=0;i<22;i++){
      const observation={listingId:'b11-listing-06-00',scope:'Fixture CI lote onze',method:'Observação fictícia isolada',capturedAt:new Date(Date.now()-(i+1)*60000).toISOString(),reference:'Registro sintético '+i,winnerId:null,own:{priceCents:10000+i*100,shippingCents:500,stock:'AVAILABLE',deliveryDays:2},winner:null,featuredConfirmed:true,sameContextConfirmed:true};
      const saved=await reportIpc('growth.buyBox.record',{accountId,expectedRevision:cfg.revision,observation,confirmed:true});
      cfg=await reportIpc('growth.buyBox.get',{accountId});assert.equal(cfg.revision,saved.revision);
    }
    assert.equal(cfg.records.length,22);assert.deepEqual(await reportIpc('growth.buyBox.get',{accountId:other10}),otherBefore);
    await openModule('buyBox');const prev=page.locator('[data-act=buy-box-history-prev]'),next=page.locator('[data-act=buy-box-history-next]');
    const historyCard=prev.locator('xpath=ancestor::section[1]');
    const readIds=()=>historyCard.locator('tbody [data-act=buy-box-revoke]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id));
    const expected=[...cfg.records].sort((a,b)=>b.observation.capturedAt.localeCompare(a.observation.capturedAt)).map(x=>x.id);
    assert.deepEqual(await readIds(),expected.slice(0,20));assert.equal(await prev.isEnabled(),false);assert.equal(await next.isEnabled(),true);
    await next.click();await page.locator('#view[data-render-view=buyBox][data-render-state=ready]').waitFor();
    assert.deepEqual(await readIds(),expected.slice(20));assert.equal(await next.isEnabled(),false);
    await prev.click();await page.locator('#view[data-render-view=buyBox][data-render-state=ready]').waitFor();
    assert.deepEqual(await readIds(),expected.slice(0,20));assert.equal(await prev.isEnabled(),false);
    await reportIpc('growth.buyBox.set',{accountId,expectedRevision:cfg.revision,policy:baseline,confirmed:true});
    return {firstPage:20,secondPage:2,exactIds:true,restoredFirstPage:true,otherStoreUnchanged:true,remoteWrite:false};
  });
  await case11B(['finance:003'],'historical Shopee CPF surcharge changes calculated fee by exactly R$3',async()=>{
    await openModule('finance');const form=page.locator('#lord-profit-form'),cpf=form.locator('[name=shopeeCpf]');
    await form.locator('[name=platform]').selectOption('shopee');await form.locator('[name=mode]').selectOption('v15');
    assert.equal(await cpf.isEnabled(),true);await cpf.setChecked(false);
    const button=form.locator('[type=submit]'),fee=form.locator('[data-profit-results] tr').filter({has:page.getByText('Tarifas da plataforma e extras',{exact:true})});
    const cents=async()=>{await fee.waitFor({state:'visible'});const value=await fee.locator('td').last().innerText();return Math.round(Number(value.replace(/[^\d,.]/g,'').replace(/\./g,'').replace(',','.'))*100);};
    await button.click();const before=await cents();assert.ok(Number.isFinite(before));
    await cpf.setChecked(true);await button.click();const after=await cents();assert.equal(after-before,300);
    await form.locator('[name=mode]').selectOption('manual');assert.equal(await cpf.isEnabled(),false);
    return {beforeCents:before,afterCents:after,deltaCents:300,disabledInManual:true,historicalSimulation:true};
  });
  await case11B([id9('agents','autonomous-reset')],'saved synthetic profile resets to default with isolated scope',async()=>{
    const before=await reportIpc('autonomous.status',{accountId:store11}),other=await reportIpc('autonomous.status',{accountId:other10});
    assert.equal(before.profile.revision,null);
    await openModule('agents');await fill10({'autonomous-name':'Jarvis CI 11','autonomous-tone':'DETAILED','autonomous-focus':'STOCK'});
    const r=await invoke10('autonomous-profile','autonomous.update',p=>p.action==='PROFILE');ok10(r);
    await page.locator('#view[data-render-view=agents][data-render-state=ready]').waitFor();
    const saved=await reportIpc('autonomous.status',{accountId:store11});
    assert.deepEqual(saved.profile.preferences,{name:'Jarvis CI 11',tone:'DETAILED',focus:'STOCK'});assert.ok(saved.profile.revision);
    const reset=page.locator('[data-act=autonomous-reset]');assert.equal(await reset.isEnabled(),true);
    const [response]=await Promise.all([page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method==='autonomous.update'&&res.request().postDataJSON()?.payload?.action==='RESET_PROFILE',{timeout:10000}),page.waitForEvent('dialog',{timeout:5000}).then(d=>d.accept()),reset.click()]);
    assert.equal((await response.json()).ok,true);await page.locator('#view[data-render-view=agents][data-render-state=ready]').waitFor();
    const after=await reportIpc('autonomous.status',{accountId:store11});assert.deepEqual(after.profile,before.profile);assert.equal(await reset.isEnabled(),false);
    assert.deepEqual((await reportIpc('autonomous.status',{accountId:other10})).profile,other.profile);
    return {revisionBefore:saved.profile.revision,revisionAfter:null,defaultsRestored:true,otherStoreUnchanged:true};
  });
  // Separate new individual evidence for previously untested executive inputs and KPI readouts.
  const batch12Evidence=[];
  const case12=async(ids,scenario,fn)=>{
    try{batch12Evidence.push({controlIds:ids,kind:'BUSINESS_READ',scenario,result:'PASS',evidence:await fn()});}
    catch(error){batch12Evidence.push({controlIds:ids,kind:'BUSINESS_READ',scenario,result:'FAIL',reason:String(error).slice(0,1000)});}
    writeReportEvidence(join(output,'batch12-control-evidence.json'),JSON.stringify({baselineCommit:'e1531d572c143a4bd8d895819746b252ccefb05b',baselineCi:49300113072,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch12Evidence},null,2));
  };
  await case12(['exec:007','exec:008','exec:010','exec:011'],'exact executive filter scope and rendered values',async()=>{
    await openModule('exec');
    await fill10({'exec-market':'mercado_livre','exec-days':'7','exec-listing':'b11-listing-06-00','exec-sku':'b11-sku-06-00'});
    const r=await invoke10('exec-filter','kpi.dashboard',p=>p.listingId==='b11-listing-06-00');
    const result=ok10(r);assert.deepEqual(r.payload,{accountId:store11,marketplace:'mercado_livre',listingId:'b11-listing-06-00',skuId:'b11-sku-06-00',days:7});
    await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
    for(const [id,value] of Object.entries({'exec-market':'mercado_livre','exec-days':'7','exec-listing':'b11-listing-06-00','exec-sku':'b11-sku-06-00'}))assert.equal(await page.locator('#'+id).inputValue(),value);
    assert.ok(result.listings.some(row=>row.id==='b11-listing-06-00'));
    assert.ok(result.listings.every(row=>row.id==='b11-listing-06-00'));
    return {exactPayload:true,listingId:'b11-listing-06-00',skuId:'b11-sku-06-00',scopedRows:result.listings.length};
  });
  // Add two completed UTC windows after earlier batches, preserving their fixtures.
  // Both snapshots are synthetic and remain in the disposable SQLite database.
  const drillFixture12=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  const current12={gmv:180,netRevenue:135,orders:12,visits:240,adSpend:20,adAttributedRevenue:100,returnsCount:3};
  const previous12={gmv:120,netRevenue:90,orders:8,visits:200,adSpend:15,adAttributedRevenue:60,returnsCount:1};
  try{
    drillFixture12.exec('PRAGMA busy_timeout=5000');
    const insert=drillFixture12.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,quality_score) VALUES(?,?,?,?,?,?,?,?)');
    for(const [days,metrics] of [[2,current12],[9,previous12]]){
      const at=new Date(Date.now()-days*86400000).toISOString();
      insert.run('b12-closed-window-'+days,'b11-listing-06-00',store11,at,at,JSON.stringify(metrics),'F_USER_INPUT',0.55);
    }
  }finally{drillFixture12.close();}
  const metric12=(v,key)=>({cvr:v.orders/v.visits*100,aov:v.gmv/v.orders,acos:v.adSpend/v.adAttributedRevenue*100,roas:v.adAttributedRevenue/v.adSpend,returnRate:v.returnsCount/v.orders*100}[key]??v[key]);
  const format12=(value,key)=>['gmv','netRevenue','aov'].includes(key)?(Math.round(value*100)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):value.toLocaleString('pt-BR',{minimumFractionDigits:['cvr','acos','returnRate'].includes(key)?1:key==='roas'?2:0,maximumFractionDigits:['cvr','acos','returnRate'].includes(key)?1:key==='roas'?2:0})+(['cvr','acos','returnRate'].includes(key)?'%':'');
  // Drilldown must render the selected indicator and preserve the account scope.
  const drill12=[['exec:014','gmv','Faturamento bruto'],['exec:015','netRevenue','Receita líquida'],['exec:016','orders','Pedidos'],['exec:017','cvr','Conversão'],['exec:062','visits','Visitas'],['exec:063','aov','Ticket médio'],['exec:067','acos','ACoS'],['exec:068','roas','ROAS'],['exec:069','returnRate','Taxa de devolução']];
  for(const [id,metric,label] of drill12)await case12([id],'actual scoped KPI drilldown '+metric,async()=>{
    const control=page.locator('#view [data-act=kpi-drilldown][data-metric="'+metric+'"]');assert.equal(await control.count(),1);
    // The five secondary KPI buttons live in a collapsed native details element.
    const disclosure=page.locator('details.exec-details');
    if(await control.evaluate(el=>!!el.closest('details.exec-details'))&&!(await disclosure.evaluate(el=>el.open)))await disclosure.locator('summary').click();
    assert.equal(await control.isVisible(),true);
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='kpi.compare.detail',{timeout:10000}),control.click()]);
    const body=await response.json();assert.equal(body.ok,true);const payload=response.request().postDataJSON().payload;
    assert.equal(payload.accountId,store11);assert.equal(payload.groupBy,'listing');
    assert.equal(payload.listingId,'b11-listing-06-00');assert.equal(payload.skuId,'b11-sku-06-00');assert.equal(payload.marketplace,'mercado_livre');
    const host=page.locator('#kpi-drilldown-out');await host.getByRole('heading',{name:'Detalhamento: '+label,exact:true}).waitFor();
    const expected=(body.result.rows||[]).filter(row=>row.current?.metrics?.[metric]!=null||row.previous?.metrics?.[metric]!=null).slice(0,100);
    assert.equal(expected.length,1);assert.equal(expected[0].id,'b11-listing-06-00');
    assert.equal(expected[0].current.metrics[metric],metric12(current12,metric));assert.equal(expected[0].previous.metrics[metric],metric12(previous12,metric));
    assert.equal(await host.locator('tbody tr').count(),1);
    assert.deepEqual(await host.locator('tbody tr td:first-child').allTextContents(),expected.map(row=>String(row.label||row.id)));
    const cells=await host.locator('tbody tr td').allTextContents();
    assert.equal(cells[1],format12(metric12(current12,metric),metric));assert.equal(cells[2],format12(metric12(previous12,metric),metric));
    // Synthetic observations must not be promoted to verified commercial deltas.
    assert.equal(expected[0].verifiedDeltaPct?.[metric]??null,null);
    return {metric,accountId:store11,listingId:payload.listingId,rows:1,emptyState:false,exactRenderedLabels:true,current:metric12(current12,metric),previous:metric12(previous12,metric),verifiedDelta:false};
  });
  await page.locator('[data-act=exec-reset]').click();await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
  // Dedicated safe conditional checks. Never forge a connected provider or submit a remote write.
  const batch13Evidence=[];
  const persist13=()=>writeReportEvidence(join(output,'batch13-control-evidence.json'),JSON.stringify({baselineCommit:'51c1af15e6d40f8bce84c60fc3a2619fa6ece5d1',baselineCi:49376570875,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch13Evidence},null,2));
  const case13=async(ids,kind,scenario,fn)=>{
    try{batch13Evidence.push({controlIds:ids,kind,scenario,result:'PASS',evidence:await fn()});}
    catch(error){batch13Evidence.push({controlIds:ids,kind,scenario,result:'FAIL',reason:String(error).slice(0,1000)});}
    persist13();
  };
  await openModule('connectors');
  const registry13=await reportIpc('connector.registry',{});
  const toggles13=page.locator('#view [data-act=connector-toggle]');
  assert.equal(await toggles13.count(),registry13.length);
  assert.deepEqual(await toggles13.evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),registry13.map(x=>x.id));
  for(const [index,id] of [[0,'connectors:009'],[1,'connectors:011'],[2,'connectors:013'],[3,'connectors:015'],[4,'connectors:017'],[6,'connectors:021'],[7,'connectors:023']]){
    await case13([id],'SAFETY_GATE','unconfigured provider remains disabled; no state write',async()=>{
      const connector=registry13[index],control=toggles13.nth(index);
      assert.ok(connector.requires_credentials);assert.notEqual(connector.status,'CONECTADO');assert.equal(await control.isEnabled(),false);
      const response=await page.request.post(origin+'/api/ipc',{headers:{authorization:'Bearer '+reportToken},data:{id:'batch13-guard-'+index,method:'connector.setEnabled',protocolVersion:1,token:reportToken,payload:{connectorId:connector.id,enabled:true}}});
      const body=await response.json();assert.equal(body.ok,false);assert.match(JSON.stringify(body.error),/credenciais|conexão/i);
      const after=(await reportIpc('connector.registry',{})).find(x=>x.id===connector.id);
      assert.equal(after.enabled,connector.enabled);assert.equal(after.status,connector.status);assert.equal(after.requests_24h,connector.requests_24h);
      return {connectorId:connector.id,disabled:true,serverRejected:true,unchanged:true,providerActivationTested:false};
    });
  }
  await case13(['productOperations:022'],'SAFETY_GATE','variation API cannot execute without an approved proposal',async()=>{
    await openModule('productOperations');assert.equal(await page.locator('[data-act=variation-api-create]').isEnabled(),false);
    assert.deepEqual(await page.locator('#variation-api-proposal option').evaluateAll(nodes=>nodes.map(n=>n.value)),['']);
    return {disabled:true,approvedProposalAbsent:true,remoteWrite:false,executionTested:false};
  });
  // The disabled scope input is intentionally not a selector: actual agent requests use the top account.
  await case11B(['agents:064'],'fixed agent scope uses the selected synthetic account in a real local analysis',async()=>{
    await openModule('agents');
    const scope=page.locator('input[value="Loja selecionada no topo"]');
    assert.equal(await scope.count(),1);assert.equal(await scope.isEnabled(),false);
    await fill10({'ag-key':'inventory','ag-listing':'b11-listing-06-00','ag-days':'7'});
    const r=await invoke10('agent-run','analysis.run',p=>p.accountId===store11);
    ok10(r);assert.equal(r.payload.listingId,'b11-listing-06-00');assert.equal(r.payload.days,7);assert.deepEqual(r.payload.agents,['inventory']);
    await page.locator('#agent-out pre').waitFor();
    return {readOnlyScope:true,actualAccount:r.payload.accountId,listingId:r.payload.listingId,days:r.payload.days,localAnalysis:true};
  });
  // Authorize a synthetic local schedule only in the disposable database. No official API.
  // The browser-read checkbox permits future collection; it is not evidence of actual collection.
  let preparedPolicy13=null,baselinePolicy13=null;
  await case11B(['agents:022'],'automatic local Director plan is created and read back',async()=>{
    baselinePolicy13=await reportIpc('director.policy.get',{accountId:store11});
    await openModule('agents');
    await page.locator('#director-enabled').check();await page.locator('#director-automatic').check();
    await page.locator('#director-collect').check();await page.locator('#director-official-api').uncheck();
    await page.locator('[data-director-goal=PROFIT]').check();await page.locator('#director-max').fill('1');
    const policyResponse=await invoke10('director-save','director.policy.set',p=>p.accountId===store11);
    ok10(policyResponse);
    await page.locator('#view[data-render-view=agents][data-render-state=ready]').waitFor();
    const actual=await reportIpc('director.policy.get',{accountId:store11});assert.ok(actual.revision);
    assert.equal(actual.policy.automatic,true);assert.equal(actual.policy.collectEvidence,true);assert.equal(actual.policy.officialApiEvidence,false);
    await fill10({'director-listings':'b11-listing-06-00','director-days':'7'});
    const automatic=page.locator('#director-plan-automatic');assert.equal(await automatic.isEnabled(),true);await automatic.check();
    const response=await invoke10('director-create','director.plan.create',p=>p.accountId===store11);
    const plan=ok10(response);assert.equal(plan.automatic,true);assert.equal(response.payload.automatic,true);
    assert.deepEqual(response.payload.listingIds,['b11-listing-06-00']);assert.equal(response.payload.expectedRevision,actual.revision);
    const readback=await reportIpc('director.plan.get',{accountId:store11,planId:plan.id});assert.equal(readback.id,plan.id);assert.equal(readback.automatic,true);
    preparedPolicy13=actual;
    return {planId:plan.id,automatic:true,policyRevision:actual.revision,accountId:store11,exactReadback:true,officialApi:false};
  });
  if(preparedPolicy13){
    await case11B(['agents:051','agents:053'],'Jarvis creates and persists explicit browser-read permission for an isolated mission',async()=>{
      await openModule('agents');
      const permission=page.locator('#autonomous-browser-read'),create=page.locator('[data-act=autonomous-create]');
      assert.equal(await permission.isEnabled(),true);assert.equal(await create.isEnabled(),true);
      await fill10({'autonomous-title':'Missão fictícia CI 13','autonomous-listings':'b11-listing-06-00','autonomous-days':'7','autonomous-cadence':'1440'});
      await permission.check();
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='autonomous.update'&&r.request().postDataJSON()?.payload?.action==='CREATE',{timeout:10000}),page.waitForEvent('dialog',{timeout:5000}).then(d=>d.accept()),create.click({timeout:5000})]);
      const body=await response.json();assert.equal(body.ok,true,JSON.stringify(body.error??null));
      const request=response.request().postDataJSON().payload;assert.equal(request.accountId,store11);
      assert.equal(request.mission.browserRead,true);assert.equal(request.mission.expectedRevision,preparedPolicy13.revision);
      const status=await reportIpc('autonomous.status',{accountId:store11});
      const mission=status.missions.find(x=>x.id===request.mission.missionId);
      assert.ok(mission);assert.equal(mission.title,'Missão fictícia CI 13');assert.equal(mission.browserRead,true);
      // Only after acknowledged creation and exact read-back: stop the isolated test mission.
      await reportIpc('autonomous.update',{accountId:store11,action:'STOP',missionId:mission.id,confirmed:true});
      const stopped=(await reportIpc('autonomous.status',{accountId:store11})).missions.find(x=>x.id===mission.id);
      assert.equal(stopped.enabled,false);
      await reportIpc('director.policy.set',{accountId:store11,expectedRevision:preparedPolicy13.revision,policy:baselinePolicy13.policy,confirmed:true});
      return {missionId:mission.id,accountId:store11,browserRead:true,exactReadback:true,isolatedMissionStopped:true,policyRestored:true,commercialCollectionTested:false};
    });
  }else{
    record11B(['agents:051','agents:053'],'dedicated local mission prerequisite','BLOCKED','Automatic Director plan/policy not acknowledged; no mission was submitted');
  }
  // Independently exercise 42 remaining in-view navigation controls by actual click.
  const nav13=[["exec:000","exec","browserSync","^Abrir coletas\\s*→$"],["exec:003","exec","finance","Financeiro\\s*Margem"],["exec:004","exec","inventory","Estoque\\s*Disponibilidade"],["exec:005","exec","ads","Publicidade\\s*Campanhas"],["exec:006","exec","agents","IA operacional"],["exec:019","exec","systemHealth","Saúde do sistema"],["exec:020","exec","browserSync","^Extensão"],["exec:021","exec","agents","Chamadas Gemini"],["exec:022","exec","agents","Execuções de IA"],["exec:023","exec","agents","Recomendações"],["exec:024","exec","tasks","Tarefas em execução"],["exec:025","exec","browserSync","Rotas aprendidas"],["exec:026","exec","agents","^Revisar recomendações$"],["exec:027","exec","growthOpportunities","^Análise de crescimento$"],["exec:044","exec","controlCenter","^Lord Control Center$"],["exec:045","exec","admin","^Administração$"],["exec:046","exec","agents","^Agentes de IA$"],["exec:055","exec","browserSync","^Abrir coletas$"],["exec:056","exec","regionalIntelligence","Inteligência regional.*(nesta loja|uma loja|indisponível)"],["exec:057","exec","compare","Comparativo.*Cruze lojas"],["exec:058","exec","finance","Financeiro.*Consulte registros"],["exec:059","exec","inventory","Estoque.*Acompanhe disponibilidade"],["exec:060","exec","ads","Publicidade.*Analise campanhas"],["exec:061","exec","connectors","Conectores.*Gerencie fontes"],["exec:065","exec","profitability","Lucro de contribuição"],["exec:066","exec","profitability","Margem de contribuição"],["exec:070","exec","inventory","Cobertura estimada de estoque"],["exec:071","exec","compare","^Abrir comparações detalhadas$"],["listings:000","listings","browserSync","^Abrir\\ Extensão\\ \\&\\ Coletas$"],["productOperations:012","productOperations","media","^Biblioteca\\ de\\ imagens$"],["profitability:003","profitability","finance","^Registrar\\ conciliação$"],["ads:005","ads","browserSync","^Abrir\\ coletas$"],["growthOpportunities:000","growthOpportunities","controlCenter","^Abrir\\ configurações$"],["revenueRadar:000","revenueRadar","controlCenter","^Abrir\\ configurações$"],["agents:054","agents","tasks","^Pausar,\\ retomar\\ ou\\ cancelar\\ na\\ fila$"],["agents:055","agents","browserSync","^Rotas\\ e\\ recuperação$"],["agents:057","agents","browserSync","^Coletas\\ e\\ memória\\ de\\ navegação$"],["agents:058","agents","controlCenter","^Configurar\\ limites$"],["agents:059","agents","admin","^APIs\\ e\\ limites$"],["agents:060","agents","observedLearning","^Aprendizado$"],["agents:061","agents","browserSync","^Navegação\\ e\\ recuperação$"],["agents:062","agents","tasks","^Fila\\ de\\ tarefas$"]];
  for(const [id,source,destination,label] of nav13)await case13([id],'FUNCTIONAL_NAVIGATION','in-view navigation '+source+' -> '+destination,async()=>{
    // Dynamic pulse cards require the async sources to settle; their class
    // disambiguates them from the workspace directory and recommendation actions.
    const pulseIds=new Set(['exec:019','exec:020','exec:021','exec:022','exec:023','exec:025']);
    const recentIds=new Set(['exec:044','exec:045']);
    if(recentIds.has(id))await openModule(destination); // establish the recent-view prerequisite explicitly
    await openModule(source);
    if(pulseIds.has(id))await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor({timeout:15000});
    const navHost=pulseIds.has(id)?page.locator('.lord-pulse-grid[aria-busy=false]'):recentIds.has(id)?page.locator('.lord-quick .card-body > .actions').nth(1):page.locator('#view');
    const control=navHost.locator('[data-act=nav][data-view="'+destination+'"]').filter({hasText:new RegExp(label,'i')});
    await control.waitFor({state:'attached',timeout:5000});
    assert.equal(await control.count(),1,'Unique semantic control '+id);
    if(await control.evaluate(el=>!!el.closest('details:not([open])')))await control.locator('xpath=ancestor::details[1]/summary').click();
    assert.equal(await control.isVisible(),true);assert.equal(await control.isEnabled(),true);
    await control.click({timeout:5000});
    await page.locator('#view[data-render-view="'+destination+'"][data-render-state=ready]').waitFor({timeout:15000});
    assert.equal(await page.locator('#account').inputValue(),store11);
    return {source,destination,clicked:true,ready:true,accountId:store11,navigationOnly:true};
  });
  persist13();
  console.log('BATCH13_CONTROL_EVIDENCE '+JSON.stringify({passed:batch13Evidence.filter(r=>r.result==='PASS').length,failed:batch13Evidence.filter(r=>r.result==='FAIL').length,uniqueControls:new Set(batch13Evidence.flatMap(r=>r.controlIds)).size,commercialStoreTested:false}));
  // Batch 14: individually varied local finance simulator controls and exact scoped reads.
  const batch14Evidence=[];
  const persist14=()=>writeReportEvidence(join(output,'batch14-control-evidence.json'),JSON.stringify({baselineCommit:'5ec6db573e0d733245ee48c2b5803bbb75a77427',baselineCi:50367898255,correctiveParent:'1d14fdd8f9e1a46feced28b99c695e1a733eb403',inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch14Evidence},null,2));
  const case14=async(ids,kind,scenario,fn)=>{
    try{batch14Evidence.push({controlIds:ids,kind,scenario,result:'PASS',evidence:await fn()});}
    catch(error){batch14Evidence.push({controlIds:ids,kind,scenario,result:'FAIL',reason:String(error).slice(0,1000)});}
    persist14();
  };
  const financeBase14={listPrice:'200',cost:'80',offer:'0',coupon:'0',shippingCost:'0',shippingReceived:'0',packaging:'2',tax:'5',commission:'10',fixedFee:'5',extraFee:'0',affiliate:'0',pix:'0',targetMargin:'15',units:'10',monthlyFixed:'100',adBudget:'50',roas:'4'};
  const base14Form=async()=>{
    await openModule('finance');
    const form=page.locator('#lord-profit-form');
    await form.locator('[name=platform]').selectOption('shopee');
    await form.locator('[name=mode]').selectOption('manual');
    for(const [key,value] of Object.entries(financeBase14))await form.locator('[name="'+key+'"]').fill(value);
    return form;
  };
  const calculate14=async(form,label,expected)=>{
    await form.getByRole('button',{name:'Simular Lord Profit',exact:true}).click();
    const row=form.locator('[data-profit-results] tr').filter({has:page.getByText(label,{exact:true})});
    assert.equal(await row.count(),1,'One exact metric: '+label);
    const value=(await row.locator('td').last().innerText()).trim().replace(/\s/g,'');
    assert.equal(value,expected.replace(/\s/g,''),label);
    return value;
  };
  const contribution14='Contribuição por venda direta';
  const variations14=[
    ['finance:004','listPrice','220',contribution14,'R$100,00'],
    ['finance:005','cost','90',contribution14,'R$73,00'],
    ['finance:006','offer','10','Preço após oferta e cupom','R$180,00'],
    ['finance:007','coupon','10','Preço após oferta e cupom','R$180,00'],
    ['finance:008','shippingCost','7',contribution14,'R$76,00'],
    ['finance:009','shippingReceived','10','Receita unitária, com frete recebido','R$210,00'],
    ['finance:010','packaging','5',contribution14,'R$80,00'],
    ['finance:011','tax','10','Imposto estimado','R$20,00'],
    ['finance:012','commission','15','Tarifas da plataforma e extras','R$35,00'],
    ['finance:013','fixedFee','8','Tarifas da plataforma e extras','R$28,00'],
    ['finance:014','extraFee','3','Tarifas da plataforma e extras','R$31,00'],
    ['finance:015','affiliate','5','Comissão do afiliado','R$10,00'],
    ['finance:016','pix','5','Total para o cliente no Pix, com frete','R$190,00'],
    ['finance:017','targetMargin','20','Preço final para margem alvo (direto)','R$133,85'],
    ['finance:018','units','12','Resultado mensal antes de Ads','R$896,00'],
    ['finance:019','monthlyFixed','120','Resultado mensal antes de Ads','R$710,00'],
    ['finance:020','adBudget','60','Receita em Ads simulada','R$240,00'],
    ['finance:021','roas','5','Receita em Ads simulada','R$250,00']
  ];
  for(const [id,field,value,label,expected] of variations14)await case14([id],'LOCAL_NUMERIC_SIMULATION','independent input perturbation '+field,async()=>{
    const form=await base14Form();
    await calculate14(form,contribution14,'R$83,00');
    await form.locator('[name="'+field+'"]').fill(value);
    const observed=await calculate14(form,label,expected);
    return {field,baseline:financeBase14[field],changed:value,metric:label,expected,observed,remoteWrite:false};
  });
  await case14(['finance:001'],'LOCAL_NUMERIC_SIMULATION','manual vs historical rates, independent expected fees',async()=>{
    const form=await base14Form();await calculate14(form,'Tarifas da plataforma e extras','R$25,00');
    await form.locator('[name=mode]').selectOption('v15');
    assert.equal(await form.locator('[name=fixedFee]').isEnabled(),false);
    const observed=await calculate14(form,'Tarifas da plataforma e extras','R$54,00');
    return {manual:'R$25,00',historical:observed,manualFeeDisabled:true,historicalOnly:true};
  });
  await case14(['finance:000'],'LOCAL_NUMERIC_SIMULATION','historical channel switch affects rate band',async()=>{
    const form=await base14Form();await form.locator('[name=mode]').selectOption('v15');
    await calculate14(form,'Tarifas da plataforma e extras','R$54,00');
    await form.locator('[name=platform]').selectOption('tiktok');
    const observed=await calculate14(form,'Tarifas da plataforma e extras','R$18,00');
    return {from:'shopee',to:'tiktok',expected:'R$18,00',observed,historicalOnly:true};
  });
  await case14(['finance:002'],'LOCAL_CSV_EXPORT','SKU included in current scenario CSV',async()=>{
    const form=await base14Form();await form.locator('[name=sku]').fill('SKU-L14-TESTE');
    await calculate14(form,contribution14,'R$83,00');
    const [dl]=await Promise.all([page.waitForEvent('download'),form.getByRole('button',{name:'Exportar CSV',exact:true}).click()]);
    assert.ok(readFileSync(await dl.path(),'utf8').includes('"SKU";"SKU-L14-TESTE"'));
    return {sku:'SKU-L14-TESTE',csvExact:true,remoteWrite:false};
  });
  await case14(['profitability:000','profitability:001','profitability:002'],'EXACT_SCOPED_READ','exact UTC period and synthetic account passed to profitability read',async()=>{
    await openModule('profitability');
    await fill10({'profit-from':'2026-01-02','profit-to':'2026-01-05'});
    const expected={accountId:store11,periodStart:'2026-01-02T00:00:00.000Z',periodEnd:'2026-01-05T23:59:59.999Z'};
    const r=await invoke10('profit-filter','finance.profitability',p=>p.periodStart===expected.periodStart&&p.periodEnd===expected.periodEnd);
    assert.deepEqual(r.payload,expected);ok10(r);
    await page.locator('#view[data-render-view=profitability][data-render-state=ready]').waitFor();
    assert.equal(await page.locator('#profit-from').inputValue(),'2026-01-02');
    assert.equal(await page.locator('#profit-to').inputValue(),'2026-01-05');
    return {exactPayload:r.payload,persistedInView:true,readOnly:true};
  });
  await case14(['ads:000','ads:001','ads:002','ads:003','ads:004'],'EXACT_SCOPED_READ','exact dates, type, identifier and account, explicit empty result',async()=>{
    await openModule('ads');
    await fill10({'ads-from':'2026-01-02','ads-to':'2026-01-05','ads-kind':'AD_CAMPAIGN','ads-external':'L14-NONEXISTENT-CAMPAIGN'});
    const expected={accountId:store11,from:'2026-01-02T00:00:00.000Z',to:'2026-01-05T23:59:59.999Z',kind:'AD_CAMPAIGN',externalId:'L14-NONEXISTENT-CAMPAIGN'};
    const r=await invoke10('ads-filter','ads.dashboard',p=>p.externalId===expected.externalId);
    assert.deepEqual(r.payload,expected);const result=ok10(r);assert.deepEqual(result.items,[]);
    await page.locator('#view[data-render-view=ads][data-render-state=ready]').waitFor();
    assert.equal(await page.locator('#ads-kind').inputValue(),'AD_CAMPAIGN');assert.equal(await page.locator('#ads-external').inputValue(),expected.externalId);
    return {exactPayload:r.payload,rows:0,readOnly:true,explicitEmptyResult:true};
  });
  await case14(['voc:000','voc:001','voc:002','voc:003'],'LOCAL_PERSISTENCE','synthetic customer voice only, exact scoped local record',async()=>{
    await openModule('voc');
    const message='Fixture sintética L14 avaliação de embalagem';
    await fill10({'voc-type':'REVIEW','voc-rating':'4','voc-text':message});
    const r=await invoke10('voc-add','voc.ingest',p=>p.text===message);
    assert.deepEqual(r.payload,{accountId:store11,listingId:null,kind:'REVIEW',rating:4,text:message});const result=ok10(r);
    const records=await reportIpc('voc.items',{accountId:store11,limit:100});
    const found=records.find(x=>x.id===result.id);assert.ok(found);assert.equal(found.text_redacted,message);assert.equal(found.kind,'REVIEW');assert.equal(found.rating,4);
    return {id:result.id,accountId:store11,kind:'REVIEW',rating:4,exactReadback:true,synthetic:true,remoteWrite:false};
  });
  persist14();
  console.log('BATCH14_CONTROL_EVIDENCE '+JSON.stringify({passed:batch14Evidence.filter(r=>r.result==='PASS').length,failed:batch14Evidence.filter(r=>r.result==='FAIL').length,uniqueControls:new Set(batch14Evidence.flatMap(r=>r.controlIds)).size,commercialStoreTested:false}));
  // Batch 15: actual SQLite rows and isolated local IPC, then exercise original table identities.
  // Do not fabricate DOM rows, extend application limits, configure external providers or exercise remote operations.
  const target15=new Set(["inventory:009", "accounts:010", "connectors:001", "connectors:002", "connectors:005", "connectors:008", "profitability:009", "profitability:010", "profitability:011", "profitability:012", "profitability:017", "profitability:018", "profitability:019", "profitability:020", "competition:013", "competition:014", "competition:017", "competition:018", "competition:019", "competition:020", "competition:022", "competition:023", "competition:041", "commercialStrength:007", "commercialStrength:008", "commercialStrength:010", "commercialStrength:011", "commercialStrength:012", "reputationIntelligence:003", "reputationIntelligence:004", "reputationIntelligence:006", "reputationIntelligence:007", "reputationIntelligence:008", "reputationIntelligence:009", "agents:025", "agents:026", "agents:027", "agents:028", "agents:029", "agents:030", "agents:079", "agents:080", "agents:085", "agents:086", "agents:087", "agents:089", "agents:090", "agents:091", "agents:092", "agents:093", "agents:094", "agents:095", "systemHealth:010", "systemHealth:011", "users:006", "users:007", "users:012", "admin:061", "admin:062"]);
  const batch15Evidence=[],fixtureResults15=[];
  const persist15=()=>writeReportEvidence(join(output,'batch15-control-evidence.json'),JSON.stringify({baselineCommit:'b6ec43fffaf3327e26bee52e9218446b679dc7b2',baselineCi:50372524663,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,fixtureResults:fixtureResults15,scenarios:batch15Evidence},null,2));
  const rec15=(ids,kind,scenario,result,evidence,reason)=>{batch15Evidence.push({controlIds:ids,kind,scenario,result,evidence,...(reason?{reason:String(reason).slice(0,1200)}:{})});persist15();};
  const case15=async(ids,kind,scenario,fn)=>{try{rec15(ids,kind,scenario,'PASS',await fn());}catch(error){rec15(ids,kind,scenario,'FAIL',null,error);}};
  const seed15=async(name,fn)=>{try{fixtureResults15.push({name,result:'PASS',evidence:await fn()});}catch(error){fixtureResults15.push({name,result:'BLOCKED',reason:String(error).slice(0,1000)});}persist15();};
  const isolated15=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  const numbers15=Array.from({length:28},(_,i)=>i);
  const listing15=i=>'b11-listing-06-'+String(i).padStart(2,'0');
  const date15=i=>new Date(Date.now()-(i+1)*3600000).toISOString();
  const {randomUUID:uuid15}=await import('node:crypto');
  assert.ok(data.includes('lord-browser-e2e-'));
  isolated15.exec('PRAGMA busy_timeout=5000');
  assert.equal(isolated15.prepare('SELECT external_ref FROM accounts WHERE id=?').get(store11).external_ref,'batch6-seller-06');
  try{
    await seed15('seller identities in isolated account inventory',async()=>{
      // Correct observed schema mismatch: seller identity is sourced from settings via the authorized local IPC.
      const fixtures=[];
      for(const i of [6,8,9]){
        const accountId='mercado_livre:ui:batch16-synthetic-'+i,officialSellerId='915000'+i;
        await reportIpc('account.upsert',{accountId,marketplace:'mercado_livre',displayName:'Fixture sintética B16 '+i,handle:'batch16-synthetic-'+i,confidence:.9,verifiedByUser:true});
        await reportIpc('account.observeSellerId',{accountId,marketplace:'mercado_livre',officialSellerId,origin:'https://vendedores.mercadolivre.com.br'});
        fixtures.push({accountId,officialSellerId});
      }
      const read=await reportIpc('account.list',{});assert.ok(fixtures.every(f=>read.some(r=>r.id===f.accountId&&r.official_seller_id===f.officialSellerId)));
      return {rows:fixtures.length,synthetic:true,localIpcReadback:true};
    });
    await seed15('inventory observed period, distinct stock coverage',async()=>{
      const stmt=isolated15.prepare('UPDATE listing_snapshots SET source_class=?,evidence_json=? WHERE id=? AND account_id=?');
      for(const i of [1,2,4])assert.equal(stmt.run('A_PRIMARY_UI',JSON.stringify({filtersAndPeriod:'start_date=2026-01-02|end_date=2026-01-05',fixture:'B15 synthetic'}),'b11-snapshot-06-'+String(i).padStart(2,'0'),store11).changes,1);
      const result=await reportIpc('inventory.dashboard',{accountId:store11,days:30});
      const values=result.items.filter(r=>[listing15(1),listing15(2),listing15(4)].includes(r.id)).map(r=>r.coverageDays);
      assert.equal(values.length,3);assert.ok(values.every(Number.isFinite));assert.ok(new Set(values).size>1);return {coverageDays:values};
    });
    await seed15('local finance records for exact period',async()=>{
      for(const i of numbers15.slice(0,25)){
        const payload={accountId:store11,listingId:listing15(i),periodStart:'2026-01-02T00:00:00.000Z',periodEnd:'2026-01-05T23:59:59.999Z',netRevenueCents:10000+i*1500,productCostCents:i%2?50000:2000+i*100,packagingCents:50,shippingCents:100,marketplaceFeesCents:100,taxesCents:200,adSpendCents:300,refundsCents:0,returnLogisticsCents:0,cancellationLossCents:0,otherCostsCents:0,sourceClass:'F_USER_INPUT',evidence:{fixture:'B15 synthetic'}};
        const r=await reportIpc('finance.realized.upsert',payload);assert.equal(r.realizedProfitCents,payload.netRevenueCents-payload.productCostCents-750);
      }
      const r=await reportIpc('finance.profitability',{accountId:store11,periodStart:'2026-01-02T00:00:00.000Z',periodEnd:'2026-01-05T23:59:59.999Z'});
      assert.equal(r.listings.filter(x=>x.profitCents!==null).length,25);
      return {recorded:25,missing:r.listings.filter(x=>x.profitCents===null).length,positive:r.listings.some(x=>x.profitCents>0),negative:r.listings.some(x=>x.profitCents<0)};
    });
    await seed15('distinct synthetic agent history and recommendations',async()=>{
      const columns=new Set(isolated15.prepare('PRAGMA table_info(agent_runs)').all().map(r=>r.name));
      const run=isolated15.prepare('INSERT INTO agent_runs(id,agent_key,account_id,started_at,status) VALUES(?,?,?,?,?)');
      const rec=isolated15.prepare('INSERT INTO agent_recommendations(id,agent_run_id,account_id,diagnosis,evidence_json,confidence,status,created_at,action_proposed) VALUES(?,?,?,?,?,?,?,?,?)');
      for(const i of numbers15){
        const id='b15-run-'+i;run.run(id,'seo_demand',store11,date15(i),'OK');
        for(const [field,value] of Object.entries({conflict_count:i%4,model:'fixture-'+i%3,tokens_in:100+i,tokens_out:10+i,error:'Falha sintética '+i%4}))if(columns.has(field))isolated15.prepare('UPDATE agent_runs SET '+field+'=? WHERE id=?').run(value,id);
        rec.run('b15-rec-'+i,id,store11,'Diagnóstico fictício '+i,'[]',.5+i/100,i%2?'ACEITO':'PROPOSTA',date15(i),'Ação fictícia '+i);
      }
      const runs=await reportIpc('agent.runs',{accountId:store11}),recs=await reportIpc('agent.recommendations',{accountId:store11,limit:100});
      assert.equal(runs.filter(r=>r.id.startsWith('b15-run-')).length,28);
      assert.equal(recs.filter(r=>r.id.startsWith('b15-rec-')).length,28);
      return {runs:28,recommendations:28,synthetic:true};
    });
    await seed15('local user list with distinct access timestamps',async()=>{
      for(const i of numbers15){
        const r=await reportIpc('user.upsert',{email:'batch15-'+i+'@example.invalid',displayName:'Usuário sintético B15 '+i,role:'visualizador',password:'synthetic-ci-only-'+uuid15()});
        assert.ok(r.id);
        assert.equal(isolated15.prepare("UPDATE users SET last_login_at=? WHERE id=? AND email=?").run(date15(i),r.id,'batch15-'+i+'@example.invalid').changes,1);
      }
      const r=await reportIpc('user.list',{});assert.equal(r.filter(u=>u.email.endsWith('@example.invalid')&&u.email.startsWith('batch15-')).length,28);
      return {users:28,distinctLoginDates:28,synthetic:true};
    });
    await seed15('Director plans with manual scheduling only',async()=>{
      const baseline=await reportIpc('director.policy.get',{accountId:store11});
      let revision=null;
      try{
        const result=await reportIpc('director.policy.set',{accountId:store11,expectedRevision:baseline.revision,policy:{...baseline.policy,enabled:true,automatic:false,collectEvidence:false,officialApiEvidence:false,objectives:[{goal:'PROFIT',weight:1}]},confirmed:true});
        revision=result.revision??(await reportIpc('director.policy.get',{accountId:store11})).revision;
        const plans=[];
        for(const i of [0,1,2]){const p=await reportIpc('director.plan.create',{accountId:store11,requestId:uuid15(),expectedRevision:revision,listingIds:Array.from({length:i+1},(_,j)=>listing15(j)),days:7,automatic:false,confirmed:true});assert.equal(p.automatic,false);assert.equal(p.steps.length,i+1);plans.push(p.id);}
        await reportIpc('director.plan.cancel',{accountId:store11,planId:plans[0],confirmed:true});
        const read=await reportIpc('director.plan.list',{accountId:store11});assert.ok(plans.every(id=>read.some(p=>p.id===id)));
        return {plans:plans.length,manual:true,states:read.filter(p=>plans.includes(p.id)).map(p=>p.status),applicationLimit:20};
      }finally{if(revision){const current=await reportIpc('director.policy.get',{accountId:store11});await reportIpc('director.policy.set',{accountId:store11,expectedRevision:current.revision,policy:baseline.policy,confirmed:true});}}
    });
    let competitionProduct15;
    await seed15('ranked synthetic public observations captured through local IPC',async()=>{
      const p=await reportIpc('competitor.ownProduct.upsert',{accountId:store11,marketplace:'mercado_livre',title:'Capacete integral modelo B15',brand:'Fixture CI',priceCents:10000,researchOnly:true});competitionProduct15=p.id;
      for(const offset of [0,14]){
        const candidates=Array.from({length:14},(_,j)=>{const i=offset+j,n=91500000+i;return {externalId:'MLB'+n,title:i%2?'Capacete integral modelo B15 '+i:'Acessório fictício '+i,url:'https://produto.mercadolivre.com.br/MLB-'+n+'-fixture',priceCents:10000+i*177,sponsored:i%2===0,observedOrder:j+1,soldLowerBound:10+i,soldEvidence:(10+i)+' vendidos',rating:2+i/10,reviews:i*3+1};});
        const r=await reportIpc('competitor.capturePublicSearch',{accountId:store11,ownProductId:p.id,marketplace:'mercado_livre',sourceUrl:'https://lista.mercadolivre.com.br/fixture-b15',observedAt:new Date().toISOString(),candidates});assert.equal(r.observedCards,14);
      }
      return {ownProductId:p.id,observedCards:28,source:'synthetic local IPC, not marketplace'};
    });
    await seed15('local rejected IPC requests for diagnostic history',async()=>{
      // Actual refused local reads only; no external request or audit table writes.
      let rejected=0;
      for(const i of numbers15){
        const response=await page.request.post(origin+'/api/ipc',{headers:{authorization:'Bearer '+reportToken},data:{id:'b15-health-'+i,method:'finance.profitability',protocolVersion:1,token:reportToken,payload:{accountId:'b15-nonexistent-account',periodStart:'2026-01-02T00:00:00.000Z',periodEnd:'2026-01-05T23:59:59.999Z'}}});
        const body=await response.json();assert.equal(body.ok,false);rejected++;
      }
      return {rejected,localReadsOnly:true};
    });
    await page.reload();await page.locator('#account option[value="'+store11+'"]').waitFor({state:'attached'});await page.locator('#account').selectOption(store11);
    for(const spec of tables6){
      const view=spec.view,signature=spec.sorts.map(r=>r.name),controls=[spec.search,spec.prev,spec.next,...spec.sorts],selected=controls.filter(r=>target15.has(controlId6(view,r)));
      if(!selected.length)continue;
      let table;
      try{
        await openModule(view);
        if(view==='profitability'){
          await fill10({'profit-from':'2026-01-02','profit-to':'2026-01-05'});
          const r=await invoke10('profit-filter','finance.profitability',p=>p.periodStart==='2026-01-02T00:00:00.000Z');ok10(r);await page.locator('#view[data-render-view=profitability][data-render-state=ready]').waitFor();
        }
        if(view==='competition'&&competitionProduct15){
          const btn=page.locator('[data-act=own-select][data-id="'+competitionProduct15+'"]');
          if(await btn.count()===1){await btn.click();await page.locator('#view[data-render-view=competition][data-render-state=ready]').waitFor();}
        }
        const wraps=page.locator('#view [data-table-id]');
        const candidates=await wraps.evaluateAll((nodes,expected)=>nodes.map((n,i)=>({i,headers:Array.from(n.querySelectorAll('[data-table-sort]'),x=>x.getAttribute('aria-label'))})).filter(t=>JSON.stringify(t.headers)===JSON.stringify(expected)).map(t=>t.i),signature);
        if(candidates.length!==1){for(const r of selected)rec15([controlId6(view,r)],'TABLE_CONTROL','exact header identity','BLOCKED',{matchingTables:candidates.length,tableHeaders:signature},'Original table signature not unique or absent');continue;}
        table=wraps.nth(candidates[0]);await table.locator('[data-table-search]').fill('');
      }catch(error){for(const r of selected)rec15([controlId6(view,r)],'TABLE_CONTROL','establish table fixture','BLOCKED',null,error);continue;}
      const prev=table.locator('[data-table-action=prev]'),next=table.locator('[data-table-action=next]');
      for(const r of [spec.next,spec.prev]){
        const id=controlId6(view,r);if(!target15.has(id))continue;
        const rows=await readRows6(table);
        if(rows.length<=25){
          const guard=await next.isDisabled()&&await prev.isDisabled();
          rec15([id],'TABLE_CONTROL','pagination prerequisite','BLOCKED',{rows:rows.length,disabledBoundary:guard,tableHeaders:signature},'No second page in actual service response; disabled boundary is not page traversal');continue;
        }
        await case15([id],'TABLE_CONTROL',r===spec.next?'next page matches actual row slice':'previous restores exact first page',async()=>{
          if(r===spec.next){if(await table.getAttribute('data-page')!=='0')await prev.click();assert.equal(await next.isEnabled(),true);await next.click();assert.equal(await table.getAttribute('data-page'),'1');const after=await readRows6(table);assert.deepEqual(after.filter(row=>!row.hidden).map(row=>row.text),rows.slice(25,50).map(row=>row.text));assert.equal(await prev.isEnabled(),true);return {rows:rows.length,page:1,visibleRows:after.filter(row=>!row.hidden).length,tableHeaders:signature};}
          if(await table.getAttribute('data-page')==='0')await next.click();assert.equal(await prev.isEnabled(),true);await prev.click();assert.equal(await table.getAttribute('data-page'),'0');const after=await readRows6(table);assert.deepEqual(after.filter(row=>!row.hidden).map(row=>row.text),after.slice(0,25).map(row=>row.text));assert.equal(await prev.isDisabled(),true);return {rows:rows.length,page:0,tableHeaders:signature};
        });
      }
      for(const [column,row] of spec.sorts.entries()){
        const id=controlId6(view,row);if(!target15.has(id))continue;
        const original=await readRows6(table);const values=original.map(r=>r.cells[column]||'').filter(v=>v&&!/^(?:—|–|não informado|não observado|não comprovada|indisponível)$/i.test(v));
        if(!values.some(v=>compare6(v,values[0],1)!==0)){rec15([id],'TABLE_CONTROL','distinct values prerequisite','BLOCKED',{rows:original.length,distinctNonMissing:new Set(values).size,tableHeaders:signature},'At least two distinct non-missing comparable values required');continue;}
        await case15([id],'TABLE_CONTROL','order real rows ascending and descending without loss',async()=>{
          const button=table.getByRole('button',{name:row.name,exact:true});assert.equal(await button.count(),1);
          await button.click();if(await table.getAttribute('data-sort-direction')!=='asc')await button.click();
          assert.equal(await table.getAttribute('data-sort-column'),String(column));
          const samples=[];
          for(const dir of [1,-1]){if(dir===-1)await button.click();assert.equal(await table.getAttribute('data-sort-direction'),dir===1?'asc':'desc');const sorted=await readRows6(table);assert.deepEqual(sorted.map(r=>r.text).sort(),original.map(r=>r.text).sort());const ordered=sorted.map(r=>r.cells[column]||'');assert.ok(ordered.slice(1).every((v,i)=>compare6(ordered[i],v,dir)<=0),'Order differs from independent comparator');assert.deepEqual(sorted.filter(r=>!r.hidden).map(r=>r.text),sorted.slice(0,25).map(r=>r.text));samples.push(ordered.slice(0,3));}
          return {rows:original.length,column,ascending:true,descending:true,noRowLoss:true,examples:samples,tableHeaders:signature};
        });
      }
    }
    // Thirteen additional controls: reconcile one entirely synthetic campaign, exact costs and readback.
    const adsIds15=Array.from({length:13},(_,i)=>'ads:'+String(i+6).padStart(3,'0'));
    let adsSeeded15=false;
    await seed15('isolated ads snapshot with explicit closed observation window',async()=>{
      const when=new Date().toISOString(),runId='b15-ads-capture-run';
      // Correct observed FK: declare an explicitly synthetic source before its run, as capture-service does.
      const sourceId='b15-synthetic-ads-source';
      isolated15.prepare("INSERT INTO data_sources(id,label,source_class,kind,enabled,notes) VALUES(?,?,?,'BROWSER_UI',1,?)").run(sourceId,'Fixture sintética B15 Ads','A_PRIMARY_UI','Synthetic isolated CI fixture; no actual marketplace observation');
      isolated15.prepare('INSERT INTO data_source_runs(id,data_source_id,account_id,started_at,finished_at,status,records_read,records_written,method) VALUES(?,?,?,?,?,?,?,?,?)').run(runId,sourceId,store11,when,when,'OK',1,1,'DOM');
      assert.equal(isolated15.prepare('SELECT data_source_id FROM data_source_runs WHERE id=?').get(runId).data_source_id,sourceId);
      isolated15.prepare('INSERT INTO capture_detail_snapshots(id,account_id,marketplace,kind,external_id,parent_external_id,label,metrics_json,evidence_json,context_json,page_url,captured_at,reference_at,source_class,run_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('b15-ads-snap',store11,'mercado_livre','AD_CAMPAIGN','B15-ADS-RECONCILE','','Campanha fictícia B15',JSON.stringify({adSpend:10,adAttributedRevenue:80,adAttributedOrders:2}),JSON.stringify({fixture:'B15'}),JSON.stringify({filtersAndPeriod:'start_date=2026-01-02|end_date=2026-01-05'}),'https://www.mercadolivre.com.br/fixture-b15',when,when,'A_PRIMARY_UI',runId);
      const date=when.slice(0,10),r=await reportIpc('ads.dashboard',{accountId:store11,from:date+'T00:00:00.000Z',to:date+'T23:59:59.999Z',kind:'AD_CAMPAIGN',externalId:'B15-ADS-RECONCILE'});
      assert.equal(r.items.length,1);assert.equal(r.items[0].verified,true);assert.equal(r.items[0].id,'b15-ads-snap');adsSeeded15=true;return {snapshotId:r.items[0].id,verified:true,synthetic:true};
    });
    if(!adsSeeded15)rec15(adsIds15,'LOCAL_ADS_RECONCILIATION','exact scope prerequisite','BLOCKED',null,'Synthetic verified snapshot was not established');
    else await case15(adsIds15,'LOCAL_ADS_RECONCILIATION','all explicit cents, confirmed same scope, exact stored profit',async()=>{
      await openModule('ads');const day=new Date().toISOString().slice(0,10);
      await fill10({'ads-from':day,'ads-to':day,'ads-kind':'AD_CAMPAIGN','ads-external':'B15-ADS-RECONCILE'});
      ok10(await invoke10('ads-filter','ads.dashboard',p=>p.externalId==='B15-ADS-RECONCILE'));
      await page.locator('#view[data-render-view=ads][data-render-state=ready]').waitFor();
      const keys=['productCostCents','packagingCents','shippingCents','marketplaceFeesCents','taxesCents','refundsCents','returnLogisticsCents','cancellationLossCents','otherCostsCents'];
      const costs=Object.fromEntries(keys.map((k,i)=>[k,(i+1)*100]));
      await fill10({'ads-reconcile-snapshot':'b15-ads-snap','ads-net':'100','ads-source':'Fonte fictícia B15',...Object.fromEntries(keys.map((k,i)=>['ads-cost-'+k,String(i+1)]))});
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='ads.reconcile',{timeout:10000}),page.waitForEvent('dialog',{timeout:5000}).then(d=>d.accept()),page.locator('[data-act=ads-reconcile]').click()]);
      const body=await response.json();assert.equal(body.ok,true,JSON.stringify(body.error??null));assert.deepEqual(response.request().postDataJSON().payload,{accountId:store11,snapshotId:'b15-ads-snap',netAttributedRevenueCents:10000,costs,sourceReference:'Fonte fictícia B15',confirmedSameScope:true});assert.equal(body.result.profitCents,4500);
      const row=isolated15.prepare('SELECT * FROM campaign_profit_observations WHERE snapshot_id=? AND account_id=?').get('b15-ads-snap',store11);assert.ok(row);assert.deepEqual(JSON.parse(row.costs_json),costs);assert.equal(row.net_attributed_revenue_cents,10000);
      return {snapshotId:'b15-ads-snap',exactCosts:costs,profitCents:4500,confirmedSameScope:true,localReadback:true,remoteWrite:false};
    });
    // Five new controls: local feedback on five distinct synthetic recommendations, never commercial execution.
    for(const [index,decision] of ['ACEITO','REJEITADO','ADIADO','IMPLEMENTADO','FALHOU'].entries()){
      const id='agents:'+String(96+index).padStart(3,'0'),recId='b15-rec-'+index;
      if(!isolated15.prepare('SELECT id FROM agent_recommendations WHERE id=? AND account_id=?').get(recId,store11)){rec15([id],'LOCAL_FEEDBACK','synthetic recommendation prerequisite','BLOCKED',null,'Fixture recommendation not present');continue;}
      await case15([id],'LOCAL_FEEDBACK','exact synthetic recommendation feedback '+decision,async()=>{
        await openModule('agents');const target=decision==='IMPLEMENTADO'?page.locator('[data-act=agent-feedback-implemented][data-id="'+recId+'"]'):page.locator('[data-act=agent-feedback][data-id="'+recId+'"][data-decision="'+decision+'"]');
        assert.equal(await target.count(),1);const table=target.locator('xpath=ancestor::*[@data-table-id][1]');const search=table.locator('[data-table-search]');await search.fill('Diagnóstico fictício '+index);assert.equal(await target.isVisible(),true);
        const outcome={success:true,measuredAt:new Date().toISOString(),baseline:{orders:10},after:{orders:12},sampleSize:20,source:'F_USER_INPUT',notes:'Fixture sintética B15; sem execução'};
        const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='agent.feedback'&&r.request().postDataJSON()?.payload?.recommendationId===recId,{timeout:10000}),page.waitForEvent('dialog',{timeout:5000}).then(d=>d.accept(decision==='IMPLEMENTADO'?JSON.stringify(outcome):'Feedback fictício B15')),target.click()]);
        const body=await response.json();assert.equal(body.ok,true,JSON.stringify(body.error??null));const payload=response.request().postDataJSON().payload;assert.equal(payload.decision,decision);
        const rec=isolated15.prepare('SELECT status FROM agent_recommendations WHERE id=?').get(recId),feedback=isolated15.prepare('SELECT decision,outcome_json FROM human_feedback WHERE recommendation_id=? ORDER BY created_at DESC LIMIT 1').get(recId);
        assert.equal(rec.status,decision);assert.equal(feedback.decision,decision);if(decision==='IMPLEMENTADO')assert.deepEqual(JSON.parse(feedback.outcome_json),outcome);
        return {recommendationId:recId,decision,localReadback:true,synthetic:true,remoteWrite:false};
      });
    }
    // Six new controls: create a draft only, exact scoped local persistence and no execution.
    await case15(['ads:019','ads:020','ads:021','ads:022','ads:023','ads:024'],'LOCAL_DRAFT','campaign proposal persisted with exact values, never applied',async()=>{
      await openModule('ads');
      const expected={accountId:store11,marketplace:'mercado_livre',campaignRef:'B15-CAMPAIGN-DRAFT',baseline:{dailyBudgetCents:1000},changes:{dailyBudgetCents:1200},reason:'Fixture sintética B15, sem execução'};
      await fill10({'campaign-market':expected.marketplace,'campaign-ref':expected.campaignRef,'campaign-baseline':JSON.stringify(expected.baseline),'campaign-changes':JSON.stringify(expected.changes),'campaign-reason':expected.reason});
      const r=await invoke10('campaign-prepare','campaign.change.prepare',p=>p.campaignRef===expected.campaignRef);assert.deepEqual(r.payload,expected);const d=ok10(r);
      const list=await reportIpc('campaign.change.list',{accountId:store11,limit:100});const row=list.find(x=>x.campaign_ref===expected.campaignRef);assert.ok(row);assert.equal(row.status,'DRAFT');assert.deepEqual(row.changes,expected.changes);
      return {proposalId:row.id,status:row.status,exactPayload:r.payload,remoteWrite:false};
    });
  }finally{isolated15.close();}
  const covered15=new Set(batch15Evidence.flatMap(r=>r.controlIds));assert.ok([...target15].every(id=>covered15.has(id)),'All 59 target identities must be recorded');
  persist15();console.log('BATCH15_CONTROL_EVIDENCE '+JSON.stringify({passed:batch15Evidence.filter(r=>r.result==='PASS').length,failed:batch15Evidence.filter(r=>r.result==='FAIL').length,blocked:batch15Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:covered15.size,commercialStoreTested:false}));
  assert.deepEqual(batch15Evidence.filter(r=>r.result==='FAIL'),[],'Batch 15 actual assertion failures');

  // Batch 16: safe local policies and diagnostics on a verified synthetic account.
  // No commercial writes, Qwen modifications, remote calls, or real credentials.
  const batch16Evidence=[];
  const ids16=(view,first,last)=>Array.from({length:last-first+1},(_,i)=>view+':'+String(first+i).padStart(3,'0'));
  const expected16=[...ids16('systemHealth',0,6),...ids16('systemHealth',16,20),...ids16('controlCenter',4,27),...ids16('controlCenter',34,53)];
  const persist16=()=>writeReportEvidence(join(output,'batch16-control-evidence.json'),JSON.stringify({baselineCommit:'e7f9c88c81f0116a41a189016aa6cd4fa3129420',inventoryControls:1284,synthetic:true,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch16Evidence},null,2));
  const case16=async(ids,scenario,fn)=>{try{batch16Evidence.push({controlIds:ids,scenario,result:'PASS',evidence:await fn()});}catch(error){batch16Evidence.push({controlIds:ids,scenario,result:'FAIL',reason:String(error).slice(0,1200)});}persist16();};
  const confirmed16=async(action,method)=>{const [r]=await Promise.all([invoke10(action,method),page.waitForEvent('dialog',{timeout:5000}).then(d=>{assert.equal(d.type(),'confirm');return d.accept();})]);return r;};
  const read16=(view)=>page.locator('#view[data-render-view="'+view+'"][data-render-state=ready]').waitFor();
  const open16=async view=>{await openModule(view);await read16(view);};
  const acct16=store11;
  const fixture16=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  try{assert.ok(data.includes('lord-browser-e2e-'));assert.equal(fixture16.prepare('SELECT external_ref FROM accounts WHERE id=?').get(acct16).external_ref,'batch6-seller-06');}finally{fixture16.close();}
  await page.locator('#account').selectOption(acct16);
  await case16(ids16('systemHealth',0,6),'monitor fields persisted and manual local diagnostic recorded, restored in finally',async()=>{
    await open16('systemHealth');
    const before=await reportIpc('control.monitor.get',{});
    const policy={enabled:!before.policy.enabled,intervalMinutes:before.policy.intervalMinutes===73?74:73,retainRuns:before.policy.retainRuns===130?131:130,verifyDatabase:!before.policy.verifyDatabase,verifyAudit:!before.policy.verifyAudit};
    let saved=false;
    try{
      await page.locator('#monitor-enabled').setChecked(policy.enabled);
      await fill10({'monitor-interval':policy.intervalMinutes,'monitor-retain':policy.retainRuns});
      await page.locator('#monitor-database').setChecked(policy.verifyDatabase);
      await page.locator('#monitor-audit').setChecked(policy.verifyAudit);
      const r=await confirmed16('monitor-save','control.monitor.set');assert.deepEqual(r.payload,{expectedRevision:before.revision,policy,confirmed:true});
      const res=ok10(r);saved=true;assert.notEqual(res.revision,before.revision);
      const observed=await reportIpc('control.monitor.get',{});assert.deepEqual(observed.policy,policy);assert.equal(observed.revision,res.revision);
      await open16('systemHealth');const manual=ok10(await confirmed16('monitor-run','control.monitor.run'));assert.equal(manual.ran,true);
      const history=await reportIpc('control.monitor.history',{limit:30}),row=history.find(x=>x.id===manual.id);assert.ok(row);assert.equal(row.source,'MANUAL');assert.equal(row.status,manual.status);
      return {exactPersistedPolicy:observed.policy,revision:res.revision,manualMonitorId:manual.id,status:row.status,restored:true,commercialWrite:false};
    }finally{if(saved){const now=await reportIpc('control.monitor.get',{});await reportIpc('control.monitor.set',{expectedRevision:now.revision,policy:before.policy,confirmed:true});assert.deepEqual((await reportIpc('control.monitor.get',{})).policy,before.policy);}}
  });
  await case16(ids16('systemHealth',16,20),'four exact system-health thresholds persisted and restored',async()=>{
    await open16('systemHealth');
    const before=await reportIpc('control.health.get',{integrity:false});
    const thresholds={staleMinutes:before.thresholds.staleMinutes===38?39:38,failureWindowHours:before.thresholds.failureWindowHours===19?20:19,failureLimit:before.thresholds.failureLimit===27?28:27,rssLimitMb:before.thresholds.rssLimitMb===1408?1536:1408};
    let saved=false;try{
      await fill10(Object.fromEntries(Object.entries(thresholds).map(([k,v])=>['health-'+k,v])));
      const r=await confirmed16('health-save','control.health.set');assert.deepEqual(r.payload,{expectedRevision:before.revision,thresholds,confirmed:true});
      const res=ok10(r);saved=true;const read=await reportIpc('control.health.get',{integrity:false});assert.deepEqual(read.thresholds,thresholds);assert.equal(read.revision,res.revision);
      assert.equal(read.externalConnectivityVerified,false);assert.equal(read.automaticRepairPerformed,false);
      return {exactThresholds:read.thresholds,revision:read.revision,restored:true};
    }finally{if(saved){const now=await reportIpc('control.health.get',{integrity:false});await reportIpc('control.health.set',{expectedRevision:now.revision,thresholds:before.thresholds,confirmed:true});assert.deepEqual((await reportIpc('control.health.get',{integrity:false})).thresholds,before.thresholds);}}
  });
  await case16(ids16('controlCenter',4,20),'new restricted synthetic campaign rule saved, scoped preview verified, neutralized',async()=>{
    await open16('controlCenter');
    const scope={kind:'CAMPAIGN',ref:'B16-LOCAL-RESTRICTED-CAMPAIGN',accountId:acct16};
    const rule={denied:['CAMPAIGN','VARIATION','DUPLICATE','PUBLISH','AGENT'],maxDailyBudgetIncreaseCents:123,maxWeeklyBudgetIncreaseCents:456,maxMonthlyBudgetIncreaseCents:789,maxActions24h:3};
    const neutral={denied:[],maxDailyBudgetIncreaseCents:null,maxWeeklyBudgetIncreaseCents:null,maxMonthlyBudgetIncreaseCents:null,maxActions24h:null};
    const previously=await reportIpc('control.scope.list',{accountId:acct16});assert.ok(!previously.some(x=>x.scope.ref===scope.ref));
    const fillRule=async()=>{await fill10({'scope-kind':scope.kind,'scope-ref':scope.ref,'scope-maxDailyBudgetIncreaseCents':1.23,'scope-maxWeeklyBudgetIncreaseCents':4.56,'scope-maxMonthlyBudgetIncreaseCents':7.89,'scope-maxActions24h':3});for(const action of rule.denied)await page.locator('[data-scope-deny="'+action+'"]').check();};
    await fillRule();await page.locator('[data-act=scope-new]').click();
    assert.equal(await page.locator('#scope-kind').inputValue(),'INSTALLATION');assert.equal(await page.locator('#scope-ref').inputValue(),'global');
    for(const action of rule.denied)assert.equal(await page.locator('[data-scope-deny="'+action+'"]').isChecked(),false);
    for(const k of ['maxDailyBudgetIncreaseCents','maxWeeklyBudgetIncreaseCents','maxMonthlyBudgetIncreaseCents','maxActions24h'])assert.equal(await page.locator('#scope-'+k).inputValue(),'');
    let revision;try{
      await fillRule();const r=await confirmed16('scope-save','control.scope.set');assert.deepEqual(r.payload,{scope,rule,expectedRevision:null,confirmed:true});
      const res=ok10(r);revision=res.revision;
      const saved=(await reportIpc('control.scope.list',{accountId:acct16})).find(x=>x.scope.ref===scope.ref);
      assert.deepEqual(saved,{scope,rule,revision});
      await open16('controlCenter');const context={accountId:acct16,listingId:'b11-listing-06-01',campaignRef:scope.ref,agentKey:'seo_demand'};
      await fill10({'scope-preview-listing':context.listingId,'scope-preview-campaign':context.campaignRef,'scope-preview-agent':context.agentKey});
      const r2=await invoke10('scope-preview','control.scope.effective');assert.deepEqual(r2.payload,context);const effective=ok10(r2);
      for(const k of Object.keys(context))assert.equal(effective.context[k],context[k]);
      assert.ok(effective.matched.some(x=>x.revision===revision));assert.ok(rule.denied.every(a=>effective.rule.denied.includes(a)));
      for(const k of Object.keys(neutral).filter(k=>k!=='denied'))assert.ok(Number.isFinite(effective.rule[k])&&effective.rule[k]<=rule[k]);
      await page.waitForFunction(()=>document.querySelector('#scope-preview-result')?.textContent.includes('B16-LOCAL-RESTRICTED-CAMPAIGN'));
      const other=await reportIpc('control.scope.effective',{accountId:other10,campaignRef:scope.ref,agentKey:context.agentKey});assert.ok(!other.matched.some(x=>x.revision===revision));
      return {scope,exactRule:saved.rule,revision,preview:effective,otherAccountExcluded:true,newFormReset:true,neutralized:true,commercialWrite:false};
    }finally{if(revision){const restored=await reportIpc('control.scope.set',{scope,rule:neutral,expectedRevision:revision,confirmed:true});assert.deepEqual(restored.rule,neutral);}}
  });
  await case16(ids16('controlCenter',21,27),'restrict external AI limits without issuing inference; exact local policy and effective ceilings',async()=>{
    await open16('controlCenter');
    const before=await reportIpc('control.ai.get',{accountId:acct16}),global=await reportIpc('control.ai.get',{accountId:null});
    assert.equal(before.limits.enabled,true,'fixture must begin with default enabled local policy; no inference called');
    const limits={enabled:false,model:before.limits.model==='gemini-2.5-flash-lite'?'gemini-2.5-flash':'gemini-2.5-flash-lite',maxInputTokens:before.limits.maxInputTokens===1200?1100:1200,maxOutputTokens:before.limits.maxOutputTokens===200?201:200,dailyTokenLimit:before.limits.dailyTokenLimit===3000?3001:3000,dailyCostLimitUsd:before.limits.dailyCostLimitUsd===0.12?0.11:0.12};
    let saved=false;try{
      await page.locator('#ai-limits-enabled').uncheck();await fill10(Object.fromEntries(Object.entries(limits).filter(([k])=>k!=='enabled').map(([k,v])=>['ai-limits-'+k,v])));
      const r=await confirmed16('ai-limits-save','control.ai.set');assert.deepEqual(r.payload,{accountId:acct16,expectedRevision:before.revision,limits,confirmed:true});
      const res=ok10(r);saved=true;const read=await reportIpc('control.ai.get',{accountId:acct16});assert.equal(read.revision,res.revision);assert.deepEqual(read.limits,limits);assert.equal(read.effective.enabled,false);
      for(const k of ['maxInputTokens','maxOutputTokens','dailyTokenLimit','dailyCostLimitUsd'])assert.equal(read.effective[k],Math.min(global.limits[k],limits[k]));
      return {accountId:acct16,exactLimits:read.limits,effective:read.effective,revision:read.revision,restored:true,inferenceInvoked:false};
    }finally{if(saved){const now=await reportIpc('control.ai.get',{accountId:acct16});await reportIpc('control.ai.set',{accountId:acct16,expectedRevision:now.revision,limits:before.limits,confirmed:true});assert.deepEqual((await reportIpc('control.ai.get',{accountId:acct16})).limits,before.limits);}}
  });
  await case16(ids16('controlCenter',34,53),'Growth preset, all fields, exact local revision and history, restore baseline',async()=>{
    await open16('controlCenter');const before=await reportIpc('control.policy.get',{accountId:acct16});assert.equal(before.remoteWritesEnabled,false);
    const p=before.presets.conservative,fields=['days','minVisits','minOrders','minTrafficDropPct','rankingPct','maxProjectedGmvCents','minHistoricalMarginPct','maxListings'];
    await page.locator('#control-preset').selectOption('conservative');ok10(await invoke10('control-preset','control.policy.get'));
    await page.waitForFunction(expected=>document.querySelector('#control-recovery').value===expected,p.recoveryPct.join(','));
    for(const k of fields)assert.equal(Number(await page.locator('#control-'+k).inputValue()),p[k]);
    const levels=Object.fromEntries(Object.entries(before.policy.modules).map(([k,v])=>[k,(v.level+1)%4]));
    const distinct=(k,value,other)=>before.policy[k]===value?other:value;
    const policy={paused:!before.policy.paused,modules:Object.fromEntries(Object.entries(levels).map(([k,v])=>[k,{enabled:v>0,level:v}])),days:distinct('days',13,14),minVisits:distinct('minVisits',321,322),minOrders:distinct('minOrders',37,38),minTrafficDropPct:distinct('minTrafficDropPct',19,18),rankingPct:distinct('rankingPct',31,32),maxProjectedGmvCents:distinct('maxProjectedGmvCents',213456,213457),minHistoricalMarginPct:distinct('minHistoricalMarginPct',14,15),maxListings:distinct('maxListings',47,48)};
    policy.recoveryPct=[13,policy.rankingPct,81];
    let saved=false;try{
      await page.locator('#control-paused').setChecked(policy.paused);
      for(const [k,v] of Object.entries(levels))await page.locator('#control-mod-'+k).selectOption(String(v));
      await fill10({...Object.fromEntries(fields.map(k=>['control-'+k,policy[k]])),'control-recovery':policy.recoveryPct.join(',')});
      const r=await confirmed16('control-save','control.policy.set');assert.deepEqual(r.payload,{accountId:acct16,expectedRevision:before.revision,policy,confirmed:true});
      const res=ok10(r);saved=true;const read=await reportIpc('control.policy.get',{accountId:acct16});assert.deepEqual(read.policy,policy);assert.equal(read.revision,res.revision);assert.equal(read.remoteWritesEnabled,false);
      await open16('controlCenter');const rows=ok10(await invoke10('control-history','control.policy.history'));const row=rows.find(x=>JSON.parse(x.after_json).revision===res.revision);assert.ok(row);assert.deepEqual(JSON.parse(row.after_json).policy,policy);
      await page.locator('#control-history [data-act=control-restore][data-id="'+row.id+'"]').waitFor();
      return {accountId:acct16,preset:'conservative',exactPolicy:read.policy,revision:read.revision,historyId:row.id,restored:true,remoteWritesEnabled:false};
    }finally{if(saved){const now=await reportIpc('control.policy.get',{accountId:acct16});await reportIpc('control.policy.set',{accountId:acct16,expectedRevision:now.revision,policy:before.policy,confirmed:true});assert.deepEqual((await reportIpc('control.policy.get',{accountId:acct16})).policy,before.policy);}}
  });
  const covered16=new Set(batch16Evidence.flatMap(r=>r.controlIds));
  assert.equal(covered16.size,expected16.length);assert.ok(expected16.every(id=>covered16.has(id)));
  persist16();console.log('BATCH16_CONTROL_EVIDENCE '+JSON.stringify({passed:batch16Evidence.filter(r=>r.result==='PASS').length,failed:batch16Evidence.filter(r=>r.result==='FAIL').length,uniqueControls:covered16.size,commercialStoreTested:false}));
  assert.deepEqual(batch16Evidence.filter(r=>r.result==='FAIL'),[],'Batch 16 actual assertion failures');

  // Batch 17: isolated fresh account. No commercial network, publication, or remote execution.
  const batch17Evidence=[];
  const ids17=(view,a,b)=>Array.from({length:b-a+1},(_,i)=>view+':'+String(a+i).padStart(3,'0'));
  const targets17=[...ids17('agents',1,16),'agents:021','agents:031',...ids17('agents',32,35),...ids17('agents',38,39),...ids17('agents',41,46),'agents:047','agents:049','agents:050','agents:052',...ids17('productOperations',0,7),'productOperations:009','productOperations:011',...ids17('productOperations',13,19),'accounts:014','users:014','users:015','controlCenter:054','controlCenter:058','controlCenter:059','controlCenter:060'];
  const persist17=()=>writeReportEvidence(join(output,'batch17-control-evidence.json'),JSON.stringify({baselineCommit:'b9d032e4c5e5caa88a8628e82fdc064421321e1e',inventoryControls:1284,synthetic:true,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch17Evidence},null,2));
  const case17=async(ids,scenario,fn)=>{try{batch17Evidence.push({controlIds:ids,scenario,result:'PASS',evidence:await fn()});}catch(error){batch17Evidence.push({controlIds:ids,scenario,result:'FAIL',reason:String(error).slice(0,1200)});}persist17();};
  const click17=async(locator,method,confirm=false,match=()=>true)=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method===method&&match(r.request().postDataJSON()?.payload),{timeout:10000});
    const actions=[pending];
    if(confirm)actions.push(page.waitForEvent('dialog',{timeout:5000}).then(d=>{assert.equal(d.type(),'confirm');return d.accept();}));
    actions.push(locator.click({timeout:5000}));
    const [response]=await Promise.all(actions);const body=await response.json();assert.equal(body.ok,true,JSON.stringify(body.error??null));assert.notEqual(body.result?.ok,false);
    return {result:body.result,payload:response.request().postDataJSON().payload};
  };
  const btn17=action=>page.locator('[data-act="'+action+'"]');
  const account17='batch17-isolated-local',listing17='batch17-synthetic-listing';
  assert.ok(data.includes('lord-browser-e2e-'));
  const initial17=await reportIpc('account.list',{});assert.ok(!initial17.some(a=>a.id===account17));
  await reportIpc('account.upsert',{accountId:account17,marketplace:'mercado_livre',displayName:'Fixture B17 local',handle:'batch17-local-synthetic',confidence:1,verifiedByUser:true});
  const seedDb17=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  try{
    const now=new Date().toISOString();seedDb17.exec('PRAGMA busy_timeout=5000');
    seedDb17.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listing17,account17,'mercado_livre','MLB17000001','Produto fictício B17','ACTIVE',now,now);
    seedDb17.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,quality_score) VALUES(?,?,?,?,?,?,?,?)').run('b17-snapshot',listing17,account17,now,now,JSON.stringify({price:120,visits:150,orders:6,stockAvailable:11}),'A_PRIMARY_UI',.9);
  }finally{seedDb17.close();}
  await page.reload();await page.locator('#account option[value="'+account17+'"]').waitFor({state:'attached'});await page.locator('#account').selectOption(account17);
  const accountScope17=()=>({accountId:account17});
  // Test the exact goal-weight pairs on an account with no automatic jobs. No official API permitted.
  let director17;
  await case17(ids17('agents',1,16),'seven distinct objective weights and local automation/collection toggles persisted without jobs',async()=>{
    await openModule('agents');
    const before=await reportIpc('director.policy.get',accountScope17());assert.equal(before.policy.enabled,false);assert.equal((await reportIpc('director.plan.list',accountScope17())).length,0);
    const objectives=['PROFIT','MARGIN','CONVERSION','STOCK','ACQUISITION','SEO','GROWTH'].map((goal,i)=>({goal,weight:11+i*7}));
    for(const {goal,weight} of objectives){
      await page.locator('[data-director-goal="'+goal+'"]').check();
      await page.locator('[data-director-weight="'+goal+'"]').fill(String(weight));
    }
    await page.locator('#director-enabled').check();await page.locator('#director-automatic').check();await page.locator('#director-collect').check();await page.locator('#director-official-api').uncheck();
    const expected={enabled:true,automatic:true,collectEvidence:true,officialApiEvidence:false,objectives,maxSpecialists:before.policy.maxSpecialists};
    const r=await click17(btn17('director-save'),'director.policy.set',false,p=>p.accountId===account17);
    assert.deepEqual(r.payload,{accountId:account17,expectedRevision:before.revision,policy:expected,confirmed:true});const read=await reportIpc('director.policy.get',accountScope17());assert.deepEqual(read.policy,expected);
    assert.equal((await reportIpc('director.plan.list',accountScope17())).length,0);
    // Disable scheduling/collection again BEFORE creating any plan.
    let safe=await reportIpc('director.policy.set',{accountId:account17,expectedRevision:read.revision,policy:{...expected,automatic:false,collectEvidence:false},confirmed:true});
    director17={before,safe};return {exactPolicy:read.policy,revision:read.revision,automaticAndCollectionDisabledBeforeCreatingPlan:true,officialApiEvidence:false,plansCreated:0};
  });
  if(director17){
    try{
      await case17(['agents:021','agents:031'],'manual local plan with different period and exact detail receipt',async()=>{
        await openModule('agents');await fill10({'director-listings':listing17,'director-days':19});
        await page.locator('#director-plan-automatic').uncheck();
        const r=await click17(btn17('director-create'),'director.plan.create',false,p=>p.accountId===account17);
        assert.equal(r.payload.days,19);assert.equal(r.payload.automatic,false);assert.deepEqual(r.payload.listingIds,[listing17]);assert.equal(r.result.days,19);assert.equal(r.result.automatic,false);
        const planId=r.result.id;await openModule('agents');const detail=await click17(page.locator('[data-act=director-detail][data-id="'+planId+'"]'),'director.plan.get');
        assert.equal(detail.result.id,planId);assert.equal(detail.result.days,19);assert.equal(detail.result.steps[0].listingId??detail.result.steps[0].listing_id,listing17);
        await page.locator('#director-detail').getByText('Recibos e decisões completas',{exact:true}).waitFor();
        return {planId,days:19,listingId:listing17,detailReadback:true,automatic:false,remoteWrite:false};
      });
    }finally{
      const now=await reportIpc('director.policy.get',accountScope17());
      await reportIpc('director.policy.set',{accountId:account17,expectedRevision:now.revision,policy:director17.before.policy,confirmed:true});
      assert.deepEqual((await reportIpc('director.policy.get',accountScope17())).policy,director17.before.policy);
    }
  }else{batch17Evidence.push({controlIds:['agents:021','agents:031'],scenario:'manual plan prerequisite',result:'BLOCKED',reason:'Verified local policy was not established'});persist17();}
  await case17(ids17('agents',32,35),'exact Jarvis preferences scoped and restored',async()=>{
    await openModule('agents');const before=(await reportIpc('autonomous.status',accountScope17())).profile;
    const preferences={name:'Jarvis Fixture B17',tone:'DETAILED',focus:'STOCK'};
    let saved=false;try{
      await fill10({'autonomous-name':preferences.name,'autonomous-tone':preferences.tone,'autonomous-focus':preferences.focus});
      const r=await click17(btn17('autonomous-profile'),'autonomous.update',false,p=>p.action==='PROFILE');saved=true;assert.deepEqual(r.payload,{action:'PROFILE',accountId:account17,expectedRevision:before.revision,preferences,confirmed:true});
      const read=(await reportIpc('autonomous.status',accountScope17())).profile;assert.deepEqual(read.preferences,preferences);assert.notEqual(read.revision,before.revision);
      return {accountId:account17,exactPreferences:read.preferences,revision:read.revision,restored:true};
    }finally{if(saved){const now=(await reportIpc('autonomous.status',accountScope17())).profile;await reportIpc('autonomous.update',{action:'PROFILE',accountId:account17,expectedRevision:now.revision,preferences:before.preferences,confirmed:true});assert.deepEqual((await reportIpc('autonomous.status',accountScope17())).profile.preferences,before.preferences);}}
  });
  await case17(ids17('agents',38,39),'typed local Jarvis command reads fresh scoped state without microphone',async()=>{
    await openModule('agents');await fill10({'autonomous-command-text':'missões'});
    const r=await click17(btn17('autonomous-command'),'autonomous.status',false,p=>p.accountId===account17);assert.deepEqual(r.payload,{accountId:account17});
    await page.waitForFunction(()=>{const t=document.querySelector('#autonomous-brief-status')?.textContent??'';return t.trim().length>0&&!t.includes('Consultando estado atual');});
    const reply=await page.locator('#autonomous-brief-status').innerText();assert.ok(/miss/i.test(reply));return {accountId:account17,typed:'missões',reply,physicalMicrophoneTested:false,remoteWrite:false};
  });
  await case17(ids17('agents',41,43),'explicit synthetic note persisted, scoped, then removed',async()=>{
    await openModule('agents');const category='CONSTRAINT',body='Fixture B17: revisar dados locais sem executar ações.';
    await fill10({'autonomous-note-category':category,'autonomous-note-body':body});
    const r=await click17(btn17('autonomous-remember'),'autonomous.update',true,p=>p.action==='REMEMBER');assert.equal(r.payload.category,category);assert.equal(r.payload.body,body);assert.equal(r.payload.accountId,account17);
    const read=(await reportIpc('autonomous.status',accountScope17())).context.find(n=>n.id===r.payload.noteId);assert.ok(read);assert.equal(read.category,category);assert.equal(read.body,body);
    try{const other=await reportIpc('autonomous.status',{accountId:store11});assert.ok(!other.context.some(n=>n.id===read.id));return {noteId:read.id,category,exactReadback:true,otherAccountExcluded:true,removed:true};}
    finally{await reportIpc('autonomous.update',{action:'FORGET',accountId:account17,noteId:read.id,expectedRevision:read.revision,confirmed:true});assert.ok(!(await reportIpc('autonomous.status',accountScope17())).context.some(n=>n.id===read.id));}
  });
  for(const [i,title] of ['Revisão diária da loja','Revisão de estoque','Revisão comercial semanal'].entries()){
    await case17(['agents:'+String(44+i).padStart(3,'0')],'predefined inert skill fills exact title/window/cadence',async()=>{
      await openModule('agents');const baseline=await reportIpc('autonomous.status',accountScope17());const skill=baseline.skills.find(k=>k.title===title);assert.ok(skill);
      const button=page.getByRole('button',{name:title,exact:true});assert.equal(await button.count(),1);await button.click();
      assert.equal(await page.locator('#autonomous-title').inputValue(),skill.title);assert.equal(Number(await page.locator('#autonomous-days').inputValue()),skill.days);assert.equal(Number(await page.locator('#autonomous-cadence').inputValue()),skill.cadenceMinutes);
      return {title:skill.title,days:skill.days,cadenceMinutes:skill.cadenceMinutes,inert:true};
    });
  }
  await case17(['agents:047','agents:049','agents:050','agents:052'],'save inert personal template, verify exact values and no mission created',async()=>{
    await openModule('agents');const before=await reportIpc('autonomous.status',accountScope17());
    const title='Fixture B17 revisão local',days=17,cadenceMinutes=720;
    await fill10({'autonomous-title':title,'autonomous-days':days,'autonomous-cadence':cadenceMinutes});
    const r=await click17(btn17('autonomous-save-skill'),'autonomous.update',true,p=>p.action==='SAVE_SKILL');
    const read=(await reportIpc('autonomous.status',accountScope17()));const skill=read.customSkills.find(k=>k.id===r.payload.skillId);assert.ok(skill);
    try{assert.equal(skill.title,title);assert.equal(skill.days,days);assert.equal(skill.cadenceMinutes,cadenceMinutes);assert.deepEqual(read.missions,before.missions);return {skillId:skill.id,title,days,cadenceMinutes,missionCreated:false,removed:true};}
    finally{await reportIpc('autonomous.update',{action:'DELETE_SKILL',accountId:account17,skillId:skill.id,expectedRevision:skill.revision,confirmed:true});assert.ok(!(await reportIpc('autonomous.status',accountScope17())).customSkills.some(k=>k.id===skill.id));}
  });
  await case17(ids17('productOperations',0,5),'explicit assisted limits persisted locally and exact prior revision restored',async()=>{
    await openModule('productOperations');const before=(await reportIpc('operation.limits.get',accountScope17())).limits;
    const limits={maxCampaignDailyBudgetCents:22345,minVariationPriceCents:550,maxVariationPriceCents:34567,maxVariationStock:17,maxVariationPriceChangePct:8.5};
    let revisionId;try{
      await fill10(Object.fromEntries(Object.entries(limits).map(([k,v])=>['assisted-'+k,v])));
      const r=await click17(btn17('assisted-limits-save'),'operation.limits.set',true,p=>p.accountId===account17);assert.deepEqual(r.payload,{accountId:account17,limits,confirmed:true});
      const history=await reportIpc('operation.limits.history',accountScope17());const revision=history[0];revisionId=revision.id;assert.deepEqual(JSON.parse(revision.after_json),limits);
      assert.deepEqual((await reportIpc('operation.limits.get',accountScope17())).limits,limits);return {exactLimits:limits,revisionId,restored:true,remoteWrite:false};
    }finally{if(revisionId){await reportIpc('operation.limits.restore',{accountId:account17,revisionId,confirmed:true});assert.deepEqual((await reportIpc('operation.limits.get',accountScope17())).limits,before);}}
  });
  await case17(['productOperations:006','productOperations:007','productOperations:009','productOperations:011'],'duplicate proposal is only a local draft with exact scoped baseline',async()=>{
    await openModule('productOperations');const reason='Fixture B17 exclusivamente rascunho local.';
    await fill10({'product-listing':listing17,'product-kind':'DUPLICATE','product-reason':reason});
    const r=await click17(btn17('product-prepare'),'listing.change.prepare',false,p=>p.accountId===account17);
    assert.deepEqual(r.payload,{accountId:account17,listingId:listing17,kind:'DUPLICATE',reason});assert.equal(r.result.status,'DRAFT');assert.equal(r.result.published,false);
    const row=(await reportIpc('listing.change.list',accountScope17())).find(x=>x.id===r.result.id);assert.ok(row);assert.equal(row.account_id,account17);assert.equal(row.listing_id,listing17);assert.equal(row.baseline_snapshot_id,'b17-snapshot');assert.equal(row.reason,reason);assert.equal(row.status,'DRAFT');
    return {proposalId:row.id,listingId:listing17,baselineSnapshotId:row.baseline_snapshot_id,kind:row.kind,reason,status:row.status,published:false};
  });
  await case17(ids17('productOperations',13,19),'create and edit local variation draft, exact options/value readback, no marketplace call',async()=>{
    await openModule('productOperations');const expected={accountId:account17,listingId:listing17,variationName:'Cor fictícia B17',options:[{name:'Azul'}],proposedPriceCents:12345,proposedStock:9};
    await fill10({'variation-id':'','variation-listing':listing17,'variation-name':expected.variationName,'variation-options':JSON.stringify(expected.options),'variation-price':expected.proposedPriceCents,'variation-stock':expected.proposedStock});
    const r=await click17(btn17('variation-save'),'offer.variation.prepare',false,p=>p.accountId===account17);assert.deepEqual(r.payload,expected);assert.equal(r.result.status,'DRAFT');assert.equal(r.result.published,false);
    const id=r.result.id;await openModule('productOperations');
    const edit={accountId:account17,id,variationName:'Cor fictícia editada B17',options:[{name:'Verde'}],proposedPriceCents:13456,proposedStock:12};
    await fill10({'variation-id':id,'variation-name':edit.variationName,'variation-options':JSON.stringify(edit.options),'variation-price':edit.proposedPriceCents,'variation-stock':edit.proposedStock});
    const r2=await click17(btn17('variation-save'),'offer.variation.update');assert.deepEqual(r2.payload,edit);assert.equal(r2.result.status,'DRAFT');assert.equal(r2.result.published,false);
    const row=(await reportIpc('offer.variation.list',accountScope17())).find(x=>x.id===id);assert.ok(row);assert.equal(row.listing_id,listing17);assert.equal(row.status,'DRAFT');assert.equal(row.variation_name,edit.variationName);assert.deepEqual(row.options,edit.options);assert.equal(row.proposed_price_cents,edit.proposedPriceCents);assert.equal(row.proposed_stock,edit.proposedStock);
    return {id,accountId:account17,listingId:listing17,exactEdit:edit,status:row.status,published:false};
  });
  await case17(['controlCenter:054','controlCenter:058','controlCenter:059','controlCenter:060'],'audit actor and UTC window filters, global versus exact account, observed rows only',async()=>{
    await openModule('controlCenter');
    const admin=(await reportIpc('user.list',{})).find(u=>u.role==='super_admin');assert.ok(admin);
    const from=new Date(Date.now()-3600000).toISOString(),to=new Date(Date.now()+60000).toISOString();
    await fill10({'control-audit-user':admin.id,'control-audit-from':from,'control-audit-to':to});
    await page.locator('#control-audit-global').uncheck();
    const button=page.locator('[data-act=control-audit]:not([data-export])');
    const scoped=await click17(button,'control.audit.list');assert.equal(scoped.payload.accountId,account17);assert.equal(scoped.payload.userId,admin.id);assert.equal(scoped.payload.from,from);assert.equal(scoped.payload.to,to);
    assert.ok(scoped.result.length>0);assert.ok(scoped.result.every(r=>r.account_id===account17&&r.at>=from&&r.at<=to));
    await page.locator('#control-audit-global').check();const global=await click17(button,'control.audit.list');assert.ok(!Object.hasOwn(global.payload,'accountId'));assert.equal(global.payload.userId,admin.id);assert.ok(global.result.length>0);assert.ok(global.result.every(r=>r.at>=from&&r.at<=to));
    return {userId:admin.id,from,to,scopedRows:scoped.result.length,globalRows:global.result.length,accountId:account17};
  });
  await case17(['users:014','users:015'],'edit selection and toggle only one synthetic viewer, then restore active state',async()=>{
    await openModule('users');const user=(await reportIpc('user.list',{})).find(u=>u.email==='batch15-0@example.invalid');assert.ok(user);assert.equal(user.is_active,1);
    const edit=page.locator('[data-act=user-edit][data-id="'+user.id+'"]'),toggle=page.locator('[data-act=user-toggle][data-id="'+user.id+'"]');
    const table=edit.locator('xpath=ancestor::*[@data-table-id][1]');await table.locator('[data-table-search]').fill(user.email);await edit.click();
    assert.equal(await page.locator('#us-id').inputValue(),user.id);assert.equal(await page.locator('#us-name').inputValue(),user.display_name);assert.equal(await page.locator('#us-email').inputValue(),user.email);assert.equal(await page.locator('#us-role').inputValue(),user.role);assert.equal(await page.locator('#us-password').inputValue(),'');
    let changed=false;try{
      const result=await click17(toggle,'user.setActive');changed=true;assert.deepEqual(result.payload,{userId:user.id,isActive:false});assert.equal((await reportIpc('user.list',{})).find(u=>u.id===user.id).is_active,0);
      return {id:user.id,fieldsExact:true,disabledOnlySyntheticViewer:true,restored:true};
    }finally{if(changed){await reportIpc('user.setActive',{userId:user.id,isActive:true});assert.equal((await reportIpc('user.list',{})).find(u=>u.id===user.id).is_active,1);}}
  });
  await case17(['accounts:014'],'deactivate isolated fixture account with no commercial session, restore from local IPC',async()=>{
    await openModule('accounts');const before=(await reportIpc('account.list',{})).find(a=>a.id===account17);assert.ok(before);assert.equal(before.is_active,1);
    const button=page.locator('[data-act=account-toggle][data-id="'+account17+'"]');const table=button.locator('xpath=ancestor::*[@data-table-id][1]');await table.locator('[data-table-search]').fill('Fixture B17 local');
    let changed=false;try{
      const r=await click17(button,'account.setActive');changed=true;assert.deepEqual(r.payload,{accountId:account17,isActive:false});assert.equal((await reportIpc('account.list',{})).find(a=>a.id===account17).is_active,0);return {accountId:account17,localOnly:true,restored:true};
    }finally{if(changed){await reportIpc('account.setActive',{accountId:account17,isActive:true});assert.equal((await reportIpc('account.list',{})).find(a=>a.id===account17).is_active,1);}}
  });
  const covered17=new Set(batch17Evidence.flatMap(r=>r.controlIds));assert.equal(covered17.size,targets17.length);assert.ok(targets17.every(i=>covered17.has(i)));
  persist17();console.log('BATCH17_CONTROL_EVIDENCE '+JSON.stringify({passed:batch17Evidence.filter(r=>r.result==='PASS').length,failed:batch17Evidence.filter(r=>r.result==='FAIL').length,blocked:batch17Evidence.filter(r=>r.result==='BLOCKED').length,uniqueControls:covered17.size,commercialStoreTested:false}));assert.deepEqual(batch17Evidence.filter(r=>r.result==='FAIL'),[],'Batch 17 actual assertion failures');

  // Batch 18: policies and executive filters, exclusively synthetic local data.
  const batch18Evidence=[];
  const targets18=[...ids17('admin',19,21),...ids17('admin',29,42),...ids17('exec',28,32)];
  const persist18=()=>writeReportEvidence(join(output,'batch18-control-evidence.json'),JSON.stringify({baselineCommit:'900a94b740e092f4a137d86a17353a30e66835d6',inventoryControls:1284,synthetic:true,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch18Evidence},null,2));
  const case18=async(ids,scenario,fn)=>{try{batch18Evidence.push({controlIds:ids,scenario,result:'PASS',evidence:await fn()});}catch(error){batch18Evidence.push({controlIds:ids,scenario,result:'FAIL',reason:String(error).slice(0,1200)});}persist18();};
  const overview18=()=>reportIpc('ai.providers.overview',{});
  const policyShape18=(value,keys)=>Object.fromEntries(keys.map(k=>[k,value[k]]));
  const assertNoExternal18=async()=>{const info=await overview18();assert.equal(info.credentials.filter(c=>c.enabled).length,0,'No enabled external credential allowed in policy fixture');return info;};
  await case18(ids17('admin',19,21),'routing preference and distinct sample limit saved and restored exactly',async()=>{
    const before=(await assertNoExternal18()).policy;
    const keys=['adaptive','minimumSamples'],old=policyShape18(before,keys);
    const expected={adaptive:!old.adaptive,minimumSamples:old.minimumSamples===17?19:17};
    try{
      await openModule('admin');await page.locator('#ai-adaptive').setChecked(expected.adaptive);await fill10({'ai-min-samples':expected.minimumSamples});
      const r=await click17(btn17('ai-routing-save'),'ai.providers.routing.set');
      assert.deepEqual(r.payload,{...expected,confirmed:true});assert.deepEqual(policyShape18((await overview18()).policy,keys),expected);
      return {exactPolicy:expected,restored:true,noEnabledExternalCredential:true};
    }finally{await reportIpc('ai.providers.routing.set',{...old,confirmed:true});assert.deepEqual(policyShape18((await overview18()).policy,keys),old);}
  });
  await case18(ids17('admin',29,34),'adaptive policy persists distinct cost, recovery, quality and sample values',async()=>{
    const keys=['costOptimization','recovery','qualityFloor','degradationPoints','minimumSamples'],old=policyShape18((await assertNoExternal18()).adaptiveOps,keys);
    const expected={costOptimization:!old.costOptimization,recovery:!old.recovery,qualityFloor:old.qualityFloor===83?87:83,degradationPoints:old.degradationPoints===15?18:15,minimumSamples:old.minimumSamples===13?14:13};
    try{
      await openModule('admin');await page.locator('#ai-cost-opt').setChecked(expected.costOptimization);await page.locator('#ai-recovery').setChecked(expected.recovery);await fill10({'ai-quality-floor':expected.qualityFloor,'ai-degradation-points':expected.degradationPoints,'ai-ops-samples':expected.minimumSamples});
      const r=await click17(btn17('ai-adaptive-save'),'ai.providers.adaptive.set');assert.deepEqual(r.payload,{policy:expected,confirmed:true});assert.deepEqual(policyShape18((await overview18()).adaptiveOps,keys),expected);
      return {exactPolicy:expected,restored:true,noEnabledExternalCredential:true};
    }finally{await reportIpc('ai.providers.adaptive.set',{policy:old,confirmed:true});assert.deepEqual(policyShape18((await overview18()).adaptiveOps,keys),old);}
  });
  await case18(ids17('admin',35,39),'weighted routing persists exact 100-point distribution',async()=>{
    const keys=['enabled','quality','cost','speed'],old=policyShape18((await assertNoExternal18()).scoring,keys);
    const expected={enabled:!old.enabled,quality:53,cost:29,speed:18};
    try{
      await openModule('admin');await page.locator('#ai-score-enabled').setChecked(expected.enabled);await fill10({'ai-score-quality':expected.quality,'ai-score-cost':expected.cost,'ai-score-speed':expected.speed});
      const r=await click17(btn17('ai-score-save'),'ai.providers.scoring.set');assert.deepEqual(r.payload,{policy:expected,confirmed:true});assert.deepEqual(policyShape18((await overview18()).scoring,keys),expected);
      return {exactPolicy:expected,total:100,restored:true,noEnabledExternalCredential:true};
    }finally{await reportIpc('ai.providers.scoring.set',{policy:old,confirmed:true});assert.deepEqual(policyShape18((await overview18()).scoring,keys),old);}
  });
  await case18(['admin:040'],'enable monitor checkbox then cancel authorization; no policy write or external call',async()=>{
    const before=(await assertNoExternal18()).monitor;assert.equal(before.enabled,false);
    await openModule('admin');await page.locator('#ai-monitor-enabled').check();
    assert.equal(await page.locator('#ai-monitor-enabled').isChecked(),true);
    const dialog=page.waitForEvent('dialog',{timeout:5000}).then(d=>{assert.equal(d.type(),'confirm');return d.dismiss();});
    await Promise.all([dialog,btn17('ai-monitor-save').click()]);assert.deepEqual((await overview18()).monitor,before);
    await page.locator('#ai-monitor-enabled').uncheck();return {cancelled:true,policyUnchanged:true,monitorStillDisabled:true};
  });
  await case18(['admin:041','admin:042'],'change monitor interval while disabled and restore original interval',async()=>{
    const old=(await assertNoExternal18()).monitor;assert.equal(old.enabled,false);const intervalMinutes=old.intervalMinutes===71?73:71;
    try{
      await openModule('admin');await page.locator('#ai-monitor-enabled').uncheck();await fill10({'ai-monitor-interval':intervalMinutes});
      const r=await click17(btn17('ai-monitor-save'),'ai.providers.monitor.set',true);assert.deepEqual(r.payload,{enabled:false,intervalMinutes,confirmed:true});
      const read=(await overview18()).monitor;assert.equal(read.enabled,false);assert.equal(read.intervalMinutes,intervalMinutes);
      return {intervalMinutes,disabledThroughout:true,restored:true};
    }finally{await reportIpc('ai.providers.monitor.set',{enabled:false,intervalMinutes:old.intervalMinutes,confirmed:true});const read=(await overview18()).monitor;assert.equal(read.enabled,false);assert.equal(read.intervalMinutes,old.intervalMinutes);}
  });
  // Distinct synthetic recommendation rows allow exact sort, filter and page-limit assertions.
  const rec18=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  try{
    rec18.exec('PRAGMA busy_timeout=5000');
    const run=rec18.prepare('INSERT INTO agent_runs(id,agent_key,account_id,started_at,status) VALUES(?,?,?,?,?)');
    const rec=rec18.prepare('INSERT INTO agent_recommendations(id,agent_run_id,account_id,diagnosis,evidence_json,confidence,status,created_at,action_proposed) VALUES(?,?,?,?,?,?,?,?,?)');
    for(let i=0;i<8;i++){const d=new Date(Date.now()-i*60000).toISOString();const id='b18-run-'+i;run.run(id,'seo_demand',account17,d,'OK');rec.run('b18-rec-'+i,id,account17,'B18 recomendação '+i,'[]',.25+i*.1,i%2?'ACEITO':'PROPOSTA',d,'Ação fictícia B18 '+i);}
  }finally{rec18.close();}
  // B17 reactivates the fixture by IPC. Refresh the UI account list before reading B18 rows.
  await page.reload();
  await page.locator('#account option[value="'+account17+'"]').waitFor({state:'attached'});
  await page.locator('#account').selectOption(account17);
  assert.equal(await page.locator('#account').inputValue(),account17);
  const read18=()=>page.locator('.lord-opportunity h3').allTextContents();
  const open18=async()=>{await openModule('exec');await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor({timeout:15000});await page.locator('.lord-opportunity h3').filter({hasText:'B18 recomendação'}).first().waitFor();};
  await case18(['exec:028'],'confidence and recency reorder distinct records',async()=>{
    await open18();await page.locator('[data-opp-query]').fill('B18 recomendação');await page.locator('[data-opp-limit]').selectOption('20');await page.locator('[data-opp-order]').selectOption('recent');assert.deepEqual(await read18(),Array.from({length:8},(_,i)=>'B18 recomendação '+i));
    await page.locator('[data-opp-order]').selectOption('confidence');assert.deepEqual(await read18(),Array.from({length:8},(_,i)=>'B18 recomendação '+(7-i)));return {recentOrdered:true,confidenceOrdered:true,records:8};
  });
  await case18(['exec:029'],'state filter includes only matching recommendations',async()=>{
    await open18();await page.locator('[data-opp-query]').fill('B18 recomendação');await page.locator('[data-opp-limit]').selectOption('20');
    await page.locator('[data-opp-status]').selectOption('ACEITO');assert.deepEqual((await read18()).sort(),[1,3,5,7].map(i=>'B18 recomendação '+i));await page.locator('[data-opp-status]').selectOption('PROPOSTA');assert.deepEqual((await read18()).sort(),[0,2,4,6].map(i=>'B18 recomendação '+i));return {acceptedRows:4,proposedRows:4};
  });
  await case18(['exec:030'],'text search matches exact fixture then empty result',async()=>{
    await open18();await page.locator('[data-opp-query]').fill('B18 recomendação 4');assert.deepEqual(await read18(),['B18 recomendação 4']);
    await page.locator('[data-opp-query]').fill('B18 texto inexistente');assert.equal((await read18()).length,0);await page.getByText('Nenhuma recomendação registrada para este filtro.',{exact:true}).waitFor();return {exactRecord:true,emptyState:true};
  });
  await case18(['exec:031'],'minimum confidence filters exact distinct values',async()=>{
    await open18();await page.locator('[data-opp-query]').fill('B18 recomendação');await page.locator('[data-opp-limit]').selectOption('20');await page.locator('[data-opp-confidence]').selectOption('.8');assert.deepEqual((await read18()).sort(),[6,7].map(i=>'B18 recomendação '+i));await page.locator('[data-opp-confidence]').selectOption('.5');assert.deepEqual((await read18()).sort(),[3,4,5,6,7].map(i=>'B18 recomendação '+i));return {threshold80Percent:2,threshold50Percent:5};
  });
  await case18(['exec:032'],'display limit switches between six and all eight synthetic rows',async()=>{
    await open18();await page.locator('[data-opp-query]').fill('B18 recomendação');await page.locator('[data-opp-limit]').selectOption('6');assert.equal((await read18()).length,6);await page.locator('[data-opp-limit]').selectOption('20');assert.equal((await read18()).length,8);return {limit6:6,limit20:8};
  });
  const covered18=new Set(batch18Evidence.flatMap(r=>r.controlIds));assert.equal(covered18.size,targets18.length);assert.ok(targets18.every(i=>covered18.has(i)));
  persist18();console.log('BATCH18_CONTROL_EVIDENCE '+JSON.stringify({passed:batch18Evidence.filter(r=>r.result==='PASS').length,failed:batch18Evidence.filter(r=>r.result==='FAIL').length,uniqueControls:covered18.size,commercialStoreTested:false}));assert.deepEqual(batch18Evidence.filter(r=>r.result==='FAIL'),[],'Batch 18 actual assertion failures');

  // Explicitly log remaining prerequisites, not simulated approvals.
  const stillBlocked11=['connectors:009','connectors:011','connectors:013','connectors:015','connectors:017','connectors:021','connectors:023','productOperations:022','controlCenter:028'];
  for(const id of stillBlocked11)record11B([id],'remaining dedicated prerequisite','BLOCKED','Dedicated safe fixture or authorized provider/device required; not exercised by this batch');
  writeReportEvidence(join(output,'batch12-control-evidence.json'),JSON.stringify({baselineCommit:'e1531d572c143a4bd8d895819746b252ccefb05b',baselineCi:49300113072,inventoryControls:1284,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios:batch12Evidence},null,2));
  console.log('BATCH12_CONTROL_EVIDENCE '+JSON.stringify({passed:batch12Evidence.filter(r=>r.result==='PASS').length,failed:batch12Evidence.filter(r=>r.result==='FAIL').length,uniqueControls:new Set(batch12Evidence.flatMap(r=>r.controlIds)).size,commercialStoreTested:false}));
  for(const [suffix,records] of [['a',batch11AEvidence],['b',batch11BEvidence]]){
    write11(suffix,records);
    console.log('BATCH11'+suffix.toUpperCase()+'_CONTROL_EVIDENCE '+JSON.stringify({passed:records.filter(r=>r.result==='PASS').length,failed:records.filter(r=>r.result==='FAIL').length,blocked:records.filter(r=>r.result==='BLOCKED').length,uniqueControls:new Set(records.flatMap(r=>r.controlIds)).size,commercialStoreTested:false}));
    assert.deepEqual(records.filter(r=>r.result==='FAIL'),[],'Batch 11'+suffix+' actual assertion failures');
  }

  assert.deepEqual(batch12Evidence.filter(r=>r.result==='FAIL'),[],'Batch 12 actual assertion failures');
  assert.deepEqual(batch13Evidence.filter(r=>r.result==='FAIL'),[],'Batch 13 actual assertion failures');
  assert.deepEqual(batch14Evidence.filter(r=>r.result==='FAIL'),[],'Batch 14 actual assertion failures');
  writeReportEvidence(join(output,'targeted-module-actions.json'),JSON.stringify(targetedActions,null,2));
  console.log('TARGETED_MODULE_ACTION_EVIDENCE '+JSON.stringify({passed:targetedActions.filter(a=>a.result==='PASS').length,review:targetedActions.filter(a=>a.result!=='PASS').length,commercialStoreTested:false}));
  activeModule=null;
  page.off('request',observeRequest);page.off('response',observeResponse);
  await Promise.allSettled(responseReads);
  const functional=results.map(row=>({view:row.view,renderState:row.status,visibleControls:row.variants[0].visibleControls,controlInventory:row.variants[0].controlInventory,navigationIpc:observedByView.get(row.view),targetedActions:targetedActions.filter(a=>a.view===row.view),coverage:targetedActions.some(a=>a.view===row.view&&a.result==='PASS')?'NAVIGATION_AND_TARGETED_ACTIONS':'NAVIGATION_ONLY',allControlsExercised:false,commercialStoreTested:false}));
  assert.equal(functional.length,57);
  assert.ok(functional.some(r=>r.navigationIpc.some(i=>i.result==='ACCEPTED')),'Expected actual authenticated IPC responses');
  writeReportEvidence(join(output,'module-functional-navigation-matrix.json'),JSON.stringify(functional,null,2));
  console.log('FUNCTIONAL_NAVIGATION_MATRIX '+JSON.stringify({screens:functional.length,withIpc:functional.filter(r=>r.navigationIpc.length>0).length,withAcceptedIpc:functional.filter(r=>r.navigationIpc.some(i=>i.result==='ACCEPTED')).length,allControlsExercised:false}));
  const {writeFileSync}=await import('node:fs');
  writeFileSync(join(output,'module-render-matrix.json'),JSON.stringify(results,null,2));
  assert.deepEqual(results.filter(r=>r.status!=='ready'),[],'Every registered legacy screen must render against the real isolated service');
  assert.equal(results.flatMap(r=>r.variants).length,171);
  console.log('Visual audit: 57 modules, 171 screenshots; review flags: '+results.flatMap(r=>r.variants).filter(v=>v.automatedChecks!=='PASS').length);
  console.log('VISUAL_REVIEW_FLAGS '+JSON.stringify(results.flatMap(r=>r.variants.filter(v=>v.automatedChecks!=='PASS').map(v=>({view:r.view,...v})))));
  console.log('VISUAL_UNNAMED_CONTROLS '+JSON.stringify(results.map(r=>({view:r.view,controls:r.variants[0].unnamedControls})).filter(r=>r.controls.length)));
  assert.deepEqual(results.flatMap(r=>r.variants.filter(v=>v.automatedChecks!=='PASS').map(v=>({view:r.view,mode:v.mode,overflow:v.overflow}))),[],'All 171 visual states must fit the viewport and render content');
  assert.deepEqual(results.flatMap(r=>r.variants.flatMap(v=>v.unnamedControls.map(control=>({view:r.view,mode:v.mode,...control})))),[],'All visible interactive controls must have an accessible name');
  await page.locator('#nav-groups [data-view=exec]').evaluate(el=>el.click());
  await page.locator('#view[data-render-view=exec][data-render-state=ready]').waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.keyboard.press('Control+k');
  assert.ok(await page.locator('#nav-search').isVisible());
  await page.keyboard.press('Escape');
  await page.evaluate(()=>window.scrollTo(0,0));
  const heading=await page.locator('#view-title').boundingBox();
  assert.ok(heading&&heading.width>=250&&heading.height<=60,'Mobile title must remain readable');
  assert.ok(await page.locator('.topbar').evaluate(el=>el.getBoundingClientRect().height<160),'Mobile header must fit in two compact rows');
  await page.screenshot({path:join(output,'dashboard-mobile.png'),fullPage:true});
  assert.deepEqual(errors,[],'Uncaught browser JavaScript errors');
  console.log('Chromium UI: real service, SQLite preferences, keyboard navigation, focus, favorites, responsive layout: passed');
}catch(error){
  if(page)await page.screenshot({path:join(output,'failure.png'),fullPage:true}).catch(()=>{});
  throw error;
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill('SIGKILL');}
  rmSync(data,{recursive:true,force:true});
}

// Isolated synthetic historical-chart controls, with individual evidence.
await import('./analytics-batch19-e2e.mjs');
