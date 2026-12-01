import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
export const aiLimitSchema=z.object({
  enabled:z.boolean(),
  maxInputTokens:z.number().int().min(1).max(60000),
  maxOutputTokens:z.number().int().min(1).max(4096),
  dailyCostLimitUsd:z.number().finite().min(0).max(3),
  dailyTokenLimit:z.number().int().min(0).max(100000000),
  model:z.enum(['gemini-2.5-flash','gemini-2.5-pro','gemini-2.5-flash-lite']).nullable(),
}).strict();
export type AiLimit=z.infer<typeof aiLimitSchema>;
export const aiLimitRecordSchema=z.object({revision:z.string().uuid(),limits:aiLimitSchema}).strict();
export const defaultAiLimits=():AiLimit=>({enabled:true,maxInputTokens:60000,maxOutputTokens:4096,dailyCostLimitUsd:3,dailyTokenLimit:100000000,model:null});
export function aiLimitKey(accountId?:string|null){return 'lord_control:ai:'+JSON.stringify(accountId??null);}
export function readAiLimits(db:LocalDatabase,accountId?:string|null){
 const row=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',aiLimitKey(accountId));
 return row?aiLimitRecordSchema.parse(JSON.parse(row.value_json)):{revision:null,limits:defaultAiLimits()};
}
export function effectiveAiLimits(db:LocalDatabase,accountId?:string|null):AiLimit{
 const global=readAiLimits(db).limits,local=accountId?readAiLimits(db,accountId).limits:defaultAiLimits();
 return {enabled:global.enabled&&local.enabled,maxInputTokens:Math.min(global.maxInputTokens,local.maxInputTokens),maxOutputTokens:Math.min(global.maxOutputTokens,local.maxOutputTokens),dailyCostLimitUsd:Math.min(global.dailyCostLimitUsd,local.dailyCostLimitUsd),dailyTokenLimit:Math.min(global.dailyTokenLimit,local.dailyTokenLimit),model:global.model??local.model};
}
