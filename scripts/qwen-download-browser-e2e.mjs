/** Windows: click the actual dashboard download control, then verify files independently. */
import assert from 'node:assert/strict';
import {existsSync,readFileSync,mkdirSync,createReadStream,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
const data=process.env.LORD_QWEN_DATA_DIR;
assert.ok(data&&process.env.LORD_PLAYWRIGHT_MODULE);
assert.ok(!existsSync(join(data,'models','qwen35')),'pilot must start without optional package');
assert.ok(!existsSync('dist/local-agent/vision/lord-qwen'),'no runtime in built app');
mkdirSync(data,{recursive:true});
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']});
child.stdout.resume();child.stderr.resume();
let browser;
try{
 const portFile=join(data,'port.txt');
 for(let i=0;i<150&&!existsSync(portFile);i++){assert.equal(child.exitCode,null);await sleep(200);}
 assert.ok(existsSync(portFile));
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'))+'/app');
 await page.locator('.workspace-directory').waitFor();
 await page.keyboard.press('Control+k');
 await page.locator('#nav-search').fill('Lord Control Center');
 await page.locator('#nav-result-items [data-view=controlCenter]').click();
 const button=page.locator('[data-act=qwen-download]');
 await button.waitFor();assert.ok(await button.isEnabled());
 assert.ok(!existsSync(join(data,'models','qwen35')),'app must render without package');
 page.on('dialog',d=>d.accept());
 const response=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='qwen.model.download');
 await button.click();
 const started=await (await response).json();assert.equal(started.ok,true);assert.equal(started.result.ok,true);
 let status,lastProgress=Date.now(),lastKey='',lastLog=0;
 const deadline=Date.now()+55*60000;
 const evidenceDir=resolve(process.env.LORD_UI_ARTIFACTS||'cockpit-windows-evidence');
 mkdirSync(evidenceDir,{recursive:true});
 while(Date.now()<deadline){
  await sleep(5000);
  const res=page.waitForResponse(r=>r.url().endsWith('/api/ipc')&&r.request().postDataJSON()?.method==='qwen.model.status');
  await page.locator('[data-act=qwen-refresh]').click();
  status=(await (await res).json()).result;
  const now=Date.now(),key=JSON.stringify([status?.phase,status?.bytes]);
  if(key!==lastKey){lastKey=key;lastProgress=now;}
  if(now-lastLog>=30000||status?.state!=='DOWNLOADING'){
   lastLog=now;
   const progress={state:status?.state,phase:status?.phase,bytes:status?.bytes,error:status?.error??null};
   writeFileSync(join(evidenceDir,'qwen-download-progress.json'),JSON.stringify(progress,null,2));
   console.log('QWEN_DOWNLOAD_PROGRESS '+JSON.stringify(progress));
  }
  if(status?.state==='READY')break;
  assert.equal(status?.state,'DOWNLOADING','verified download failed: '+JSON.stringify(status));
  assert.ok(now-lastProgress<8*60000,'no Qwen download progress for 8 minutes: '+JSON.stringify(status));
 }
 assert.equal(status?.state,'READY','download did not complete within the bounded 55 minute test: '+JSON.stringify(status));
 assert.equal(status.filesPresent,true);assert.equal(status.runtime,true);
 assert.ok(existsSync(join(data,'models','qwen35','runtime-b12024','llama-mtmd-cli.exe')));
 assert.ok(existsSync(join(data,'models','qwen35','QWEN-LICENSE')));
 for(const [file,expected] of [
  ['llama-b12024-bin-win-cpu-x64.zip','a8a1bc0167c594c377255e54aab617b288a38e09efb50f39ac5bd087e4398f72'],
  ['Qwen3.5-4B-Q4_K_M.gguf','217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14'],
  ['mmproj-Qwen3.5-4B-BF16.gguf','aebc8a348f0be53d0eb7efc28fd2a42aa224c800a6c83fc9d42d5b96c7fa47c0']
 ]){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(join(data,'models','qwen35',file)))hash.update(chunk);
  assert.equal(hash.digest('hex'),expected);
 }
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({verifiedDownloadThroughUi:true,bytes:status.bytes,files:3,cleanInstall:true}));
}finally{await browser?.close();child.kill();}
