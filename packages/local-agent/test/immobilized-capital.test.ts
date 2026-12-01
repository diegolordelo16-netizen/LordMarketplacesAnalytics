import {describe,it,expect} from 'vitest';
import {evaluateImmobilized,defaultImmobilized,immobilizedInputSchema} from '../src/growth/immobilized-capital';
const p={...defaultImmobilized(),enabled:true,minAgeDays:90,reviewThresholdCents:500};
const revision='00000000-0000-4000-8000-000000000001';
const row={skuId:'s',sku:'SKU',revision,position:{units:10,observedAt:'2025-06-01T12:00:00Z',poolKey:'ERP',reference:'inventário',unit:'UNIT' as const,uniqueBalanceConfirmed:true as const},updatedBy:'u',updatedAt:'2025-06-01T12:00:00Z',costId:'cost',costVersion:1,costValidFrom:'2025-01-01',unitCostCents:100,capitalCents:1000,status:'VALUED',review:true};
const item=immobilizedInputSchema.parse({items:[{skuId:'s',positionRevision:revision,reference:'inventário',lots:[{lotKey:'A',receivedOn:'2025-01-01',units:6},{lotKey:'B',receivedOn:'2025-05-01',units:4}],scenario:{units:3,horizonDays:30,netPriceCents:200,otherCostsPerUnitCents:50,allOtherCostsConfirmed:true}}],completeLotsConfirmed:true,distinctLotsConfirmed:true}).items[0]!;
describe('E47 immobilized capital',()=>{
 it('values only reconciled aged units and scenario',()=>{
 expect(evaluateImmobilized(item,row,p)).toMatchObject({status:'VALUED',agedUnits:6,agedCapitalCents:600,agedPct:60,review:true,scenario:{netRevenueCents:600,profitCents:150,marginPct:25,releasedCapitalCents:300,remainingAgedCapitalCents:300}});
 });
 it('blocks stale revisions, incomplete lots and future lots',()=>{
 expect(evaluateImmobilized(item,{...row,revision:null},p).status).toBe('POSITION_REVISION_CHANGED');
 expect(evaluateImmobilized({...item,lots:[]},row,p).status).toBe('LOT_BALANCE_MISMATCH');
 expect(evaluateImmobilized({...item,lots:[{lotKey:'A',receivedOn:'2025-06-02',units:10}]},row,p).status).toBe('LOT_AFTER_POSITION');
 expect(evaluateImmobilized(item,{...row,status:'DUPLICATE_BALANCE'},p).agedCapitalCents).toBeNull();
 expect(()=>evaluateImmobilized({...item,scenario:{...item.scenario!,units:7}},row,p)).toThrow();
 });
 it('accepts explicit zero and rejects duplicate lots',()=>{
 expect(evaluateImmobilized({...item,lots:[],scenario:undefined},{...row,position:{...row.position,units:0},capitalCents:0},p)).toMatchObject({status:'VALUED',agedCapitalCents:0,agedPct:null,review:false});
 expect(immobilizedInputSchema.safeParse({items:[{...item,lots:[item.lots[0],item.lots[0]]}],completeLotsConfirmed:true,distinctLotsConfirmed:true}).success).toBe(false);
 });
});
