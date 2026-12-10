const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname,'../packages/extension/service-worker.js'),'utf8');
const extract = (a,b) => source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const pieces=extract('async function browserAgentClose(job)', 'let directorBrowserBusy=false;');
const origin='https://seller.example', url=origin+'/products';
function sandbox(opts={}) {
 const effects=[],job={id:'job',ownerId:'user',status:'RUNNING',current:url,seen:[url],seeds:[url],queue:[],tabId:5,startedAt:Date.now(),...opts.job};
 const state={sites:[origin],job};
 const context={URL,Date,chrome:{tabs:{
 get:async()=> opts.noTab ? null : ({id:5,url:opts.page??url,windowId:7,active:false}),
 update:async(id,p)=>{assert.equal(job.status,'PAUSED');assert.equal(job.tabId,null);assert.ok(effects.includes('save'));effects.push(["activate",id,{...p}]);},
 create:async(p)=>{assert.equal(job.tabId,null);assert.ok(effects.includes('save'));effects.push(["create",{...p}]);},
 remove:async(id)=>effects.push(['remove',id])},windows:{update:async(id)=>effects.push(['focus',id])}},
 browserAgentLock:async(f)=>f(),browserAgentLoad:async()=>state,browserAgentOwner:async()=>{if(opts.owner===false) throw Error('wrong owner')},browserAgentUrl:(raw,sites)=>sites.includes(new URL(raw).origin)?raw:null,browserAgentPermission:async()=>opts.permitted!==false,
 browserAgentEvent:async(j,name)=>{effects.push(name);if(opts.audit===false)throw Error('audit unavailable')},
 browserAgentLog:(s,name)=>effects.push(name),browserAgentSave:async()=>{effects.push('save');if(opts.save===false)throw Error('store unavailable')}};
 vm.createContext(context);vm.runInContext(pieces,context);
 return {run:(act='handoff',payload={confirmed:true})=>context.browserAgentCommand(act,payload),job,effects};
}
(async()=>{
 const s=sandbox();await s.run();assert.deepEqual(s.effects,['PAUSED','HANDOFF','save',['activate',5,{active:true}],['focus',7]]);await s.run('stop');assert.ok(!s.effects.some(a=>Array.isArray(a)&&a[0]==='remove'));
 const n=sandbox({job:{tabId:null}});await n.run();assert.deepEqual(n.effects.at(-1),['create',{url,active:true}]);await n.run('resume');assert.equal(n.job.status,'RUNNING');assert.equal(n.job.tabId,null);
 const negative=[{job:{directorJob:true}},{job:{pendingReceipt:{}}},{job:{captureStarted:url}},{job:{tabProgress:{}}},{job:{planPending:url}},{job:{current:'https://another.example/products'}},{permitted:false},{page:origin+'/different'},{owner:false},{audit:false},{save:false}];
 for(const opt of negative){const p=sandbox(opt);await assert.rejects(p.run());assert.ok(!p.effects.some(Array.isArray));}
 await assert.rejects(sandbox().run('handoff',{confirmed:false}));
 assert.match(fs.readFileSync(require('node:path').join(__dirname,'../packages/extension/panel/panel.html'),'utf8'),/id="agent-handoff" disabled/);
 assert.match(fs.readFileSync(require('node:path').join(__dirname,'../packages/extension/panel/panel.js'),'utf8'),/browserAgentPanelAction\('handoff',\{confirmed:true\}\)/);
 console.log('14 cenários: 2 positivos, 12 recusas; sintaxe e ligação do botão verificadas.');
})().catch(e=>{console.error(e);process.exitCode=1});
