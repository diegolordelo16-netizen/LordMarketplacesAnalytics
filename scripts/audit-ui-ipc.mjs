import {readFileSync,mkdirSync,writeFileSync,existsSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const service=read('packages/local-agent/src/service.ts');
const methods=[...new Set([...service.matchAll(/this\.register\(\s*['"]([^'"]+)['"]/g)].map(m=>m[1]))].sort();
const contractSource=read('packages/shared/src/types/contracts.ts');
const declaration=contractSource.slice(contractSource.indexOf('export const IPC_METHODS'),contractSource.indexOf('as const',contractSource.indexOf('export const IPC_METHODS')));
const declared=[...declaration.matchAll(/'([^']+)'/g)].map(m=>m[1]);
assert.equal(declared.length,new Set(declared).size,'Duplicate IPC contract');
assert.deepEqual([...declared].sort(),methods,'IPC schema and service registry must match exactly');
const surfaces=['packages/local-agent/panel/src/app.js','packages/extension/panel/panel.js','packages/extension/service-worker.js','packages/local-agent/panel/src/prestart.js','packages/local-agent/src/server/panel-server.ts'];
const sources=surfaces.map(read);
const exceptions={
  "settings.set": "generic protected configuration; specialized forms",
  "guard.evaluate": "internal automation guard",
  "keyword.googleVolume": "superseded by seo.external.volume",
  "competitor.alerts": "superseded by alerts.list",
  "market.categorySnapshot": "read-only scoped compatibility query; registration uses market.categorySnapshot.record",
  "market.opportunities": "read-only scoped compatibility query; registration uses market.opportunity.record",
  "competitor.monitoring.record": "technical evidence ingestion",
  "competitor.evidence.record": "technical evidence ingestion",
  "task.verifySaved": "technical page verification",
  "agent.run": "explicit simulation; real analyses use analysis.run",
  "agent.debate": "superseded by agent.workspace.ask",
  "autoupgrade.apply": "intentionally blocked; validated installer",
  "autoupgrade.rollback": "intentionally blocked; validated installer"
};
const policySource=service.slice(service.indexOf('const METHOD_PERMISSION'),service.indexOf('const PUBLIC_METHODS'));
const policies=new Map([...policySource.matchAll(/['"]([^'"]+)['"]\s*:\s*['"]([^'"]+)['"]/g)].map(m=>[m[1],m[2]]));
const publicMethods=['ping','auth.bootstrap','auth.login','auth.session'];
const sessionOnly=['auth.logout'];
assert.deepEqual(methods.filter(m=>!policies.has(m)&&!publicMethods.includes(m)&&!sessionOnly.includes(m)),[],'IPC without declared permission');
assert.deepEqual([...policies.keys()].filter(m=>!methods.includes(m)),[],'Permission without registered IPC');
const missing=methods.filter(method=>!sources.some(s=>s.includes("'"+method+"'")||s.includes('"'+method+'"')));
assert.deepEqual(missing.filter(method=>!Object.hasOwn(exceptions,method)),[],'IPC methods without reference or explicit classification');
for(const method of Object.keys(exceptions))assert.ok(methods.includes(method),'stale exception '+method);
console.log('IPC inventory: '+methods.length+' registered, '+(methods.length-missing.length)+' with literal references, '+missing.length+' classified without references; no unclassified methods. Static references do not prove runtime accessibility.');

const testPaths=['scripts/regression-3109.test.mjs','scripts/smoke-local-features.mjs','scripts/ui-browser-e2e.mjs'];
for(const root of ['packages/local-agent/test','packages/extension/test','packages/native-host/test','packages/shared/test']){
  for(const entry of readdirSync(new URL('../'+root+'/',import.meta.url),{recursive:true}))if(/\.test\.[cm]?[jt]s$/.test(String(entry)))testPaths.push(root+'/'+entry);
}
const testSources=testPaths.map(file=>[file,read(file)]);
const observedPath=new URL('../ui-audit-artifacts/ipc-observed.json',import.meta.url);
const observed=existsSync(observedPath)?JSON.parse(readFileSync(observedPath,'utf8')):{};
const matrix=methods.map(method=>({method,observed:observed[method]||null,testReferences:testSources.flatMap(([file,source])=>source.split('\n').flatMap((line,n)=>line.includes("'"+method+"'")||line.includes('"'+method+'"')?[{file,line:n+1}]:[])),policy:policies.get(method)||(publicMethods.includes(method)?'PUBLIC':'SESSION'),references:surfaces.flatMap((file,i)=>sources[i].split('\n').flatMap((line,n)=>line.includes("'"+method+"'")||line.includes('"'+method+'"')?[{file,line:n+1}]:[])),classification:exceptions[method]||'literal reference; runtime functionality not implied'}));
mkdirSync(new URL('../ui-audit-artifacts/',import.meta.url),{recursive:true});
writeFileSync(new URL('../ui-audit-artifacts/ipc-matrix.json',import.meta.url),JSON.stringify(matrix,null,2)+'\n');

const accepted=matrix.filter(r=>r.observed?.accepted>0);
const noAccepted=matrix.filter(r=>!(r.observed?.accepted>0));
console.log('IPC_OBSERVED_SUMMARY '+JSON.stringify({methods:matrix.length,accepted:accepted.length,withReferences:matrix.filter(r=>r.testReferences.length).length,withoutAccepted:noAccepted.map(r=>({method:r.method,observed:r.observed,referenceCount:r.testReferences.length}))}));

// Runtime evidence is mandatory for closure; references and auth denials alone never satisfy this gate.
// A deliberately blocked operation is covered only by its dedicated passing policy assertion.
const blockPath=new URL('../ui-audit-artifacts/ipc-policy-blocks.json',import.meta.url);
const verifiedBlocks=existsSync(blockPath)?JSON.parse(readFileSync(blockPath,'utf8')):[];
assert.ok(Array.isArray(verifiedBlocks)&&verifiedBlocks.every(m=>m==='autoupgrade.rollback'),'Unexpected policy-block evidence');
const unresolved=noAccepted.filter(r=>!verifiedBlocks.includes(r.method));
const summary={registered:methods.length,accepted:accepted.length,policyBlocked:noAccepted.filter(r=>verifiedBlocks.includes(r.method)).map(r=>r.method),unresolved:unresolved.map(r=>r.method)};
writeFileSync(new URL('../ui-audit-artifacts/ipc-closure-summary.json',import.meta.url),JSON.stringify(summary,null,2)+'\n');
console.log('IPC_CLOSURE_SUMMARY '+JSON.stringify(summary));
if(process.env.CI==='true')assert.deepEqual(summary.unresolved,[],'Every registered IPC requires observed authorized execution or an explicitly verified designed block');
