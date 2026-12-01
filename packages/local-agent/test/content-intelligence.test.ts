import {describe,it,expect} from 'vitest';
import {defaultContentPolicy,classifyIntent,auditCover,attributeAssociations} from '../src/growth/content-intelligence';
import type {Observation} from '../src/growth/ads-intelligence';
const p={...defaultContentPolicy(),enabled:true,minListingsPerAttribute:2,minVisits:100};
describe('content intelligence',()=>{
 it('uses configured token phrases, not substrings or claimed buyer behaviour',()=>{
  expect(classifyIntent('Comprar capacete',p)).toMatchObject({classification:'PURCHASE',hypothesis:true});
  expect(classifyIntent('Como comprar capacete',p).classification).toBe('MIXED');
  expect(classifyIntent('preçoso',p).classification).toBe('UNCLASSIFIED');
 });
 it('requires explicit cover and reports measured properties without invented pixels',()=>{
  expect(auditCover({role:'GALLERY',width:900,height:900},p).status).toBe('NO_EXPLICIT_COVER');
  expect(auditCover({role:'COVER',width:900,height:900},p)).toMatchObject({status:'PARTIAL_DIMENSIONS_ONLY',meanLuma:null,contrast:null});
  expect(auditCover({role:'COVER',width:400,height:900,meanLuma:10,contrast:5},p).issues).toEqual(expect.arrayContaining(['WIDTH_BELOW_LIMIT','ASPECT_OUTSIDE_RANGE','LUMA_OUTSIDE_RANGE','LOW_GLOBAL_CONTRAST']));
 });
 it('groups only same category, marketplace and filter, with enough listings on each side',()=>{
  const rows=Array.from({length:5},(_,i)=>({listing_id:'l'+i,category:'Capacete',marketplace:'mercado_livre',attributes_json:JSON.stringify({cor:i<2?'Azul':'Preto'})}));
  const observed=new Map<string,Observation>(rows.map((r,i)=>[r.listing_id,{id:'s'+i,key:r.listing_id,label:'a',capturedAt:'2025-01-01',signature:i===4?'other':'same',metrics:{visits:100,orders:i<2?10:5},raw:{}}]));
  expect(attributeAssociations(rows,observed,p)).toEqual(expect.arrayContaining([expect.objectContaining({value:'Azul',listings:2,otherListings:2,differencePp:5,causalProof:false})]));
  expect(attributeAssociations(rows,observed,{...p,minListingsPerAttribute:3})).toEqual([]);
 });
});
