import { describe,expect,it } from 'vitest';
import { defaultGrowthPolicy,growthPolicySchema,growthPreset,moduleAllowed,GROWTH_MODULES } from '../src/growth/control-policy';
import { growthOpportunity } from '../src/growth/growth-opportunity';
describe('Growth policy',()=>{
  it('starts disabled and presets do not grant authorization',()=>{
    for(const p of [defaultGrowthPolicy(),growthPreset('conservative'),growthPreset('balanced'),growthPreset('expansion')]){
      expect(growthPolicySchema.safeParse(p).success).toBe(true);
      expect(GROWTH_MODULES.every(k=>!moduleAllowed(p,k,1))).toBe(true);
    }
  });
  it('enforces levels and pause',()=>{
    const p=defaultGrowthPolicy();p.modules.simulator={enabled:true,level:2};
    expect(moduleAllowed(p,'simulator',3)).toBe(false);
    p.modules.simulator.level=3;expect(moduleAllowed(p,'simulator',3)).toBe(true);
    p.paused=true;expect(moduleAllowed(p,'simulator',3)).toBe(false);
  });
  it('rejects inconsistent activation, duplicate scenarios and unsupported autonomy',()=>{
    const p=defaultGrowthPolicy();
    expect(growthPolicySchema.safeParse({...p,recoveryPct:[25,25]}).success).toBe(false);
    expect(growthPolicySchema.safeParse({...p,rankingPct:10}).success).toBe(false);
    expect(growthPolicySchema.safeParse({...p,modules:{...p.modules,radar:{enabled:true,level:0}}}).success).toBe(false);
    expect(growthPolicySchema.safeParse({...p,modules:{...p.modules,radar:{enabled:true,level:5}}}).success).toBe(false);
  });
  it('applies scenario cap, thresholds and custom ranking to calculations',()=>{
    const current={gmv:6000,visits:600,orders:60,stockAvailable:120,units:72};
    const previous={gmv:10000,visits:1000,orders:100};
    const p={...defaultGrowthPolicy(),recoveryPct:[10,50],rankingPct:50,maxProjectedGmvCents:20000,minTrafficDropPct:50};
    const g=growthOpportunity(current,previous,true,p);
    expect(g.scenarios.map(s=>s.recoveryFraction)).toEqual([0.1,0.5]);
    expect(g.scenarios.every(s=>s.incrementalGmvCents<=20000)).toBe(true);
    expect(g.best?.recoveryFraction).toBe(0.5);
    expect(g.underused).toBe(false);
    expect(growthOpportunity(current,previous,true,{...p,maxProjectedGmvCents:0}).scenarios).toEqual([]);
    expect(growthOpportunity(current,previous,true,{...p,minVisits:1000}).status).toBe('INSUFFICIENT_EVIDENCE');
  });
});
