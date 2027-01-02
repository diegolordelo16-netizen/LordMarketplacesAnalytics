/** Synthetic, isolated UI evidence for personal opportunity review. No marketplace access. */
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,existsSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const data=mkdtempSync(join(tmpdir(),'lord-b20-'));
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{
 env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']
});
child.stdout.resume();child.stderr.resume();
let browser,db;
const scenarios=[];
const check=async(id,scenario,fn)=>{
 try{scenarios.push({controlIds:[id],scenario,result:'PASS',evidence:await fn()});}
 catch(error){scenarios.push({controlIds:[id],scenario,result:'FAIL',reason:String(error)});throw error;}
};
try{
 const portFile=join(data,'port.txt');
 for(let i=0;i<150&&!existsSync(portFile);i++){if(child.exitCode!==null)throw Error('Service exited');await sleep(200);}
 assert.ok(existsSync(portFile));
 db=new DatabaseSync(join(data,'marketplace-intelligence.db'));
 db.exec('PRAGMA busy_timeout=5000');
 const account='b20-synthetic',rec='b20-opportunity',now=new Date().toISOString();
 db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
  .run(account,'mercado_livre','b20-seller','Fixture B20','b20-synthetic',1,1,1,now,now);
 db.prepare('INSERT INTO agent_runs(id,agent_key,account_id,started_at,status) VALUES(?,?,?,?,?)')
  .run('b20-run','seo_demand',account,now,'OK');
 db.prepare('INSERT INTO agent_recommendations(id,agent_run_id,account_id,diagnosis,evidence_json,confidence,status,created_at) VALUES(?,?,?,?,?,?,?,?)')
  .run(rec,'b20-run',account,'Oportunidade sintética B20','[]',.8,'PROPOSTA',now);
 browser=await chromium.launch({headless:true,...(process.env.LORD_CHROMIUM_EXECUTABLE?{executablePath:process.env.LORD_CHROMIUM_EXECUTABLE}:{})});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const origin='http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'));
 await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await page.goto(origin+'/app');
 const ready=async()=>{
  await page.locator('.workspace-directory').waitFor({timeout:20000});
  await page.locator('#account').selectOption(account);
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 };
 await ready();
 const card=page.locator('.lord-opportunity').filter({hasText:'Oportunidade sintética B20'});
 const open=async()=>{await card.getByText('Classificação pessoal',{exact:true}).click();};
 const field=name=>card.locator('[data-opp-field="'+name+'"]');
 await open();
 const dimensions=[['exec:033','priority','HIGH'],['exec:034','urgency','MEDIUM'],
  ['exec:035','complexity','LOW'],['exec:036','risk','HIGH'],['exec:037','effort','MEDIUM']];
 for(const [id,name,value] of dimensions)await check(id,'Select personal '+name,async()=>{
  await field(name).selectOption(value);assert.equal(await field(name).inputValue(),value);
  return {field:name,value};
 });
 await check('exec:038','Enter personal category',async()=>{
  await field('category').fill('Categoria B20');assert.equal(await field('category').inputValue(),'Categoria B20');
  return {category:'Categoria B20'};
 });
 await check('exec:039','Save classification to scoped local storage and restore',async()=>{
  const response=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='agent.opportunity.classify');
  await card.getByRole('button',{name:'Salvar classificação',exact:true}).click();
  const res=await response,body=await res.json();assert.equal(body.ok,true,JSON.stringify(body));
  assert.equal(res.request().postDataJSON().payload.accountId,account);
  const saved=db.prepare('SELECT value_json FROM settings WHERE key LIKE ?').get('%:'+rec);
  assert.ok(saved);const value=JSON.parse(saved.value_json);
  for(const [,name,level] of dimensions)assert.equal(value[name],level);
  assert.equal(value.category,'Categoria B20');
  await page.reload();await ready();await open();
  for(const [,name,level] of dimensions)assert.equal(await field(name).inputValue(),level);
  assert.equal(await field('category').inputValue(),'Categoria B20');
  return {account,classification:value,restored:true};
 });
 await check('exec:040','Discard unsaved category without changing stored classification',async()=>{
  const saved=()=>db.prepare('SELECT value_json FROM settings WHERE key LIKE ?').get('%:'+rec).value_json;
  const audit=()=>db.prepare("SELECT count(*) n FROM audit_log WHERE action='OPPORTUNITY_CLASSIFIED' AND entity_id=?").get(rec).n;
  const before=saved(),writes=audit();
  await field('category').fill('Rascunho descartado');
  await card.getByRole('button',{name:'Descartar alterações',exact:true}).click();
  await open();assert.equal(await field('category').inputValue(),'Categoria B20');
  assert.equal(saved(),before);assert.equal(audit(),writes);
  return {restoredCategory:'Categoria B20',noWrite:true};
 });
 for(const [id,label,decision] of [['exec:041','Aceitar','ACEITO'],['exec:042','Adiar','ADIADO'],['exec:043','Rejeitar','REJEITADO']]){
  await check(id,'Record synthetic feedback '+decision,async()=>{
   page.once('dialog',d=>d.accept('Motivo sintético '+decision));
   const response=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='agent.feedback');
   await card.getByRole('button',{name:label,exact:true}).click();
   const res=await response,body=await res.json();assert.equal(body.ok,true,JSON.stringify(body));
   assert.equal(res.request().postDataJSON().payload.decision,decision);
   const row=db.prepare('SELECT decision,reason FROM human_feedback WHERE recommendation_id=? ORDER BY rowid DESC LIMIT 1').get(rec);
   assert.equal(row.decision,decision);assert.equal(row.reason,'Motivo sintético '+decision);
   return {decision,localOnly:true};
  });
 }
}finally{
 writeFileSync(join(output,'batch20-control-evidence.json'),JSON.stringify({synthetic:true,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios},null,2));
 await browser?.close();db?.close();
 if(child.exitCode===null){child.kill();for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill('SIGKILL');}
 rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
