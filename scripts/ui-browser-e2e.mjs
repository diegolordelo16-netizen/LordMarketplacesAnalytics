
/** Chromium end-to-end against the built local service, using an isolated temporary SQLite DB.
 * No marketplace account, external API or production credential is used. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const playwrightPath=process.env.LORD_PLAYWRIGHT_MODULE;
assert.ok(playwrightPath,'LORD_PLAYWRIGHT_MODULE is required');
const {chromium}=await import(pathToFileURL(playwrightPath).href);
const data=mkdtempSync(join(tmpdir(),'lord-browser-e2e-'));
const output=resolve(process.env.LORD_UI_ARTIFACTS||'ui-browser-artifacts');
mkdirSync(output,{recursive:true});
const child=spawn(process.execPath,['dist/local-agent/main.js','--serve','--port=0','--data='+data],{
  env:{...process.env,MI_ADMIN_PASSWORD:'Temporary-CI-password-12345'},stdio:['ignore','pipe','pipe']
});
let browser, page, processError;
child.on('error',error=>{processError=error;});
child.stdout.resume();child.stderr.resume();
try{
  const portFile=join(data,'port.txt');
  for(let attempt=0;attempt<150&&!existsSync(portFile);attempt++){
    if(processError)throw processError;
    if(child.exitCode!==null)throw Error('Local service exited: '+child.exitCode);
    await sleep(200);
  }
  assert.ok(existsSync(portFile),'Local service port was not written');
  const origin='http://127.0.0.1:'+Number(readFileSync(portFile,'utf8'));
  browser=await chromium.launch({headless:true});
  page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/app');
  await page.locator('.workspace-directory').waitFor();
  await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
  assert.equal(await page.locator('.workspace-module').count(),56);
  assert.equal(await page.locator('.lord-widget').count(),8);
  assert.ok(await page.locator('[data-opp-results]').isVisible());
  await page.locator('#exec-compare-days').selectOption('30');
  await page.locator('[data-act=exec-filter]').click();
  await page.locator('.lord-widget').first().waitFor({state:'attached'});
  await page.getByRole('button',{name:'Personalizar',exact:true}).click();
  await page.locator('[data-custom=theme]').selectOption('dark');
  assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark');
  await page.locator('[data-custom=preset]').selectOption('finance');
  assert.equal(await page.locator('.lord-widget').first().getAttribute('data-widget'),'financial');
  await page.locator('[data-widget-key=history] [data-pref=visible]').uncheck();
  assert.equal(await page.locator('.lord-widget[data-widget=history]').isVisible(),false);
  await page.locator('[data-widget-key=financial] [data-pref=compact]').check();
  assert.ok(await page.locator('.lord-widget[data-widget=financial].compact').isVisible());
  await page.locator('[data-widget-key=financial] [data-move=down]').click();
  assert.equal(await page.locator('.lord-widget').first().getAttribute('data-widget'),'extra');
  const favorite=page.locator('.workspace-module[data-view=agents]').locator('..');
  await favorite.locator('xpath=ancestor::details[1]/summary').click();
  await favorite.locator('.lord-star').click();
  assert.equal(await favorite.locator('.lord-star').getAttribute('aria-pressed'),'true');
  await page.locator('[data-custom=layout-name]').fill('Financeiro semanal');
  await page.locator('[data-custom=accent]').selectOption('teal');
  await page.locator('[data-custom=layout-store]').click();
  const response=page.waitForResponse(res=>res.url().endsWith('/api/ipc')&&res.request().postDataJSON()?.method==='ui.preferences.set');
  await page.locator('[data-custom=save]').click();
  assert.equal((await (await response).json()).ok,true);
  await page.getByText('Preferências carregadas.',{exact:true}).waitFor();
  await page.reload();
  await page.locator('.lord-widget').first().waitFor({state:'attached'});
  assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark');
  assert.equal(await page.locator('.lord-widget[data-widget=history]').isVisible(),false);
  assert.equal(await page.locator('.lord-widget').first().getAttribute('data-widget'),'extra');
  assert.ok(await page.locator('.lord-quick [data-view=agents]').isVisible());
  assert.equal(await page.locator('html').getAttribute('data-lord-accent'),'teal');
  await page.getByRole('button',{name:'Personalizar',exact:true}).click();
  await page.locator('[data-custom=layout-choice]').selectOption('Financeiro semanal');
  await page.locator('[data-custom=preset]').selectOption('marketing');
  await page.locator('[data-custom=theme]').selectOption('light');
  await page.locator('[data-custom=accent]').selectOption('blue');
  await page.locator('[data-custom=layout-load]').click();
  await page.locator('.lord-widget').first().waitFor({state:'attached'});
  assert.equal(await page.locator('#exec-compare-days').inputValue(),'30');
  assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark');
  assert.equal(await page.locator('html').getAttribute('data-lord-accent'),'teal');
  assert.equal(await page.locator('.lord-widget').first().getAttribute('data-widget'),'extra');
  await page.getByRole('button',{name:'Personalizar',exact:true}).click();
  await page.screenshot({path:join(output,'dashboard-dark.png'),fullPage:true});
  await page.getByRole('button',{name:'Modo foco',exact:true}).click();
  assert.equal(await page.locator('.sidebar').isVisible(),false);
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#nav-search').evaluate(el=>el===document.activeElement),true);
  await page.locator('#nav-search').fill('agentes de ia');
  await page.locator('#nav-result-items [data-view=agents]').click();
  await page.getByRole('heading',{name:'Central de inteligência artificial',exact:true}).waitFor();
  await page.keyboard.press('Control+k');
  await page.locator('#nav-search').fill('financeiro');
  assert.ok(await page.locator('#nav-result-items [data-view=finance]').isVisible());
  await page.locator('#nav-result-items [data-view=finance]').click();
  await page.locator('#view-title').filter({hasText:'Financeiro'}).waitFor();
  await page.keyboard.press('Control+k');
  await page.locator('#nav-search').fill('visao executiva');
  await page.locator('#nav-result-items [data-view=exec]').click();
  await page.locator('.workspace-directory').waitFor();
  await page.getByRole('button',{name:'Personalizar',exact:true}).click();
  await page.locator('[data-custom=reset]').click();
  await page.locator('[data-custom=save]').click();
  await page.getByText('Preferências carregadas.',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.keyboard.press('Control+k');
  assert.ok(await page.locator('#nav-search').isVisible());
  await page.keyboard.press('Escape');
  await page.evaluate(()=>window.scrollTo(0,0));
  const heading=await page.locator('#view-title').boundingBox();
  assert.ok(heading&&heading.width>=250&&heading.height<=60,'Mobile title must remain readable');
  assert.ok(await page.locator('.topbar').evaluate(el=>el.getBoundingClientRect().height<160),'Mobile header must fit in two compact rows');
  await page.screenshot({path:join(output,'dashboard-mobile.png'),fullPage:true});
  assert.deepEqual(errors,[],'Uncaught browser JavaScript errors');
  console.log('Chromium UI: real service, SQLite preferences, keyboard navigation, focus, favorites, responsive layout: passed');
}catch(error){
  if(page)await page.screenshot({path:join(output,'failure.png'),fullPage:true}).catch(()=>{});
  throw error;
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);if(child.exitCode===null)child.kill('SIGKILL');}
  rmSync(data,{recursive:true,force:true});
}
