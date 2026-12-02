# Marketplace Intelligence & Autonomous Operations — 4.0.0 candidata

Plataforma Local First para inteligência e operação de marketplaces. A candidata 3.24.28 acrescenta inteligência regional com demanda observada, vendas, margem e cobertura reconciliada. Atualize a extensão junto com o serviço: a publicação assistida exige o novo protocolo de revalidação. Consulte [Growth](docs/LORD-GROWTH-ROADMAP.md) e [Control Center](docs/LORD-GROWTH-CONTROL-CENTER.md). A entrega A/B continua incremental.

## Instalação e operação

- Windows: utilize o instalador gerado pelo workflow CI da versão correspondente. O runtime Node e o serviço local são incluídos. A extensão MV3 deve ser carregada no Chrome ou Edge; o instalador registra o Native Messaging Host. A inicialização automática é opcional e desmarcada por padrão.
- Selecione a conta autorizada no painel. Capturas dependem de abas compatíveis e sessões autenticadas; contas sem correspondência não são confundidas com outras.
- APIs oficiais e DataForSEO exigem configuração e credenciais legítimas. Cotas e custos desconhecidos não são tratados como zero.
- Antes de atualizar, preserve backup. O atualizador usa manifesto de arquivos com digest SHA-256 confirmado, validação do payload, backup, health check e rollback. Atualizações de runtime/instalador usam o instalador completo.

## Evolução e evidências

- [Etapa 03 — extensão e coleta](docs/ETAPA-03-PENDENCIAS.md)
- [Etapa 04 — dashboard](docs/ETAPA-04-AUDITORIA.md)
- [Etapa 05 — financeiro, Ads, estoque e anúncios](docs/ETAPA-05-AUDITORIA.md)
- [Etapa 06 — SEO, concorrência e pós-venda](docs/ETAPA-06-AUDITORIA.md)
- [Etapa 07 — agentes, automações e atualização](docs/ETAPA-07-AUDITORIA.md)
- [Etapa 08 — conectores e importações](docs/ETAPA-08-AUDITORIA.md)
- [Etapa 09 — relatórios e administração](docs/ETAPA-09-AUDITORIA.md)
- [Etapa 10 — auditoria e critérios de release](docs/ETAPA-10-AUDITORIA.md)
- [Matriz de rastreabilidade dos 365 requisitos da candidata](docs/MATRIZ-FINAL-365-REQUISITOS.md): revisão, fontes e lacunas explícitas.
- [Matriz histórica dos 365 requisitos](docs/AUDITORIA-RECURSIVA-365-REQUISITOS.md): classificações históricas não são homologação da candidata atual.

## Desenvolvimento

Requer Node.js 22.13.0 ou superior.

```bash
npm ci
npm audit --audit-level=low
npm run typecheck
npm run agent:build
npm run host:build
npm run ext:build
npm test
node --test scripts/regression-3109.test.mjs
npm run audit
npm run smoke:local
npm run audit:publish
npm run db:generate -- --check
node --test installer/scripts/update-manager.test.mjs
```

Em Windows com Inno Setup 6: `npm run package:win`. A CI executa também smoke do serviço compilado, atualização e rollback em diretórios temporários. Isso não equivale à execução do instalador completo em máquina limpa nem à homologação de Chrome/Edge com vendedores reais.

## Regras de integridade

Ausente não é zero; estimativas não são dados reais. Ações sensíveis exigem autorização, isolamento e evidência posterior; sem prova, não declarar publicação ou reversão efetiva. Consulte as limitações de cada etapa antes de habilitar mutações externas. A aprovação automatizada é requisito necessário, não suficiente para declarar todos os 365 requisitos homologados.

### Importação de pedidos Growth (recompra e coortes)
CSV UTF-8 ou XLSX (primeira planilha), cabeçalhos exatos orderToken,buyerToken,orderedOn, todos como texto, datas AAAA-MM-DD UTC. Tokens HMAC-SHA256 externos e estáveis por conta; nunca envie identificadores reais, segredo ou dados pessoais. Prévia valida linhas, duplicidades e limites; arquivo não é persistido, histórico registra apenas metadados agregados e autoria. Confirme as premissas e execute o estudo após aplicar a prévia. Não é conector automático de marketplace.

