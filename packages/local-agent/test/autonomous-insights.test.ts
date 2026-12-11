import {describe,it,expect} from 'vitest';
import {autonomousSkills,rememberSchema,forgetSchema} from '../src/ai/autonomous-insights';
const note={action:'REMEMBER',accountId:'a',noteId:'12345678-1234-4234-8234-123456789012',expectedRevision:null,category:'GOAL',body:'Priorizar lucro',confirmed:true};
describe('Jarvis context and bounded skill templates',()=>{
 it('requires explicit confirmation, scope and bounded inert text',()=>{
  expect(rememberSchema.parse(note).body).toBe('Priorizar lucro');
  for(const v of [{...note,confirmed:false},{...note,body:'x'.repeat(501)},{...note,ownerId:'other'},{...note,command:'publish'}])expect(rememberSchema.safeParse(v).success).toBe(false);
  expect(forgetSchema.safeParse({...note,action:'FORGET'}).success).toBe(false);
 });
 it('ships bounded declarative local mission templates only',()=>{
  expect(new Set(autonomousSkills.map(s=>s.id)).size).toBe(autonomousSkills.length);
  expect(autonomousSkills.every(s=>s.cadenceMinutes>=60&&s.days>=1&&s.days<=365)).toBe(true);
 });
});
