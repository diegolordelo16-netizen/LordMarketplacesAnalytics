import {describe,it,expect} from 'vitest';
import {recallContext} from '../src/ai/autonomous-recall';
import {saveSkillSchema} from '../src/ai/autonomous-skills';
describe('local recall and declarative skills',()=>{
 it('ranks relevant confirmed notes, retains constraints and does not invent relevance',()=>{
  const note=(id:string,category:string,body:string)=>({id,category,body,revision:id,updatedAt:'2026-12-09'});
  const notes=[note('a','GOAL','Conversão e estoque'),note('b','CONSTRAINT','Não alterar preços'),note('c','OBSERVATION','Campanha antiga')];
  expect(recallContext(notes,'Conversao estoque').map(x=>x.id)).toEqual(['a','b']);
  expect(recallContext(notes,'Nada relacionado').map(x=>x.id)).toEqual(['b']);
 });
 it('keeps a confirmed constraint visible when relevant goals saturate bounded recall',()=>{
  const note=(id:string,category:string,body:string)=>({id,category,body,revision:id,updatedAt:'2026-12-09'});
  const goals=Array.from({length:6},(_,i)=>note('g'+i,'GOAL','Estoque vendas margem'));
  const constraint=note('c','CONSTRAINT','Não modificar preços');
  const notes=[...goals,constraint];
  expect(recallContext(notes,'estoque vendas margem').map(x=>x.id)).toEqual(['g0','g1','g2','g3','c']);
  expect(recallContext(notes,'estoque vendas margem',1).map(x=>x.id)).toEqual(['c']);
  expect(recallContext(notes,'estoque vendas margem',0)).toEqual([]);
  expect(recallContext(goals,'estoque vendas margem').map(x=>x.id)).toEqual(['g0','g1','g2','g3','g4']);
  expect(recallContext(notes,'estoque vendas margem',10).filter(x=>x.category==='CONSTRAINT')).toHaveLength(1);
  expect(recallContext(notes,'nada relacionado').map(x=>x.id)).toEqual(['c']);
  expect(recallContext(notes,'estoque vendas margem',5)).toEqual(recallContext(notes,'estoque vendas margem',5));
 });
 it('rejects executable skills and out of bounds cadence',()=>{
  const v={action:'SAVE_SKILL',accountId:'a',skillId:'12345678-1234-4234-8234-123456789012',expectedRevision:null,title:'Estoque',days:30,cadenceMinutes:60,confirmed:true};
  expect(saveSkillSchema.safeParse(v).success).toBe(true);
  expect(saveSkillSchema.safeParse({...v,script:'exec'}).success).toBe(false);
  expect(saveSkillSchema.safeParse({...v,cadenceMinutes:1}).success).toBe(false);
 });
});
