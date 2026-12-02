# Lord Analytics — evolução UI/UX, fase 1

Base: master 9e2d9a725df57f9389ca012eabf852b797c820ac, versão 4.1.2. PR #75 permanece independente.

## Inventário inicial: telas registradas (57)

- `controlCenter`
- `systemHealth`
- `growthOpportunities`
- `marketResearch`
- `pricingAnalytics`
- `adsIntelligence`
- `contentIntelligence`
- `portfolioMatrix`
- `regionalIntelligence`
- `expansionIntelligence`
- `supplierIntelligence`
- `cohorts`
- `repeatPurchase`
- `predictiveHealth`
- `immobilizedCapital`
- `reputationIntelligence`
- `freightIntelligence`
- `seasonality`
- `competitiveBenchmark`
- `commercialStrength`
- `buyBox`
- `shareSearch`
- `searchSimulator`
- `launchIntelligence`
- `strategyMemory`
- `commercialGoals`
- `digitalSimulator`
- `lifecycle`
- `assortment`
- `kitAffinity`
- `stockCapital`
- `skuForecast`
- `revenueRadar`
- `exec`
- `prestart`
- `browserSync`
- `listings`
- `finance`
- `ads`
- `profitability`
- `inventory`
- `productOperations`
- `keywords`
- `market`
- `competition`
- `pricing`
- `voc`
- `growth`
- `agents`
- `observedLearning`
- `tasks`
- `connectors`
- `accounts`
- `compare`
- `media`
- `users`
- `admin`

O diretório usa o mesmo registro e as mesmas ações de navegação. Não amplia permissões nem garante que todas as operações de backend tenham interface. Mantém os seis atalhos executivos existentes. A visão executiva é o próprio dashboard e não aparece como atalho para si mesma.

## Critérios e limites

- Visual inicial compartilhado em CSS sem alterar contratos IPC, armazenamento ou permissões.
- Diretório por categoria e atalho Ctrl/Cmd+K para busca já existente.
- Teste de regressão cobre equivalência entre registro e diretório e inclusão automática de telas futuras.
- A CI precisa confirmar build, testes e instalador. Teste visual em navegador e matriz backend/IPC → interface → permissão ainda pendentes.
- Temas, persistência por usuário, widgets configuráveis, gráficos adicionais, monitoramento, auditoria de cada operação, versão final e publicação estão fora deste primeiro incremento.

## Incremento 2
- Corrige fixture de regressão do executivo.
- Oito widgets reais com ordenação por arraste ou teclado, visibilidade e duas larguras. Filtros, KPIs centrais e diretório permanecem fixos. Quatro modelos. Temas claro, escuro, sistema.
- Persistência SQLite por identidade autenticada, validação estrita e auditoria. Bloqueia leitura e escrita genérica de preferências.
- Requer CI e revisão visual, especialmente contraste das telas antigas. Não equivale a concluir as quinze etapas.

## Incremento 3
- Acesso rápido com favoritos persistidos e histórico recente da sessão. Estrelas funcionais no catálogo.
- Central de comando com sete fontes de leitura reais, atualização manual e a cada 60 segundos enquanto visível; erros e limites das consultas explícitos. Não interpreta ausência de registros como zero e não declara saúde externa.
- Links internos para widgets ocultos restauram sua visibilidade no painel.
- A navegação permanece sujeita à autorização do backend. A cobertura de todas as permissões de interface e revisão visual ainda requer validação.

## Incremento 4
- Gráficos da série histórica em linha, área, barras e tabela; exportação JSON dos valores observados no recorte e dados ausentes preservados. Não preenche lacunas.
- Matriz inicial de 408 métodos IPC com permissão declarada e referências literais nas superfícies de interface. Não comprova acesso funcional, uso indireto ou autorização efetiva.
- Correções nas fixtures de concorrência de renderização (troca de loja) e destino das recomendações.

## Incremento 5
- Extensão com busca das seções, seleção, navegação por teclado e Ctrl/Cmd+K; seções ocultas por permissão não entram no índice. Identidade Lord Analytics e leitura do tema autenticado ao abrir a extensão.
- Teste de persistência ampliado para dois usuários reais no SQLite; não repete escrita de preferências quando o token muda.
- Validação visual e todos os jobs da CI continuam obrigatórios antes do merge.

## Incremento 6
- Modo foco, atalho de retorno, skip link, breadcrumb e melhor hierarquia visual responsiva.
- Resumo de oportunidades no dashboard: recomendações registradas, filtro por estado, ordenação por confiança informada ou recência e encaminhamento para revisão e análise de crescimento. Sem impacto financeiro inventado.
- Teste Chromium obrigatório na CI contra bundle do serviço e SQLite temporário, sem chamadas externas. Capturas de tela como artefatos; cenários de temas, layout, favoritos, persistência após reload, atalhos e viewport móvel. A execução precisa passar antes da homologação.

## Versão candidata 4.2.0
- Versionamento sincronizado no pacote, lockfile, serviço, manifesto, interface da extensão e instalador. Não publicar a release enquanto a revisão não estiver homologada. A série 4.1.3 do PR #75 permanece independente.
- Runner do teste Chromium fixado em Ubuntu 24.04 após falha de dependências no Ubuntu 26.04; não desabilita o teste.

