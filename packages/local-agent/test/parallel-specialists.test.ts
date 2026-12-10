import {describe,it,expect} from 'vitest';
import {buildSync} from 'esbuild';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runParallelSpecialists,RecoverableWorkerFailure} from '../src/ai/parallel-specialists';
import {runAgents,type AgentContext,type AgentKey} from '../src/ai/agents';
describe('parallel specialist pilot (actual Node worker threads)',()=>{
 it('uses two independent threads and preserves sequential recommendation parity',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-worker-'));
  try{
   const worker=join(dir,'worker.cjs');
   buildSync({entryPoints:[fileURLToPath(new URL('../src/ai/parallel-agent-worker.ts',import.meta.url))],outfile:worker,bundle:true,platform:'node',target:'node22',format:'cjs'});
   const ctx:AgentContext={accountId:'fixture',listingId:'fixture',marketplace:'mercado_livre',window:{start:'2026-11-01',end:'2026-11-30',days:30},metrics:{contributionMarginPct:-5,stockCoverageDays:2,keywordCoveragePct:20},dataConfidence:0.9,missingData:[]};
   const keys:AgentKey[]=['finance','inventory','seo_demand','conversion_cro'];
   const result=await runParallelSpecialists(worker,keys,ctx);
   expect(new Set(result.threadIds).size).toBe(2);
   expect(result.recommendations).toEqual(runAgents(keys,ctx));
   await expect(runParallelSpecialists(join(dir,'missing.cjs'),keys,ctx,1000)).rejects.toBeInstanceOf(RecoverableWorkerFailure);
  }finally{rmSync(dir,{recursive:true,force:true});}
 },20000);
});
