import { describe,it,expect } from 'vitest';
import {parseQwenAnswer,qwenGeometry,runLocalQwen} from '../src/ai/local-qwen';
import type {LocalOcrResult} from '../src/ai/local-ocr';
const fixture:LocalOcrResult={engine:'rapidocr-paddle-v5-latin',width:640,height:360,elapsedMs:10,detectorStatus:'OK',lines:[{text:'CPF 123.456.789-00 senha secreta',confidence:1,box:[[0,0],[.2,0],[.2,.1],[0,.1]]}],regions:[{box:[.1,.1,.8,.2],confidence:.9,textMatches:1},{box:[.1,.3,.8,.4],confidence:.9,textMatches:1},{box:[.1,.5,.8,.6],confidence:.9,textMatches:1}]};
describe('optional local Qwen vision',()=>{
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