### Captura e Gemini web assistido
A captura sem dados em áreas comerciais reconhecidas pode preparar uma imagem estrutural sem textos, após ativação por administrador para loja confirmada. Screenshot original opcional com activeTab e revisão local; não compartilhe dados pessoais ou informações não autorizadas. Copiar imagem abre Gemini web; operador cola, envia e registra classificação confirmada. Memória por loja/origem/tipo/hash da estrutura, 100 padrões, validade 30 dias, sem armazenar imagens. Não altera seletores nem aprende métricas automaticamente. A API existente continua disponível para análises textuais; fallback visual via API não incluído.

### Diagnóstico automático Gemini Web (experimental, candidato)
Uma autorização explícita por loja e uma permissão opcional do navegador habilitam a consulta automática no fallback da captura manual. Envia apenas PNG gerado de geometria e categorias fixas, nunca pixels da tela original. Limites locais: cinco tentativas por 24h e uma por 10 minutos; resultados válidos são categorizados e auditados como GEMINI_WEB. A interface é variável: se anexo, botão ou resposta não forem reconhecidos, para sem tentar reenviar. Login/CAPTCHA não são automatizados. Não implementa fallback visual API, autoaprendizado de seletores ou captura automática em todas as rotas nesta etapa. Requer homologação em sessão real do Gemini.

### Descoberta de contas e varredura
No painel da extensão, selecione todos os marketplaces com abas abertas ou um marketplace específico. Detectar lojas registra a identidade local visível sem ID digitado; Detectar e varrer cria lotes de leitura por conta. O modo específico abre o portal do vendedor se não houver aba correspondente. Duas observações concordantes, origem exata e ausência de login/desafio são exigidas. O identificador é o hash local já usado pelo extrator, não um ID oficial; colisões ou divergência de nome conhecido bloqueiam a coleta. Confirmação administrativa continua necessária para funções privilegiadas. Contas não são trocadas nem credenciais coletadas.

### 4.0.0 — identificação de vendedor e painel
ID de vendedor observado somente em rótulos explícitos e visíveis, sem substituir chaves locais. Associação conflitante é bloqueada; ausência de ID é exibida como não observado. Os seletores são conservadores e precisam de homologação em sessões reais. O build agora valida a sintaxe do JavaScript da extensão. Layout anterior preservado com resumo de contas e formulário manual recolhido.

### 4.0.0 — recuperação visual incremental
O fluxo central de captura tenta diagnóstico visual em falhas sem dados de áreas autenticadas suportadas. Preferência Web, fallback API somente autorizado e antes de envio Web confirmado/incerto. API recebe PNG gerado localmente a partir de geometria sem textos, utiliza chave e orçamento existentes; limite de cinco tentativas por 24h e dez minutos entre tentativas. Respostas são categorias fechadas, sem código arbitrário. Estratégias locais RETRY_DOM e EXPLICIT_LISTING_TABLE são testadas em contexto estável e só memorizadas após registro persistido de captura. Tabelas exigem ID e preço explícitos e a recuperação mantém cobertura parcial. Paginação/virtualização com identidade previamente vinculada não é substituída automaticamente; diagnóstico disponível e retomada segura necessária. Sessões reais do marketplace e Gemini Web requerem homologação real. A versão permanece 4.0.0.

### 4.0.0 — recuperação semântica de prévias e páginas
A recuperação de anúncios pode ocorrer antes da validação da prévia, tanto em paginação por URL quanto SPA. Os perfis fixos SEMANTIC_TABLE/SEMANTIC_GRID usam cabeçalhos explícitos, moeda BRL, estoque disponível e identidade de linha; não aceitam seletores arbitrários. Perfis aprendidos são associados a um diagnóstico e recibo persistido. A coleta virtualizada valida índices e rejeita divergências de identificadores e métricas repetidas. A cobertura de campos recuperados continua parcial; o scanner pode avançar com essa ressalva sem declarar conclusão integral. Outros avisos continuam bloqueando a progressão. Homologação real permanece necessária.

