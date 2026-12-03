/** Scenario analysis only. Rival volume is not an input: it is not attributable to the owner. */
export type CompetitiveOpportunityInput = {
  /** Same own offer/SKU, time window and account. Orders and visits must be from comparable counters. */
  own: { visits: number; orders: number; units: number; unitNetSellingPriceCents: number; unitContributionCents?: number };
  scenario: {
    additionalVisits: number;
    targetOrderConversion: number;
    /** Sellable additional units after reserving inventory for the current baseline. */
    incrementalStockUnits: number;
  };
};
type Unavailable = 'missing_own_funnel' | 'invalid_own_funnel' | 'invalid_scenario' | 'overflow';
export type CompetitiveOpportunity = { status:'unavailable'; reason:Unavailable } | {
  status:'scenario'; currentOrderConversion:number; targetOrderConversion:number;
  additionalOrdersBeforeStock:number; additionalUnitsBeforeStock:number; recoverableUnits:number;
  potentialSalesValueCents:number; potentialContributionCents?:number;
};
const safe = (n:number) => Number.isSafeInteger(n) && n >= 0;
export function estimateCompetitiveOpportunity(input:CompetitiveOpportunityInput):CompetitiveOpportunity {
  const {own,scenario}=input;
  if(!safe(own.visits)||!safe(own.orders)||!safe(own.units)||!safe(own.unitNetSellingPriceCents)||
    own.orders>own.visits||own.units<own.orders||
    (own.unitContributionCents!==undefined && (!Number.isSafeInteger(own.unitContributionCents)||own.unitContributionCents>own.unitNetSellingPriceCents))) {
    return {status:'unavailable',reason:'invalid_own_funnel'};
  }
  // Zero orders do not support a units/order estimate; a buyer's sales cannot fill this gap.
  if(own.visits===0||own.orders===0||own.unitNetSellingPriceCents===0) return {status:'unavailable',reason:'missing_own_funnel'};
  if(!safe(scenario.additionalVisits)||!safe(scenario.incrementalStockUnits)||
    !Number.isFinite(scenario.targetOrderConversion)||scenario.targetOrderConversion<0||scenario.targetOrderConversion>1) {
    return {status:'unavailable',reason:'invalid_scenario'};
  }
  const totalVisits=own.visits+scenario.additionalVisits;
  if(!safe(totalVisits))return {status:'unavailable',reason:'overflow'};
  const currentOrderConversion=own.orders/own.visits;
  const additionalOrdersBeforeStock=Math.max(0,Math.floor(totalVisits*scenario.targetOrderConversion+1e-9)-own.orders);
  const additionalUnitsBeforeStock=Math.floor(additionalOrdersBeforeStock*(own.units/own.orders)+1e-9);
  const recoverableUnits=Math.min(additionalUnitsBeforeStock,scenario.incrementalStockUnits);
  const potentialSalesValueCents=recoverableUnits*own.unitNetSellingPriceCents;
  const potentialContributionCents=own.unitContributionCents===undefined?undefined:recoverableUnits*own.unitContributionCents;
  if(!safe(additionalUnitsBeforeStock)||!safe(potentialSalesValueCents)||
    (potentialContributionCents!==undefined&&!Number.isSafeInteger(potentialContributionCents)))return {status:'unavailable',reason:'overflow'};
  return {status:'scenario',currentOrderConversion,targetOrderConversion:scenario.targetOrderConversion,
    additionalOrdersBeforeStock,additionalUnitsBeforeStock,recoverableUnits,potentialSalesValueCents,
    ...(potentialContributionCents===undefined?{}:{potentialContributionCents})};
}
