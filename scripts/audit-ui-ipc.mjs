import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const service=read('packages/local-agent/src/service.ts');
const methods=[...new Set([...service.matchAll(/this\.register\(\s*['"]([^'"]+)['"]/g)].map(m=>m[1]))].sort();
const surfaces=['packages/local-agent/panel/src/app.js','packages/extension/panel/panel.js','packages/extension/service-worker.js','packages/local-agent/panel/src/prestart.js','packages/local-agent/src/server/panel-server.ts'];
const sources=surfaces.map(read);
const exceptions={
  "settings.set": "generic protected configuration; specialized forms",
  "guard.evaluate": "internal automation guard",
  "keyword.googleVolume": "superseded by seo.external.volume",
  "competitor.alerts": "superseded by alerts.list",
  "competitor.monitoring.record": "technical evidence ingestion",
  "competitor.evidence.record": "technical evidence ingestion",
  "task.verifySaved": "technical page verification",
  "agent.run": "explicit simulation; real analyses use analysis.run",
  "agent.debate": "superseded by agent.workspace.ask",
  "autoupgrade.apply": "intentionally blocked; validated installer",
  "autoupgrade.rollback": "intentionally blocked; validated installer"
};
const missing=methods.filter(method=>!sources.some(s=>s.includes("'"+method+"'")||s.includes('"'+method+'"')));
assert.deepEqual(missing.filter(method=>!Object.hasOwn(exceptions,method)),[],'IPC methods without reference or explicit classification');
for(const method of Object.keys(exceptions))assert.ok(methods.includes(method),'stale exception '+method);
console.log('IPC inventory: '+methods.length+' registered, '+(methods.length-missing.length)+' with literal references, '+missing.length+' classified without references; no unclassified methods. Static references do not prove runtime accessibility.');
