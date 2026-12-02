/** Load the actual packaged MV3 extension in an isolated Chromium profile. */
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
assert.ok(process.env.LORD_PLAYWRIGHT_MODULE,'LORD_PLAYWRIGHT_MODULE is required');
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const profile=mkdtempSync(join(tmpdir(),'lord-extension-e2e-'));
const extension=resolve('dist/extension');
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
let context,child;
const data=mkdtempSync(join(tmpdir(),'lord-extension-service-'));
try{
 context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,ignoreDefaultArgs:['--disable-extensions'],args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
 const id=new URL(worker.url()).host;
 const manifest=JSON.parse(readFileSync(join(extension,'manifest.json'),'utf8'));
 // The installed manifest's real extension ID is the only allowed origin.
 writeFileSync(join(data,'extension-id.txt'),id);
 child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']});
 child.stdout.resume();child.stderr.resume();
 const portFile=join(data,'port.txt');
 for(let i=0;i<150&&!existsSync(portFile);i++){if(child.exitCode!==null)throw Error('service exited');await sleep(200);}
 assert.ok(existsSync(portFile),'isolated service did not start');
 const port=Number(readFileSync(portFile,'utf8')),origin='http://127.0.0.1:'+port;
 const token=(await (await fetch(origin+'/api/token',{headers:{'sec-fetch-site':'same-origin'}})).json()).result.token;
 const page=await context.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.setViewportSize({width:390,height:844});
 await page.goto('chrome-extension://'+id+'/panel/panel.html');
 assert.equal(await page.locator('#version').innerText(),'v'+manifest.version);
 // Exercise the same manual credentials flow shown in the field report.
 await page.locator('#manual-port').fill(String(port));
 await page.locator('#manual-token').fill(token);
 await page.locator('#manual-save').click();
 await page.waitForFunction(()=>document.querySelector('#manual-out')?.textContent?.includes('sinal de vida confirmado'),{},{timeout:60000});
 const status=async(t)=> (await (await fetch(origin+'/api/prestart/extension',{headers:{authorization:'Bearer '+t}})).json()).result;
 const first=await status(token);
 assert.equal(first.connected,true);assert.equal(first.diagnosis.version,manifest.version);
 assert.equal(first.diagnosis.http.port,port);
 // Revoke the old session for real. Recovery must obtain the new token from the
 // trusted service and report another accepted heartbeat without manual intervention.
 const rotated=await (await fetch(origin+'/api/token/rotate',{method:'POST',headers:{origin,authorization:'Bearer '+token}})).json();
 assert.equal(rotated.ok,true);assert.notEqual(rotated.result.token,token);
 const report=await page.evaluate(()=>new Promise(resolve=>chrome.runtime.sendMessage({type:'MI_CALL',method:'mi.diagnose'},resolve)));
 assert.equal(report.ok,true);assert.equal(report.result.heartbeat.ok,true);assert.equal(report.result.http.authenticated,true);
 assert.equal((await status(rotated.result.token)).connected,true);
 assert.equal((await fetch(origin+'/api/prestart/extension',{headers:{authorization:'Bearer '+token}})).status,401);
 // Do not place credentials in the screenshot artifact.
 await page.locator('#manual-token').fill('');
 await page.locator('#section-search').fill('agente');
 await page.locator('#section-go').click();
 await page.getByRole('heading',{name:'Agente autônomo de navegação',exact:true}).waitFor();
 assert.equal(await page.locator('#agent-state').getAttribute('aria-live'),'polite');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Extension must fit a 390px panel');
 assert.deepEqual(errors,[],'Uncaught extension panel JavaScript errors');
 await page.screenshot({path:join(output,'extension-agent.png')});
 console.log('Packaged MV3 extension: real authenticated heartbeat, token rotation recovery, panel version, section search and narrow layout passed');
}finally{
 await context?.close();if(child&&child.exitCode===null){child.kill();await new Promise(resolve=>{child.once('exit',resolve);setTimeout(resolve,3000);});}rmSync(profile,{recursive:true,force:true});rmSync(data,{recursive:true,force:true});
}
