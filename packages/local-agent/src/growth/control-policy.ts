import { z } from 'zod';

export const GROWTH_MODULES=['radar','drivers','simulator','funnel','underused','financial'] as const;
export type GrowthModule=typeof GROWTH_MODULES[number];
const moduleSchema=z.object({enabled:z.boolean(),level:z.number().int().min(0).max(3)}).strict();
export const growthPolicySchema=z.object({
  paused:z.boolean(),
  modules:z.object({radar:moduleSchema,drivers:moduleSchema,simulator:moduleSchema,funnel:moduleSchema,underused:moduleSchema,financial:moduleSchema}).strict(),
  days:z.number().int().min(1).max(90),
  minVisits:z.number().int().min(100).max(10000000),
  minOrders:z.number().int().min(10).max(1000000),
  minTrafficDropPct:z.number().finite().min(1).max(100),
  recoveryPct:z.array(z.number().int().min(1).max(100)).min(1).max(10),
  rankingPct:z.number().int().min(1).max(100),
  maxProjectedGmvCents:z.number().int().min(0).max(1000000000),
  minHistoricalMarginPct:z.number().finite().min(-100).max(100),
  maxListings:z.number().int().min(1).max(1000),
}).strict().superRefine((v,ctx)=>{
  if(new Set(v.recoveryPct).size!==v.recoveryPct.length||!v.recoveryPct.includes(v.rankingPct))ctx.addIssue({code:'custom',message:'cenários únicos e percentual de ranking presente nos cenários',path:['recoveryPct']});
  for(const key of GROWTH_MODULES)if(v.modules[key].enabled!==(v.modules[key].level>0))ctx.addIssue({code:'custom',message:'módulo desativado exige nível zero; ativo exige nível positivo',path:['modules',key]});
});
export type GrowthPolicy=z.infer<typeof growthPolicySchema>;
export function defaultGrowthPolicy():GrowthPolicy{
  return {paused:false,modules:{radar:{enabled:false,level:0},drivers:{enabled:false,level:0},simulator:{enabled:false,level:0},funnel:{enabled:false,level:0},underused:{enabled:false,level:0},financial:{enabled:false,level:0}},days:7,minVisits:100,minOrders:10,minTrafficDropPct:20,recoveryPct:[25,50,100],rankingPct:25,maxProjectedGmvCents:1000000,minHistoricalMarginPct:0,maxListings:100};
}
export function moduleAllowed(p:GrowthPolicy,key:GrowthModule,minLevel=2):boolean{
  return !p.paused&&p.modules[key].enabled&&p.modules[key].level>=minLevel;
}
export function growthPreset(name:'conservative'|'balanced'|'expansion'):GrowthPolicy{
  const p=defaultGrowthPolicy();
  if(name==='conservative')return {...p,minVisits:300,minOrders:30,recoveryPct:[10,25,50],rankingPct:10,minHistoricalMarginPct:20,maxProjectedGmvCents:200000};
  if(name==='expansion')return {...p,minVisits:200,minOrders:20,maxProjectedGmvCents:5000000,minHistoricalMarginPct:15};
  return p;
}
