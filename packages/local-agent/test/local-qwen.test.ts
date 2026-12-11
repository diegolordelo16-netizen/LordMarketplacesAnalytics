import { describe,it,expect } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {parseQwenAnswer,qwenGeometry,runLocalQwen,fetchVerifiedFile,qwenProcessExitError} from '../src/ai/local-qwen';
import type {LocalOcrResult} from '../src/ai/local-ocr';
const fixture:LocalOcrResult={engine:'rapidocr-paddle-v5-latin',width:640,height:360,elapsedMs:10,detectorStatus:'OK',lines:[{text:'CPF 123.456.789-00 senha secreta',confidence:1,box:[[0,0],[.2,0],[.2,.1],[0,.1]]}],regions:[{box:[.1,.1,.8,.2],confidence:.9,textMatches:1},{box:[.1,.3,.8,.4],confidence:.9,textMatches:1},{box:[.1,.5,.8,.6],confidence:.9,textMatches:1}]};
describe('optional local Qwen vision',()=>{
 it('keeps the failing process exit code or signal and the bounded diagnostic tail',()=>{
  expect(qwenProcessExitError(0,null,'warnings')).toBeUndefined();
  expect(qwenProcessExitError(1,null,'png decode failed')?.message).toBe('Qwen inference exit 1: png decode failed');
  expect(qwenProcessExitError(null,'SIGTERM','')?.message).toBe('Qwen inference signal SIGTERM');
  expect(qwenProcessExitError(null,null,'')?.message).toBe('Qwen inference missing exit status');
  expect(qwenProcessExitError(1,null,'old '+'x'.repeat(2100)+' final')?.message).toMatch(/^Qwen inference exit 1: x+ final$/);
 });

 it('streams verified bytes and never promotes corrupt or revoked downloads',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'qwen-stream-test-'));
  const bytes='fixture-only',sha=createHash('sha256').update(bytes).digest('hex');
  const transport:typeof fetch=async()=>new Response(bytes);
  try{
   const target=join(dir,'verified.bin');
   await fetchVerifiedFile('https://example.test/fixture',target,sha,1024,()=>true,()=>{},transport);
   expect(await readFile(target,'utf8')).toBe(bytes);
   await expect(fetchVerifiedFile('https://example.test/fixture',join(dir,'bad.bin'),'0'.repeat(64),1024,()=>true,()=>{},transport)).rejects.toThrow();
   await expect(fetchVerifiedFile('https://example.test/fixture',join(dir,'revoked.bin'),sha,1024,()=>false,()=>{},transport)).rejects.toThrow();
   expect(await readdir(dir)).toEqual(['verified.bin']);
  }finally{await rm(dir,{recursive:true,force:true});}
 });

 it('never passes raw OCR or screenshot pixels to model geometry',()=>{
  const geometry=qwenGeometry(fixture);
  expect(geometry).toHaveLength(3);
  expect(JSON.stringify(geometry)).not.toMatch(/CPF|senha|textMatches|123/);
  expect(qwenGeometry({...fixture,detectorStatus:'UNAVAILABLE'})).toEqual([]);
 });
 it('rejects invalid JSON, commands, missing evidence and out-of-range references',()=>{
  expect(parseQwenAnswer('not JSON',3)).toBeNull();
  const a={screen:'TABLE',elements:['ROW'],evidence:[0,1,2],uncertain:false};
  expect(parseQwenAnswer(JSON.stringify(a),3)).toEqual(a);
  for(const bad of [{...a,click:'button'},{...a,evidence:[3]},{...a,evidence:[]},{...a,evidence:[0,0]},{...a,screen:'UNKNOWN'}])expect(parseQwenAnswer(JSON.stringify(bad),3)).toBeNull();
  expect(parseQwenAnswer(JSON.stringify({screen:'UNKNOWN',elements:[],evidence:[],uncertain:true}),3)?.uncertain).toBe(true);
 });
 it('returns no hint when model cannot be used',async()=>{
  expect(await runLocalQwen({...fixture,regions:[]})).toBeNull();
  if(process.platform!=='win32')expect(await runLocalQwen(fixture)).toBeNull();
 });
});
