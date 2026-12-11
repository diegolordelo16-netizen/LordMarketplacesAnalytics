/** Real packaged extension and real local service/SQLite, synthetic seller HTML only. */
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:https';
import {once} from 'node:events';
import {randomUUID,createHash,X509Certificate} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
assert.ok(process.env.LORD_PLAYWRIGHT_MODULE);
const officialChrome=process.env.LORD_OFFICIAL_CHROME_EXTENSION_TEST==='1';
if(officialChrome){
 assert.equal(process.platform,'win32');
 assert.equal(process.env.GITHUB_ACTIONS,'true','Chrome developer extension test must use a disposable CI runner');
 assert.equal(process.env.LORD_HANDOFF_BROWSER_TEST,'1');
}
let chromeEvidence=null;
let chromeStage='startup';
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const profile=mkdtempSync(join(tmpdir(),'director-browser-profile-')),data=mkdtempSync(join(tmpdir(),'director-browser-data-'));
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
const extension=resolve('dist/extension');
let context,child,origin,token,fixtureServer;
async function boot(){
 const portFile=join(data,'port.txt');rmSync(portFile,{force:true});
 child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']});
 child.stdout.resume();child.stderr.resume();
 for(let i=0;i<150&&!existsSync(portFile);i++){assert.equal(child.exitCode,null);await sleep(200);}
 assert.ok(existsSync(portFile),'service start');
 origin='http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'));
 token=(await (await fetch(origin+'/api/token',{headers:{'sec-fetch-site':'same-origin'}})).json()).result.token;
 assert.ok(token);
}
async function ipc(method,payload){
 const response=await fetch(origin+'/api/ipc',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token,origin},body:JSON.stringify({id:randomUUID(),protocolVersion:1,method,payload,token})});
 const json=await response.json();assert.equal(json.ok,true,method+': '+JSON.stringify(json.error));return json.result;
}
function query(sql,...args){const db=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});try{return db.prepare(sql).get(...args);}finally{db.close();}}
try{
 const sellerOrigin='https://vendedores.mercadolivre.com.br',url=sellerOrigin+'/anuncios';
 const external='MLB123456789';let phase='seed';const served=[];
 const date=(n)=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
 const keyPath=join(data,'fixture-key.pem'),certPath=join(data,'fixture-cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=vendedores.mercadolivre.com.br','-addext','subjectAltName=DNS:vendedores.mercadolivre.com.br','-keyout',keyPath,'-out',certPath],{stdio:'ignore'});
 const cert=readFileSync(certPath),spki=createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
 fixtureServer=createServer({key:readFileSync(keyPath),cert},(req,res)=>{
  if(req.headers.host!=='vendedores.mercadolivre.com.br'||req.url!=='/anuncios'){res.writeHead(404);res.end();return;}

  served.push({phase,path:req.url});
 const dates=phase==='closed'?'<label>Início<input type="date" name="start_date" value="'+date(-30)+'"></label><label>Fim<input type="date" name="end_date" value="'+date(-1)+'"></label>':'';
  const body=phase==='login'?'<form action="/login"><input type="password"></form>':'<header><button data-testid="user-name" '+(phase==='closed'?'hidden':'')+'>Loja Director CI</button></header>'+(phase==='closed'?'<script>setTimeout(()=>document.querySelector(\'[data-testid="user-name"]\').hidden=false,900)</script>':'')+'<main><h1>Anúncios</h1><dl><dt>ID do vendedor</dt><dd>123456789</dd></dl>'+dates+'<table><thead><tr><th>Publicação</th><th>Preço</th><th>Estoque</th><th>Visitas</th><th>Pedidos</th></tr></thead><tbody><tr data-item-id="'+external+'"><td><h2>Produto sintético</h2><div>#123456789</div></td><td>R$ 100,00</td><td>'+ (phase==='seed'?9:15)+'</td><td>200</td><td>10</td></tr></tbody></table></main>';
  res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end('<!doctype html><html lang="pt-BR"><meta charset="UTF-8"><body>'+body+'</body></html>');
 });
 await new Promise((resolve,reject)=>{fixtureServer.once('error',reject);fixtureServer.listen(0,'127.0.0.1',resolve);});
 const fixturePort=fixtureServer.address().port;
 const args=['--no-proxy-server','--host-resolver-rules=MAP vendedores.mercadolivre.com.br 127.0.0.1:'+fixturePort+', MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--ignore-certificate-errors-spki-list='+spki];
 if(officialChrome)args.push('--enable-unsafe-extension-debugging');
 else args.push('--disable-extensions-except='+extension,'--load-extension='+extension);
 context=await chromium.launchPersistentContext(profile,{channel:officialChrome?'chrome':'chromium',headless:!officialChrome,ignoreDefaultArgs:['--disable-extensions'],args});
 let expectedId;
 if(officialChrome){
  const browser=context.browser();assert.ok(browser,'real browser required');
  const identity=await context.newPage();await identity.goto('chrome://version/');
  const executable=(await identity.locator('#executable_path').textContent())?.trim();
  assert.match(executable??'',/\\Google\\Chrome\\Application\\chrome\.exe$/i);
  await identity.close();
  const cdp=await browser.newBrowserCDPSession();
  try{
   const loaded=await cdp.send('Extensions.loadUnpacked',{path:extension,enableInIncognito:false});
   expectedId=loaded.id;assert.match(expectedId,/^[a-p]{32}$/);
   chromeStage='load-unpacked-returned-id';
   chromeEvidence={executable,browserVersion:browser.version(),installationMethod:'CDP Extensions.loadUnpacked',temporaryProfile:true,extensionId:expectedId,commit:process.env.GITHUB_SHA};
  }finally{await cdp.detach();}
 }
 let worker,panel;
 const manifest=JSON.parse(readFileSync(join(extension,'manifest.json'),'utf8'));
 if(officialChrome){
  chromeStage='open-extension-panel';
  panel=await context.newPage();await panel.goto('chrome-extension://'+expectedId+'/panel/panel.html',{timeout:20000});
  await panel.locator('#manual-port').waitFor({state:'attached',timeout:15000});
  const actual=await panel.evaluate(()=>({id:globalThis.chrome?.runtime?.id??null,version:globalThis.chrome?.runtime?.getManifest?.()?.version??null}));
  assert.deepEqual(actual,{id:expectedId,version:manifest.version},'actual extension page identity');
  chromeStage='wait-worker-runtime';
  // CDP can announce the service worker before its extension bindings are installed.
  // Re-discover a restarted worker and require actual runtime plus production functions.
  const deadline=Date.now()+30000;
  let observed=null;
  while(Date.now()<deadline){
   const candidate=context.serviceWorkers().find(w=>new URL(w.url()).host===expectedId&&new URL(w.url()).pathname==='/'+manifest.background.service_worker);
   if(candidate){
    try{
     observed=await Promise.race([candidate.evaluate(()=>({id:globalThis.chrome?.runtime?.id??null,version:globalThis.chrome?.runtime?.getManifest?.()?.version??null,command:typeof browserAgentCommand,load:typeof browserAgentLoad,tick:typeof browserAgentTick})),sleep(1500).then(()=>({timeout:true}))]);
     if(observed.id===expectedId&&observed.version===manifest.version&&observed.command==='function'&&observed.load==='function'&&observed.tick==='function'){worker=candidate;break;}
    }catch(error){observed={error:String(error)};}
   }
   await sleep(250);
  }
  chromeEvidence={...chromeEvidence,extensionPage:actual,workerObserved:observed,headless:false};
  assert.ok(worker,'extension service worker not ready: '+JSON.stringify(observed));
  chromeStage='worker-ready';
 }else{
  worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker',{timeout:30000});
 }
 const id=new URL(worker.url()).host;
 if(officialChrome)assert.equal(id,expectedId);
 writeFileSync(join(data,'extension-id.txt'),id);await boot();
 if(!panel){panel=await context.newPage();await panel.goto('chrome-extension://'+id+'/panel/panel.html');}
 if(officialChrome)chromeStage='connect-local-service';
 await panel.locator('#manual-port').fill(origin.split(':').at(-1));await panel.locator('#manual-token').fill(token);await panel.locator('#manual-save').click();
 await panel.waitForFunction(()=>document.querySelector('#manual-out')?.textContent?.includes('sinal de vida confirmado'),{},{timeout:60000});
 if(officialChrome)chromeStage='handoff';
 if(process.env.LORD_HANDOFF_BROWSER_TEST==='1'){
  // Use the actual panel, worker, browser tabs and real local service, no injected job state.
  await panel.bringToFront();
  await worker.evaluate(async origin=>browserAgentCommand('siteAdd',{origin,confirmed:true}),sellerOrigin);
  await panel.locator('#agent-refresh').click();
  await panel.locator('#agent-seeds').fill(url);
  await panel.locator('#agent-limit').fill('1');
  await panel.locator('#agent-account').selectOption('');
  for(const name of ['scroll','menus','explore','read-routes','read-tabs','collect-tabs','ai-web','ai-api'])await panel.locator('#agent-'+name).uncheck();
  await panel.locator('#agent-max-ai').fill('0');
  await panel.locator('#agent-handoff-offer').check();
  panel.once('dialog',d=>d.accept());
  await panel.locator('#agent-start').click();
  const deadline=Date.now()+45000;
  while(Date.now()<deadline){
   await panel.locator('#agent-refresh').click();
   if((await panel.locator('#agent-state').textContent())?.includes('Página pronta:'))break;
   await sleep(200);
  }
  assert.match(await panel.locator('#agent-state').textContent(),/Página pronta:/);
  assert.ok(served.some(x=>x.path==='/anuncios'),'actual fixture page was requested');
  const before=await worker.evaluate(()=>browserAgentLoad());
  assert.equal(before.job.status,'RUNNING');assert.ok(Number.isInteger(before.job.tabId));
  const tabId=before.job.tabId,jobId=before.job.id;
  panel.once('dialog',d=>d.dismiss());
  await panel.locator('#agent-handoff').click();
  const cancelled=await worker.evaluate(()=>browserAgentLoad());
  assert.equal(cancelled.job.status,'RUNNING');assert.equal(cancelled.job.tabId,tabId);assert.equal(cancelled.job.id,jobId);
  panel.once('dialog',d=>d.accept());
  await panel.locator('#agent-handoff').click();
  await panel.waitForFunction(()=>document.querySelector('#agent-state')?.textContent?.startsWith('PAUSED'),{},{timeout:15000});
  const handed=await worker.evaluate(async id=>({state:await browserAgentLoad(),tab:await chrome.tabs.get(id)}),tabId);
  assert.equal(handed.state.job.id,jobId);assert.equal(handed.state.job.status,'PAUSED');assert.equal(handed.state.job.tabId,null);
  assert.equal(handed.state.job.handoffDetached,true);assert.equal(handed.tab.id,tabId);assert.equal(handed.tab.url,url);assert.equal(handed.tab.active,true);
  await panel.bringToFront();
  for(let i=0;i<3;i++)await worker.evaluate(()=>browserAgentTick());
  const retained=await worker.evaluate(async id=>({state:await browserAgentLoad(),tab:await chrome.tabs.get(id)}),tabId);
  assert.equal(retained.state.job.status,'PAUSED');assert.equal(retained.state.job.tabId,null);assert.equal(retained.tab.id,tabId);
  assert.equal(await panel.locator('#agent-handoff').isDisabled(),true);
  await panel.locator('#agent-stop').click();
  await panel.waitForFunction(()=>document.querySelector('#agent-state')?.textContent?.startsWith('STOPPED'),{},{timeout:15000});
  const stopped=await worker.evaluate(async id=>({state:await browserAgentLoad(),tab:await chrome.tabs.get(id)}),tabId);
  assert.equal(stopped.state.job.status,'STOPPED');assert.equal(stopped.tab.id,tabId);assert.equal(stopped.tab.url,url);
  const report={platform:process.platform,browser:officialChrome?'Google Chrome':'Playwright Chromium',...(chromeEvidence??{}),physicalMicrophoneTested:false,commercialStoreTested:false,realExtension:true,realService:true,fixture:'synthetic-seller',jobId,tabId,cancelKeepsRunning:true,confirmPauses:true,sameTab:true,automaticTicks:3,noAutomaticResume:true,stopPreservesTab:true,passed:true};
  writeFileSync(join(output,'browser-handoff-'+process.platform+(officialChrome?'-official-chrome':'')+'.json'),JSON.stringify(report,null,2));
  console.log('BROWSER_HANDOFF_EVIDENCE '+JSON.stringify(report));
 }else{
 const seller=await context.newPage();await seller.goto(url);
 const info=await worker.evaluate(async url=>{const tabs=await chrome.tabs.query({url});return readCapturePageInfo(tabs[0].id);},url);
 assert.equal(info.pageKind,'seller_listings');assert.equal(info.accountHandle,'Loja Director CI');assert.ok(info.accountId);
 const accountId=info.accountId;
 await ipc('account.upsert',{accountId,marketplace:'mercado_livre',displayName:info.accountHandle,handle:info.accountHandle,confidence:.6,verifiedByUser:false});
 assert.equal(info.officialSellerId,'123456789');
 await ipc('account.observeSellerId',{accountId,marketplace:'mercado_livre',officialSellerId:info.officialSellerId,origin:sellerOrigin});
 await ipc('account.confirmDetected',{accountId,confirmed:true});
 const initial=await worker.evaluate(async url=>{const tabs=await chrome.tabs.query({url});const tab=tabs[0];const capture=await captureTab(tab.id);if(capture.ok)await learnCapturedRoute(tab.id,capture.snapshot);return capture;},url);
 assert.equal(initial.ok,true,JSON.stringify(initial.error));assert.equal(initial.snapshot.listings[0].listingId,external);assert.equal(initial.snapshot.listings[0].stockAvailable,9);
 const listing=query('SELECT id FROM listings WHERE account_id=? AND external_id=?',accountId,external);
 assert.ok(listing);
 await ipc('navigation.observe',{accountId,origin:sellerOrigin,route:'/anuncios',pageKind:'seller_listings'});
 const hash=await worker.evaluate(async url=>{const tabs=await chrome.tabs.query({url});return (await visualContext(tabs[0].id,false)).layoutHash;},url);
 await ipc('navigation.experience.record',{accountId,origin:sellerOrigin,url,goal:'LISTINGS',filterSignature:initial.snapshot.filterSignature,captureKey:initial.captureKey,methods:initial.receiptMethods,hash});
 const policy=await ipc('director.policy.set',{accountId,expectedRevision:null,policy:{enabled:true,automatic:true,collectEvidence:true,objectives:[{goal:'PROFIT',weight:90}],maxSpecialists:1},confirmed:true});
 const vision=await ipc('capture.vision.set',{accountId,origin:sellerOrigin,expectedRevision:null,enabled:true,localQwen:false,confirmed:true});assert.equal(vision.localQwen,undefined);
 await worker.evaluate(async origin=>browserAgentCommand('siteAdd',{origin,confirmed:true}),sellerOrigin);
 const autonomous=process.env.LORD_AUTONOMOUS_BROWSER_TEST==='1';
 let missionId=null,jobId;
 if(autonomous){
  missionId=randomUUID();
  phase='closed';await seller.close();await panel.bringToFront();
  await ipc('autonomous.update',{action:'CREATE',accountId,mission:{missionId,title:'Revisar anúncio sintético',listingIds:[listing.id],days:30,cadenceMinutes:60,startsAt:new Date().toISOString(),expectedRevision:policy.revision,browserRead:true},confirmed:true});
  // The actual packaged service owns its 60-second scheduler. No direct DB
  // writes, fabricated receipts or manual Director step to advance this mission.
  for(let i=0;i<160;i++){
   const row=query(`SELECT c.id,c.status FROM autonomous_mission_batches b JOIN director_collections c ON c.plan_id=b.plan_id WHERE b.mission_id=?`,missionId);
   if(row){assert.ok(['QUEUED','CLAIMED','RECONCILED'].includes(row.status),JSON.stringify(row));jobId=row.id;break;}
   await sleep(500);
  }
  assert.ok(jobId,'recurring scheduler did not enqueue a real mission collection');
 }else{
  const plan=await ipc('director.plan.create',{accountId,expectedRevision:policy.revision,requestId:randomUUID(),listingIds:[listing.id],days:30,automatic:true,confirmed:true});
  const step=await ipc('director.plan.step',{accountId,planId:plan.id,stepId:plan.steps[0].id,confirmed:true});
  assert.equal(step.plan.collections[0].status,'QUEUED',JSON.stringify(step.plan.collections));
  jobId=step.plan.collections[0].id;
 }
 if(!autonomous){phase='closed';await seller.close();await panel.bringToFront();}
 let row;
 const collectionDeadline=Date.now()+45000;
 for(let i=0;i<100&&Date.now()<collectionDeadline;i++){
  await worker.evaluate(()=>directorBrowserTick());await sleep(400);
  row=query('SELECT * FROM director_collections WHERE id=?',jobId);
  if(['RECONCILED','REVIEW'].includes(row.status))break;
 }
 assert.equal(row?.status,'RECONCILED',JSON.stringify({status:row?.status,reason:row?.reason,served,worker:await worker.evaluate(()=>browserAgentLoad())}));
 assert.ok(served.some(x=>x.phase==='closed'&&x.path==='/anuncios'),'background listing must use fixture');
 assert.equal(row.account_id,accountId);assert.ok(row.capture_key&&row.snapshot_id);
 const snapshot=query('SELECT * FROM listing_snapshots WHERE id=?',row.snapshot_id);
 assert.equal(snapshot.account_id,accountId);assert.equal(snapshot.source_class,'A_PRIMARY_UI');assert.equal(JSON.parse(snapshot.metrics_json).stockAvailable,15);
 assert.equal(JSON.parse(snapshot.evidence_json).receiptCaptureKey,row.capture_key);
 const signature=JSON.parse(snapshot.evidence_json).filtersAndPeriod;
 assert.ok(signature.includes('start_date=')&&signature.includes('end_date='));
 const receipt={jobId,accountId,origin:sellerOrigin,url,pageKind:'seller_listings',filterSignature:signature,captureKey:row.capture_key,methods:['capture.ingest']};
 assert.ok(query('SELECT 1 ok FROM capture_receipts WHERE account_id=? AND capture_key=? AND method=?',accountId,row.capture_key,'capture.ingest'));
 const counts=()=>({snapshots:query('SELECT COUNT(*) n FROM listing_snapshots WHERE account_id=?',accountId).n,analyses:query('SELECT COUNT(*) n FROM agent_runs WHERE account_id=?',accountId).n,receipts:query('SELECT COUNT(*) n FROM capture_receipts WHERE account_id=?',accountId).n,consultations:query("SELECT COUNT(*) n FROM audit_log WHERE action='DIRECTOR_QWEN_ATTEMPT' AND entity_id=?",jobId).n});
 const before=counts();assert.equal(before.consultations,0);
 // Actual service process restart, same SQLite data, authenticated receipt replay.
 const exited=once(child,'exit');child.kill();await exited;await boot();
 const replay=await ipc('director.collection.receipt',receipt);assert.equal(replay.replayed,true);assert.equal(replay.status,'RECONCILED');
 assert.deepEqual(counts(),before);
 phase='login';const expired=await context.newPage();await expired.goto(url);
 const rejected=await worker.evaluate(async url=>{const tabs=await chrome.tabs.query({url});const tab=tabs.find(t=>t.active);const info=await readCapturePageInfo(tab.id);const capture=await chrome.tabs.sendMessage(tab.id,{type:'MI_CAPTURE_REQUEST'});return {loginRequired:info.loginRequired,captureOk:capture.ok};},url);
 assert.deepEqual(rejected,{loginRequired:true,captureOk:false});assert.deepEqual(counts(),before);
 // Test the actual Director preflight on a newly opened inactive tab.
 const blocked=await worker.evaluate(async ({url,accountId})=>{
  const tab=await chrome.tabs.create({url,active:false});
  try{await waitForTabComplete(tab.id,url);return await directorVerifiedPage({accountId},tab.id,url);}
  finally{await chrome.tabs.remove(tab.id);}
 },{url,accountId});
 assert.equal(blocked.reason,'LOGIN_OR_CHALLENGE');assert.deepEqual(counts(),before);
 if(autonomous){const status=await ipc('autonomous.status',{accountId});assert.equal(status.missions.find(m=>m.id===missionId).collections[0].status,'RECONCILED');await ipc('autonomous.update',{action:'STOP',accountId,missionId,confirmed:true});assert.deepEqual(counts(),before);}
 const report={autonomousMission:autonomous,fixture:'synthetic-seller-not-real-account',realChromium:true,fixtureTransport:'loopback-https-pinned-test-certificate',realExtension:true,realServiceRestart:true,realSQLite:true,accountMatches:true,stock:15,receiptReconciled:true,replayed:true,noDuplicates:true,qwenDisabled:true,loginBlocked:true,counts:before};
 writeFileSync(join(output,autonomous?'autonomous-browser-mission.json':'director-browser-pilot.json'),JSON.stringify(report,null,2));console.log('DIRECTOR_BROWSER_PILOT '+JSON.stringify(report));
 }
}catch(error){if(officialChrome){const failure={...chromeEvidence,stage:chromeStage,passed:false,error:String(error),physicalMicrophoneTested:false,commercialStoreTested:false};writeFileSync(join(output,'official-chrome-extension-failure.json'),JSON.stringify(failure,null,2));console.error('OFFICIAL_CHROME_EXTENSION_FAILURE '+JSON.stringify(failure));}throw error;}finally{await context?.close();if(fixtureServer)await new Promise(resolve=>fixtureServer.close(resolve));if(child?.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}rmSync(profile,{recursive:true,force:true});rmSync(data,{recursive:true,force:true});}
