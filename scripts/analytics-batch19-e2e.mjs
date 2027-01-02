/** Synthetic, local-only UI evidence for historical chart controls. No marketplace credentials. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const data=mkdtempSync(join(tmpdir(),'lord-b19-'));
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{
  env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']
});
child.stdout.resume();child.stderr.resume();
let browser;
const scenarios=[];
const check=async(controlIds,scenario,fn)=>{
  try{scenarios.push({controlIds,scenario,result:'PASS',evidence:await fn()});}
  catch(error){scenarios.push({controlIds,scenario,result:'FAIL',reason:String(error)});throw error;}
};
try{
  const portFile=join(data,'port.txt');
  for(let i=0;i<150&&!existsSync(portFile);i++){if(child.exitCode!==null)throw Error('Service exited');await sleep(200);}
  assert.ok(existsSync(portFile));
  const db=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  const account='b19-synthetic',listing='b19-listing',now=new Date().toISOString();
  const date=days=>new Date(Date.now()-days*86400000).toISOString();
  const samples=[{days:12,gmv:120,orders:2,visits:30},{days:2,gmv:480,orders:7,visits:90}];
  try{
    db.exec('PRAGMA busy_timeout=5000');
    db.prepare('INSERT INTO accounts (id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(account,'mercado_livre','b19-seller','Fixture B19','b19-synthetic',1,1,1,now,now);
    db.prepare('INSERT INTO listings(id,account_id,marketplace,external_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(listing,account,'mercado_livre','MLB19000001','Anúncio sintético B19','ACTIVE',now,now);
    const insert=db.prepare('INSERT INTO listing_snapshots(id,listing_id,account_id,captured_at,reference_at,metrics_json,source_class,quality_score) VALUES(?,?,?,?,?,?,?,?)');
    for(const s of samples)insert.run('b19-'+s.days,listing,account,date(s.days),date(s.days),JSON.stringify({gmv:s.gmv,orders:s.orders,visits:s.visits}),'F_USER_INPUT',.55);
  }finally{db.close();}
  browser=await chromium.launch({headless:true,...(process.env.LORD_CHROMIUM_EXECUTABLE?{executablePath:process.env.LORD_CHROMIUM_EXECUTABLE}:{})});
  const page=await browser.newPage({acceptDownloads:true,viewport:{width:1440,height:1000}});
  await page.goto('http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'))+'/app');
  await page.locator('.workspace-directory').waitFor({timeout:20000});
  await page.locator('#account').selectOption(account);
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
  await check(['exec:048'],'Metric selector renders exact observed orders',async()=>{
    await page.locator('#history-metric').selectOption('orders');
    await page.locator('#history-chart-mode').selectOption('table');
    const rows=page.locator('#history-chart tbody tr');
    await rows.first().waitFor();assert.equal(await rows.count(),2);
    const values=await rows.allTextContents();assert.match(values[0],/2/);assert.match(values[1],/7/);
    return {metric:'orders',values};
  });
  await check(['exec:049'],'Visualization changes without changing the observed values',async()=>{
    await page.locator('#history-chart-mode').selectOption('sparkline');
    assert.equal(await page.locator('#history-chart svg circle').count(),2);
    await page.locator('#history-chart-mode').selectOption('table');
    assert.equal(await page.locator('#history-chart tbody tr').count(),2);
    return {sparklinePoints:2,tableRows:2};
  });
  await check(['exec:050'],'Seven-day zoom removes older observation',async()=>{
    await page.locator('#history-zoom').selectOption('7');
    assert.equal(await page.locator('#history-chart tbody tr').count(),1);
    assert.match(await page.locator('#history-chart tbody tr').innerText(),/7/);
    return {zoomDays:7,rows:1};
  });
  await check(['exec:051'],'CSV export reflects selected metric and zoom',async()=>{
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-act=history-csv]').click()]);
    const csv=readFileSync(await download.path(),'utf8').replace(/^\uFEFF/,'');
    assert.match(csv,/metrica;valor_bruto/);assert.match(csv,/;orders;7/);assert.doesNotMatch(csv,/;orders;2/);
    return {filename:download.suggestedFilename(),rows:csv.trim().split(/\r?\n/).length-1};
  });
  await check(['exec:052'],'JSON export preserves account, selected metric and scoped points',async()=>{
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-act=history-export]').click()]);
    const json=JSON.parse(readFileSync(await download.path(),'utf8'));
    assert.equal(json.accountId,account);assert.equal(json.metric,'orders');assert.equal(json.points.length,1);assert.equal(json.points[0].value,7);
    return {filename:download.suggestedFilename(),accountId:json.accountId,points:json.points};
  });
}finally{
  writeFileSync(join(output,'batch19-control-evidence.json'),JSON.stringify({synthetic:true,commercialStoreTested:false,physicalMicrophoneTested:false,scenarios},null,2));
  await browser?.close();
  if(child.exitCode===null){child.kill();for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill('SIGKILL');}
  rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