### 4.0.1 — central de provedores de IA
Administração > Central de APIs de IA > + Adicionar API. Chaves adicionais cifradas, prioridade numérica, permissões de texto/visão, cotas por projeto e custos estimados. Gemini principal continua compatível e prioritário; fallback somente em recusas definitivas de cota/autorização, sem duplicação após timeout. Provedores: Gemini, OpenRouter, Mistral, Hugging Face e Cloudflare; GitHub Models foi encerrado em 30/07/2026. Gratuidade depende do plano e modelo; use grupos de cota realmente independentes. Até cinco tentativas por chamada e prazo total limitado. Valide modelos/credenciais no painel antes de usar. Atualizações de mesma versão exigem aprovação de SHA-256 de manifesto e de instalação atual via build-digest / install-rebuild; rollback preservado. Memória semântica de tabelas conhecidas usa cabeçalhos estáveis, independente da resolução; layouts não reconhecidos continuam usando geometria.\n
### 4.0.2 — monitoramento e roteamento de IA
Administração > Monitor de disponibilidade e cotas: consumo observado por credencial nas últimas 24 horas, limites locais de tokens, requisições e USD; reservas incertas permanecem contabilizadas. Histórico de roteamento com identificador de consulta, motivo e credencial, sem prompts ou segredos. Edição cifrada de chave e parâmetros; grupo e provedor permanecem fixos. Seleção adaptativa é opcional, mantém prioridade e usa observações recentes por tarefa, modalidade, modelo e revisão de credencial. O desempenho mede respostas recebidas e latência, não qualidade semântica. O saldo oficial depende do provedor; dados anteriores à 4.0.2 não são atribuíveis a chaves individuais. Backup e migração SQLite versionada preservam as configurações existentes.

### 4.0.3 — catálogos, saúde, qualidade e economia de IA
Administração > Saúde de conexão e descoberta automática de modelos. O operador solicita consulta GET do catálogo de uma credencial; não é necessário digitar IDs de modelos retornados. Apenas modelos OpenRouter com sufixo :free, preço explícito zero e modalidades confirmadas são elegíveis para seleção gratuita assistida. Nos demais provedores, o plano/crédito determina cobrança; a lista não comprova saldo ou compatibilidade de inferência. Sem troca silenciosa. Catálogo limitado a 500 itens, validade de 24h e intervalo mínimo de 60s por revisão. Diagnóstico visual usa até 64 tokens de saída, valida enum fechado e reaproveita imagens estruturais exatas por conta, política, credencial e modelo (24h). Sem cache de relatórios comerciais ou texto aberto. Economia quantificada a partir da consulta original, não da cobrança oficial; memória de layout registra reutilizações sem inventar contrafactual. Falhas de rede consecutivas ativam pausa crescente persistente; nova tarefa pode recuperar conexão após prazo, sem reenviar chamadas incertas. Testes com transportes simulados não substituem homologação real.

### 4.0.4 — Monitoramento e revisão local de evidências

- O administrador pode ativar verificações de catálogo por credencial a cada 5–1440 minutos (desativadas inicialmente); o serviço faz uma consulta vencida por ciclo. Respeita parada de emergência, política externa e permissões do responsável. Consulta catálogo, não inferência; sem mudança automática de modelo.
- Histórico de catálogos com status, latência, modelo configurado e número de modelos gratuitos; retenção de 90 dias, até 20 mil registros. O painel mantém a distinção de disponibilidade inferida das chamadas reais.
- Workspace valida afirmações numéricas estruturadas por ID de snapshot e chave exata; hipótese, ausência e divergência permanecem explícitas. Texto livre não é verificado. Correções categorizadas pelo próprio usuário e loja influenciam prompts posteriores, sem executar instruções arbitrárias. A compactação preserva valores e descarta snapshots sem métricas.
- Validação automatizada não substitui testes com credenciais reais; disponibilidade do catálogo não comprova disponibilidade de cada modelo nem gratuidade efetiva.

### 4.0.5 — Confiabilidade, benchmark e comparação de IA

