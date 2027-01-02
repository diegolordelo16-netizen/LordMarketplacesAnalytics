/** Local synthetic UI evidence: executive filters, refresh, personalization and forecast. */
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,existsSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const data=mkdtempSync(join(tmpdir(),'lord-b21-'));
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{
 env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']
});
child.stdout.resume();child.stderr.resume();
let browser,db;const scenarios=[];
const check=async(id,scenario,fn)=>{
 try{scenarios.push({controlIds:[id],scenario,result:'PASS',evidence:await fn()});}
 catch(error){scenarios.push({controlIds:[id],scenario,result:'FAIL',reason:String(error)});throw error;}
};
try{
 const portFile=join(data,'port.txt');
 for(let i=0;i<150&&!existsSync(portFile);i++){if(child.exitCode!==null)throw Error('Service exited');await sleep(200);}
 assert.ok(existsSync(portFile));
 db=new DatabaseSync(join(data,'marketplace-intelligence.db'));db.exec('PRAGMA busy_timeout=5000');
 const account='b21-synthetic',listing='b21-listing',now=new Date().toISOString();
 db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
 .run(account,'mercado_livre','b21-seller','Fixture B21','b21-synthetic',1,1,1,now,now);
 db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
 .run(listing,account,'mercado_livre','MLB21000001','Anúncio sintético B21','ACTIVE',now,now);
 const insert=db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,quality_score) VALUES(?,?,?,?,?,?,?,?)');
 for(let i=0;i<8;i++){
  const at=new Date(Date.now()-(1+i*7)*86400000).toISOString();
  insert.run('b21-'+i,listing,account,at,at,JSON.stringify({gmv:100+i*10,orders:10+i,visits:100+i*10}),'F_USER_INPUT',.55);
 }
 browser=await chromium.launch({headless:true,...(process.env.LORD_CHROMIUM_EXECUTABLE?{executablePath:process.env.LORD_CHROMIUM_EXECUTABLE}:{})});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const origin='http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'));
 await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await page.goto(origin+'/app');
 const ready=async()=>{await page.locator('.workspace-directory').waitFor({timeout:20000});await page.locator('#account').selectOption(account);await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();};
 await ready();
 await check('exec:009','Select complete comparison window',async()=>{
  await page.locator('#exec-compare-days').selectOption('30');assert.equal(await page.locator('#exec-compare-days').inputValue(),'30');return {days:30};
 });
 await check('exec:012','Apply comparison filter and retain it after render',async()=>{
  await page.locator('[data-act="exec-filter"]').click();await page.locator('#exec-compare-days').waitFor();
  assert.equal(await page.locator('#exec-compare-days').inputValue(),'30');
  assert.match(await page.locator('[data-exec-widget="diagnostics"]').innerText(),/30 dias completos/);return {appliedDays:30};
 });
 await check('exec:018','Refresh local command center',async()=>{
  const response=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='control.health.get');
  await page.locator('[data-pulse-refresh]').click();assert.equal((await response).status(),200);
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
  assert.equal(await page.locator('.lord-pulse-item').count(),7);return {localCards:7};
 });
 await check('exec:047','Open customization and persist theme accent for local user',async()=>{
  await page.locator('[data-custom="open"]').click();assert.equal(await page.locator('[data-custom="open"]').getAttribute('aria-expanded'),'true');
  await page.locator('[data-custom="accent"]').selectOption('violet');
  const response=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='ui.preferences.set');
  await page.locator('[data-custom="save"]').click();const body=await (await response).json();assert.equal(body.ok,true,JSON.stringify(body));
  await page.reload();await ready();await page.locator('[data-custom="open"]').click();
  assert.equal(await page.locator('[data-custom="accent"]').inputValue(),'violet');return {accent:'violet',restored:true};
 });
 await check('exec:072','Select orders as forecast metric',async()=>{
  await page.locator('#fcst-metric').selectOption('orders');assert.equal(await page.locator('#fcst-metric').inputValue(),'orders');return {metric:'orders'};
 });
 await check('exec:073','Select two-week forecast horizon',async()=>{
  await page.locator('#fcst-horizon').selectOption('14');assert.equal(await page.locator('#fcst-horizon').inputValue(),'14');return {days:14};
 });
 await check('exec:074','Calculate scoped forecast using eight synthetic weeks',async()=>{
  const response=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='forecast.run');
  await page.locator('[data-act="forecast-run"]').click();const res=await response,body=await res.json();
  assert.equal(body.ok,true,JSON.stringify(body));assert.deepEqual(res.request().postDataJSON().payload,{accountId:account,metric:'orders',horizonDays:14});
  await page.locator('#forecast-out table tbody tr').first().waitFor();assert.equal(await page.locator('#forecast-out table tbody tr').count(),2);
  const row=db.prepare('SELECT account_id,metric,horizon_days FROM forecast_runs ORDER BY rowid DESC LIMIT 1').get();
  assert.equal(row.account_id,account);assert.equal(row.metric,'orders');assert.equal(row.horizon_days,14);
  return {account,metric:row.metric,horizonDays:row.horizon_days,renderedWeeks:2};
 });
}finally{
 writeFileSync(join(output,'batch21-control-evidence.json'),JSON.stringify({synthetic:true,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios},null,2));
 await browser?.close();db?.close();
 if(child.exitCode===null){child.kill();for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill('SIGKILL');}
 rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
