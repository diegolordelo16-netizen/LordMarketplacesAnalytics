# Matriz de rastreabilidade inicial — IPC e interfaces

Base da auditoria: `f24094eac13b7c6bc0307be7830fcf0b6e3f7d4e` com alterações de gráfico deste incremento. Levantamento de referências **literais**, não teste funcional nem prova de visibilidade/permissão de cada botão. Métodos podem ser acessados dinamicamente, ser internos, obsoletos, protegidos ou bloqueados. Não expor métodos administrativos ou operações externas sem fluxo de autorização.

- 408 métodos IPC registrados; 356 têm referência literal no painel, 23 no painel da extensão, 43 no worker; 16 não encontrados nessas quatro superfícies. Há sobreposição entre superfícies.
- Linhas correspondem ao código desta revisão, não a uma garantia permanente. Permissão indicada é a política do serviço, não uma auditoria de efetividade por usuário.

## Métodos sem referência literal nessas superfícies

- `agent.debate`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `agent.run`: Simulação de contexto declarado; não confundir com execução real.
- `auth.logout`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `autoupgrade.apply`: Bloqueado intencionalmente: exige build revisado.
- `autoupgrade.rollback`: Bloqueado intencionalmente: reinstalação de versão homologada.
- `competitor.alerts`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `competitor.evidence.record`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `competitor.list`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `competitor.monitoring.record`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `competitor.timeline`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `competitor.upsert`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `guard.evaluate`: Guard técnico; não expor operação que contorne o fluxo autorizado.
- `keyword.googleVolume`: Requer credenciais e confirmação de cobrança; revisar integração específica.
- `settings.set`: Genérico e sensível: manter configurações específicas, não expor editor arbitrário.
- `task.rollbackPlan`: Revisão manual de uso indireto, substituição ou lacuna necessária.
- `task.verifySaved`: Verificação de evidência técnica; exige validação de identidade e origem.

## Matriz

