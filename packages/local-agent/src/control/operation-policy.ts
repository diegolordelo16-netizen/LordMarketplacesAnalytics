import { z } from 'zod';
import type { Permission, AccessRole } from '@mi/shared';
import { roleHasPermission } from '@mi/shared';

export const RESTRICTABLE_PERMISSIONS = ['manage_gemini_key','approve_auto_upgrade','manage_financial_limits','manage_backups','manage_users','execute_task','edit_listing','use_gemini_workspace','view_reports','manage_connectors','manage_accounts','manage_competitors','manage_market_intelligence','manage_experiments','manage_alerts'] as const satisfies readonly Permission[];
export const restrictionsSchema=z.array(z.enum(RESTRICTABLE_PERMISSIONS)).max(RESTRICTABLE_PERMISSIONS.length).refine(v=>new Set(v).size===v.length,'permissões duplicadas');
export const emergencySchema=z.object({paused:z.boolean(),revision:z.string().uuid(),updatedAt:z.string().datetime(),updatedBy:z.string().min(1)}).strict();
export const restrictionRecordSchema=z.object({revision:z.string().uuid(),denied:restrictionsSchema}).strict();

// Stop new work; keep evidence/receipts, cancellation and read-only history available for reconciliation.
export const STOPPED_METHODS=new Set([
 'director.plan.create','director.plan.step','director.collection.claim','director.collection.receipt','director.learning.observe',
 'capture.vision.local',
 'control.browser.preflight','task.create','task.createByFilter','task.resume','task.runNow','task.claimNext','task.approvePublish','task.claimNextPublish','task.rollbackPrepare','task.recoverDraft','audit.rollback',
 'sync.createAll','sync.retryFailed','sync.claimBrowserRequest','sync.claimScheduled','sync.claimAccount','sync.schedule.create',
 'campaign.change.prepare','campaign.change.review','campaign.budget.claim','offer.variation.prepare','offer.variation.review','offer.variation.update','offer.variation.delete','listing.change.prepare','listing.change.review','listing.browser.claim',
 'variation.api.createUpOffer','variation.api.create','variation.api.remove','variation.api.editStock',
 'analysis.run','analysis.schedule.create','report.schedule.create','agent.run','agent.debate','agent.workspace.ask','ai.providers.benchmark','forecast.run','control.simulate',
 'connector.sync','connector.test','seo.external.volume','seo.external.research','seo.watch.create','keyword.googleVolume','gemini.testKey','autoupgrade.propose','autoupgrade.apply','autoupgrade.rollback',
 'competitor.search','competitor.reanalyze','competitor.searchPlan','market.categorySnapshot.record','market.opportunity.record',
]);
export function effectivePermission(role:AccessRole,denied:readonly Permission[],permission:Permission):boolean{
 return roleHasPermission(role,permission)&&(role==='super_admin'||!denied.includes(permission));
}
