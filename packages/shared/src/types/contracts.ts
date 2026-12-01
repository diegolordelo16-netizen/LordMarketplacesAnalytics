/**
 * Contratos IPC e de domínio entre extensão, Native Messaging Host e serviço local (§2.3, §17).
 * Framing Native Messaging: 4 bytes little-endian de tamanho + JSON UTF-8.
 */

export const PROTOCOL_VERSION = 1 as const;

/** Limite de payload aceito em qualquer salto (4 MiB). Acima disso → rejeição auditada. */
export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
/** Payloads vindos do MAIN world são limitados mais agressivamente (§4.3). */
export const MAX_MAIN_WORLD_MESSAGE_BYTES = 256 * 1024;

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const ACCESS_ROLES = ['super_admin', 'operador', 'visualizador'] as const;
export type AccessRole = (typeof ACCESS_ROLES)[number];

export const ROLE_PERMISSIONS: Record<AccessRole, readonly Permission[]> = {
  super_admin: [
    'manage_gemini_key',
    'approve_auto_upgrade',
    'manage_financial_limits',
    'manage_backups',
    'manage_users',
    'execute_task',
    'edit_listing',
    'use_gemini_workspace',
    'view_reports',
    'manage_connectors',
    'manage_accounts',
    'manage_competitors',
    'manage_market_intelligence',
    'manage_experiments',
    'manage_alerts',
  ],
  operador: ['execute_task', 'edit_listing', 'use_gemini_workspace', 'view_reports'],
  visualizador: ['view_reports'],
};

export type Permission =
  | 'manage_gemini_key'
  | 'approve_auto_upgrade'
  | 'manage_financial_limits'
  | 'manage_backups'
  | 'manage_users'
  | 'execute_task'
  | 'edit_listing'
  | 'use_gemini_workspace'
  | 'view_reports'
  | 'manage_connectors'
  | 'manage_accounts'
  | 'manage_competitors'
  | 'manage_market_intelligence'
  | 'manage_experiments'
  | 'manage_alerts';

