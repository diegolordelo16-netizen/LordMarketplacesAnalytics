import {describe,it,expect} from 'vitest';
import {catalogIndex,catalogMatch,classifyAssortment,defaultAssortmentPolicy,assortmentMappingSchema} from '../src/growth/assortment-gaps';
const p={...defaultAssortmentPolicy(),enabled:true};
const target={researchId:'00000000-0000-4000-8000-000000000001',category:'Capacetes',attributes:[{key:'cor',value:'Azul'},{key:'tamanho',value:'M'}]};
const product={id:'p',category:'capacetes'};
const sku=(id:string,a:unknown)=>({id,catalog_product_id:'p',attributes_json:JSON.stringify(a)});
describe('E29 assortment gaps',()=>{
 it('requires attributes on the same SKU, not across variants',()=>{
  const i=catalogIndex([product],[sku('a',{cor:'Azul',tamanho:'G'}),sku('b',{cor:'preto',tamanho:'M'})]);
  expect(catalogMatch(i,target).coverage).toBe('ABSENT_IN_CATALOG');
  expect(catalogMatch(catalogIndex([product],[sku('c',{cor:'AZUL',tamanho:'m'})]),target).coverage).toBe('PRESENT');
 });
 it('does not equate missing values or unmapped products with absence',()=>{
  expect(catalogMatch(catalogIndex([product],[sku('a',{cor:'azul'})]),target).coverage).toBe('UNKNOWN');
  expect(catalogMatch(catalogIndex([{id:'p',category:null}],[]),target).coverage).toBe('UNKNOWN');
  expect(catalogMatch(catalogIndex([product],[]),target).coverage).toBe('UNKNOWN');
  expect(catalogMatch(catalogIndex([product],[]),{...target,attributes:[]}).coverage).toBe('PRESENT');
 });
 it('requires confirmed catalog, known demand and configured thresholds',()=>{
  expect(classifyAssortment('ABSENT_IN_CATALOG',1000,20,p,true).status).toBe('ASSORTMENT_RESEARCH_CANDIDATE');
  expect(classifyAssortment('ABSENT_IN_CATALOG',1000,0,p,true)).toMatchObject({status:'ASSORTMENT_RESEARCH_CANDIDATE',searchesPerOffer:null});
  expect(classifyAssortment('ABSENT_IN_CATALOG',1000,null,p,true).status).toBe('INSUFFICIENT_DEMAND_EVIDENCE');
  expect(classifyAssortment('ABSENT_IN_CATALOG',1000,20,p,false).status).toBe('CATALOG_REVIEW_REQUIRED');
  expect(classifyAssortment('ABSENT_IN_CATALOG',20,1,p,true).status).toBe('BELOW_THRESHOLD');
  expect(classifyAssortment('UNKNOWN',1000,20,p,true).status).toBe('CATALOG_INCOMPLETE');
 });
 it('rejects duplicate targets and duplicate normalized attribute keys',()=>{
  const d={marketplace:'mercado_livre',method:'mesma pesquisa',from:'2025-01-01',to:'2025-02-01',catalogReference:'ERP catálogo',catalogCompleteConfirmed:true,mappings:[target]};
  expect(assortmentMappingSchema.safeParse(d).success).toBe(true);
  expect(assortmentMappingSchema.safeParse({...d,mappings:[target,{...target,researchId:'00000000-0000-4000-8000-000000000002',category:'CAPACETES'}]}).success).toBe(false);
  expect(assortmentMappingSchema.safeParse({...d,mappings:[{...target,attributes:[{key:'cor',value:'azul'},{key:'COR',value:'preto'}]}]}).success).toBe(false);
 });
});
