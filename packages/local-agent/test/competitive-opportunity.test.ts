import {describe,it,expect} from 'vitest';
import {estimateCompetitiveOpportunity} from '../src/competitive/competitive-opportunity';

const own={visits:1000,orders:20,units:20,unitNetSellingPriceCents:50000,unitContributionCents:12000};
const scenario={additionalVisits:200,targetOrderConversion:.025,incrementalStockUnits:6};
describe('oportunidade competitiva: cenário, não vendas perdidas',()=>{
  it('calcula o ganho conjunto sem somar duas vezes e respeita estoque adicional',()=>{
    expect(estimateCompetitiveOpportunity({own,scenario})).toEqual({
      status:'scenario',currentOrderConversion:.02,targetOrderConversion:.025,
      additionalOrdersBeforeStock:10,additionalUnitsBeforeStock:10,recoverableUnits:6,
      potentialSalesValueCents:300000,potentialContributionCents:72000,
    });
  });
  it('não substitui o funil próprio por um volume rival e não fabrica margem',()=>{
    expect(estimateCompetitiveOpportunity({own:{...own,orders:0,units:0},scenario})).toEqual({status:'unavailable',reason:'missing_own_funnel'});
    expect(estimateCompetitiveOpportunity({own:{...own,unitContributionCents:undefined},scenario})).not.toHaveProperty('potentialContributionCents');
  });
  it('mantém contribuição negativa e distingue zero com estoque ausente',()=>{
    expect(estimateCompetitiveOpportunity({own:{...own,unitContributionCents:-100},scenario})).toMatchObject({potentialContributionCents:-600});
    expect(estimateCompetitiveOpportunity({own,scenario:{...scenario,incrementalStockUnits:0}})).toMatchObject({status:'scenario',recoverableUnits:0,potentialSalesValueCents:0});
  });
  it('rejeita mistura de contadores e projeções inválidas',()=>{
    expect(estimateCompetitiveOpportunity({own:{...own,orders:1001},scenario})).toMatchObject({reason:'invalid_own_funnel'});
    expect(estimateCompetitiveOpportunity({own,scenario:{...scenario,targetOrderConversion:1.1}})).toMatchObject({reason:'invalid_scenario'});
  });
});
