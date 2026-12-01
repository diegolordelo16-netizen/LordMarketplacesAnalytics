import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const count=z.number().int().min(0).max(1000000000);
const pct=z.number().finite().min(0).max(100);
const money=z.number().int().min(0).max(1000000000000);
const supplierId=z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const supplier=z.object({id:supplierId,name:z.string().trim().min(1).max(120),active:z.boolean()}).strict();
export const supplierPolicySchema=z.object({enabled:z.boolean(),maxDays:z.number().int().min(1).max(366),maxSuppliers:z.number().int().min(1).max(30),minReceivedUnits:count.min(1),minInspectedUnits:count.min(1),minCompletedOrders:count.min(1),minDueOrders:count.min(1),maxUnitCostCents:money,maxLeadDays:z.number().finite().min(0).max(3650),maxDefectPct:pct,minOnTimePct:pct,suppliers:z.array(supplier).max(100)}).strict().refine(p=>new Set(p.suppliers.map(s=>s.id.toLowerCase())).size===p.suppliers.length,'cadastro duplicado');
export type SupplierPolicy=z.infer<typeof supplierPolicySchema>;
export const defaultSupplier=():SupplierPolicy=>({enabled:false,maxDays:90,maxSuppliers:20,minReceivedUnits:20,minInspectedUnits:20,minCompletedOrders:5,minDueOrders:5,maxUnitCostCents:100000000,maxLeadDays:30,maxDefectPct:2,minOnTimePct:90,suppliers:[]});
export const supplierKey=(accountId:string)=>'lord_control:supplier_intelligence:'+JSON.stringify(accountId);
export function readSupplier(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',supplierKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:supplierPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultSupplier()};
}
const receipt=z.object({receivedUnits:count.min(1),landedCostCents:money}).strict();
const inspection=z.object({inspectedUnits:count.min(1),defectiveUnits:count}).strict().refine(x=>x.defectiveUnits<=x.inspectedUnits,'defeitos excedem unidades inspecionadas');
const lead=z.object({completedOrders:count.min(1),totalLeadDays:z.number().int().min(0).max(3650000000000)}).strict().refine(x=>x.totalLeadDays<=x.completedOrders*3650,'prazo fora do limite');
const delivery=z.object({dueOrders:count.min(1),onTimeOrders:count}).strict().refine(x=>x.onTimeOrders<=x.dueOrders,'entregas no prazo excedem previstas');
const group=z.object({supplierId,reference:z.string().trim().min(5).max(400),receipt:receipt.optional(),inspection:inspection.optional(),lead:lead.optional(),delivery:delivery.optional()}).strict().refine(x=>!!(x.receipt||x.inspection||x.lead||x.delivery),'informe ao menos uma métrica');
export const supplierInputSchema=z.object({skuId:z.string().min(1).max(200),from:date,to:date,method:z.string().trim().min(5).max(400),groups:z.array(group).min(1).max(30),comparableConfirmed:z.literal(true),completeAggregatesConfirmed:z.literal(true),allLandedCostsConfirmed:z.literal(true)}).strict().superRefine((i,c)=>{
 const n=(Date.parse(i.to)-Date.parse(i.from))/day;
 if(n<1||n>366)c.addIssue({code:'custom',message:'período UTC inválido, fim exclusivo'});
 if(new Set(i.groups.map(g=>g.supplierId.toLowerCase())).size!==i.groups.length)c.addIssue({code:'custom',message:'fornecedor duplicado'});
});
export type SupplierInput=z.infer<typeof supplierInputSchema>;
export function evaluateSuppliers(i:SupplierInput,p:SupplierPolicy){
 if(!p.enabled)throw Error('fornecedores desativados');
 if(i.groups.length>p.maxSuppliers||(Date.parse(i.to)-Date.parse(i.from))/day>p.maxDays)throw Error('escopo acima dos limites');
 const registry=new Map(p.suppliers.map(x=>[x.id,x]));
 const rows=i.groups.map(g=>{
  const supplier=registry.get(g.supplierId);if(!supplier?.active)throw Error('fornecedor não cadastrado ou inativo');
  const unitCostCents=g.receipt&&g.receipt.receivedUnits>=p.minReceivedUnits?g.receipt.landedCostCents/g.receipt.receivedUnits:null;
  const defectPct=g.inspection&&g.inspection.inspectedUnits>=p.minInspectedUnits?100*g.inspection.defectiveUnits/g.inspection.inspectedUnits:null;
  const leadDays=g.lead&&g.lead.completedOrders>=p.minCompletedOrders?g.lead.totalLeadDays/g.lead.completedOrders:null;
  const onTimePct=g.delivery&&g.delivery.dueOrders>=p.minDueOrders?100*g.delivery.onTimeOrders/g.delivery.dueOrders:null;
  const checks={cost:unitCostCents===null?null:unitCostCents<=p.maxUnitCostCents,quality:defectPct===null?null:defectPct<=p.maxDefectPct,lead:leadDays===null?null:leadDays<=p.maxLeadDays,delivery:onTimePct===null?null:onTimePct>=p.minOnTimePct};
  const values=Object.values(checks),status=values.includes(false)?'OUTSIDE_LIMITS':values.includes(null)?'INSUFFICIENT_EVIDENCE':'MEETS_LIMITS';
  return {...g,supplierName:supplier.name,unitCostCents,defectPct,leadDays,onTimePct,checks,status};
 });
 const eligible=rows.filter(x=>x.status==='MEETS_LIMITS').sort((a,b)=>a.unitCostCents!-b.unitCostCents!||a.supplierId.localeCompare(b.supplierId));
 const best=eligible.length>=2?eligible[0]!.unitCostCents!:null;
 return {rows:rows.map(x=>({...x,costGapVsLowestEligibleCents:best!==null&&x.status==='MEETS_LIMITS'?x.unitCostCents!-best:null})),eligibleSuppliers:eligible.length,lowestObservedCostCents:best,source:'F_USER_INPUT',erpReconciled:false,causalProof:false,remoteWritesEnabled:false};
}
export function supplierReport(db:LocalDatabase,accountId:string,i:SupplierInput,p:SupplierPolicy,now=new Date()){
 if(i.to>now.toISOString().slice(0,10))throw Error('janela futura');
 const sku=db.row<{id:string;sku_code:string}>('SELECT id,sku_code FROM skus WHERE id=? AND account_id=?',i.skuId,accountId);
 if(!sku)throw Error('SKU não pertence à conta');
 return {accountId,skuId:sku.id,sku:sku.sku_code,from:i.from,to:i.to,method:i.method,...evaluateSuppliers(i,p)};
}