| Método IPC | Permissão declarada | Painel (linhas) | Extensão (linhas) | Worker (linhas) | Pré-start (linhas) |
|---|---|---|---|---|---|
| `account.confirmDetected` | manage_accounts | 3572 | 512 | — | — |
| `account.list` | view_reports | 1154, 1196, 4735 | 507, 519, 724, 891 | 473, 1484, 2369 | — |
| `account.observeSellerId` | manage_accounts | — | — | 1495 | — |
| `account.setActive` | manage_accounts | 3569 | — | — | — |
| `account.upsert` | manage_accounts | 3566 | — | 444, 481 | — |
| `adapter.diagnostics` | view_reports | 4647 | — | — | — |
| `ads.dashboard` | view_reports | 1568 | — | — | — |
| `ads.reconcile` | manage_accounts | 3928 | — | — | — |
| `agent.budget` | view_reports | 942, 1290, 2560 | — | — | — |
| `agent.debate` | use_gemini_workspace | — | — | — | — |
| `agent.feedback` | use_gemini_workspace | 3597, 3608 | — | — | — |
| `agent.memory` | use_gemini_workspace | 943 | — | — | — |
| `agent.recommendations` | view_reports | 944, 2561 | — | — | — |
| `agent.run` | use_gemini_workspace | — | — | — | — |
| `agent.runs` | view_reports | 941, 2560 | — | — | — |
| `agent.workspace.ask` | use_gemini_workspace | 4249 | — | — | — |
| `agent.workspace.feedback` | use_gemini_workspace | 4511 | — | — | — |
| `agent.workspace.history` | use_gemini_workspace | 945 | — | — | — |
| `agent.workspace.learning` | use_gemini_workspace | 947 | — | — | — |
| `agent.workspace.models` | use_gemini_workspace | 946 | — | — | — |
| `ai.providers.adaptive.set` | manage_gemini_key | 4508 | — | — | — |
| `ai.providers.add` | manage_gemini_key | 4492 | — | — | — |
| `ai.providers.benchmark` | manage_gemini_key | 4510 | — | — | — |
| `ai.providers.benchmark.remove` | manage_gemini_key | 4507 | — | — | — |
| `ai.providers.benchmark.schedule` | manage_gemini_key | 4506 | — | — | — |
| `ai.providers.catalog.refresh` | manage_gemini_key | 4512 | — | — | — |
| `ai.providers.catalog.useFree` | manage_gemini_key | 4513 | — | — | — |
| `ai.providers.list` | manage_gemini_key | 1294 | — | — | — |
| `ai.providers.monitor.set` | manage_gemini_key | 4505 | — | — | — |
| `ai.providers.overview` | manage_gemini_key | 1295 | — | — | — |
| `ai.providers.remove` | manage_gemini_key | 4515 | — | — | — |
| `ai.providers.routing.set` | manage_gemini_key | 4514 | — | — | — |
| `ai.providers.scoring.set` | manage_gemini_key | 4509 | — | — | — |
| `ai.providers.test` | manage_gemini_key | 4517 | — | — | — |
| `ai.providers.toggle` | manage_gemini_key | 4516 | — | — | — |
| `ai.providers.update` | manage_gemini_key | 4503 | — | — | — |
| `alerts.ack` | manage_alerts | 3499 | — | — | — |
| `alerts.list` | view_reports | 305 | — | — | — |
| `analysis.run` | use_gemini_workspace | 3618, 4231, 4237 | — | — | — |
| `analysis.schedule.create` | use_gemini_workspace | 4577 | 565 | — | — |
| `analysis.schedule.list` | view_reports | 1288 | — | — | — |
| `analysis.schedule.runs` | view_reports | 4590 | — | — | — |
| `analysis.schedule.setEnabled` | use_gemini_workspace | 4584 | — | — | — |
| `audit.changes` | manage_backups | 1291 | — | — | — |
| `audit.list` | manage_backups | 1284 | — | — | — |
| `audit.rollback` | manage_backups | 4526 | — | — | — |
| `auth.bootstrap` | Público/sessão (ver política) | — | — | 28 | — |
| `auth.login` | Público/sessão (ver política) | — | — | 28 | — |
| `auth.logout` | Público/sessão (ver política) | — | — | — | — |
| `auth.session` | Público/sessão (ver política) | 311 | 82 | 28 | — |
| `autoupgrade.apply` | approve_auto_upgrade | — | — | — | — |
| `autoupgrade.inspect` | approve_auto_upgrade | 4547 | — | — | — |
| `autoupgrade.list` | view_reports | 1287 | — | — | — |
| `autoupgrade.propose` | approve_auto_upgrade | 4541 | — | — | — |
| `autoupgrade.rollback` | approve_auto_upgrade | — | — | — | — |
| `backup.create` | manage_backups | 4531 | — | — | — |
| `backup.list` | manage_backups | 1285 | — | — | — |
| `backup.restore` | manage_backups | 4534 | — | — | — |
| `browser.agent.event` | execute_task | — | — | 2329, 2614 | — |
| `browser.agent.plan` | execute_task | — | — | 2285, 2297, 2314 | — |
| `campaign.budget.claim` | manage_accounts | — | — | 2705 | — |
| `campaign.budget.list` | view_reports | 1569 | — | — | — |
| `campaign.budget.result` | manage_accounts | — | — | 2715 | — |
| `campaign.budget.verify` | manage_accounts | — | — | 744, 2704 | — |
| `campaign.change.list` | view_reports | 1569 | — | — | — |
| `campaign.change.prepare` | manage_market_intelligence | 3936 | — | — | — |
| `campaign.change.review` | manage_accounts | 3938 | — | — | — |
| `capture.accountSnapshots` | view_reports | 488 | — | — | — |
| `capture.chartPoints` | view_reports | 490 | — | — | — |
| `capture.details` | view_reports | 489 | — | — | — |
| `capture.ingest` | execute_task | — | — | 602, 615, 786, 819, 2527 | — |
| `capture.receipt.status` | execute_task | — | — | 2402 | — |
| `capture.snapshot` | view_reports | 487 | — | — | — |
| `capture.vision.api` | use_gemini_workspace | — | — | 1844 | — |
| `capture.vision.get` | execute_task | — | — | 2727 | — |
| `capture.vision.learn` | execute_task | — | — | 627, 672 | — |
| `capture.vision.local` | execute_task | — | — | 1776 | — |
| `capture.vision.lookup` | execute_task | — | 171 | 534, 639, 666, 1683, 1811, 1821 | — |
| `capture.vision.remember` | execute_task | — | 184 | 1833 | — |
| `capture.vision.set` | manage_accounts | — | 122, 137, 146, 155 | — | — |
| `catalog.product.list` | view_reports | 1155 | — | — | — |
| `catalog.product.upsert` | manage_accounts | 3578 | — | — | — |
| `catalog.sku.list` | view_reports | 1156 | — | — | — |
| `catalog.sku.upsert` | manage_accounts | 3582 | — | — | — |
| `competitor.alerts` | view_reports | — | — | — | — |
| `competitor.approve` | manage_competitors | 3700 | — | — | — |
| `competitor.capturePublicSearch` | manage_competitors | — | — | 2042, 2646 | — |
| `competitor.changeCandidate` | manage_competitors | 3725 | — | — | — |
| `competitor.content.record` | manage_competitors | 3785 | — | 2635 | — |
| `competitor.edit` | manage_competitors | 3710, 3719 | — | — | — |
| `competitor.evidence.compare` | view_reports | 3744 | — | — | — |
| `competitor.evidence.record` | manage_competitors | — | — | — | — |
| `competitor.list` | view_reports | — | — | — | — |
| `competitor.monitoring.history` | view_reports | 3743 | — | — | — |
| `competitor.monitoring.record` | manage_competitors | — | — | — | — |
| `competitor.monitoring.set` | manage_competitors | 3735 | — | — | — |
| `competitor.ownProduct.list` | view_reports | 704 | 719 | — | — |
| `competitor.ownProduct.upsert` | manage_competitors | 3629 | — | — | — |
| `competitor.reanalyze` | manage_competitors | 3729 | — | — | — |
| `competitor.reject` | manage_competitors | 3703 | — | — | — |
| `competitor.relations` | view_reports | 786 | 700 | — | — |
| `competitor.search` | manage_competitors | 3680 | — | — | — |
| `competitor.searchPlan` | view_reports | 3653 | — | 2023, 2062 | — |
| `competitor.stats` | view_reports | 706, 3791 | — | — | — |
| `competitor.timeline` | view_reports | — | — | — | — |
| `competitor.upsert` | manage_competitors | — | — | — | — |
| `connector.configure` | manage_connectors | 4384 | — | — | — |
| `connector.disconnect` | manage_connectors | 4438 | — | — | — |
| `connector.external.import` | manage_connectors | 4421 | — | — | — |
| `connector.import` | manage_connectors | 4458 | — | — | — |
| `connector.import.commit` | manage_connectors | 4480 | — | — | — |
| `connector.import.get` | view_reports | 4464 | — | — | — |
| `connector.import.list` | view_reports | 1098 | — | — | — |
| `connector.registry` | view_reports | 1097 | — | — | — |
| `connector.setEnabled` | manage_connectors | 4375 | — | — | — |
| `connector.sync` | manage_connectors | 4393, 4409 | — | — | — |
| `connector.sync.get` | view_reports | 4427 | — | — | — |
| `connector.sync.history` | view_reports | 1099 | — | — | — |
| `connector.test` | manage_connectors | 4432 | — | — | — |
| `connector.trends.import` | manage_connectors | 4402 | — | — | — |
| `control.ai.get` | manage_financial_limits | 1688 | — | — | — |
| `control.ai.set` | manage_financial_limits | 3361 | — | — | — |
| `control.audit.list` | manage_backups | 3476 | — | — | — |
| `control.audit.seal` | manage_backups | 3434 | — | — | — |
| `control.audit.verify` | manage_backups | 3438 | — | — | — |
| `control.browser.preflight` | manage_accounts | — | — | 1360 | — |
| `control.emergency.get` | view_reports | 1683 | — | — | — |
| `control.emergency.set` | execute_task | 3415 | — | — | — |
| `control.health.get` | manage_backups | 1667, 2559, 3367 | — | — | — |
| `control.health.set` | manage_backups | 3374 | — | — | — |
| `control.learning.get` | view_reports | 934 | — | — | — |
| `control.learning.report` | view_reports | 935 | — | — | — |
| `control.learning.set` | manage_financial_limits | 3341 | — | — | — |
| `control.monitor.get` | manage_backups | 1668 | — | — | — |
| `control.monitor.history` | manage_backups | 1669 | — | — | — |
| `control.monitor.run` | manage_backups | 3353 | — | — | — |
| `control.monitor.set` | manage_backups | 3348 | — | — | — |
| `control.policy.get` | view_reports | 1691, 1700, 2202, 3458 | — | — | — |
| `control.policy.history` | manage_financial_limits | 3420 | — | — | — |
| `control.policy.restore` | manage_financial_limits | 3429 | — | — | — |
| `control.policy.set` | manage_financial_limits | 3471 | — | — | — |
| `control.scope.effective` | view_reports | 3409 | — | — | — |
| `control.scope.list` | manage_financial_limits | 1686 | — | — | — |
| `control.scope.set` | manage_financial_limits | 3404 | — | — | — |
| `control.simulate` | view_reports | 3489 | — | — | — |
| `control.user.get` | manage_users | 3443 | — | — | — |
| `control.user.set` | manage_users | 3451 | — | — | — |
| `experiment.create` | manage_experiments | 4210 | — | — | — |
| `experiment.list` | view_reports | 889 | — | — | — |
| `experiment.result` | view_reports | 4225 | — | — | — |
| `finance.bundle.simulate` | view_reports | 4027 | — | — | — |
| `finance.costs.upsert` | manage_financial_limits | 4018 | — | — | — |
| `finance.profitability` | view_reports | 1587 | — | — | — |
| `finance.realized.list` | view_reports | 309 | — | — | — |
| `finance.realized.summary` | view_reports | 308 | — | — | — |
| `finance.realized.upsert` | manage_financial_limits | 3943 | — | — | — |
| `finance.simulate` | view_reports | 3998 | — | — | — |
| `forecast.run` | execute_task | 4559 | — | — | — |
| `gemini.clearKey` | manage_gemini_key | 4524 | — | — | — |
| `gemini.setKey` | manage_gemini_key | 4521 | — | — | — |
| `gemini.testKey` | manage_gemini_key | 4528 | — | — | — |
| `growth.ads.get` | view_reports | 2154 | — | — | — |
| `growth.ads.hourlyRecord` | manage_market_intelligence | 3287 | — | — | — |
| `growth.ads.hourlyRevoke` | manage_market_intelligence | 3289 | — | — | — |
| `growth.ads.report` | view_reports | 2155 | — | — | — |
| `growth.ads.set` | manage_financial_limits | 3276 | — | — | — |
| `growth.assortment.get` | view_reports | 2064 | — | — | — |
| `growth.assortment.mapping` | manage_financial_limits | 3148, 3152 | — | — | — |
| `growth.assortment.report` | view_reports | 2067 | — | — | — |
| `growth.assortment.set` | manage_financial_limits | 3143 | — | — | — |
| `growth.benchmark.get` | view_reports | 1907 | — | — | — |
| `growth.benchmark.history` | view_reports | 1909 | — | — | — |
| `growth.benchmark.run` | view_reports | 2933 | — | — | — |
| `growth.benchmark.set` | manage_financial_limits | 2923 | — | — | — |
| `growth.buyBox.get` | view_reports | 1932 | — | — | — |
| `growth.buyBox.record` | manage_financial_limits | 2965 | — | — | — |
| `growth.buyBox.report` | view_reports | 1939 | — | — | — |
| `growth.buyBox.revoke` | manage_financial_limits | 2969 | — | — | — |
| `growth.buyBox.set` | manage_financial_limits | 2952 | — | — | — |
| `growth.cohorts.get` | view_reports | 1814 | — | — | — |
| `growth.cohorts.history` | view_reports | 1816 | — | — | — |
| `growth.cohorts.run` | view_reports | 2802 | — | — | — |
| `growth.cohorts.set` | manage_financial_limits | 2793 | — | — | — |
| `growth.content.get` | view_reports | 2138 | — | — | — |
| `growth.content.report` | view_reports | 2139 | — | — | — |
| `growth.content.set` | manage_financial_limits | 3268 | — | — | — |
| `growth.digital.get` | view_reports | 2040 | — | — | — |
| `growth.digital.set` | manage_financial_limits | 3096 | — | — | — |
| `growth.digital.simulate` | view_reports | 3105 | — | — | — |
| `growth.expansion.get` | view_reports | 1758 | — | — | — |
| `growth.expansion.history` | view_reports | 1760 | — | — | — |
| `growth.expansion.run` | view_reports | 2766 | — | — | — |
| `growth.expansion.set` | manage_financial_limits | 2757 | — | — | — |
| `growth.freight.get` | view_reports | 1882 | — | — | — |
| `growth.freight.history` | view_reports | 1884 | — | — | — |
| `growth.freight.run` | view_reports | 2898 | — | — | — |
| `growth.freight.set` | manage_financial_limits | 2889 | — | — | — |
| `growth.goals.change` | manage_financial_limits | 3086, 3090 | — | — | — |
| `growth.goals.get` | view_reports | 2022 | — | — | — |
| `growth.goals.history` | view_reports | 2024 | — | — | — |
| `growth.goals.report` | view_reports | 2027 | — | — | — |
| `growth.goals.set` | manage_financial_limits | 3071 | — | — | — |
| `growth.immobilized.get` | view_reports | 1853 | — | — | — |
| `growth.immobilized.history` | view_reports | 1855 | — | — | — |
| `growth.immobilized.run` | view_reports | 2859 | — | — | — |
| `growth.immobilized.set` | manage_financial_limits | 2850 | — | — | — |
| `growth.initiative.setStatus` | manage_market_intelligence | 4704 | — | — | — |
| `growth.initiative.upsert` | manage_market_intelligence | 4206 | — | — | — |
| `growth.initiatives` | view_reports | 888 | — | — | — |
| `growth.kitAffinity.dataset` | manage_financial_limits | 3162, 3163 | — | — | — |
| `growth.kitAffinity.get` | view_reports | 2079 | — | — | — |
| `growth.kitAffinity.report` | view_reports | 2082 | — | — | — |
| `growth.kitAffinity.set` | manage_financial_limits | 3160 | — | — | — |
| `growth.kitAffinity.simulate` | view_reports | 3172 | — | — | — |
| `growth.launchIntel.change` | manage_financial_limits | 3032, 3036 | — | — | — |
| `growth.launchIntel.get` | view_reports | 1981 | — | — | — |
| `growth.launchIntel.report` | view_reports | 1984 | — | — | — |
| `growth.launchIntel.set` | manage_financial_limits | 3019 | — | — | — |
| `growth.lifecycle.detail` | view_reports | 3129, 3136 | — | — | — |
| `growth.lifecycle.get` | view_reports | 2052 | — | — | — |
| `growth.lifecycle.launch` | manage_financial_limits | 3125 | — | — | — |
| `growth.lifecycle.report` | view_reports | 2055 | — | — | — |
| `growth.lifecycle.set` | manage_financial_limits | 3115 | — | — | — |
| `growth.market.get` | view_reports | 2186 | — | — | — |
| `growth.market.record` | manage_market_intelligence | 3327 | — | — | — |
| `growth.market.report` | view_reports | 2187 | — | — | — |
| `growth.market.revoke` | manage_market_intelligence | 3333 | — | — | — |
| `growth.market.set` | manage_financial_limits | 3314 | — | — | — |
| `growth.metricTree` | view_reports | 4200 | — | — | — |
| `growth.orderImport.preview` | view_reports | 1794 | — | — | — |
| `growth.portfolio.evidence` | view_reports | 3252 | — | — | — |
| `growth.portfolio.get` | view_reports | 2125 | — | — | — |
| `growth.portfolio.report` | view_reports | 2126 | — | — | — |
| `growth.portfolio.set` | manage_financial_limits | 3242 | — | — | — |
| `growth.predictiveHealth.get` | view_reports | 1841 | — | — | — |
| `growth.predictiveHealth.history` | view_reports | 1843 | — | — | — |
| `growth.predictiveHealth.run` | view_reports | 2841 | — | — | — |
| `growth.predictiveHealth.set` | manage_financial_limits | 2833 | — | — | — |
| `growth.pricing.discountRecord` | manage_market_intelligence | 3303 | — | — | — |
| `growth.pricing.discountRevoke` | manage_market_intelligence | 3307 | — | — | — |
| `growth.pricing.get` | view_reports | 2169 | — | — | — |
| `growth.pricing.report` | view_reports | 2170 | — | — | — |
| `growth.pricing.set` | manage_financial_limits | 3295 | — | — | — |
| `growth.regional.get` | view_reports | 310, 1745 | — | — | — |
| `growth.regional.history` | view_reports | 1747 | — | — | — |
| `growth.regional.run` | view_reports | 2748 | — | — | — |
| `growth.regional.set` | manage_financial_limits | 2739 | — | — | — |
| `growth.repeatPurchase.get` | view_reports | 1827 | — | — | — |
| `growth.repeatPurchase.history` | view_reports | 1829 | — | — | — |
| `growth.repeatPurchase.run` | view_reports | 2821 | — | — | — |
| `growth.repeatPurchase.set` | manage_financial_limits | 2812 | — | — | — |
| `growth.reputation.get` | view_reports | 1866 | — | — | — |
| `growth.reputation.history` | view_reports | 1868 | — | — | — |
| `growth.reputation.run` | view_reports | 2880 | — | — | — |
| `growth.reputation.set` | manage_financial_limits | 2870 | — | — | — |
| `growth.searchSimulator.get` | view_reports | 1969 | — | — | — |
| `growth.searchSimulator.set` | manage_financial_limits | 3000 | — | — | — |
| `growth.searchSimulator.simulate` | view_reports | 3011 | — | — | — |
| `growth.seasonality.get` | view_reports | 1895 | — | — | — |
| `growth.seasonality.history` | view_reports | 1897 | — | — | — |
| `growth.seasonality.run` | view_reports | 2914 | — | — | — |
| `growth.seasonality.set` | manage_financial_limits | 2906 | — | — | — |
| `growth.shareSearch.get` | view_reports | 1949 | — | — | — |
| `growth.shareSearch.report` | view_reports | 1954 | — | — | — |
| `growth.shareSearch.samples` | view_reports | 2983 | — | — | — |
| `growth.shareSearch.set` | manage_financial_limits | 2975 | — | — | — |
| `growth.shareSearch.study` | manage_financial_limits | 2990, 2994 | — | — | — |
| `growth.skuForecast.detail` | view_reports | 3217, 3231 | — | — | — |
| `growth.skuForecast.get` | view_reports | 2109 | — | — | — |
| `growth.skuForecast.report` | view_reports | 2110 | — | — | — |
| `growth.skuForecast.set` | manage_financial_limits | 3209 | — | — | — |
| `growth.stockCapital.get` | view_reports | 2094 | — | — | — |
| `growth.stockCapital.position` | manage_financial_limits | 3201 | — | — | — |
| `growth.stockCapital.report` | view_reports | 2097 | — | — | — |
| `growth.stockCapital.set` | manage_financial_limits | 3183 | — | — | — |
| `growth.strategy.change` | manage_financial_limits | 3057, 3061 | — | — | — |
| `growth.strategy.evaluate` | manage_financial_limits | 3065 | — | — | — |
| `growth.strategy.get` | view_reports | 2001 | — | — | — |
| `growth.strategy.history` | view_reports | 2003 | — | — | — |
| `growth.strategy.report` | view_reports | 2006 | — | — | — |
| `growth.strategy.set` | manage_financial_limits | 3042 | — | — | — |
| `growth.strength.get` | view_reports | 1921 | — | — | — |
| `growth.strength.report` | view_reports | 1924 | — | — | — |
| `growth.strength.set` | manage_financial_limits | 2943 | — | — | — |
| `growth.suppliers.get` | view_reports | 1772 | — | — | — |
| `growth.suppliers.history` | view_reports | 1774 | — | — | — |
| `growth.suppliers.run` | view_reports | 2784 | — | — | — |
| `growth.suppliers.set` | manage_financial_limits | 2775 | — | — | — |
| `guard.evaluate` | execute_task | — | — | — | — |
| `inventory.dashboard` | view_reports | 1595 | — | — | — |
| `keyword.cannibalization` | view_reports | 4132 | — | — | — |
| `keyword.cluster` | manage_market_intelligence | 4119 | — | — | — |
| `keyword.gap` | view_reports | 580 | — | — | — |
| `keyword.googleVolume` | manage_connectors | — | — | — | — |
| `keyword.list` | view_reports | 579 | — | — | — |
| `keyword.suggest` | view_reports | 4114 | — | — | — |
| `keyword.upsert` | manage_market_intelligence | 4105 | — | — | — |
| `keyword.visibility` | view_reports | 4125 | — | — | — |
| `kpi.compare` | view_reports | 1195 | — | — | — |
| `kpi.compare.detail` | view_reports | 307, 1703, 2205, 3961, 4340 | — | — | — |
| `kpi.dashboard` | view_reports | 303 | — | — | — |
| `kpi.history` | view_reports | 306 | — | — | — |
| `kpi.listing` | view_reports | 3979 | — | — | — |
| `listing.browser.claim` | manage_accounts | — | — | 2677 | — |
| `listing.browser.list` | view_reports | 1611 | — | — | — |
| `listing.browser.result` | manage_accounts | — | — | 2687 | — |
| `listing.browser.verify` | manage_accounts | 3804 | — | 791, 824 | — |
| `listing.change.list` | view_reports | 1611 | — | — | — |
| `listing.change.prepare` | manage_market_intelligence | 3819 | — | — | — |
| `listing.change.review` | manage_accounts | 3824 | — | — | — |
| `market.categorySnapshot` | manage_market_intelligence | 4150 | — | — | — |
| `market.opportunities` | view_reports | 4159 | — | — | — |
| `media.add` | manage_accounts | 4368 | — | — | — |
| `media.delete` | manage_accounts | 4374 | — | — | — |
| `media.get` | view_reports | 3809, 4371 | — | — | — |
| `media.list` | view_reports | 1143, 1611 | — | — | — |
| `missions.today` | view_reports | 304 | — | — | — |
| `navigation.clear` | execute_task | — | — | 2666 | — |
| `navigation.graph` | execute_task | — | — | 1047 | — |
| `navigation.list` | execute_task | — | — | 1045, 2666 | — |
| `navigation.observe` | execute_task | — | — | 1895, 2666 | — |
| `navigation.summary` | view_reports | 1460, 2562 | — | — | — |
| `offer.variation.delete` | manage_market_intelligence | 3851 | — | — | — |
| `offer.variation.list` | view_reports | 1611 | — | — | — |
| `offer.variation.prepare` | manage_market_intelligence | 3830 | — | — | — |
| `offer.variation.review` | manage_accounts | 3824 | — | — | — |
| `offer.variation.update` | manage_market_intelligence | 3830 | — | — | — |
| `operation.limits.get` | view_reports | 1292, 1611 | — | — | — |
| `operation.limits.history` | manage_financial_limits | 1293 | — | — | — |
| `operation.limits.restore` | manage_financial_limits | 4525 | — | — | — |
| `operation.limits.set` | manage_financial_limits | 3800 | — | — | — |
| `operation.measure` | view_reports | 3869 | — | — | — |
| `operation.mode.get` | view_reports | 1458 | 549 | — | — |
| `operation.mode.set` | manage_accounts | 3503 | 555 | — | — |
| `operation.receipt.list` | view_reports | 1611 | — | — | — |
| `operation.receipt.record` | manage_accounts | 3858 | — | — | — |
| `operation.receipt.verify` | manage_accounts | 3864 | — | — | — |
| `ping` | Público/sessão (ver política) | — | 831 | 28, 1411 | — |
| `rank.history` | view_reports | 4145 | — | — | — |
| `rank.record` | manage_market_intelligence | 4137 | — | — | — |
| `report.export` | view_reports | 4620 | — | — | — |
| `report.schedule.create` | view_reports | 4579 | 571 | — | — |
| `report.schedule.list` | view_reports | 1289 | — | — | — |
| `report.schedule.run.get` | view_reports | 4601, 4603 | — | — | — |
| `report.schedule.runs` | view_reports | 4590 | — | — | — |
| `report.schedule.setEnabled` | view_reports | 4584 | — | — | — |
| `seo.config.clear` | manage_connectors | 4038 | — | — | — |
| `seo.config.save` | manage_connectors | 4037 | — | — | — |
| `seo.config.status` | view_reports | 583 | — | — | — |
| `seo.external.gap` | view_reports | 4077 | — | — | — |
| `seo.external.get` | view_reports | 4062 | — | — | — |
| `seo.external.groups` | view_reports | 4070 | — | — | — |
| `seo.external.history` | view_reports | 581 | — | — | — |
| `seo.external.opportunities` | view_reports | 4085 | — | — | — |
| `seo.external.research` | manage_connectors | 4048 | — | — | — |
| `seo.external.volume` | manage_connectors | 4048 | — | — | — |
| `seo.watch.create` | manage_connectors | 4095 | — | — | — |
| `seo.watch.disable` | manage_connectors | 4097 | — | — | — |
| `seo.watch.history` | view_reports | 4100 | — | — | — |
| `seo.watch.list` | view_reports | 582 | — | — | — |
| `settings.get` | view_reports | 1286, 4801 | — | — | — |
| `settings.set` | manage_financial_limits | — | — | — | — |
| `sync.accountProgress` | execute_task | — | — | 1569 | — |
| `sync.claimAccount` | execute_task | — | — | 1545, 1565 | — |
| `sync.claimBrowserRequest` | execute_task | — | — | 1594 | — |
| `sync.claimScheduled` | execute_task | — | — | 1595 | — |
| `sync.completeAccount` | execute_task | — | — | 1553, 1579 | — |
| `sync.createAll` | execute_task | 3510, 3517 | 303 | 1499 | — |
| `sync.list` | view_reports | 1457, 1525 | 410, 424, 426 | 1514, 1529 | — |
| `sync.retryFailed` | execute_task | 3547 | 533 | — | — |
| `sync.schedule.create` | execute_task | 3523 | 394 | — | — |
| `sync.schedule.list` | view_reports | 1456 | 339 | — | — |
| `sync.schedule.runs` | view_reports | 3534 | 359 | — | — |
| `sync.schedule.setEnabled` | execute_task | 3529 | 403 | — | — |
| `task.approvePublish` | manage_accounts | 4319 | — | — | — |
| `task.cancel` | execute_task | 4362 | — | — | — |
| `task.claimNext` | execute_task | — | — | 1322 | — |
| `task.claimNextPublish` | manage_accounts | — | — | 1376 | — |
| `task.create` | execute_task | 4271 | — | — | — |
| `task.createByFilter` | execute_task | 4307 | — | — | — |
| `task.itemResult` | execute_task | — | — | 1329 | — |
| `task.list` | view_reports | 1017, 2561 | — | — | — |
| `task.pause` | execute_task | 4359 | — | — | — |
| `task.publishResult` | manage_accounts | — | — | 1394 | — |
| `task.recoverDraft` | execute_task | 4356 | — | — | — |
| `task.resume` | execute_task | 4360 | — | — | — |
| `task.rollbackPlan` | execute_task | — | — | — | — |
| `task.rollbackPrepare` | execute_task | 4324 | — | — | — |
| `task.runNow` | execute_task | 4311 | — | — | — |
| `task.skipItem` | execute_task | 4361 | — | — | — |
| `task.verifySaved` | execute_task | — | — | — | — |
| `ui.preferences.get` | view_reports | 4806 | — | — | — |
| `ui.preferences.set` | view_reports | 2528 | — | — | — |
| `user.list` | manage_users | 1222 | 446 | — | — |
| `user.setActive` | manage_users | 3593 | 499 | — | — |
| `user.upsert` | manage_users | 3587 | 480, 491 | — | — |
| `variation.api.create` | manage_accounts | 3839 | — | — | — |
| `variation.api.createUpOffer` | manage_accounts | 3839 | — | — | — |
| `variation.api.editStock` | manage_accounts | 3839 | — | — | — |
| `variation.api.list` | view_reports | 1611 | — | — | — |
| `variation.api.remove` | manage_accounts | 3839 | — | — | — |
| `variation.api.verify` | manage_accounts | 3847 | — | — | — |
| `voc.ingest` | manage_market_intelligence | 4189 | — | — | — |
| `voc.ingestBatch` | manage_market_intelligence | — | — | 604, 621, 2527 | — |
| `voc.insights` | view_reports | 859 | — | — | — |
| `voc.items` | view_reports | 859 | — | — | — |
| `voc.overview` | view_reports | 859 | — | — | — |
| `voc.topics` | view_reports | 859 | — | — | — |

