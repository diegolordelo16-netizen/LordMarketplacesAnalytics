import {Worker} from 'node:worker_threads';
import {AGENT_KEYS,type AgentKey,type AgentContext,type AgentRecommendation} from './agents';
type Result={threadId:number;recommendations:AgentRecommendation[]};
export type WorkerFailureReason='START_FAILED'|'WORKER_ERROR'|'TIMEOUT'|'EXIT_BEFORE_RESULT';
export class RecoverableWorkerFailure extends Error{constructor(readonly reason:WorkerFailureReason){super('especialista local indisponível: '+reason);this.name='RecoverableWorkerFailure';}}
/** Pilot: pure specialist work on independent worker threads. Caller owns trusted
 * context/worker path and must recheck authorization/evidence before any persistence.
 * Deliberately not a database transaction executor. No network or credentials.
 */
export async function runParallelSpecialists(workerPath:string,agents:readonly AgentKey[],context:AgentContext,timeoutMs=10000){
 const keys=[...new Set(agents)];
 if(!keys.length||keys.length>14||keys.some(k=>!AGENT_KEYS.includes(k)))throw Error('especialistas inválidos');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>30000)throw Error('timeout inválido');
 const workers:Worker[]=[];
 const split=Math.ceil(keys.length/2);
 const groups=[keys.slice(0,split),keys.slice(split)].filter(g=>g.length>0);
 try{
  const tasks=groups.map(group=>new Promise<Result>((resolve,reject)=>{
   let worker:Worker;
   try{worker=new Worker(workerPath,{workerData:{agents:group,context},resourceLimits:{maxOldGenerationSizeMb:64,maxYoungGenerationSizeMb:16,stackSizeMb:4}});workers.push(worker);}catch{reject(new RecoverableWorkerFailure('START_FAILED'));return;}
   const timer=setTimeout(()=>reject(new RecoverableWorkerFailure('TIMEOUT')),timeoutMs);
   const fail=(err:unknown)=>{clearTimeout(timer);reject(err);};
   worker.once('error',()=>fail(new RecoverableWorkerFailure('WORKER_ERROR')));
   worker.once('exit',()=>fail(new RecoverableWorkerFailure('EXIT_BEFORE_RESULT')));
   worker.once('message',(data:Result)=>{
    clearTimeout(timer);
    if(!data||data.threadId!==worker.threadId||!Array.isArray(data.recommendations)||data.recommendations.some(r=>!group.includes(r.agentKey)||r.impactRange!==null)){reject(Error('resultado paralelo fora do contrato'));return;}
    resolve(data);
   });
  }));
  const results=await Promise.all(tasks);
  return {recommendations:results.flatMap(r=>r.recommendations),threadIds:results.map(r=>r.threadId),mode:'READ_ONLY_PILOT' as const};
 }finally{await Promise.allSettled(workers.map(w=>w.terminate()));}
}
