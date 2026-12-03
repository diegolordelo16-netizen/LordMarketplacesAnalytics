/** Independent live test of the exact approved #99 installer, on disposable Windows only.
 * No marketplace authentication, mock pages, proxy, CAPTCHA bypass, or external AI.
 * The second query uses an observed public URL solely as an exclusion reference.
 */
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,existsSync,readFileSync,readdirSync,writeFileSync,rmSync,createReadStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {windowsQuiesce} from '../installer/scripts/update-manager.mjs';
assert.equal(process.platform,'win32');
assert.equal(process.env.GITHUB_ACTIONS,'true');
const output=resolve('live-ml-evidence');mkdirSync(output,{recursive:true});
const evidence={source:{pr:99,head:'5de62fc3b693488bd330de47115da95159b20225',run:47195750881,exeArtifact:15770843367,extensionArtifact:15769122560},testCommit:process.env.GITHUB_SHA,fixture:false,authenticatedMarketplace:false,externalAi:false,queries:[],navigations:[],variantEvidence:[],blocked:null,status:'INCOMPLETE'};
let phase='artifact-verification';
const mark=next=>{phase=next;evidence.phase=next;console.log('COCKPIT_LIVE_STAGE '+next);};
const persist=()=>writeFileSync(join(output,'evidence.json'),JSON.stringify(evidence,null,2));
const work=mkdtempSync(join(tmpdir(),'lord-live-ml-')),root=join(work,'installed'),local=join(work,'local'),data=join(local,'MarketplaceIntelligence');
mkdirSync(local);
const env={...process.env,LOCALAPPDATA:local,MI_ADMIN_PASSWORD:'ci-only-public-test-password-2026'};
delete env.GH_TOKEN;
const sha=async p=>{const h=createHash('sha256');for await(const b of createReadStream(p))h.update(b);return h.digest('hex');};
const run=(file,args)=>{const r=spawnSync(file,args,{env,windowsHide:true,timeout:120000,encoding:'utf8'});if(r.error)throw r.error;assert.equal(r.status,0,'Process failed: '+file);};
let context,db;
const listingKey=raw=>{const u=new URL(raw);const m=u.hostname==='produto.mercadolivre.com.br'?u.pathname.match(/^\/MLB-(\d+)-/i):u.pathname.match(/\/(p\/MLB|up\/MLBU)(\d+)\/?$/i);assert.ok(m,'Unrecognized listing identity');return u.hostname==='produto.mercadolivre.com.br'?'ad:'+m[1]:m[1].toLowerCase()+':'+m[2];};
const publicHosts=new Set(['lista.mercadolivre.com.br','www.mercadolivre.com.br','produto.mercadolivre.com.br']);
const isPublic=u=>u.protocol==='https:'&&publicHosts.has(u.hostname);
const isPublicPath=u=>u.hostname==='lista.mercadolivre.com.br'?/^\/capacete-norisk-razor-monocolor-preto-fosco-58\/?$/i.test(u.pathname):u.hostname==='produto.mercadolivre.com.br'?/^\/MLB-\d+-[^/]+_JM\/?$/i.test(u.pathname):/\/(?:p\/MLB|up\/MLBU)\d+\/?$/i.test(u.pathname);
const recordBlock=reason=>{if(!evidence.blocked){evidence.blocked=reason;persist();}};
try{
 const setup=resolve('approved-exe/MarketplaceIntelligence-Setup.exe');
 evidence.exeSha256=await sha(setup);
 evidence.archives={exe:await sha(resolve('approved-exe.zip')),extension:await sha(resolve('approved-extension.zip'))};
 assert.equal(evidence.archives.exe,'86f096b3a34fc6ff6358501a45027549c24c57eb257e39fd2bcb6eb31431471f');
 assert.equal(evidence.archives.extension,'173554a18c581247d45f3bfce58032464b4604f2ee4419dbf754ebef516e403c');
 mark('install-windows');
 run(setup,['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/CURRENTUSER','/TASKS=','/DIR='+root]);
 mark('compare-installed-extension');
 const extension=join(root,'extension'),manifest=JSON.parse(readFileSync(join(extension,'manifest.json'),'utf8'));
 assert.equal(manifest.version,'4.2.3');
 let matched=0;
 for(const p of readdirSync(resolve('approved-extension'),{recursive:true,withFileTypes:true})){
   if(!p.isFile())continue;
   const source=join(p.parentPath??p.path,p.name);
   const rel=relative(resolve('approved-extension'),source);
   assert.equal(await sha(source),await sha(join(extension,rel)),'Installed extension mismatch: '+rel);
   matched++;
 }
 assert.ok(matched>=8);
 evidence.extension={version:manifest.version,filesMatchingApprovedArtifact:matched};
 mark('boot-installed-service');
 run(join(root,'node.exe'),[join(root,'start-panel.mjs'),'--background']);
 const port=Number(readFileSync(join(data,'port.txt'),'utf8').trim()),origin='http://127.0.0.1:'+port;
 const health=await (await fetch(origin+'/api/health',{signal:AbortSignal.timeout(5000)})).json();assert.equal(health.version,'4.2.3');
 mark('compare-installed-panel');
 for(const [route,name] of [['/app','index.html'],['/app.js','app.js'],['/app.css','app.css']]){
   const res=await fetch(origin+route,{signal:AbortSignal.timeout(5000)});assert.equal(res.status,200);
   assert.ok(Buffer.from(await res.arrayBuffer()).equals(readFileSync(join('packages/local-agent/panel/src',name))),'Installed panel mismatch: '+name);
 }
 const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
 // Native host and browser must see the same disposable LOCALAPPDATA.
 mark('launch-installed-extension');
 context=await chromium.launchPersistentContext(join(work,'profile'),{channel:'chromium',headless:true,env,ignoreDefaultArgs:['--disable-extensions'],args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 // Navigation gate only. Never fulfill/rewrite a marketplace response.
 await context.route('**/*',async route=>{
   const req=route.request();
   if(!req.isNavigationRequest())return route.continue();
   let u;try{u=new URL(req.url());}catch{return route.abort();}
   if(u.origin===origin||u.protocol==='chrome-extension:'||u.protocol==='about:')return route.continue();
   if(evidence.blocked)return route.abort();
   if(!isPublic(u)||!isPublicPath(u)){
     recordBlock('Navigation redirected outside permitted public search/detail scope: '+u.hostname+u.pathname);
     return route.abort();
   }
   return route.continue();
 });
 context.on('response',res=>{
   if(!res.request().isNavigationRequest())return;
   const u=new URL(res.url());if(!isPublic(u))return;
   evidence.navigations.push({url:u.origin+u.pathname,status:res.status()});
   if([401,403,429].includes(res.status()))recordBlock('Public HTTP '+res.status());
 });
 const observe=page=>page.on('domcontentloaded',async()=>{
   try{
     const u=new URL(page.url());if(!isPublic(u))return;
     const observation=await page.evaluate(()=>{
       const title=document.title;
       const header=(document.querySelector('h1')?.innerText||'').slice(0,500);
       const body=(document.body?.innerText||'').slice(0,1800);
       const challenge=!!document.querySelector('iframe[src*="captcha"],iframe[src*="recaptcha"],input[name="captcha"]')||/verifique (que você|se você)|não sou um robô|captcha|access denied|acesso negado|confirme que você é humano/i.test(title+' '+header+' '+body);
       const fields=[...document.querySelectorAll('#root-app table tr,.ui-pdp-specs tr')].filter(e=>e.getClientRects().length).map(e=>(e.innerText||'').trim().slice(0,250)).filter(t=>/^(marca|modelo|tamanho|cor|condição)\b/i.test(t)).slice(0,20);
       const selected=[...document.querySelectorAll('[aria-checked="true"],.ui-pdp-outside_variations__thumbnails__item--SELECTED')].filter(e=>e.getClientRects().length).map(e=>(e.getAttribute('aria-label')||e.innerText||'').slice(0,200)).slice(0,12);
       return {challenge,header,fields,selected,condition:(document.querySelector('.ui-pdp-subtitle')?.innerText||'').slice(0,150)};
     });
     if(observation.challenge){recordBlock('Human verification or access challenge on public page');return;}
     if(u.hostname!=='lista.mercadolivre.com.br')evidence.variantEvidence.push({url:u.origin+u.pathname,...observation});
   }catch{}
 });
 for(const p of context.pages())observe(p);context.on('page',observe);
 mark('locate-extension-worker');
 const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker',{timeout:30000});
 const id=new URL(worker.url()).host;
 const ext=await context.newPage();await ext.goto('chrome-extension://'+id+'/panel/panel.html');
 assert.equal(await ext.locator('#version').innerText(),'v4.2.3');
 mark('local-session');
 const token=(await (await fetch(origin+'/api/token',{headers:{'sec-fetch-site':'same-origin'}})).json()).result.token;
 mark('extension-heartbeat');
 await ext.locator('#manual-port').fill(String(port));await ext.locator('#manual-token').fill(token);await ext.locator('#manual-save').click();
 await ext.waitForFunction(()=>document.querySelector('#manual-out')?.textContent?.includes('sinal de vida confirmado'),{},{timeout:60000});
 const heartbeat=(await (await fetch(origin+'/api/prestart/extension',{headers:{authorization:'Bearer '+token}})).json()).result;
 assert.equal(heartbeat.connected,true);assert.equal(heartbeat.diagnosis.version,'4.2.3');
 evidence.installedHeartbeat=true;
 await ext.locator('#manual-token').fill('');
 mark('open-cockpit');
 const dashboard=await context.newPage();await dashboard.goto(origin+'/app');
 await dashboard.locator('.workspace-directory').waitFor();
 await dashboard.keyboard.press('Control+k');await dashboard.locator('#nav-search').fill('cockpit');await dashboard.locator('#nav-result-items [data-view=exec]').click();
 db=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
 const title='Capacete Norisk Razor Monocolor Preto Fosco 58';
 const bench=dashboard.locator('#cockpit-benchmark-out');
 async function search(ownUrl){
   await dashboard.locator('#cockpit-bench-product').fill(ownUrl?title:title+' | marca: Norisk');
   await dashboard.locator('#cockpit-bench-brand').fill(ownUrl?'Norisk':'');
   await dashboard.locator('#cockpit-bench-own').fill(ownUrl??'');
   const response=dashboard.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='competitor.cockpitBenchmark'&&r.request().postDataJSON()?.payload?.action==='request');
   await dashboard.getByRole('button',{name:'Buscar e analisar',exact:true}).click();
   const queued=await (await response).json();assert.equal(queued.ok,true);
   const jobId=queued.result.id;
   await (context.serviceWorkers()[0]??worker).evaluate(()=>cockpitBenchmarkTick());
   let row;
   for(let i=0;i<190;i++){
     row=db.prepare('SELECT * FROM cockpit_benchmark_jobs WHERE id=?').get(jobId);
     if(['completed','failed'].includes(row?.status))break;
     if(evidence.blocked)break;
     await sleep(1000);
   }
   const result=row?.result_json?JSON.parse(row.result_json):null;
   const summary={jobId,status:row?.status??'not-observed',error:row?.error??null,ownUrl:ownUrl??null,observed:result?.observed??null,brandMismatch:result?.brandMismatch??null,brandUnverified:result?.brandUnverified??null,candidates:result?.candidates?.map(c=>({url:c.url,position:c.position,title:c.title,brand:c.detail?.brand??null,photos:c.detail?.photos??null,soldLabel:c.soldLabel??null,fields:c.detail?.fields??[],condition:c.detail?.condition??null,variant:c.detail?.variant??null}))??[],referenceVerified:result?.own?.brand??null};
   evidence.queries.push(summary);persist();
   assert.ok(!evidence.blocked,evidence.blocked??'');
   assert.equal(row?.status,'completed',row?.error??'No terminal result');
   assert.ok(result.candidates.length>0,'No public detail with verified brand');
   assert.ok(result.observed<=20&&result.candidates.length<=10);
   assert.ok(result.candidates.every(c=>c.detail?.brand?.trim().toLowerCase()==='norisk'));
   const keys=result.candidates.map(c=>listingKey(c.url));
   assert.equal(new Set(keys).size,keys.length);
   assert.equal(new Set(result.candidates.map(c=>c.position)).size,keys.length);
   if(ownUrl)assert.ok(!keys.includes(listingKey(ownUrl)),'Reference listing was duplicated');
   await bench.getByRole('heading',{name:'Referências encontradas'}).waitFor({timeout:20000});
   const actualPositions=await bench.locator('details.cockpit-benchmark-item > summary').allTextContents();
   const rendered=(await bench.innerText());
   assert.match(rendered,/Marca obrigatória na ficha:\s*Norisk/i);
   const positions=result.candidates.map(c=>c.position).sort((a,b)=>a-b);
   const displayed=actualPositions.map(x=>Number(x.match(/posição\s+(\d+)/i)?.[1])).filter(Number.isFinite);
   assert.deepEqual(displayed,positions,'Displayed position order differs from persisted positions');
   if(ownUrl)assert.match(rendered,/Meu anúncio/);
   summary.panelUpdated=true;summary.displayedPositions=displayed;
   await bench.screenshot({path:join(output,ownUrl?'with-reference.png':'without-reference.png')});
   persist();
   return result;
 }
 mark('public-search-without-reference');
 const first=await search(null);
 mark('public-search-with-reference');
 await search(first.candidates[0].url);
 evidence.variantStatus='NOT_CERTIFIED: existing cockpit result does not persist explicit size, color and condition; DOM observations are separate and do not authorize price comparisons';
 evidence.status='PUBLIC_COLLECTION_AND_REFERENCE_EXCLUSION_PASS_VARIANT_PENDING';
}catch(error){
 evidence.status=evidence.blocked?'BLOCKED_PUBLIC_ACCESS':'NOT_VERIFIED';
 evidence.phase=phase;
 evidence.error=String(error?.message??error).slice(0,500);
 // Do not emit credentials or browser call logs: only the failure phase, class and sanitized first line.
 const message=String(error?.message??error).split(/\r?\n/)[0].replace(/[A-Za-z0-9_+/=-]{32,}/g,'[redacted]').slice(0,300);
 console.error('COCKPIT_LIVE_FAILURE '+JSON.stringify({phase,type:error?.name??'Error',message}));
 process.exitCode=1;
}finally{
 persist();
 try{db?.close();await context?.close();}finally{
   try{if(existsSync(join(root,'node.exe')))await windowsQuiesce(root);}finally{
     try{if(existsSync(root)){const uninstaller=readdirSync(root).find(n=>/^unins\d+\.exe$/i.test(n));if(uninstaller)run(join(root,uninstaller),['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART']);}}finally{rmSync(work,{recursive:true,force:true,maxRetries:20,retryDelay:250});}
   }
 }
 console.log('COCKPIT_PUBLIC_ML_EVIDENCE '+JSON.stringify({status:evidence.status,queries:evidence.queries.length,blocked:evidence.blocked,installedHeartbeat:evidence.installedHeartbeat??false,variantStatus:evidence.variantStatus??null}));
}
