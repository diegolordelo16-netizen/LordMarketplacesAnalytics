/** Isolated market snapshot and opportunity controls. Synthetic SQLite only. */
import assert from 'node:assert/strict';
import {readFileSync,existsSync,mkdirSync,writeFileSync,rmSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const data=mkdtempSync(join(tmpdir(),'lord-b23-')),out=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(out,{recursive:true});
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{
 env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']
});
child.stdout.resume();child.stderr.resume();
let browser,db;const scenarios=[];
async function check(id,scenario,fn){
 try{scenarios.push({controlIds:[id],scenario,result:'PASS',evidence:await fn()});}
 catch(error){scenarios.push({controlIds:[id],scenario,result:'FAIL',reason:String(error)});throw error;}
}
try{
 const portFile=join(data,'port.txt');
 for(let i=0;i<150&&!existsSync(portFile);i++){if(child.exitCode!==null)throw Error('Service exited');await sleep(200);}
 assert.ok(existsSync(portFile));
 db=new DatabaseSync(join(data,'marketplace-intelligence.db'));db.exec('PRAGMA busy_timeout=5000');
 const account='b23-synthetic',other='b23-other',now=new Date().toISOString();
 const acc=db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
 acc.run(account,'mercado_livre','b23-seller','Fixture B23','b23-synthetic',1,1,1,now,now);
 acc.run(other,'shopee','b23-other-seller','Outra fixture B23','b23-other',1,1,1,now,now);
 browser=await chromium.launch({headless:true,...(process.env.LORD_CHROMIUM_EXECUTABLE?{executablePath:process.env.LORD_CHROMIUM_EXECUTABLE}:{})});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const origin='http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'));
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.goto(origin+'/app');await page.locator('.workspace-directory').waitFor({timeout:20000});
 await page.locator('#account').selectOption(account);await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 await page.locator('#nav-groups [data-view="market"]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
 await page.locator('#view[data-render-view="market"][data-render-state="ready"]').waitFor();
 await check('market:000','Marketplace is derived from selected account and cannot be edited',async()=>{
  const el=page.locator('#mk-mp');assert.equal(await el.inputValue(),'mercado_livre');assert.equal(await el.getAttribute('readonly'),'');
  return {account,marketplace:'mercado_livre',readOnly:true};
 });
 const fields=[['mk-cat','Categoria B23'],['mk-min','0'],['mk-med','85.50'],['mk-max','150'],['mk-count','3'],['mk-evidence','Relatório sintético B23'],
 ['op-term','Nicho B23'],['op-demand','0'],['op-comp','42'],['op-margin','-5'],['op-evidence','Premissas sintéticas B23']];
 for(const [id,v] of fields)await page.locator('#'+id).fill(v);
 const req=async(action,method)=>{
  const pending=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method===method);
  await page.locator('[data-act="'+action+'"]').click();const res=await pending;return {body:await res.json(),payload:res.request().postDataJSON().payload};
 };
 await page.locator('#mk-min').fill('200');
 const invalid=await req('mk-snapshot','market.categorySnapshot.record');
 assert.equal(invalid.body.ok,false);assert.equal(db.prepare('SELECT count(*) n FROM category_snapshots WHERE account_id=?').get(account).n,0);
 await page.locator('#mk-min').fill('0');
 const snap=await req('mk-snapshot','market.categorySnapshot.record');
 assert.equal(snap.body.ok,true,JSON.stringify(snap.body));assert.equal(snap.body.result.ok,true);
 const sid=snap.body.result.id;await page.locator('#mk-result').getByText('Registrado localmente:',{exact:false}).waitFor();
 const row=db.prepare('SELECT * FROM category_snapshots WHERE id=?').get(sid),m=JSON.parse(row.data_json);
 for(const [id,name,actual,expected] of [
  ['market:001','category',row.category,'Categoria B23'],['market:002','minPriceCents',m.minPriceCents,0],
  ['market:003','medianPriceCents',m.medianPriceCents,8550],['market:004','maxPriceCents',m.maxPriceCents,15000],
  ['market:005','observedListings',m.observedListings,3],['market:006','evidenceRef',m.evidenceRef,'Relatório sintético B23']]){
  await check(id,'Snapshot field '+name+' persisted',async()=>{assert.equal(actual,expected);return {field:name,value:actual};});
 }
 await check('market:007','Reject inconsistent prices; record scoped snapshot with audit',async()=>{
  assert.equal(row.account_id,account);assert.equal(row.source_class,'F_USER_INPUT');
  assert.equal(db.prepare('SELECT count(*) n FROM category_snapshots WHERE account_id=?').get(other).n,0);
  const audit=db.prepare("SELECT actor_user_id,correlation_id FROM audit_log WHERE entity_id=? AND action='MARKET_CATEGORY_RECORD'").get(sid);
  assert.ok(audit?.actor_user_id&&audit.correlation_id);assert.equal(snap.payload.confirmed,true);
  return {id:sid,invalidRejected:true,accountScoped:true,audit:true};
 });
 const opp=await req('op-add','market.opportunity.record');
 assert.equal(opp.body.ok,true,JSON.stringify(opp.body));assert.equal(opp.body.result.ok,true);
 const oid=opp.body.result.id;await page.locator('#op-result').getByText('Registrado localmente:',{exact:false}).waitFor();
 const orow=db.prepare('SELECT * FROM product_opportunities WHERE id=?').get(oid),e=JSON.parse(orow.validation_plan_json);
 for(const [id,name,actual,expected] of [
  ['market:008','term',orow.term,'Nicho B23'],['market:009','demand',e.demand,0],
  ['market:010','competition',e.competition,42],['market:011','marginPct',e.marginPct,-5],
  ['market:012','evidenceRef',e.evidenceRef,'Premissas sintéticas B23']]){
  await check(id,'Opportunity field '+name+' persisted',async()=>{assert.equal(actual,expected);return {field:name,value:actual};});
 }
 await check('market:013','Manual opportunity remains unverified and isolated',async()=>{
  const score=db.prepare('SELECT score,confidence FROM opportunity_scores WHERE product_opportunity_id=?').get(oid);
  assert.equal(orow.account_id,account);assert.equal(e.classification,'MANUAL_UNVERIFIED');
  assert.equal(score.score,null);assert.equal(score.confidence,null);
  assert.equal(db.prepare('SELECT count(*) n FROM product_opportunities WHERE account_id=?').get(other).n,0);
  const audit=db.prepare("SELECT actor_user_id,correlation_id FROM audit_log WHERE entity_id=? AND action='MARKET_OPPORTUNITY_RECORD'").get(oid);
  assert.ok(audit?.actor_user_id&&audit.correlation_id);return {id:oid,score:null,accountScoped:true,audit:true};
 });
}finally{
 writeFileSync(join(out,'batch23-control-evidence.json'),JSON.stringify({synthetic:true,commercialStoreTested:false,scenarios},null,2));
 await browser?.close();db?.close();
 if(child.exitCode===null){child.kill();for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill('SIGKILL');}
 rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
