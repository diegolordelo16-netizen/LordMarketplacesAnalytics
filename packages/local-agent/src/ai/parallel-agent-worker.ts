import {parentPort,workerData,threadId} from 'node:worker_threads';
import {runAgents,type AgentKey,type AgentContext} from './agents';
if(!parentPort)throw Error('worker isolado necessário');
const {agents,context}=workerData as {agents:AgentKey[];context:AgentContext};
// The worker has no database connection, credentials, network calls or executable user input.
parentPort.postMessage({threadId,recommendations:runAgents(agents,context)});
