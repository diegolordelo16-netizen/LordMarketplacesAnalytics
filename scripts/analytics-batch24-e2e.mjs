/** Local-only browser validation of Lord Profit scenario controls. */
import assert from 'node:assert/strict';
import {readFileSync,existsSync,mkdirSync,writeFileSync,rmSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const data=mkdtempSync(join(tmpdir(),'lord-b24-')),out=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(out,{recursive:true});
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']});
child.stdout.resume();child.stderr.resume();
let browser,db;const scenarios=[];
async function check(index,scenario,fn){
 const id='finance:'+String(index).padStart(3,'0');
 try{const evidence=await fn();scenarios.push({controlIds:[id],scenario,result:'PASS',evidence});}
 catch(error){scenarios.push({controlIds:[id],scenario,result:'FAIL',reason:String(error)});throw error;}
}
try{
 const portFile=join(data,'port.txt');
 for(let i=0;i<150&&!existsSync(portFile);i++){if(child.exitCode!==null)throw Error('Service exited');await sleep(200);}
 assert.ok(existsSync(portFile));
 db=new DatabaseSync(join(data,'marketplace-intelligence.db'));db.exec('PRAGMA busy_timeout=5000');
 const account='b24-synthetic',other='b24-other',now=new Date().toISOString();
 const acc=db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
 acc.run(account,'mercado_livre','b24-seller','Fixture B24','b24-synthetic',1,1,1,now,now);
 acc.run(other,'shopee','b24-other-seller','Outra fixture B24','b24-other',1,1,1,now,now);
 browser=await chromium.launch({headless:true,...(process.env.LORD_CHROMIUM_EXECUTABLE?{executablePath:process.env.LORD_CHROMIUM_EXECUTABLE}:{})});
 const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
 const origin='http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'));
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.goto(origin+'/app');await page.locator('.workspace-directory').waitFor({timeout:20000});
 await page.locator('#account').selectOption(account);await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 await page.locator('#nav-groups [data-view="finance"]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
 await page.locator('#view[data-render-view="finance"][data-render-state="ready"]').waitFor();
 const form=page.locator('#lord-profit-form'),status=form.locator('[data-profit-status]');
 await form.locator('[name="sku"]').fill('B24-SYNTHETIC');
 await form.locator('[name="commission"]').fill('19');
 await form.locator('[name="fixedFee"]').fill('0');
 await check(22,'Simulation renders results and enables actions',async()=>{
  await form.locator('button[type="submit"]').click();
  assert.match(await status.textContent(),/Cenário calculado/);
  assert.ok(await form.locator('[data-profit-results] tr').count()>10);
  assert.equal(await form.locator('[data-profit-save]').isEnabled(),true);
  assert.equal(await form.locator('[data-profit-export]').isEnabled(),true);
  return {resultRows:await form.locator('[data-profit-results] tr').count(),remoteWrite:false};
 });
 await check(23,'Scenario saves per selected account in browser storage',async()=>{
  await form.locator('[data-profit-save]').click();
  assert.match(await status.textContent(),/salvo neste navegador/);
  const saved=await page.evaluate(([a,b])=>[localStorage.getItem('lord-profit:v1:'+encodeURIComponent(a)),localStorage.getItem('lord-profit:v1:'+encodeURIComponent(b))],[account,other]);
  assert.equal(JSON.parse(saved[0]).sku,'B24-SYNTHETIC');assert.equal(saved[1],null);
  return {accountScoped:true,sku:JSON.parse(saved[0]).sku};
 });
 await check(24,'Restore repopulates saved scenario and recalculates',async()=>{
  await form.locator('[name="sku"]').fill('UNSAVED');
  assert.equal(await form.locator('[data-profit-save]').isDisabled(),true);
  await form.locator('[data-profit-restore]').click();
  assert.equal(await form.locator('[name="sku"]').inputValue(),'B24-SYNTHETIC');
  assert.match(await status.textContent(),/Cenário calculado/);
  return {restored:true,recalculated:true};
 });
 await check(25,'CSV export contains the scenario and calculated metrics',async()=>{
  const pending=page.waitForEvent('download');await form.locator('[data-profit-export]').click();
  const download=await pending;assert.equal(download.suggestedFilename(),'lord-profit-cenario.csv');
  const stream=await download.createReadStream();assert.ok(stream);
  let csv='';for await(const chunk of stream)csv+=chunk.toString('utf8');
  assert.ok(csv.includes('B24-SYNTHETIC')&&csv.includes('Contribuição por venda direta'));
  return {filename:download.suggestedFilename(),containsScenario:true,containsMetrics:true};
 });
}finally{
 writeFileSync(join(out,'batch24-control-evidence.json'),JSON.stringify({synthetic:true,commercialStoreTested:false,scenarios},null,2));
 await browser?.close();db?.close();
 if(child.exitCode===null){child.kill();for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill('SIGKILL');}
 rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