- Benchmark manual de inferência por credencial/modelo configurado, aritmética, extração, ausência de dados ou visão estrutural; 1–3 repetições com dados sintéticos e orçamento existente. Gemini principal permite escolher um dos três modelos internos. Não comprova qualidade em produção.
- Workspace: comparação explícita de 2–3 credenciais de texto com a mesma evidência e pergunta, sem fallback entre selecionadas. Resultados e divergências por usuário/loja. Concordância não é verificação. Falhas incertas interrompem a comparação. Custo apresentado para respostas recebidas; reservas incertas continuam no orçamento.
- Feedback detalhado: nota local redigida e referências numéricas confirmadas contra snapshot da sessão. Somente referências ainda válidas nos snapshots atuais e categorias fixas influenciam prompts posteriores. Não envia nota livre nem retreina pesos de modelos.
- Roteamento ponderado opt-in: qualidade 60%, custo 20%, velocidade 20%; pesos editáveis somam 100. Mantém prioridades explícitas e permissões. Janela de 30 dias por credencial/revisão, tarefa, modalidade e modelo; mínimo de avaliações configurado. Pontuação heurística, não probabilidade calibrada; custos estimados.
- Homologação de APIs e fluxos comerciais reais permanece necessária.

### 4.0.6 — Operação adaptativa e conexão local

- Pré-Start recupera sessão same-origin vigente, atualiza armazenamento e tenta uma vez após HTTP 401. Heartbeat da extensão autenticado, sem token no corpo; atualize o aplicativo e a extensão juntos. Handshake usa sessão e porta do serviço.
- Benchmark periódico opcional por credencial/revisão/modelo/tarefa, 15–10080 minutos, uma inferência por ciclo, com limites, autorização e registro do responsável. Sem recuperação de execução perdida ou repetição de cobrança incerta.
- Degradação: taxa de respostas avaliadas dos últimos 7 dias vs 23 dias anteriores, amostra e limiar configuráveis; ranking por tarefa/modalidade e pontuação existente. Projeção linear de consumo local por ritmo de 7 dias, não saldo do provedor.
- Otimização opcional reordena somente credenciais de mesma prioridade qualificadas pela taxa observada de respostas válidas e sucesso; não altera preços, limites ou modelos. Recuperação adaptativa amplia cooldown após falhas transitórias, não reenvia requisição de custo incerto.
- Consenso numérico usa evidência local, não maioria. Feedback comercial por usuário/loja, último resultado por recomendação, recência, amostras mínimas e fontes da política de aprendizado. Agregados históricos não causais podem contextualizar prompts se a política estiver habilitada. Não retreina modelos nem prova aumento de vendas.
- Testes com credenciais e ambiente do usuário continuam necessários.

### 4.0.7 — Diagnóstico e autorrecuperação da extensão

- Descoberta distingue página pública/de compras, ausência de painel de vendedor, login, desafio, content script indisponível e identidade não reconhecida. Botões abrem explicitamente os portais dos três marketplaces sem trocar sessões. Mercado Livre Negócios não é portal de vendedor.
- Descoberta de porta e heartbeat compartilhados por ciclo, recuperação de sessão recusada, teste HTTP autenticado separado de disponibilidade do host nativo. Heartbeat autenticado com telemetria limitada a códigos e contagens. Painel Pré-Start & Diagnóstico exibe versão, última atividade, fila e eventos.
- Outbox de captura persistido antes de enviar, removido após confirmação, com chave de recibo estável por captura/conta/método; reenvio pela fila existente e retomada de lotes pela reserva/progresso existentes. Não autoriza novas ações comerciais ou repetição automática de publicação de resultado incerto.
- Eventos locais limitados a 300 registros recentes em até 7 dias, sem payload, token, URLs ou texto da página. Memória de até 100 impressões estruturais por conta/origem/tipo de página, janela de 30 dias, somente após captura e com aprendizado visual habilitado. Mudança de hash é sinal de revisão, não prova de quebra do extrator. Reutilização de regras validadas segue política anterior.
- Atualize aplicativo e extensão juntos. Testes reais no Chrome/Edge e nas contas de vendedores continuam necessários.

### 4.0.8 — Agente autônomo de navegação (primeira etapa)