export function roleHasPermission(role: AccessRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Operações que a extensão pode pedir ao serviço local. */
export const IPC_METHODS = [
  'ping',
  'auth.login',
  'auth.logout',
  'auth.session',
  'auth.bootstrap',
  'control.emergency.get',
  'control.emergency.set',
  'control.user.get',
  'control.user.set',
  'control.policy.history',
  'control.policy.restore',
  'control.ai.get',
  'control.ai.set',
  'control.browser.preflight',
  'control.learning.get',
  'control.learning.set',
  'control.learning.report',
  'control.monitor.get',
  'control.monitor.set',
  'control.monitor.run',
  'control.monitor.history',
  'control.health.get',
  'control.health.set',
  'control.scope.list',
  'control.scope.set',
  'control.scope.effective',
  'control.policy.get',
  'control.policy.set',
  'control.audit.list',
  'control.audit.seal',
  'control.audit.verify',
  'control.simulate',
  'settings.get',
  'settings.set',
  'gemini.setKey',
  'gemini.testKey',
  'gemini.clearKey',
  'account.upsert',
  'account.list',
  'account.setActive',
  'user.list',
  'user.upsert',
  'user.setActive',
  'catalog.product.upsert',
  'catalog.product.list',
  'catalog.sku.upsert',
  'catalog.sku.list',
  'media.list',
  'media.get',
  'media.add',
  'media.delete',
  'capture.ingest',
  'capture.snapshot',
  'capture.accountSnapshots',
  'capture.details',
  'capture.chartPoints',
  'navigation.observe',
  'navigation.list',
  'navigation.graph',
  'navigation.summary',
  'navigation.clear',
  'kpi.listing',
  'kpi.dashboard',
  'kpi.history',
  'kpi.compare',
  'kpi.compare.detail',
  'analysis.run',
  'missions.today',
  'finance.simulate',
  'finance.bundle.simulate',
  'finance.costs.upsert',
  'task.create',
  'task.createByFilter',
  'task.list',
  'task.pause',
  'task.resume',
  'task.skipItem',
  'task.cancel',
  'task.runNow',
  'task.claimNext',
  'task.itemResult',
  'task.recoverDraft',
  'task.approvePublish',
  'task.claimNextPublish',
  'task.publishResult',
  'task.rollbackPrepare',
  'guard.evaluate',
  'audit.list',
  'audit.rollback',
  'audit.changes',
  'operation.limits.history',
  'operation.limits.restore',
  'adapter.diagnostics',
  'keyword.list',
  'keyword.upsert',
  'seo.external.research',
  'seo.config.status',
  'seo.config.save',
  'seo.config.clear',
  'seo.external.volume',
  'seo.external.history',
  'seo.external.get',
  'seo.external.gap',
  'seo.external.groups',
  'seo.external.opportunities',
  'seo.watch.create',
  'seo.watch.list',
  'seo.watch.disable',
  'seo.watch.history',
  'keyword.gap',
  'keyword.suggest',
  'keyword.googleVolume',
  'keyword.cluster',
  'keyword.visibility',
  'keyword.cannibalization',
  'rank.record',
  'rank.history',
  'competitor.upsert',
  'competitor.list',
  'competitor.timeline',
  'competitor.alerts',
  'competitor.ownProduct.upsert',
  'competitor.ownProduct.list',
  'competitor.search',
  'competitor.searchPlan',
  'competitor.capturePublicSearch',
  'competitor.relations',
  'competitor.approve',
  'competitor.reject',
  'competitor.edit',
  'competitor.changeCandidate',
  'competitor.reanalyze',
  'competitor.monitoring.set',
  'competitor.monitoring.record',
  'competitor.monitoring.history',
  'competitor.stats',
  'market.categorySnapshot',
  'growth.repeatPurchase.get',
  'growth.repeatPurchase.set',
  'growth.repeatPurchase.run',
  'growth.repeatPurchase.history',
  'growth.predictiveHealth.get',
  'growth.predictiveHealth.set',
  'growth.predictiveHealth.run',
  'growth.predictiveHealth.history',
  'growth.immobilized.get',
  'growth.immobilized.set',
  'growth.immobilized.run',
  'growth.immobilized.history',
  'growth.reputation.get',
  'growth.reputation.set',
  'growth.reputation.run',
  'growth.reputation.history',
  'growth.freight.get',
  'growth.freight.set',
  'growth.freight.run',
  'growth.freight.history',
  'growth.seasonality.get',
  'growth.seasonality.set',
  'growth.seasonality.run',
  'growth.seasonality.history',
  'growth.benchmark.get',
  'growth.benchmark.set',
  'growth.benchmark.run',
  'growth.benchmark.history',
  'growth.strength.get',
  'growth.strength.set',
  'growth.strength.report',
  'growth.buyBox.get',
  'growth.buyBox.set',
  'growth.buyBox.record',
  'growth.buyBox.revoke',
  'growth.buyBox.report',
  'growth.shareSearch.get',
  'growth.shareSearch.set',
  'growth.shareSearch.samples',
  'growth.shareSearch.study',
  'growth.shareSearch.report',
  'growth.searchSimulator.get',
  'growth.searchSimulator.set',
  'growth.searchSimulator.simulate',
  'growth.launchIntel.get',
  'growth.launchIntel.set',
  'growth.launchIntel.change',
  'growth.launchIntel.report',
  'growth.strategy.get',
  'growth.strategy.set',
  'growth.strategy.change',
  'growth.strategy.report',
  'growth.strategy.evaluate',
  'growth.strategy.history',
  'growth.goals.get',
  'growth.goals.set',
  'growth.goals.change',
  'growth.goals.report',
  'growth.goals.history',
  'growth.digital.get',
  'growth.digital.set',
  'growth.digital.simulate',
  'growth.lifecycle.get',
  'growth.lifecycle.set',
  'growth.lifecycle.launch',
  'growth.lifecycle.report',
  'growth.lifecycle.detail',
  'growth.assortment.get',
  'growth.assortment.set',
  'growth.assortment.mapping',
  'growth.assortment.report',
  'growth.kitAffinity.get',
  'growth.kitAffinity.set',
  'growth.kitAffinity.dataset',
  'growth.kitAffinity.report',
  'growth.kitAffinity.simulate',
  'growth.stockCapital.get',
  'growth.stockCapital.set',
  'growth.stockCapital.position',
  'growth.stockCapital.report',
  'growth.skuForecast.get',
  'growth.skuForecast.set',
  'growth.skuForecast.report',
  'growth.skuForecast.detail',
  'growth.portfolio.get',
  'growth.portfolio.set',
  'growth.portfolio.report',
  'growth.portfolio.evidence',
  'growth.content.get',
  'growth.content.set',
  'growth.content.report',
  'growth.ads.get',
  'growth.ads.set',
  'growth.ads.hourlyRecord',
  'growth.ads.hourlyRevoke',
  'growth.ads.report',
  'growth.pricing.get',
  'growth.pricing.set',
  'growth.pricing.discountRecord',
  'growth.pricing.discountRevoke',
  'growth.pricing.report',
  'growth.market.get',
  'growth.market.set',
  'growth.market.record',
  'growth.market.revoke',
  'growth.market.report',
  'market.opportunities',
  'voc.ingest',
  'voc.topics',
  'growth.initiatives',
  'growth.initiative.upsert',
  'growth.initiative.setStatus',
  'growth.metricTree',
  'experiment.create',
  'experiment.list',
  'experiment.result',
  'agent.run',
  'agent.runs',
  'agent.recommendations',
  'agent.feedback',
  'agent.debate',
  'agent.workspace.ask',
  'agent.workspace.history',
  'agent.memory',
  'agent.budget',
  'autoupgrade.propose',
  'autoupgrade.list',
  'autoupgrade.inspect',
  'autoupgrade.apply',
  'autoupgrade.rollback',
  'connector.registry',
  'connector.setEnabled',
  'connector.disconnect',
  'connector.import',
  'connector.import.list',
  'connector.import.get',
  'connector.import.commit',
  'forecast.run',
  'alerts.list',
  'alerts.ack',
  'report.export',
  'sync.createAll',
  'sync.list',
  'sync.retryFailed',
  'sync.completeAccount',
  'sync.accountProgress',
  'sync.claimAccount',
  'sync.schedule.create',
  'sync.schedule.list',
  'sync.schedule.setEnabled',
  'sync.schedule.runs',
  'sync.claimScheduled',
  'sync.claimBrowserRequest',
  'voc.ingestBatch',
  'voc.items',
  'voc.overview',
  'voc.insights',
  'finance.realized.upsert',
  'finance.realized.list',
  'finance.realized.summary',
  'finance.profitability',
  'listing.change.prepare',
  'listing.change.list',
  'listing.change.review',
  'operation.receipt.record',
  'operation.receipt.list',
  'operation.receipt.verify',
  'operation.measure',
  'offer.variation.update',
  'offer.variation.delete',
  'inventory.dashboard',
  'ads.dashboard',
  'ads.reconcile',
  'competitor.evidence.record',
  'competitor.content.record',
  'competitor.evidence.compare',
  'campaign.change.prepare',
  'campaign.change.list',
  'campaign.change.review',
  'campaign.budget.claim',
  'campaign.budget.result',
  'campaign.budget.verify',
  'campaign.budget.list',
  'listing.browser.claim',
  'listing.browser.result',
  'listing.browser.verify',
  'listing.browser.list',
  'variation.api.create',
  'variation.api.remove',
  'variation.api.editStock',
  'variation.api.createUpOffer',
  'variation.api.verify',
  'variation.api.list',
  'operation.limits.get',
  'operation.limits.set',
  'offer.variation.prepare',
  'offer.variation.list',
  'offer.variation.review',
  'operation.mode.get',
  'operation.mode.set',
  'analysis.schedule.create',
  'analysis.schedule.list',
  'analysis.schedule.setEnabled',
  'analysis.schedule.runs',
  'report.schedule.create',
  'report.schedule.list',
  'report.schedule.setEnabled',
  'report.schedule.runs',
  'report.schedule.run.get',
  'connector.configure',
  'connector.test',
  'connector.sync',
  'connector.sync.history',
  'connector.sync.get',
  'connector.trends.import',
  'connector.external.import',
  'task.verifySaved',
  'task.rollbackPlan',
  'backup.create',
  'backup.list',
  'backup.restore',
] as const;
export type IpcMethod = (typeof IPC_METHODS)[number];

export interface IpcRequest<T = unknown> {
  id: string;
  method: IpcMethod;
  protocolVersion: number;
  /** Papel do usuário autenticado — validado no serviço local, não confiado do cliente. */
  token?: string;
  payload?: T;
}

export type IpcErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'BLOCKED_BY_GUARD'
  | 'PAYLOAD_TOO_LARGE'
  | 'PROTOCOL_MISMATCH'
  | 'DEPENDENCY_UNAVAILABLE'
  | 'AUTH_UNAVAILABLE'
  | 'AUDIT_UNAVAILABLE'
  | 'AUDIT_RESULT_UNKNOWN'
  | 'INTERNAL';

export interface IpcResponse<T = unknown> {
  id: string;
  ok: boolean;
  protocolVersion: number;
  result?: T;
  error?: { code: IpcErrorCode; message: string; details?: unknown };
}

/** Eventos empurrados do serviço local para a extensão. */
export const IPC_EVENTS = [
  'task.progress',
  'task.status',
  'session.changed',
  'alert.created',
  'agent.progress',
  'guard.blocked',
  'autoupgrade.pending',
] as const;
export type IpcEvent = (typeof IPC_EVENTS)[number];

export interface TaskStatusCounts {
  PENDING: number;
  SCHEDULED: number;
  WAITING_BROWSER: number;
  RUNNING: number;
  PAUSED: number;
  COMPLETED: number;
  FAILED: number;
  CANCELLED: number;
}
