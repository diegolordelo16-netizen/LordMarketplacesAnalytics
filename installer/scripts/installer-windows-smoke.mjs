import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, rmSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { windowsQuiesce } from './update-manager.mjs';

if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') throw Error('Smoke exclusivo de runner Windows descartável.');
const host = 'com.marketplaceintelligence.host';
const keys = ['HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\' + host,
  'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\' + host];
const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const reg = (...args) => spawnSync('reg.exe', args, { encoding:'utf8', windowsHide:true, timeout:10000 });
const registered = key => reg('query',key,'/ve').status === 0;
const autostart = () => reg('query',runKey,'/v','MarketplaceIntelligence').status === 0;
assert.ok(keys.every(key => !registered(key)) && !autostart(), 'Runner deve começar sem registros do produto.');
const work = mkdtempSync(join(tmpdir(), 'mi-installer-smoke-'));
const root = join(work,'Installed Marketplace Intelligence'), local = join(work,'LocalAppData');
const data = join(local,'MarketplaceIntelligence');
mkdirSync(local);
const env = {...process.env,LOCALAPPDATA:local,MI_ADMIN_PASSWORD:'ci-only-installer-fixture-2026'};
const setup = resolve('installer/output/MarketplaceIntelligence-Setup.exe');
const version = JSON.parse(readFileSync('package.json','utf8')).version;
function run(file,args,options={}){
  const result=spawnSync(file,args,{env,windowsHide:true,timeout:120000,encoding:'utf8',...options});
  if(result.error) throw result.error;
  assert.equal(result.status,0,'Processo falhou: '+file+'\n'+String(result.stderr??'').slice(0,2000));
  return result;
}
let uninstallCompleted=false;
function uninstall(){
  if(uninstallCompleted)return;
  if(!existsSync(root))return;
  const exe=readdirSync(root).find(name=>/^unins\d+\.exe$/i.test(name));
  if(exe){
    run(join(root,exe),['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/LOG='+join(work,'uninstall.log')]);
    uninstallCompleted=true;
  }
}
try{
  // A large Inno payload can take longer than the ordinary command timeout on
  // a contended runner. Wait for the installer itself, not just its launcher.
  // On timeout terminate only this disposable fixture's process tree.
  await new Promise((resolveInstall,rejectInstall)=>{
    const started=Date.now();
    const child=spawn(setup,['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/CURRENTUSER','/TASKS=','/DIR='+root,'/LOG='+join(work,'install.log')],{env,windowsHide:true,stdio:'inherit'});
    let timedOut=false,killDeadline;
    const timer=setTimeout(()=>{
      timedOut=true;
      const killed=spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:10000,encoding:'utf8'});
      if(killed.error||killed.status!==0){rejectInstall(new Error('Installer timeout; fixture process-tree cleanup failed: '+String(killed.error??killed.stderr)));return;}
      killDeadline=setTimeout(()=>rejectInstall(new Error('Installer timeout; child did not close after taskkill')),10000);
    },300000);
    const cleanup=()=>{clearTimeout(timer);clearTimeout(killDeadline);};
    child.once('error',error=>{cleanup();rejectInstall(error);});
    child.once('close',(code,signal)=>{
      cleanup();
      console.log('INSTALLER_PROCESS_EVIDENCE '+JSON.stringify({code,signal,timedOut,elapsedMs:Date.now()-started}));
      if(timedOut||code!==0)rejectInstall(new Error('Installer process failed: '+JSON.stringify({code,signal,timedOut})));
      else resolveInstall();
    });
  });
  assert.ok(existsSync(join(root,'node.exe')));
  const installedFiles=readdirSync(root,{recursive:true}).map(String);
  assert.ok(!installedFiles.some(name=>/(?:^|[\\/])(?:lord-qwen|qwen35|runtime-b12024)(?:[\\/]|$)|\.gguf$|llama-.*\.(?:exe|dll|zip)$/i.test(name)), 'Optional Qwen binaries must not be installed by default');
  assert.ok(!existsSync(join(data,'models','qwen35')));
  assert.ok(existsSync(join(root,'local-agent','third-party','qwen','LICENSE')));
  console.log('QWEN_STANDARD_EXE_EVIDENCE '+JSON.stringify({optionalFiles:0,setupBytes:statSync(setup).size,licensePresent:true}));

  assert.ok(existsSync(join(root,'start-panel.mjs')));
  assert.equal(JSON.parse(readFileSync(join(root,'extension','manifest.json'),'utf8')).version,version);
  const vision=join(root,'local-agent','vision','lord-ocr','lord-ocr.exe');
  assert.ok(existsSync(vision),'Instalador deve incluir o motor de visão');
  run('python',[resolve('packages/local-agent/vision/benchmark.py'),vision]);
  assert.ok(existsSync(join(root,'local-agent','vision','lord-ocr','omni-runtime.json')),'Instalador deve incluir o detector OmniParser');
  run('python',[resolve('packages/local-agent/vision/benchmark_omni_onnx.py'),vision]);
  assert.equal(autostart(),false,'Não registrar startup sem autorização');
  const manifests = keys.map(key=>{
    const result=reg('query',key,'/ve');
    assert.equal(result.status,0,'Registro ausente: '+key);
    const path=result.stdout.match(/REG_SZ\s+([^\r\n]+)/)?.[1]?.trim();
    assert.ok(path && existsSync(path),'Manifesto ausente');
    return JSON.parse(readFileSync(path,'utf8'));
  });
  assert.deepEqual(manifests[0],manifests[1]);
  const manifest=manifests[0];
  assert.equal(manifest.path,join(root,'native-host','native-host.bat'));
  assert.ok(existsSync(manifest.path));
  assert.match(manifest.allowed_origins[0],/^chrome-extension:\/\/[a-p]{32}\/$/);
  const json=Buffer.from(JSON.stringify({id:'ci-native-ping',protocolVersion:1,method:'ping',payload:{}}));
  const header=Buffer.alloc(4);header.writeUInt32LE(json.length);
  const hostRun=run('cmd.exe',['/d','/s','/c','""'+manifest.path+'" '+manifest.allowed_origins[0]+' --parent-window=0"'],{input:Buffer.concat([header,json]),encoding:null,windowsVerbatimArguments:true,timeout:30000});
  const frame=hostRun.stdout;
  assert.ok(frame.length>=4);
  const len=frame.readUInt32LE(0);
  assert.equal(frame.length,len+4,'stdout deve conter apenas um frame nativo');
  const reply=JSON.parse(frame.subarray(4).toString('utf8'));
  assert.equal(reply.id,'ci-native-ping');assert.equal(reply.ok,true);
  run(join(root,'node.exe'),[join(root,'start-panel.mjs'),'--background']);
  const port=Number(readFileSync(join(data,'port.txt'),'utf8').trim());
  const health=await fetch('http://127.0.0.1:'+port+'/api/health',{headers:{Connection:'close'},signal:AbortSignal.timeout(3000)});
  assert.equal(health.ok,true);
  assert.equal((await health.json()).version,version);
  assert.ok(!readFileSync(join(data,'panel-url.txt'),'utf8').includes('token='));
  const base='http://127.0.0.1:'+port;
  // Verify the running installed service serves the exact current premium layout,
  // rather than a stale installed copy or pre-upgrade UI.
  for(const [route,name] of [['/app','index.html'],['/app.css','app.css'],['/app.js','app.js'],['/lord-profit.js','lord-profit.js'],['/prestart.js','prestart.js']]){
    const response=await fetch(base+route,{headers:{Connection:'close'},signal:AbortSignal.timeout(5000)});
    assert.equal(response.status,200,'Installed panel route '+route);
    const expected=readFileSync(join('packages','local-agent','panel','src',name));
    const actual=Buffer.from(await response.arrayBuffer());
    assert.ok(actual.equals(expected),'Installed panel asset differs from current source: '+name);
  }
  console.log('INSTALLED_PREMIUM_LAYOUT_EVIDENCE exact HTML, CSS, JS, Lord Profit and prestart assets PASS');
  if(process.env.LORD_COCKPIT_INSTALLED_TEST==='1'){
    assert.ok(readFileSync(join(root,'local-agent','parallel-agent-worker.cjs')).equals(readFileSync(join('dist','local-agent','parallel-agent-worker.cjs'))),'Installed parallel worker differs from candidate');
    for(const name of ['cockpit-core.svg','cockpit.css','cockpit-voice.css','cockpit-voice.js','autonomous-voice.js']){
      const response=await fetch(base+'/'+name,{headers:{Connection:'close'},signal:AbortSignal.timeout(5000)});
      assert.equal(response.status,200,'Installed cockpit route '+name);
      assert.ok(Buffer.from(await response.arrayBuffer()).equals(readFileSync(join('packages','local-agent','panel','src',name))),'Installed cockpit asset differs: '+name);
    }
    // Keep the parent event loop alive during the browser test. A synchronous
    // 28s+ spawn blocks Undici from observing the service's idle socket closure.
    // Stream evidence and retain the original 180s hard limit.
    await new Promise((resolveChild,rejectChild)=>{
      const child=spawn(process.execPath,[resolve('scripts/cockpit-installed-windows-e2e.mjs'),base,resolve('cockpit-windows-evidence')],{env,windowsHide:true,stdio:'inherit'});
      let timedOut=false,killDeadline;
      const timer=setTimeout(()=>{
        timedOut=true;
        const killed=spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000,encoding:'utf8'});
        if(killed.error||killed.status!==0){rejectChild(new Error('Cockpit timeout; process-tree cleanup failed: '+String(killed.error??killed.stderr)));return;}
        killDeadline=setTimeout(()=>rejectChild(new Error('Cockpit timeout; child did not exit after taskkill')),3000);
      },180000);
      const cleanup=()=>{clearTimeout(timer);clearTimeout(killDeadline);};
      child.once('error',error=>{cleanup();rejectChild(error);});
      child.once('close',(code,signal)=>{
        cleanup();
        if(timedOut||code!==0)rejectChild(new Error('Installed Cockpit failed: '+JSON.stringify({code,signal,timedOut})));
        else resolveChild();
      });
    });
    if(process.env.LORD_CHROME_OFFICIAL_TEST==='1'){
      const chrome=run(process.execPath,[resolve('scripts/cockpit-official-chrome-windows.mjs'),base,resolve('cockpit-windows-evidence')],{timeout:90000});
      console.log(chrome.stdout);
    }
    // The installed service must still respond after Chromium shuts down.
    // Do not restart it or silently accept a failed authentication test.
    const afterCockpit=await fetch(base+'/api/health',{headers:{Connection:'close'},signal:AbortSignal.timeout(5000)});
    assert.equal(afterCockpit.status,200,'Installed service health after Cockpit');
    assert.equal((await afterCockpit.json()).version,version);
    console.log('INSTALLED_POST_COCKPIT_HEALTH_EVIDENCE same service endpoint and version PASS');
  }
  const session=await fetch(base+'/api/token',{headers:{'sec-fetch-site':'same-origin',Connection:'close'},signal:AbortSignal.timeout(3000)});
  assert.equal(session.ok,true);const token=(await session.json()).result.token;
  assert.ok(token);
  const nativeSession=(credential)=>{
    const payload=Buffer.from(JSON.stringify({id:'ci-native-session',protocolVersion:1,method:'auth.session',payload:{token:credential}}));
    const header=Buffer.alloc(4);header.writeUInt32LE(payload.length);
    const result=run('cmd.exe',['/d','/s','/c','""'+manifest.path+'" '+manifest.allowed_origins[0]+' --parent-window=0"'],{input:Buffer.concat([header,payload]),encoding:null,windowsVerbatimArguments:true,timeout:30000});
    const frame=result.stdout;assert.ok(frame.length>=4);assert.equal(frame.length,frame.readUInt32LE(0)+4);
    return JSON.parse(frame.subarray(4).toString('utf8'));
  };
  assert.equal(nativeSession(token).result?.ok,true,'Installed native host must validate the same local HTTP session');
  console.log('INSTALLED_NATIVE_SESSION_EVIDENCE authenticated native messaging PASS');
  const ipc=async(method,payload)=>{
    const response=await fetch(base+'/api/ipc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({id:'ci-installed-ocr',protocolVersion:1,method,payload,token}),signal:AbortSignal.timeout(55000)});
    return response.json();
  };
  const fixtureDb=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  const at=new Date().toISOString(),accountId='ci-installed-ocr';
  try{
    fixtureDb.prepare('INSERT INTO accounts(id,marketplace,external_ref,display_name,handle,detection_confidence,verified_by_user,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(accountId,'mercado_livre','fixture-ocr','Fixture OCR','ci',1,1,1,at,at);
  }finally{fixtureDb.close();}
  const origin='https://vendedores.mercadolivre.com.br';
  const policy=await ipc('capture.vision.set',{accountId,origin,expectedRevision:null,enabled:true,confirmed:true});
  assert.equal(policy.ok,true,JSON.stringify(policy.error));
  const fixture=join(work,'ocr-fixture.png');
  run('python',['-c',"from PIL import Image,ImageDraw,ImageFont; import sys; im=Image.new('RGB',(1000,520),'white'); d=ImageDraw.Draw(im); f=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',34); [d.text((40,30+i*76),v,font=f,fill='black') for i,v in enumerate(['Produto','Preço','Estoque','Vendas','R$ 1.234,56','Ação promocional'])]; im.save(sys.argv[1])",fixture]);
  const ocr=await ipc('capture.vision.local',{accountId,origin,layoutHash:'a'.repeat(64),pageKind:'seller_listings',expectedRevision:policy.result.revision,screenshotPng:readFileSync(fixture).toString('base64')});
  assert.equal(ocr.ok,true,JSON.stringify(ocr.error));assert.equal(ocr.result.ok,true,JSON.stringify(ocr.result));
  assert.equal(ocr.result.engine,'rapidocr-paddle-v5-latin');assert.ok(ocr.result.lineCount>=5);assert.equal(ocr.result.detectorStatus,'OK');
  assert.equal(ocr.result.diagnosis,'TABLE_LAYOUT_CHANGED');
  console.log('INSTALLED_IPC_EVIDENCE capture.vision.local PASS (actual OCR and ONNX through authenticated installed service)');
  if(process.env.LORD_COCKPIT_INSTALLED_TEST==='1'){
    const script=resolve('scripts/cockpit-proposal-restart-windows.mjs'), evidence=resolve('cockpit-windows-evidence');
    run(process.execPath,[script,base,evidence,'create'],{timeout:120000});
    const before=JSON.parse(readFileSync(join(evidence,'installed-proposal-before.json'),'utf8'));
    await windowsQuiesce(root);
    rmSync(join(data,'port.txt'),{force:true});
    rmSync(join(data,'panel-url.txt'),{force:true});
    run(join(root,'node.exe'),[join(root,'start-panel.mjs'),'--background']);
    const reopenedPort=Number(readFileSync(join(data,'port.txt'),'utf8').trim());
    const reopenedBase='http://127.0.0.1:'+reopenedPort;
    // Repeated ECONNRESET after restart (CI 48910137676 and 49024455611).
    // Use a fresh connection, not Undici's pre-restart socket pool.
    // Retry only the idempotent loopback health GET on transient transport failure.
    // Never retry the proposal creation, recovery or any state-changing operation.
    const {get:healthGet}=await import('node:http');
    const healthStarted=Date.now(),healthDeadline=healthStarted+15000;
    const transportFailures=[];
    for(;;){
      let response;
      try{
        response=await new Promise((resolveHealth,rejectHealth)=>{
          const req=healthGet(reopenedBase+'/api/health',{agent:false,headers:{Connection:'close'},signal:AbortSignal.timeout(Math.min(3000,Math.max(1,healthDeadline-Date.now())))},res=>{
            let body='';res.setEncoding('utf8');res.on('data',chunk=>body+=chunk);
            res.once('error',rejectHealth);res.once('aborted',()=>rejectHealth(Object.assign(Error('Health response aborted'),{code:'ECONNRESET'})));
            res.once('end',()=>resolveHealth({status:res.statusCode,body}));
          });
          req.once('error',rejectHealth);
        });
      }catch(error){
        const code=error.code??error.cause?.code;
        if(!['ECONNRESET','ECONNREFUSED','ETIMEDOUT','ABORT_ERR','EPIPE'].includes(code)||Date.now()>=healthDeadline)throw error;
        transportFailures.push(code);
        await new Promise(resolveDelay=>setTimeout(resolveDelay,250));
        if(Date.now()>=healthDeadline)throw error;
        continue;
      }
      // Wrong HTTP status or version remains a hard failure, never retried.
      assert.equal(response.status,200);
      assert.equal(JSON.parse(response.body).version,version);
      console.log('INSTALLED_RESTART_HEALTH_EVIDENCE '+JSON.stringify({freshConnection:true,transportFailures,elapsedMs:Date.now()-healthStarted,status:response.status,version}));
      break;
    }
    run(process.execPath,[script,reopenedBase,evidence,'recover'],{timeout:120000});
    const recovered=JSON.parse(readFileSync(join(evidence,'installed-proposal-restart.json'),'utf8'));
    assert.equal(recovered.id,before.id);assert.equal(recovered.diff,before.diff);assert.equal(recovered.checksum,before.checksum);
    const checkDb=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
    try{
      const rows=checkDb.prepare('SELECT id,diff_text,status FROM auto_upgrade_proposals WHERE module=?').all('ci-autoupgrade-restart-fixture');
      assert.equal(rows.length,1);assert.equal(rows[0].id,before.id);assert.equal(rows[0].diff_text,before.diff);assert.equal(rows[0].status,'PROPOSTO');
    }finally{checkDb.close();}
    console.log('INSTALLED_PROPOSAL_RESTART_EVIDENCE same ID, diff and SQLite row after real service restart PASS');
  }
  await windowsQuiesce(root);
  const db=new DatabaseSync(join(data,'marketplace-intelligence.db'));
  db.exec("CREATE TABLE ci_installer_probe (id INTEGER PRIMARY KEY); INSERT INTO ci_installer_probe VALUES(1)");db.close();
  uninstall();
  assert.ok(keys.every(key=>!registered(key)));
  assert.equal(autostart(),false);
  assert.ok(!existsSync(join(root,'node.exe')),'Runtime deve ser removido');
  const persisted=new DatabaseSync(join(data,'marketplace-intelligence.db'),{readOnly:true});
  assert.equal(persisted.prepare('SELECT id FROM ci_installer_probe').get().id,1);
  persisted.close();
  console.log('OK instalador real, registro Chrome/Edge, frame nativo, boot, preservação de dados e desinstalação.');
}catch(error){
  // Preserve the primary failure before cleanup can throw a second error.
  console.error('INSTALLER_PRIMARY_FAILURE',error);
  const evidence=resolve('cockpit-windows-evidence');mkdirSync(evidence,{recursive:true});
  for(const name of ['install.log','uninstall.log']){
    try{if(existsSync(join(work,name)))writeFileSync(join(evidence,name),readFileSync(join(work,name)));}
    catch(logError){console.error('INSTALLER_LOG_COPY_FAILURE',name,String(logError));}
  }
  throw error;
}finally{
  try{if(existsSync(join(root,'node.exe')))await windowsQuiesce(root);}
  finally{try{uninstall();}finally{rmSync(work,{recursive:true,force:true,maxRetries:20,retryDelay:250});}}
}
