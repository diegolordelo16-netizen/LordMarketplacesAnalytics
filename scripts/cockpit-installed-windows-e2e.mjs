/** Actual installed Windows panel in Chromium. Speech API events are explicitly simulated; no physical mic is accessed. */
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
assert.equal(process.platform,'win32');
assert.ok(process.env.LORD_PLAYWRIGHT_MODULE);
const base=process.argv[2],output=process.argv[3];
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
const browser=await chromium.launch({headless:true});
try{
 const native=await browser.newPage();await native.goto(base+'/app');await native.locator('.workspace-directory').waitFor();
 const actualEnvironment=await native.evaluate(async()=>{
  const R=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
  let availability=null,permission=null;
  try{if(typeof R?.available==='function'&&'processLocally' in R.prototype)availability=await R.available({langs:['pt-BR'],processLocally:true});}catch{}
  try{permission=(await navigator.permissions.query({name:'microphone'})).state;}catch{}
  return {recognitionSupported:typeof R==='function',localAvailability:availability,microphonePermission:permission,localBrazilianVoices:globalThis.speechSynthesis?.getVoices().filter(v=>v.localService&&/^pt[-_]br$/i.test(v.lang)).length??0};
 });
 await native.close();
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  const f=window.__voiceFixture={starts:0,aborts:0,spoken:[],availability:'available',deny:false,localVoice:true};
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{speaking:false,pending:false,getVoices:()=>f.localVoice?[{name:'Fixture local',lang:'pt-BR',localService:true}]:[],speak(u){f.spoken.push({text:u.text,lang:u.lang,local:u.voice?.localService});queueMicrotask(()=>u.onend?.());},cancel(){}}});
  Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:class{constructor(text){this.text=text;}}});
  class R{
   get processLocally(){return this.local;}
   set processLocally(v){this.local=v;}
   static async available(options){f.options=options;return f.availability;}
   start(){f.starts++;f.active=this;if(f.deny){this.onerror?.({error:'not-allowed'});return;}this.onstart?.();}
   abort(){f.aborts++;}
  }
  Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:R});
 });
 await page.goto(base+'/app');await page.locator('.workspace-directory').waitFor();await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark');
 assert.equal(await page.locator('.workspace-module').count(),56); // 56 other modules + cockpit
 assert.ok(await page.locator('.exec-hero img').evaluate(img=>img.complete&&img.naturalWidth>0));
 await page.getByRole('button',{name:'Buscar módulo',exact:true}).click();
 await page.locator('#nav-search').fill('taxas');
 assert.ok(await page.locator('#nav-result-items [data-view=finance]').isVisible());
 await page.locator('#nav-search').press('Escape');
 const ready=view=>page.locator('#view[data-render-view='+view+'][data-render-state=ready]').waitFor();
 await page.locator('.lord-cockpit-link[data-view=finance]').click();await ready('finance');
 await page.locator('#nav-groups [data-view=exec]').click();await ready('exec');await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 assert.equal(await page.evaluate(()=>window.__voiceFixture.spoken.length),0);
 await page.getByRole('button',{name:'Ouvir briefing',exact:true}).click();
 const brief=await page.evaluate(()=>window.__voiceFixture.spoken[0]);assert.equal(brief.lang,'pt-BR');assert.equal(brief.local,true);assert.match(brief.text,/Central de bordo/);
 const open=()=>page.getByRole('button',{name:'Dar comando',exact:true}).click();
 const listen=()=>page.getByRole('button',{name:'Falar agora',exact:true}).click();
 const speak=async transcript=>{await listen();await page.getByText('Ouvindo um comando…',{exact:true}).waitFor();await page.evaluate(t=>window.__voiceFixture.active.onresult({resultIndex:0,results:[{isFinal:true,0:{transcript:t}}]}),transcript);};
 const type=async text=>{await page.locator('#lord-command-dialog input').fill(text);await page.getByRole('button',{name:'Executar comando',exact:true}).click();};
 await open();assert.equal(await page.evaluate(()=>window.__voiceFixture.starts),0);
 await speak('Jarvis, abra o estoque');await ready('inventory');
 assert.deepEqual(await page.evaluate(()=>window.__voiceFixture.options),{langs:['pt-BR'],processLocally:true});
 await open();await speak('atualizar o painel');await ready('exec');await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 await open();await page.evaluate(()=>{window.__voiceFixture.deny=true;});await listen();await page.getByText('Microfone não autorizado.',{exact:false}).waitFor();
 await type('abrir estoque');await ready('inventory');
 await open();const before=await page.evaluate(()=>window.__voiceFixture.starts);await page.evaluate(()=>{window.__voiceFixture.deny=false;window.__voiceFixture.availability='unavailable';});
 await listen();await page.getByText('Português local indisponível',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>window.__voiceFixture.starts),before);
 await type('abrir painel');await ready('exec');
 await open();await type('alterar preços e publicar campanhas');await page.getByText('Não reconheci um comando disponível.',{exact:false}).waitFor();
 assert.equal(await page.locator('#view').getAttribute('data-render-view'),'exec');
 await type('atualizar o painel');await page.getByText('Atualizando a central.',{exact:true}).waitFor();
 await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 await page.evaluate(()=>{window.__voiceFixture.localVoice=false;});await page.getByRole('button',{name:'Ouvir briefing',exact:true}).click();await page.getByText('Nenhuma voz local em português do Brasil disponível.',{exact:false}).waitFor();
 assert.ok(await page.locator('.lord-voice-transcript').isVisible());assert.deepEqual(errors,[]);
 mkdirSync(output,{recursive:true});await page.screenshot({path:join(output,'installed-cockpit.png'),fullPage:true});
 const report={installedWindows:true,actualChromium:true,cockpit:true,searchAndShortcuts:true,modules:57,voiceEvents:'simulated-Web-Speech-API',realMicrophoneTested:false,actualEnvironment,briefingPtBR:true,openStock:true,refreshPanel:true,deniedMicrophoneFallback:true,missingLanguagePackageFallback:true,typedCommands:true,missingLocalSynthesisFallback:true,unsafeCommandRejected:true};
 writeFileSync(join(output,'installed-cockpit-voice.json'),JSON.stringify(report,null,2));console.log('INSTALLED_COCKPIT_VOICE_EVIDENCE '+JSON.stringify(report));
}finally{await browser.close();}
