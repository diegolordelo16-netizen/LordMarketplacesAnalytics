import {describe,it,expect} from 'vitest';
import {findJoomPulseEstimates,normalizeJoomPulseEstimate,type JoomPulseEstimate} from '../src/competitive/joompulse-estimates';
import {buildCompetitiveAuditReport,renderCompetitiveAuditReportHtml,renderCompetitiveAuditReportCsv,type AuditSnapshot} from '../src/competitive/competitive-audit-report';
const at='2026-12-03T17:30:00Z';
const listingUrl='https://produto.mercadolivre.com.br/MLB-3930000010-volt-_JM';
const m:JoomPulseEstimate={marketplace:'mercado_livre',listingId:'MLB3930000010',listingUrl,period:'7d',start:'2026-11-25',end:'2026-12-02',observedAt:at,estimatedUnits:0};
const sh:JoomPulseEstimate={marketplace:'shopee',listingId:'12000.23000',listingUrl:'https://shopee.com.br/product/12000/23000',period:'30d',start:'2026-11-02',end:'2026-12-02',observedAt:at,estimatedRevenueCents:765400};
const other:AuditSnapshot={marketplace:'mercado_livre',scope:'seller_offer',id:m.listingId,url:listingUrl,title:'Volt candidato',sellerName:'Loja rival',observedAt:at};
const own:AuditSnapshot={...other,id:'MLB3930000011',url:'https://produto.mercadolivre.com.br/MLB-3930000011-volt-_JM',title:'Volt próprio',sellerName:'Minha loja'};
describe('JoomPulse opcional e isolado',()=>{
 it('respeita as janelas de cada mercado e não confunde zero com falta de dado',()=>{
  expect(normalizeJoomPulseEstimate({...m,listingUrl:listingUrl+'?token=descartar'})).toMatchObject({listingUrl,estimatedUnits:0});
  expect(normalizeJoomPulseEstimate(sh)).toMatchObject({listingId:'12000.23000',estimatedRevenueCents:765400});
  for(const row of [{...sh,period:'7d'},{...sh,start:'2026-11-01'},{...m,observedAt:'2026-12-01T00:00:00Z'},{...m,start:'2026-11-05'},{...m,estimatedUnits:undefined},{...m,estimatedUnits:-1}])
    expect(normalizeJoomPulseEstimate(row as JoomPulseEstimate)).toBeUndefined();
 });
 it('recusa catálogo, host incompatível, IDs diferentes e estimativas conflitantes',()=>{
  expect(findJoomPulseEstimates([{...m,listingUrl:'https://www.mercadolivre.com.br/volt/p/MLB3930000010'},{...m,listingId:'MLB3930000011'},{...m,listingUrl:listingUrl.replace('.com.br','.com.br.evil.test')}])).toEqual([]);
  expect(findJoomPulseEstimates([m,{...m,estimatedUnits:4},m])).toEqual([]);
  expect(findJoomPulseEstimates([m,m])).toHaveLength(1);
 });
 it('não vira métrica observada, alerta, ordenação ou vendedor confirmado',()=>{
  const base=buildCompetitiveAuditReport({coverage:[],listings:[{own,candidates:[other]}]});
  const r=buildCompetitiveAuditReport({coverage:[],listings:[{own,candidates:[other],joomPulse:[m,sh]}]});
  expect(r.listings[0]?.rivals).toEqual([]);
  expect(r.listings[0]?.actions).toEqual(base.listings[0]?.actions);
  const html=renderCompetitiveAuditReportHtml(r), csv=renderCompetitiveAuditReportCsv(r);
  expect(html).toContain('0 unidades estimadas');
  expect(html).not.toContain('7.654');
  expect(csv).toContain('"vendas_estimadas";"0";"estimativa";"7d"');
  expect(csv).not.toContain('diferenca_preco_centavos');
  expect(csv).not.toContain('765400');
  expect(renderCompetitiveAuditReportHtml(base)).not.toContain('JoomPulse');
 });
});