import {describe,it,expect,vi} from 'vitest';
import {hybridVisionPilot,visionHint} from '../src/ai/hybrid-vision-pilot';
const good={screen:'TABLE' as const,elements:['ROW' as const],evidence:[0,1,2],uncertain:false};
const uncertain={...good,uncertain:true};
describe('isolated hybrid vision routing',()=>{
 it('keeps OCR decision and skips all VLMs on insufficient evidence',async()=>{
  const smol=vi.fn(async()=>good),qwen=vi.fn(async()=>good);
  expect(await hybridVisionPilot({candidate:'TABLE_LAYOUT_CHANGED',labels:3,regions:8,smol,qwen})).toEqual({candidate:'TABLE_LAYOUT_CHANGED',trace:['OCR_OMNI']});
  for(const [labels,regions] of [[1,8],[3,2]])expect((await hybridVisionPilot({candidate:null,labels:labels!,regions:regions!,smol,qwen})).candidate).toBeNull();
  expect(smol).not.toHaveBeenCalled();expect(qwen).not.toHaveBeenCalled();
 });
 it('uses lightweight model first and does not invoke Qwen after sufficient evidence',async()=>{
  const smol=vi.fn(async()=>good),qwen=vi.fn(async()=>good);
  expect(await hybridVisionPilot({candidate:null,labels:2,regions:4,smol,qwen})).toEqual({candidate:'LABELS_CHANGED',trace:['SMOL']});
  expect(qwen).not.toHaveBeenCalled();
 });
 it('falls back only after inconclusive Smol, and rejects unsupported results',async()=>{
  const smol=vi.fn(async()=>uncertain),qwen=vi.fn(async()=>good);
  expect(await hybridVisionPilot({candidate:null,labels:2,regions:4,smol,qwen})).toEqual({candidate:'LABELS_CHANGED',trace:['SMOL','QWEN']});
  expect(visionHint({...good,screen:'FORM'},2)).toBeNull();
  expect(visionHint(good,1)).toBeNull();
  expect(visionHint({...good,evidence:[0,1]},2)).toBeNull();
  expect((await hybridVisionPilot({candidate:null,labels:2,regions:4,smol:async()=>null,qwen:async()=>null})).candidate).toBeNull();
 });
});
