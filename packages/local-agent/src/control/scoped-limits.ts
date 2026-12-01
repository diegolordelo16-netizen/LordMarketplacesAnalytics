import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
export const scopeKinds=['INSTALLATION','MARKETPLACE','ACCOUNT','CATEGORY','PRODUCT','SKU','LISTING','CAMPAIGN','AGENT'] as const;
export const actionKinds=['CAMPAIGN','VARIATION','DUPLICATE','PUBLISH','AGENT'] as const;
export const scopeSchema=z.object({kind:z.enum(scopeKinds),ref:z.string().min(1).max(200),accountId:z.string().min(1).max(200).nullable()}).strict();
export type Scope=z.infer<typeof scopeSchema>;
export const scopeRuleSchema=z.object({
  denied:z.array(z.enum(actionKinds)).max(actionKinds.length).refine(v=>new Set(v).size===v.length),
  maxDailyBudgetIncreaseCents:z.number().int().min(0).max(1000000000).nullable(),
  maxWeeklyBudgetIncreaseCents:z.number().int().min(0).max(1000000000).nullable(),
  maxMonthlyBudgetIncreaseCents:z.number().int().min(0).max(1000000000).nullable(),
  maxActions24h:z.number().int().min(0).max(100000).nullable(),
}).strict();
export type ScopeRule=z.infer<typeof scopeRuleSchema>;
export const scopeRecordSchema=z.object({scope:scopeSchema,revision:z.string().uuid(),rule:scopeRuleSchema}).strict();
export type ScopeRecord=z.infer<typeof scopeRecordSchema>;
export const emptyScopeRule=():ScopeRule=>({denied:[],maxDailyBudgetIncreaseCents:null,maxWeeklyBudgetIncreaseCents:null,maxMonthlyBudgetIncreaseCents:null,maxActions24h:null});
export function scopeKey(s:Scope){return 'lord_control:scope:'+JSON.stringify([s.kind,s.accountId,s.ref]);}
export function scopeRecords(db:LocalDatabase):ScopeRecord[]{
 return db.rows<{value_json:string}>("SELECT value_json FROM settings WHERE key LIKE 'lord_control:scope:%' ORDER BY key LIMIT 10001").map(r=>scopeRecordSchema.parse(JSON.parse(r.value_json)));
}
export type OperationScope={accountId:string;marketplace:string;listingId?:string;productId?:string;skuId?:string;category?:string;campaignRef?:string;agentKey?:string};
export function matchesScope(s:Scope,c:OperationScope):boolean{
 if(s.accountId!==null&&s.accountId!==c.accountId)return false;
 switch(s.kind){
 case 'INSTALLATION':return s.ref==='global'&&s.accountId===null;
 case 'MARKETPLACE':return s.ref===c.marketplace;
 case 'ACCOUNT':return s.ref===c.accountId;
 case 'LISTING':return s.ref===c.listingId;
 case 'SKU':return s.ref===c.skuId;
 case 'PRODUCT':return s.ref===c.productId;
 case 'CATEGORY':return s.ref===c.category;
 case 'CAMPAIGN':return s.ref===c.campaignRef;
 case 'AGENT':return s.ref===c.agentKey;
 }
}
export function effectiveScope(records:ScopeRecord[],context:OperationScope){
 if(records.length>10000)throw Error('limite de políticas excedido');
 const matched=records.filter(r=>matchesScope(r.scope,context));
 const min=(key:Exclude<keyof ScopeRule,'denied'>)=>{const values=matched.flatMap(r=>r.rule[key]===null?[]:[r.rule[key]!]);return values.length?Math.min(...values):null;};
 return {matched:matched.map(r=>({scope:r.scope,revision:r.revision})),rule:{denied:[...new Set(matched.flatMap(r=>r.rule.denied))],maxDailyBudgetIncreaseCents:min('maxDailyBudgetIncreaseCents'),maxWeeklyBudgetIncreaseCents:min('maxWeeklyBudgetIncreaseCents'),maxMonthlyBudgetIncreaseCents:min('maxMonthlyBudgetIncreaseCents'),maxActions24h:min('maxActions24h')}};
}
/** Reservations are counted conservatively, including failed/uncertain actions. These are not actual ad spend. */
export function reserveScopedAction(db:LocalDatabase,records:ScopeRecord[],context:OperationScope,action:typeof actionKinds[number],increaseCents:number,executionId:string,actorId:string|null,correlationId:string|null,now:string){
 if(!Number.isSafeInteger(increaseCents)||increaseCents<0||!Number.isFinite(Date.parse(now)))throw Error('reserva inválida');
 if(records.length>10000)throw Error('limite de políticas excedido');
 const matching=records.filter(r=>matchesScope(r.scope,context));
 for(const {scope,rule} of matching){
  if(rule.denied.includes(action))throw Error('ação bloqueada pela política '+scope.kind);
  const windows=[['maxDailyBudgetIncreaseCents',1],['maxWeeklyBudgetIncreaseCents',7],['maxMonthlyBudgetIncreaseCents',30],['maxActions24h',1]] as const;
  for(const [key,days] of windows){
   const cap=rule[key];if(cap===null)continue;
   const from=new Date(Date.parse(now)-days*86400000).toISOString();
   const paths:Record<Scope['kind'],string>={INSTALLATION:'',MARKETPLACE:'marketplace',ACCOUNT:'account_id',CATEGORY:'category',PRODUCT:'product_id',SKU:'sku_id',LISTING:'listing_id',CAMPAIGN:'campaign_ref',AGENT:'agent_key'};
   const field=paths[scope.kind];
   const used=db.row<{n:number}>('SELECT '+(key==='maxActions24h'?'COUNT(*)':'COALESCE(SUM(increase_cents),0)')+' n FROM control_action_reservations WHERE at>? AND at<=? AND (? IS NULL OR account_id=?)'+(field?' AND '+field+'=?':''),from,now,scope.accountId,scope.accountId,...(field?[scope.ref]:[]))?.n??0;
   const amount=key==='maxActions24h'?1:increaseCents;
   if(!Number.isSafeInteger(used)||(amount>0&&used+amount>cap))throw Error('limite acumulado '+key+' atingido em '+scope.kind);
  }
 }
 db.db.prepare('INSERT INTO control_action_reservations(execution_id,at,actor_user_id,correlation_id,action,account_id,marketplace,listing_id,product_id,sku_id,category,campaign_ref,agent_key,increase_cents,policy_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(executionId,now,actorId,correlationId,action,context.accountId,context.marketplace,context.listingId??null,context.productId??null,context.skuId??null,context.category??null,context.campaignRef??null,context.agentKey??null,increaseCents,JSON.stringify(matching.map(r=>({scope:r.scope,revision:r.revision,rule:r.rule}))));
}
