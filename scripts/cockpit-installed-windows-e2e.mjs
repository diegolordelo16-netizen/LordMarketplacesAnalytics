/** Actual installed Windows panel in Chromium. Speech API events are explicitly simulated; no physical mic is accessed. */
import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync,appendFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
assert.equal(process.platform,'win32');
assert.ok(process.env.LORD_PLAYWRIGHT_MODULE);
const base=process.argv[2],output=process.argv[3];
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(output,'Evidence directory is required');
mkdirSync(output,{recursive:true});
const started=Date.now();
let phase='startup',browser,page;
const log=(name,detail='')=>{
 phase=name;
 const line=JSON.stringify({phase,elapsedMs:Date.now()-started,detail});
 appendFileSync(join(output,'cockpit-progress.jsonl'),line+'\n');
 console.log('COCKPIT_PHASE '+line);
};
const bounded=async(label,ms,fn)=>{
 let timer;
 try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label+' exceeded '+ms+'ms')),ms);})]);}
 finally{clearTimeout(timer);}
};
const nativeResultPath=join(output,'native-speech-environment.json');
// Native Web Speech capability queries may stall the renderer itself; timers
// inside that renderer are insufficient. Run the informational probe in an
// independent Node/Chromium process, never in the mandatory functional browser.
if(process.argv[4]==='--native-probe'){
 let nativeBrowser;
 try{
  log('native-child-launch');
  const {chromium}=await import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href);
  nativeBrowser=await chromium.launch({headless:true,timeout:15000});
  const native=await nativeBrowser.newPage();
  native.setDefaultTimeout(10000);native.setDefaultNavigationTimeout(10000);
  await native.goto(base+'/app');await native.locator('.workspace-directory').waitFor();
  log('native-child-query');
 const actualEnvironment=await native.evaluate(async()=>{
  const R=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
  // Native capabilities are informational; unavailable/timeout is never a successful physical microphone test.
  const probe=async(fn)=>{
   let timer;
   try{return await Promise.race([Promise.resolve().then(fn).then(value=>({status:'observed',value})),new Promise(resolve=>{timer=setTimeout(()=>resolve({status:'timeout',value:null}),4500);})]);}
   catch(error){return {status:'error',value:null,error:String(error)};}
   finally{clearTimeout(timer);}
  };
  const recognition=typeof R?.available==='function'&&'processLocally' in R.prototype
   ? await probe(()=>R.available({langs:['pt-BR'],processLocally:true})) : {status:'unsupported',value:null};
  const microphone=await probe(async()=>(await navigator.permissions.query({name:'microphone'})).state);
  return {recognitionSupported:typeof R==='function',localAvailability:recognition.value,microphonePermission:microphone.value,localBrazilianVoices:globalThis.speechSynthesis?.getVoices().filter(v=>v.localService&&/^pt[-_]br$/i.test(v.lang)).length??0,recognitionProbe:recognition.status,microphoneProbe:microphone.status};
 });

  writeFileSync(nativeResultPath,JSON.stringify({...actualEnvironment,probeOutcome:'observed'},null,2));
  await nativeBrowser.close();nativeBrowser=null;
 }catch(error){
  console.error('NATIVE_PROBE_ERROR '+String(error));
  if(nativeBrowser)await bounded('native child cleanup',3000,()=>nativeBrowser.close());
  process.exit(2);
 }
 process.exit(0);
}
async function isolatedNativeProbe(){
 log('native-speech-probe-isolated');
 if(existsSync(nativeResultPath))rmSync(nativeResultPath);
 const child=spawn(process.execPath,[fileURLToPath(import.meta.url),base,output,'--native-probe'],{windowsHide:true,stdio:'inherit'});
 const outcome=await new Promise((resolve,reject)=>{
  let expired=false,settled=false,killDeadline;
  const finish=(error,value)=>{
   if(settled)return;settled=true;clearTimeout(timer);clearTimeout(killDeadline);
   if(error)reject(error);else resolve(value);
  };
  const timer=setTimeout(()=>{
   expired=true;
   // Kill the entire probe-only process tree; the fixture browser is not started yet.
   const killed=spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000,encoding:'utf8'});
   if(killed.error||killed.status!==0){finish(new Error('Native probe process-tree cleanup failed: '+String(killed.error??killed.stderr)));return;}
   killDeadline=setTimeout(()=>finish(new Error('Native probe did not exit after taskkill')),3000);
  },25000);
  child.once('error',error=>finish(error));
  child.once('exit',(code,signal)=>finish(null,{code,signal,expired}));
 });
 let result;
 if(!outcome.expired&&outcome.code===0){
  result=JSON.parse(readFileSync(nativeResultPath,'utf8'));
  assert.equal(result.probeOutcome,'observed');
 }else{
  // Unknown is neither supported nor unsupported. Never promote a timeout to
  // a successful native capability check or a physical microphone test.
  result={probeOutcome:outcome.expired?'timeout':'error',recognitionSupported:null,localAvailability:null,microphonePermission:null,localBrazilianVoices:null,recognitionProbe:'not-observed',microphoneProbe:'not-observed',exitCode:outcome.code,signal:outcome.signal};
  writeFileSync(nativeResultPath,JSON.stringify(result,null,2));
 }
 log('native-speech-probe-finished',result);
 return result;
}
// Remain below the parent process's 180s deadline and always leave a diagnostic.
const watchdog=setTimeout(()=>{
 writeFileSync(join(output,'cockpit-failure.json'),JSON.stringify({phase,elapsedMs:Date.now()-started,error:'Cockpit watchdog exceeded 155s',passed:false},null,2));
 console.error('COCKPIT_WATCHDOG '+phase);
 process.exit(1);
},155000);
try{
 log('import-playwright');
 const {chromium}=await bounded('Playwright import',12000,()=>import(pathToFileURL(process.env.LORD_PLAYWRIGHT_MODULE).href));
 const actualEnvironment=await isolatedNativeProbe();
 log('launch-functional-chromium');
 browser=await chromium.launch({headless:true,timeout:25000});
 log('simulated-voice-page');
 page=await bounded('fixture page creation',12000,()=>browser.newPage({viewport:{width:1440,height:1000}}));
 page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(20000);
 const errors=[];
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
 log('fixture-panel-load');
 await page.goto(base+'/app');await page.locator('.workspace-directory').waitFor();await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 assert.equal(await page.locator('html').getAttribute('data-lord-theme'),'dark');
 assert.equal(await page.locator('.workspace-module').count(),56); // 56 other modules + cockpit
 assert.ok(await page.locator('.exec-hero img').evaluate(img=>img.complete&&img.naturalWidth>0));
 log('search-shortcuts');
 await page.getByRole('button',{name:'Buscar módulo',exact:true}).click();
 await page.locator('#nav-search').fill('taxas');
 assert.ok(await page.locator('#nav-result-items [data-view=finance]').isVisible());
 await page.locator('#nav-search').press('Escape');
 const ready=view=>page.locator('#view[data-render-view='+view+'][data-render-state=ready]').waitFor();
 await page.locator('.lord-cockpit-link[data-view=finance]').click();await ready('finance');
 await page.locator('#nav-groups [data-view=exec]').click();await ready('exec');await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 log('briefing');
 assert.equal(await page.evaluate(()=>window.__voiceFixture.spoken.length),0);
 await page.getByRole('button',{name:'Ouvir briefing',exact:true}).click();
 const brief=await page.evaluate(()=>window.__voiceFixture.spoken[0]);assert.equal(brief.lang,'pt-BR');assert.equal(brief.local,true);assert.match(brief.text,/Central de bordo/);
 const open=()=>page.getByRole('button',{name:'Dar comando',exact:true}).click();
 const listen=()=>page.getByRole('button',{name:'Falar agora',exact:true}).click();
 const speak=async transcript=>{await listen();await page.getByText('Ouvindo um comando…',{exact:true}).waitFor();await page.evaluate(t=>window.__voiceFixture.active.onresult({resultIndex:0,results:[{isFinal:true,0:{transcript:t}}]}),transcript);};
 const type=async text=>{await page.locator('#lord-command-dialog input').fill(text);await page.getByRole('button',{name:'Executar comando',exact:true}).click();};
 log('jarvis-stock');
 await open();assert.equal(await page.evaluate(()=>window.__voiceFixture.starts),0);
 await speak('Jarvis, abra o estoque');await ready('inventory');
 assert.deepEqual(await page.evaluate(()=>window.__voiceFixture.options),{langs:['pt-BR'],processLocally:true});
 log('jarvis-refresh');
 await open();await speak('atualizar o painel');await ready('exec');await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 log('microphone-denied');
 await open();await page.evaluate(()=>{window.__voiceFixture.deny=true;});await listen();await page.getByText('Microfone não autorizado.',{exact:false}).waitFor();
 await type('abrir estoque');await ready('inventory');
 log('language-unavailable');
 await open();const before=await page.evaluate(()=>window.__voiceFixture.starts);await page.evaluate(()=>{window.__voiceFixture.deny=false;window.__voiceFixture.availability='unavailable';});
 await listen();await page.getByText('Português local indisponível',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>window.__voiceFixture.starts),before);
 await type('abrir painel');await ready('exec');
 log('unsafe-command-rejected');
 await open();await type('alterar preços e publicar campanhas');await page.getByText('Não reconheci um comando disponível.',{exact:false}).waitFor();
 assert.equal(await page.locator('#view').getAttribute('data-render-view'),'exec');
 await type('atualizar o painel');await page.getByText('Atualizando a central.',{exact:true}).waitFor();
 await page.locator('.lord-pulse-grid[aria-busy=false]').waitFor();
 log('local-synthesis-unavailable');
 await page.evaluate(()=>{window.__voiceFixture.localVoice=false;});await page.getByRole('button',{name:'Ouvir briefing',exact:true}).click();await page.getByText('Nenhuma voz local em português do Brasil disponível.',{exact:false}).waitFor();
 assert.ok(await page.locator('.lord-voice-transcript').isVisible());assert.deepEqual(errors,[]);
 log('autonomous-voice-installed-module');
 const autonomousVoice=await page.evaluate(async()=>{
  const voice=await import('/autonomous-voice.js');
  const fixture=window.__voiceFixture;
  fixture.availability='available';fixture.deny=false;
  const starts=fixture.starts,aborts=fixture.aborts;
  const pending=voice.listenLocalCommand(window.SpeechRecognition);
  for(let i=0;i<50&&fixture.starts===starts;i++)await new Promise(r=>setTimeout(r,20));
  if(fixture.starts!==starts+1)throw Error('local recognition did not start');
  fixture.active.onresult({results:[[{transcript:'Jarvis, oportunidades'}]]});
  const result=await pending;
  fixture.availability='unavailable';
  const unavailable=await voice.listenLocalCommand(window.SpeechRecognition);
  return {result,intent:voice.classifyAutonomousCommand(result),unsafe:voice.classifyAutonomousCommand('alterar preços e publicar'),unavailable,starts:fixture.starts-starts,aborted:fixture.aborts>aborts,options:fixture.options};
 });
 assert.equal(autonomousVoice.intent,'OPPORTUNITIES');assert.equal(autonomousVoice.unsafe,null);assert.equal(autonomousVoice.unavailable,null);assert.equal(autonomousVoice.starts,1);assert.equal(autonomousVoice.aborted,true);assert.deepEqual(autonomousVoice.options,{langs:['pt-BR'],processLocally:true});
 log('capture-success-evidence');await page.screenshot({path:join(output,'installed-cockpit.png'),fullPage:true,timeout:10000});
 const report={installedWindows:true,actualChromium:true,cockpit:true,searchAndShortcuts:true,modules:57,voiceEvents:'simulated-Web-Speech-API',realMicrophoneTested:false,autonomousVoice,nativeVoiceAvailabilityConfirmed:actualEnvironment.probeOutcome==='observed'&&actualEnvironment.recognitionProbe==='observed'&&actualEnvironment.localAvailability==='available',actualEnvironment,briefingPtBR:true,openStock:true,refreshPanel:true,deniedMicrophoneFallback:true,missingLanguagePackageFallback:true,typedCommands:true,missingLocalSynthesisFallback:true,unsafeCommandRejected:true};
 writeFileSync(join(output,'installed-cockpit-voice.json'),JSON.stringify(report,null,2));console.log('INSTALLED_COCKPIT_VOICE_EVIDENCE '+JSON.stringify(report));
}catch(error){
 const failedPhase=phase;
 writeFileSync(join(output,'cockpit-failure.json'),JSON.stringify({phase:failedPhase,elapsedMs:Date.now()-started,error:String(error?.stack??error),passed:false},null,2));
 console.error('COCKPIT_FAILURE '+failedPhase+' '+String(error));
 const failingPage=page;
 if(failingPage)try{await bounded('failure screenshot',6000,()=>failingPage.screenshot({path:join(output,'cockpit-failure.png'),timeout:5000}));}catch{}
 throw error;
}finally{
 try{
  if(browser){log('close-browser');await bounded('browser close',8000,()=>browser.close());}
 }catch(error){
  writeFileSync(join(output,'cockpit-cleanup-failure.json'),JSON.stringify({passed:false,error:String(error)},null,2));
  throw error;
 }finally{clearTimeout(watchdog);}
}
