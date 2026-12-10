import {describe,it,expect,vi} from 'vitest';
import {classifyAutonomousCommand,autonomousCommandReply,localRecognitionAvailable,localRecognitionProbe,listenLocalCommand} from '../panel/src/autonomous-voice.js';
describe('Jarvis local read-only voice commands',()=>{
 it('classifies bounded Portuguese queries and rejects mutating commands',()=>{
  expect(classifyAutonomousCommand('Jarvis, missões!')).toBe('MISSIONS');
  expect(classifyAutonomousCommand('Jarvis, oportunidades')).toBe('OPPORTUNITIES');
  expect(classifyAutonomousCommand('Jarvis, alterar preço')).toBeNull();
  expect(classifyAutonomousCommand('mostrar custos e publicar')).toBeNull();
  expect(autonomousCommandReply('consumo',{brief:'r',missions:'m',opportunities:'o',failures:'f',usage:'u'})).toBe('u');
 });
 it('does not start legacy or unavailable recognition',async()=>{
  const start=vi.fn();
  class Legacy {start=start;}
  expect(await localRecognitionAvailable(Legacy)).toBe(false);
  expect(await listenLocalCommand(Legacy)).toBeNull();
  expect(start).not.toHaveBeenCalled();
 });
 it('distinguishes missing language support, timed out probe, and denied microphone without remote fallback',async()=>{
  class Local {
   static available=vi.fn(async():Promise<string>=> 'downloadable');
   get processLocally(){return this.local;}
   set processLocally(v){this.local=v;}
   local=false;
   onerror?: (e:{error:string})=>void;
   start(){this.onerror?.({error:'not-allowed'});}
  }
  const status=vi.fn();
  expect(await localRecognitionProbe(Local)).toBe('LANGUAGE_UNAVAILABLE');
  expect(await listenLocalCommand(Local,()=>true,status)).toBeNull();
  expect(status).toHaveBeenLastCalledWith('LANGUAGE_UNAVAILABLE');
  Local.available.mockResolvedValue('available');
  expect(await listenLocalCommand(Local,()=>true,status)).toBeNull();
  expect(status).toHaveBeenLastCalledWith('PERMISSION_DENIED');
  vi.useFakeTimers();
  try{
   Local.available.mockImplementation(()=>new Promise<string>(()=>{}));
   const probe=localRecognitionProbe(Local);
   await vi.advanceTimersByTimeAsync(5001);
   expect(await probe).toBe('PROBE_TIMEOUT');
  }finally{vi.useRealTimers();}
 });
 it('uses processLocally and rechecks the current view before starting',async()=>{
  const start=vi.fn();
  class Local {
   static available=vi.fn(async()=> 'available');
   get processLocally(){return this.local;}
   set processLocally(v){this.local=v;}
   local=false;
   onresult?: (e:{results:Array<Array<{transcript:string}>>})=>void;
   start(){start(this.processLocally);this.onresult?.({results:[[{transcript:'resumo'}]]});}
  }
  expect(await listenLocalCommand(Local,()=>false)).toBeNull();
  expect(start).not.toHaveBeenCalled();
  expect(await listenLocalCommand(Local)).toBe('resumo');
  expect(start).toHaveBeenCalledWith(true);
 });
});
