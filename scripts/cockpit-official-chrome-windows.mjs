/** Test actual installed Cockpit on branded Google Chrome; no fake speech or extension injection. */
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

assert.equal(process.platform,'win32');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.ok(process.env.LORD_PLAYWRIGHT_MODULE);
const [base,output]=process.argv.slice(2);
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(output);
mkdirSync(output,{recursive:true});
const evidence=join(output,'official-chrome-cockpit.json');
const report={platform:process.platform,commit:process.env.GITHUB_SHA,browser:'Google Chrome',installedService:true,extensionTested:false,physicalMicrophoneTested:false,commercialStoreTested:false,voiceEvents:'none',passed:false};
let browser;
const timeout=setTimeout(()=>{
 report.error='Official Chrome test exceeded 75 seconds';
 writeFileSync(evidence,JSON.stringify(report,null,2));
 process.exit(1);
},75000);
try{
 const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
 browser=await chromium.launch({channel:'chrome',headless:true,timeout:15000});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 page.setDefaultTimeout(10000);
 page.setDefaultNavigationTimeout(12000);
 await page.goto('chrome://version/');
 const executable=(await page.locator('#executable_path').textContent())?.trim();
 assert.match(executable??'',/\\Google\\Chrome\\Application\\chrome\.exe$/i,'must be installed Google Chrome, not bundled Chromium');
 report.executable=executable;
 report.browserVersion=browser.version();
 const cdp=await browser.newBrowserCDPSession();
 const version=await cdp.send('Browser.getVersion');
 report.cdpProduct=version.product;
 await cdp.detach();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 // The fixture only communicates with the installed loopback service.
 await page.route('**/*',route=>{const url=new URL(route.request().url());return url.origin===base||url.protocol==='data:'||url.protocol==='blob:'?route.continue():route.abort();});
 await page.goto(base+'/app');
 await page.locator('.workspace-directory').waitFor();
 await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 assert.equal(await page.locator('.workspace-module').count(),56);
 const ready=view=>page.locator('#view[data-render-view='+view+'][data-render-state=ready]').waitFor();
 await page.getByRole('button',{name:'Buscar módulo',exact:true}).click();
 await page.locator('#nav-search').fill('taxas');
 await page.locator('#nav-result-items [data-view=finance]').waitFor({state:'visible'});
 await page.locator('#nav-search').press('Escape');
 await page.locator('.lord-cockpit-link[data-view=finance]').click();await ready('finance');
 await page.locator('#nav-groups [data-view=exec]').click();await ready('exec');
 await page.getByRole('button',{name:'Dar comando',exact:true}).click();
 await page.locator('#lord-command-dialog input').fill('Jarvis, abra o estoque');
 await page.getByRole('button',{name:'Executar comando',exact:true}).click();
 await ready('inventory');
 await page.getByRole('button',{name:'Dar comando',exact:true}).click();
 await page.locator('#lord-command-dialog input').fill('alterar preços e publicar campanhas');
 await page.getByRole('button',{name:'Executar comando',exact:true}).click();
 await page.getByText('Não reconheci um comando disponível.',{exact:false}).waitFor();
 assert.equal(await page.locator('#view').getAttribute('data-render-view'),'inventory');
 assert.deepEqual(errors,[]);
 await page.screenshot({path:join(output,'official-chrome-cockpit.png'),fullPage:true,timeout:5000});
 Object.assign(report,{modules:57,search:true,finance:true,typedStockCommand:true,unsafeCommandRejected:true,passed:true});
}catch(error){report.error=String(error);throw error;}
finally{
 writeFileSync(evidence,JSON.stringify(report,null,2));
 console.log('OFFICIAL_CHROME_COCKPIT_EVIDENCE '+JSON.stringify(report));
 try{await browser?.close();}finally{clearTimeout(timeout);}
}
