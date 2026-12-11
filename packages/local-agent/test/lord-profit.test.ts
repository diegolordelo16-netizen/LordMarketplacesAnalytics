import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const ctx: Record<string, any> = {};
runInNewContext(readFileSync(new URL('../panel/src/lord-profit.js', import.meta.url), 'utf8'), ctx);
const { simulate, csvCell, markup } = ctx.LordProfit;
const input = {
  mode: 'manual', platform: 'shopee', listPrice: 20000, cost: 7500, packaging: 300,
  shippingCost: 2000, shippingReceived: 1500, fixedFee: 500, adBudget: 10000, monthlyFixed: 60000,
  commission: 1500, extraFee: 200, tax: 600, affiliate: 500, pix: 800, targetMargin: 2000,
  offer: 1000, coupon: 500, roas: 400, units: 20, shopeeCpf: false,
};

describe('Lord Profit do Cockpit', () => {
  it('calcula cupom sequencial, Pix, impostos, afiliado, Ads e custos fixos', () => {
    const r = simulate(input);
    expect(r.price).toBe(17100);
    expect(r.direct.revenue).toBe(18600);
    expect(r.direct.buyerPix).toBeCloseTo(17232);
    expect(r.direct.platformFees).toBe(3407);
    expect(r.direct.tax).toBe(1116);
    expect(r.direct.contribution).toBe(4277);
    expect(r.affiliate.contribution).toBe(3422);
    expect(r.roasMin).toBeCloseTo(17100 / 4277);
    expect(r.acosMax).toBeCloseTo(4277 / 171);
    expect(r.monthlyUnits).toBe(15);
    expect(r.monthlyResult).toBe(25540);
    expect(r.adProfit).toBeCloseTo(40000 / 17100 * 4277 - 10000);
  });
  it('não subestima o ponto de equilíbrio na faixa descontínua da Shopee', () => {
    const payload = { ...input, mode: 'v15', cost: 6100, listPrice: 8000, packaging: 0,
      shippingCost: 0, shippingReceived: 0, tax: 0, offer: 0, coupon: 0, extraFee: 0 };
    const r = simulate(payload);
    expect(r.direct.contribution).toBe(-820);
    expect(r.floor).toBe(8954);
    expect(simulate({ ...payload, listPrice: 8953 }).direct.contribution).toBeCloseTo(-0.42);
    expect(simulate({ ...payload, listPrice: 8954 }).direct.contribution).toBeCloseTo(0.44);
    expect(r.target).toBeGreaterThan(r.floor);
  });
  it('aplica tarifas nas bordas sem misturar os canais', () => {
    const p = { ...input, mode: 'v15', tax: 0, offer: 0, coupon: 0, extraFee: 0 };
    const at = (platform: string, listPrice: number) => simulate({ ...p, platform, listPrice });
    expect(at('tiktok', 4999).direct.platformFees).toBeCloseTo(899.9);
    expect(at('tiktok', 5000).direct.platformFees).toBe(900);
    expect(at('mercado', 7899).direct.platformFees).toBeCloseTo(1959.85);
    expect(at('mercado', 7900).direct.platformFees).toBe(1185);
    const r = at('shopee', 9000);
    expect(r.comparisons.find((c: { platform: string }) => c.platform === 'mercado').direct)
      .toBeCloseTo(9000 + input.shippingReceived - input.cost - input.packaging - input.shippingCost - 1710);
  });
  it('separa impossibilidade, rejeita entrada inválida e não usa cenário manual como comparador real', () => {
    expect(simulate({ ...input, tax: 10000 }).floor).toBeNull();
    expect(simulate({ ...input, tax: 10000 }).monthlyUnits).toBeNull();
    expect(simulate({ ...input, tax: 10000 }).roasMin).toBeNull();
    expect(simulate(input).comparisons).toEqual([]);
    expect(() => simulate({ ...input, listPrice: 1, coupon: 9999 })).toThrow('deve ser positivo');
    expect(() => simulate({ ...input, cost: -1 })).toThrow('Valor inválido');
    expect(() => simulate({ ...input, platform: '__proto__' })).toThrow('canal válido');
  });
  it('inverte descontos sequenciais em centavos sem ultrapassar o limite da vitrine', () => {
    const example = simulate(input);
    expect(example.listFloor).toBe(13504);
    expect(example.listTarget).toBe(18858);
    expect(example.listTargetAffiliate).toBe(20671);
    const pairs = [['floor','listFloor'],['affiliateFloor','listAffiliateFloor'],
      ['target','listTarget'],['targetAffiliate','listTargetAffiliate']] as const;
    for (const mode of ['manual','v15']) for (const platform of ['shopee','mercado','tiktok','shein','temu'])
      for (const offer of [0,1000,4999,9999]) for (const coupon of [0,500,3333,9999])
        for (const tax of [600,10000]) {
          const x = {...input, mode, platform, offer, coupon, tax, listPrice:100000000};
          const final = (p: number) => Math.round(Math.round(p*(10000-offer)/10000)*(10000-coupon)/10000);
          const result = simulate(x);
          for (const [k,l] of pairs) {
            const target = result[k], list = result[l];
            if (target === null || final(x.listPrice) < target) expect(list).toBeNull();
            else {
              expect(final(list)).toBe(target);
              expect(list === 1 || final(list-1) < target).toBe(true);
            }
          }
        }
  });
  it('protege CSV contra fórmulas e não usa bibliotecas externas', () => {
    expect(csvCell(' =1+1')).toBe('"\' =1+1"');
    expect(csvCell('ABC;"X"')).toBe('"ABC;""X"""');
    expect(markup()).not.toMatch(/https?:/);
    expect(markup()).toContain('Taxas da minha loja (manual)');
  });
});
