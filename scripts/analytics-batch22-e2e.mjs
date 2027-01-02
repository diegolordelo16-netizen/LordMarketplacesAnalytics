/** Synthetic, local-only price corridor control evidence. No marketplace writes. */
import assert from 'node:assert/strict';
import {readFileSync,existsSync,mkdirSync,writeFileSync,rmSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const data=mkdtempSync(join(tmpdir(),'lord-b22-')),out=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(out,{recursive:true});
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{
 env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']
});
child.stdout.resume();child.stderr.resume();
let browser;const scenarios=[];
async function check(id,scenario,fn){
 try{scenarios.push({controlIds:[id],scenario,result:'PASS',evidence:await fn()});}
 catch(error){scenarios.push({controlIds:[id],scenario,result:'FAIL',reason:String(error)});throw error;}
}
try{
 const portFile=join(data,'port.txt');
 for(let i=0;i<150&&!existsSync(portFile);i++){if(child.exitCode!==null)throw Error('Service exited');await sleep(200);}
 assert.ok(existsSync(portFile));
 browser=await chromium.launch({headless:true,...(process.env.LORD_CHROMIUM_EXECUTABLE?{executablePath:process.env.LORD_CHROMIUM_EXECUTABLE}:{})});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const origin='http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'));
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.goto(origin+'/app');await page.locator('.workspace-directory').waitFor({timeout:20000});
 await page.locator('#nav-groups [data-view="pricing"]').evaluate(el=>{el.closest('details')?.setAttribute('open','');el.click();});
 await page.locator('#view[data-render-view="pricing"][data-render-state="ready"]').waitFor();
 const fields=[['pr-cost','100','110'],['pr-min','15','20'],['pr-comm','16','17'],['pr-fixed','5','6'],
 ['pr-tax','6','7'],['pr-ship','0','10'],['pr-comp','180','160'],['pr-cur','200','190']];
 for(const [id,initial] of fields)await page.locator('#'+id).fill(initial);
 const calc=async()=>{
  await page.locator('[data-act="price-calc"]').click();
  return page.locator('#price-out .kpi').allTextContents();
 };
 const baseline=await calc();assert.match(baseline[0],/166,67/);
 for(const [i,[id,initial,changed]] of fields.entries()){
  await check('pricing:'+String(i).padStart(3,'0'),'Independent price input '+id,async()=>{
   await page.locator('#'+id).fill(changed);const result=await calc();
   const kpi=i===6?2:i===7?1:0;assert.notEqual(result[kpi],baseline[kpi],id+' must affect corresponding KPI');
   assert.equal(await page.locator('#'+id).inputValue(),changed);
   await page.locator('#'+id).fill(initial);
   return {field:id,input:changed,affectedKpi:kpi,display:result[kpi]};
  });
 }
 await check('pricing:008','Calculate impossible margin and warn below floor',async()=>{
  await page.locator('#pr-min').fill('90');let result=await calc();assert.match(result[0],/impossível/);
  await page.locator('#pr-min').fill('15');await page.locator('#pr-cur').fill('100');
  result=await calc();assert.match(await page.locator('#price-out .note').innerText(),/abaixo do piso/);
  return {impossibleMargin:true,belowFloorWarning:true,localOnly:true};
 });
}finally{
 writeFileSync(join(out,'batch22-control-evidence.json'),JSON.stringify({synthetic:true,commercialStoreTested:false,scenarios},null,2));
 await browser?.close();
 if(child.exitCode===null){child.kill();for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill('SIGKILL');}
 rmSync(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