## Revisão funcional das lacunas — incremento 9

O método `auth.logout` foi localizado no servidor HTTP, no fluxo de rotação de sessão; não deve virar uma ação avulsa que recupere automaticamente a mesma sessão. Das quinze lacunas restantes:

| Método | Classificação e decisão |
|---|---|
| agent.debate | Substituído no painel por agent.workspace.ask, com contexto local, consentimento externo e histórico. |
| agent.run | Simulação explícita de entrada declarada; execução comercial real usa analysis.run. Não apresentar simulação como resultado real. |
| autoupgrade.apply / autoupgrade.rollback | Bloqueios intencionais do backend; atualização e reversão via instalador validado. |
| competitor.alerts | Leitura de alerts coberta por alerts.list, que acrescenta filtros. |
| competitor.list / competitor.upsert / competitor.timeline | Interface de cadastro e histórico acrescentada; não dispara coleta. |
| competitor.evidence.record / competitor.monitoring.record | Ingestão técnica de observações, exige origem verificável. Não criar formulário que declare artificialmente evidência primária. |
| guard.evaluate | Verificação interna, manter fluxos autorizados. |
| keyword.googleVolume | Substituído na interface por seo.external.volume, credencial local e confirmação de cobrança. |
| settings.set | Escrita genérica interna; usar interfaces específicas validadas. |
| task.rollbackPlan | Prévia de leitura acrescentada, filtrada por conta, sem gravação remota. |
| task.verifySaved | Verificador técnico; não oferecer formulário de confirmação manual como prova de gravação remota. |

Esta revisão classifica os métodos antes sem referência; não constitui teste individual de todos os 408 métodos, nem prova que cada processo de ingestão técnica já esteja conectado a uma fonte real.