- Autorizações opcionais HTTPS por origem exata, solicitadas por gesto do usuário; até 20 origens. Remover do agente não revoga permissões exigidas por outros recursos. A navegação não é liberada globalmente.
- Objetivos predefinidos, até 10 URLs iniciais explícitas e 100 páginas por tarefa, fila persistente, abas próprias inativas, reconhecimento de links semânticos, expansão limitada de elementos nativos details e rolagem opcional. URLs com parâmetros, caminhos de alteração, autenticação, pagamentos e ações sensíveis não são seguidos. Fragmentos conhecidos do menu do Mercado Livre são normalizados. Não há execução arbitrária de comandos sugeridos por IA.
- Páginas genéricas recebem somente inspeção estrutural; não são convertidas em métricas comerciais. Captura de marketplace depende da identidade exata da conta confirmada e dos extratores anteriores. Visão e Gemini Web/API reutilizam a política opt-in existente por loja, mapas estruturais e fallback de captura; não há envio automático de páginas genéricas para IA.
- A memória local guarda URL autorizada e hash estrutural, contagem de observações e alterações; até 200 registros. Até 300 eventos locais, trilha central autenticada por usuário, incluindo origem e ação. O serviço revalida sessão e parada de emergência antes das etapas. Pausa/parada ocorre entre etapas em andamento. Uma página por ciclo do heartbeat; três tentativas de leitura no máximo, expiração em 24 horas; capturas de resultado incerto não são repetidas automaticamente. A fila de captura existente continua responsável pela entrega de itens persistidos.
- Limitações: sem navegação por qualquer botão arbitrário, páginas protegidas, formulários ou autenticação. A inspeção genérica não é um interpretador visual universal. Paginação avançada e filtros complexos permanecem no fluxo de coleta anterior. Homologação no navegador real e com credenciais reais continua necessária.

### 4.0.10 — Recuperação visual de capturas

Quando a leitura falha, a extensão pode enviar a imagem visível da loja ao Gemini Web, validar um leitor local e tentar salvar novamente. O leitor só é memorizado após uma captura confirmada pelo serviço; uma classificação do Gemini, sozinha, não conta como aprendizado. O painel informa o resultado dessa validação. Confirmar um diagnóstico manual também dispara a tentativa de recuperação.

Na extensão, confirme a loja e ative **Gemini Web automático** e **imagem automática da loja**. Essa preferência é guardada por loja, sem pedir revisão a cada captura. É necessário estar conectado ao Gemini no mesmo perfil do Chrome. A captura real depende da aba comercial ativa e da permissão `activeTab` concedida pelo ícone da extensão; abas em segundo plano ou sem permissão usam o mapa estrutural, sem mudar o foco. Imagens reais podem conter dados comerciais ou pessoais. Elas são reduzidas a até 1.280 pixels por lado, 921.600 pixels no total e 1 MB, mantidas somente em memória e não guardadas nos logs ou no banco.

O fallback da API é opcional, usa a mesma imagem e respeita orçamento, revisão da configuração e limites existentes. Se o envio Web ocorreu ou ficou incerto, a API não repete a consulta. Um marcador persistente impede novo envio daquele layout por 24 horas mesmo se o worker reiniciar. Mudanças de conta, página ou configuração interrompem o fluxo. Alternar a API preserva as outras preferências.

O aprendizado reaproveita leitores locais de tabela/grid e nova tentativa de leitura; não instala código, seletores ou valores produzidos pelo modelo. Layouts sem leitor validado continuam identificados como não recuperados. A integração Web depende da interface do Gemini e permanece experimental; os testes automatizados usam páginas e respostas de teste, sem comprovar a sessão real do operador.

### 4.0.9 — Planejamento assistido e reconhecimento dinâmico

- Objetivo personalizado local, priorização de palavras da rota e categorias observadas; não envia texto livre ao modelo. Reconhecimento DOM de menus, botões, campos e filtros, com dimensões quantizadas e contagem sem valores. Expansão opt-in de um disclosure de navegação inequívoco por página, sem clicar formulários, ações comerciais ou alterar filtros automaticamente.
- Planejamento externo opcional: Gemini Web prioritário em aba nova e API como fallback apenas quando não houve envio Web incerto. Modelo recebe categorias e contagens, não URLs, textos de página, credenciais, imagens reais ou objetivos livres. Só aceita uma categoria observada. Limite de 0–5 tentativas por tarefa, limites diários e orçamento de IA. Plano local continua sem resposta externa.
- Estratégia de priorização memorizada por conta, rota e hash estrutural apenas quando o próximo destino indicado produz captura confirmada. Alteração de hash invalida a estratégia. Recuperação de interfaces desconhecidas é estrutural; não garante compreensão universal, leitura OCR, interação com filtros arbitrários nem métricas comerciais sem extrator validado.
- Testes reais no navegador e nas contas do operador permanecem necessários. A política de visão anterior por loja permanece independente.