## Incremento 7 — CI e central de IA
- CI 46905122391 passou os cinco jobs (Chromium, Windows, TypeScript/testes/builds, Vision CPU e OmniParser).
- Central de IA com indicadores reais, falhas explícitas e atalhos para aprendizado, APIs e fila; permissões efetivas consultadas da sessão e aplicadas aos controles de agentes, mantendo a autorização do backend.
- Oportunidades mostram risco, critérios e intervalo financeiro somente quando registrado e válido, distinguindo estimativa de realizado.
- Consulta periódica da fila usa agregação SQL por estado, sem carregar itens e aprovações de cada tarefa.
- Novos testes de permissões, valores ausentes, estimativas e navegação real até central de IA. Ainda requer homologação desta revisão; não representa cobertura funcional integral de todos os 408 métodos.

## Incremento 8 — inspeção visual de evidências reais
- Capturas do Chromium da CI 46905122391 revisadas: título móvel sofria quebra letra a letra e estado de saúde exibido como enum técnico. Corrigido layout da barra em duas linhas, rótulos em português e adicionadas asserções de dimensões no viewport 390px. Nova execução necessária.

## Incremento 9 — lacunas de interface e isolamento
- Cadastro e histórico de concorrentes, com validação de conta ativa e filtro de histórico por conta selecionada. Sem execução remota.
- Prévia do plano de reversão de tarefas; corrige junção do histórico para preservar account_id mesmo quando identificadores de anúncios coincidem. Não executa rollback.
- Aplica permissões dos métodos a controles de tarefas e novas ações de concorrência; checagem continua obrigatória no serviço.
- Testes de isolamento por conta e plano somente leitura. Classificação dos métodos anteriormente sem referência em docs/ui-ipc-coverage-matrix.md.

## Continuação 4.2.1 — etapas 04, 06, 07, 08 e 09
- Biblioteca de até 12 layouts por usuário, com nome, gravação, aplicação, exclusão e oito presets. Compatível com preferências 4.2.0.
- Filtro por confiança, busca textual, ordenação por estimativa de impacto, evidências registradas e decisões de aceitação, adiamento e rejeição. Adiamento não realiza ação externa.
- Central de IA exibe estado/término das execuções, modelo, consumo, erros registrados e política efetiva quando autorizada.
- Gráfico com recortes de 7/14/30 dias do período observado e exportação CSV/JSON do recorte. Não cria observações ausentes.
- Quatro cores de destaque e tokens semânticos compartilhados nos novos componentes. Testes de regressão e Chromium ampliados. Não representa ainda auditoria visual de todos os módulos ou cobertura funcional de todos os métodos IPC.

- Auditoria IPC reproduzível na CI, com referências literais ou classificação explícita de rotinas internas. Não equivale a comprovação de acesso funcional de todos os métodos. Adiamento não aceita resultado medido; teste de persistência incluído.

- Central IA: fila operacional por estado, status registrado de provedores autorizados, rotas observadas; botões encaminham ao fluxo real de pausa/retomada/recuperação. Sem sondagem externa automática. Tabela de observações por data em gráficos; cor de destaque sincronizada com extensão. Versão candidata 4.2.1 sincronizada.

## Classificação de oportunidades
- Avaliações pessoais persistidas por usuário e recomendação: prioridade, urgência, complexidade, risco, esforço e categoria. Ordenação explícita e busca por categoria; desconhecidos não recebem classificação inventada. A gravação valida escopo e permissão e registra auditoria. Requer CI.

## Auditoria e layouts com filtros
- A CI gera matriz IPC com referências e políticas; teste de integração verifica a negativa sem sessão de todos os métodos protegidos, sem executar ações externas. Acesso funcional autorizado continua exigindo casos de teste específicos.
- Layouts nomeados guardam conta ativa, filtros e comparação de 7/30 dias; não aplicam filtros se a loja salva está inativa. Dez modelos, incluindo Comercial e Monitoramento. Testes de regressão e Chromium atualizados.

## Supervisão e gráficos especializados
- Central de IA: progresso real e controles da fila, histórico pessoal de eventos do agente, objetivos e decisões registrados no planejamento, histórico de fallback sem exposição de chaves.
- Mapa de calor, sparklines, comparação por anúncio, treemap de participação das linhas positivas retornadas, visualização do funil observado, metas e intervalos de previsão. Dados ausentes permanecem indisponíveis; não há atribuição causal ou coorte presumida.
- Tokens de foco, controles e cores primárias coerentes no painel e extensão; matriz IPC disponibilizada como artefato da CI. Não certifica ainda cada tela ou componente visual.

## Validação de fechamento 4.2.1
- Testes reais de autorização por papel percorrem cada método proibido, verificando que o handler não é executado. Referências de testes são adicionadas à matriz IPC, sem confundi-las com cobertura funcional.
- Chromium percorre os 57 módulos com banco temporário, valida renderização, classificação persistida e rascunhos, controles de gráficos e Central de IA. O relatório por módulo é anexado à CI. Os dados sem evidência são sintéticos e isolados. Corrigida junção de itens por conta na fila. A execução da CI e a validação individual de ações autorizadas continuam necessárias antes de declarar homologação integral.

## Fechamento de auditoria individual
- Matriz distingue respostas observadas na suíte de integração, referências em todas as suítes e ausência de evidência. Resposta aceita não implica cobertura de todos os cenários. Testes funcionais adicionais validam persistência, isolamento, estados e auditoria de operações locais.
- Evidência visual por módulo: 57 telas em desktop claro, desktop escuro e celular claro (171 capturas), com dimensões, conteúdo, overflow e controles sem nome. Flags de revisão não são aprovação humana; nenhuma chamada comercial real é necessária.
