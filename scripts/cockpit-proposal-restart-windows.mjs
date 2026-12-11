/** Real installed Cockpit and fresh Chromium sessions; fixture only. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
assert.equal(process.platform,'win32');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.ok(process.env.LORD_PLAYWRIGHT_MODULE);
const [base,output,phase]=process.argv.slice(2);
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(output&&['create','recover'].includes(phase));
mkdirSync(output,{recursive:true});
const file=join(output,'installed-proposal-before.json');
const module='ci-autoupgrade-restart-fixture';
const diff=['diff --git a/fixture.txt b/fixture.txt','--- a/fixture.txt','+++ b/fixture.txt','@@ -1 +1 @@','-before','+after',''].join('\n');
const checksum=createHash('sha256').update(diff).digest('hex');
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const browser=await chromium.launch({headless:true,timeout:25000});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(20000);
 await page.goto(base+'/app');
 await page.locator('.workspace-directory').waitFor();
 await page.getByRole('button',{name:'Buscar módulo',exact:true}).click();
 await page.locator('#nav-search').fill('Administração');
 await page.locator('#nav-result-items [data-view=admin]').click();
 await page.locator('#view[data-render-view=admin][data-render-state=ready]').waitFor();
 const row=page.locator('tr').filter({has:page.getByText(module,{exact:true})});
 if(phase==='create'){
  assert.equal(await row.count(),0);
  await page.locator('#au-mod').fill(module);
  await page.locator('#au-sym').fill('Proposta fictícia de homologação; nunca aplicar');
  await page.locator('#au-local-diff').fill(diff);
  page.once('dialog',d=>d.dismiss());
  await page.getByRole('button',{name:'Registrar proposta local',exact:true}).click();
  assert.equal(await row.count(),0);
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'Registrar proposta local',exact:true}).click();
 }
 await row.waitFor();
 assert.equal(await row.count(),1);
 assert.ok((await row.textContent()).includes('PROPOSTO'));
 const review=row.getByRole('button',{name:'Revisar diff',exact:true});
 const id=await review.getAttribute('data-id');
 assert.match(id,/^[0-9a-f-]{36}$/i);
 await review.click();
 const patch=page.locator('#au-out textarea');
 await patch.waitFor();
 const actual=await patch.inputValue();
 assert.equal(actual,diff);
 assert.equal(await patch.evaluate(el=>el.readOnly),true);
 assert.equal(createHash('sha256').update(actual).digest('hex'),checksum);
 const evidence={phase,id,diff:actual,checksum,status:'PROPOSTO',readonly:true,rows:1,browser:'Chromium',installedWindows:true,fixture:true};
 if(phase==='create')writeFileSync(file,JSON.stringify(evidence,null,2));
 else{
  const before=JSON.parse(readFileSync(file,'utf8'));
  for(const k of ['id','diff','checksum','status','readonly','rows'])assert.deepEqual(evidence[k],before[k],k);
  writeFileSync(join(output,'installed-proposal-restart.json'),JSON.stringify({...evidence,browserReopened:true,passed:true},null,2));
 }
 await patch.screenshot({path:join(output,'installed-proposal-'+phase+'.png'),timeout:10000});
 console.log('INSTALLED_PROPOSAL_'+phase.toUpperCase()+' PASS '+id);
}finally{await browser.close();}
