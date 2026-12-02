/** Load the actual packaged MV3 extension in an isolated Chromium profile. */
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
assert.ok(process.env.LORD_PLAYWRIGHT_MODULE,'LORD_PLAYWRIGHT_MODULE is required');
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const profile=mkdtempSync(join(tmpdir(),'lord-extension-e2e-'));
const extension=resolve('dist/extension');
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
let context;
try{
 context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,ignoreDefaultArgs:['--disable-extensions'],args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
 const id=new URL(worker.url()).host;
 const manifest=JSON.parse(readFileSync(join(extension,'manifest.json'),'utf8'));
 const page=await context.newPage(),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.setViewportSize({width:390,height:844});
 await page.goto('chrome-extension://'+id+'/panel/panel.html');
 assert.equal(await page.locator('#version').innerText(),'v'+manifest.version);
 await page.locator('#section-search').fill('agente');
 await page.locator('#section-go').click();
 await page.getByRole('heading',{name:'Agente autônomo de navegação',exact:true}).waitFor();
 assert.equal(await page.locator('#agent-state').getAttribute('aria-live'),'polite');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Extension must fit a 390px panel');
 assert.deepEqual(errors,[],'Uncaught extension panel JavaScript errors');
 await page.screenshot({path:join(output,'extension-agent.png')});
 console.log('Packaged MV3 extension: loaded worker, panel version, section search and narrow layout passed');
}finally{
 await context?.close();rmSync(profile,{recursive:true,force:true});
}
