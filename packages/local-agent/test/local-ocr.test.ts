import {describe,it,expect} from 'vitest';
import {localOcrOutput,classifyLocalOcr,type LocalOcrResult} from '../src/ai/local-ocr';
const box:[[number,number],[number,number],[number,number],[number,number]]=[[0.1,0.1],[0.2,0.1],[0.2,0.2],[0.1,0.2]];
const result=(texts:string[],confidence=0.95):LocalOcrResult=>({engine:'rapidocr-paddle-v5-latin',width:1000,height:500,elapsedMs:200,lines:texts.map(text=>({text,confidence,box}))});
describe('Lord Vision OCR recovery evidence',()=>{
 it('recognizes Brazilian labels and currency without treating them as captured commercial data',()=>{
  const value=classifyLocalOcr(result(['Produto','Preço','Estoque','Vendas','R$ 1.234,56']));
  expect(value).toMatchObject({candidate:'TABLE_LAYOUT_CHANGED',labels:4,lineCount:5});
  expect(JSON.stringify(value)).not.toContain('1.234');
 });
 it('rejects weak or insufficient evidence',()=>{
  expect(classifyLocalOcr(result(['Produto','Preço','Estoque','R$ 1.234,56'],0.5)).candidate).toBeNull();
  expect(classifyLocalOcr(result(['Preço','R$ 1.234,56'])).candidate).toBeNull();
  expect(classifyLocalOcr(result(['Produto','Preço','Estoque'])).candidate).toBeNull();
 });
 it('validates worker output and rejects unexpected coordinates and fields',()=>{
  expect(localOcrOutput.safeParse(result(['Preço'])).success).toBe(true);
  expect(localOcrOutput.safeParse({...result(['Preço']),lines:[{text:'Preço',confidence:0.9,box:[[2,0],[0,0],[0,0],[0,0]]}]}).success).toBe(false);
  expect(localOcrOutput.safeParse({...result(['Preço']),command:'click'}).success).toBe(false);
 });
});

describe('multimodal region schema',()=>{
 it('accepts normalized regions and rejects reversed geometry and arbitrary actions',()=>{
  const region={box:[0.1,0.1,0.2,0.2],confidence:0.9,textMatches:1};
  const base={...result(['Preço']),detectorStatus:'OK'};
  expect(localOcrOutput.safeParse({...base,regions:[region]}).success).toBe(true);
  expect(localOcrOutput.safeParse({...base,regions:[{...region,box:[0.3,0.1,0.2,0.2]}]}).success).toBe(false);
  expect(localOcrOutput.safeParse({...base,regions:[{...region,action:'click'}]}).success).toBe(false);
 });
});

it('fuses OCR with independent visual regions for renamed headings, without exporting recognized text',()=>{
 const input=result(['Produto','Preço','R$ 123,00']);
 input.lines=input.lines.map((line,i)=>({...line,box:[[.1,.1+i*.2],[.2,.1+i*.2],[.2,.2+i*.2],[.1,.2+i*.2]]}));
 input.detectorStatus='OK';
 input.regions=input.lines.map(line=>({box:[.09,line.box[0][1]-.01,.21,line.box[2][1]+.01],confidence:.9,textMatches:1}));
 expect(classifyLocalOcr(input)).toMatchObject({candidate:'LABELS_CHANGED',corroboratedRegions:3});
 expect(JSON.stringify(classifyLocalOcr(input))).not.toContain('123');
 expect(classifyLocalOcr({...input,detectorStatus:'UNAVAILABLE'}).candidate).toBeNull();
 expect(classifyLocalOcr({...input,regions:input.regions.slice(0,2)}).candidate).toBeNull();
 expect(classifyLocalOcr({...input,regions:[...input.regions,...input.regions]}).candidate).toBeNull();
});
