export interface ProfitScenario {
  platform: string;
  mode: string;
  price: number;
  itemId?: string;
  quote?: { source: string; itemId: string; priceCents: number; saleFeeCents: number; fixedFeeCents: number };
  materials: number;
  labor: number;
  overhead: number;
  packaging: number;
  freight: number;
  tax: number;
  affiliate: number;
  ads: number;
  target: number;
  volume: number;
  monthly: number;
  commission?: number;
  fixed?: number;
  program?: number;
  programCap?: number;
}
export interface ProfitResult {
  price: number;
  unitCost: number;
  rate: number;
  commission: number;
  fixed: number;
  programFee: number;
  platformFees: number;
  tax: number;
  affiliate: number;
  ads: number;
  beforeAds: number;
  contribution: number;
  margin: number;
  monthlyProfit: number;
  maxAds: number;
  breakEvenRoas: number | null;
  breakEvenVolume: number | null;
}
export function simulate(scenario: ProfitScenario): ProfitResult;
export function minimumPrice(scenario: ProfitScenario, target?: number): number | null;
