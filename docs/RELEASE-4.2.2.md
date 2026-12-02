# Lord Analytics 4.2.2 — candidato do PR 75

A evolução originalmente prevista como 4.1.3 incorpora a base Premium 4.2.1, conforme escolha do usuário, preservando suas 57 telas e preferências. O merge em master depende de aprovação explícita; este documento não autoriza publicação.

## Implementação

- Identidade de recibos compartilhada entre gravação e reconciliação, incluindo fingerprint SPA opcional e compatibilidade com recibos antigos.
- Checkpoint dos métodos de captura antes do envio. O worker reiniciado consulta os recibos; não repete uma captura de resultado incerto.
- Abas analíticas com recibo pendente são reconciliadas e restauradas com revalidação de loja, filtro, permissão, URL e estado da aba. A captura principal continua depois da restauração.
- Memória de rotas no SQLite por usuário, loja, objetivo, URL e filtro: somente recibos confirmados, prazo de 30 dias, até 200 contextos, deduplicação e reinício da confiança quando muda a estrutura. A extensão carrega essa memória ao iniciar novos trabalhos e mantém seu cache local.
- Planejamento reaproveita rotas com sucesso comprovado e estratégias validadas; o aprendizado reconciliado também confirma a estratégia que levou à página.
- Reconhecimento combina rótulos OCR com regiões visuais independentes para propor leitores semânticos quando os rótulos mudam. A leitura DOM continua responsável por confirmar dados e contexto; imagens não viram métricas nem comandos.
- Corrigido o título de diagnóstico para acompanhar a janela de comparação selecionada. A extensão anuncia a espera de confirmação e a retomada automática.
- Empacotamento exige runtime OCR e detector ONNX, além de versões iguais para instalador/extensão. O workflow de build manual também passa a preparar e validar esses componentes.

## Evidência e limites

A revisão original do PR 75 passou em 245 testes do serviço. A implementação 4.2.2 passou em 678 testes locais, 61 regressões, typecheck, bundles, auditorias, smoke de publicação e local, integridade de 65 migrations/258 objetos e testes do atualizador. npm audit não encontrou vulnerabilidades. O Chromium testou as 57 telas com serviço e SQLite reais, preferências, teclado, temas e viewport móvel.

Os testes novos reabrem o arquivo SQLite, verificam recibos parciais, fingerprints divergentes, conta/filtro diferentes, deduplicação de aprendizado, reinício do worker, restauração de relatórios e revogação de contexto. Os testes visuais usam dados de teste isolados; não constituem homologação em lojas reais autenticadas. A instalação efetiva da extensão é testada pela CI, pois o Chromium gerenciado local bloqueia extensões por política. CPU/ONNX, instalador, atualização e rollback Windows são verificados pelos jobs da CI do candidato.

Login, CAPTCHA, permissões novas e resultados sem evidência continuam exigindo intervenção. A recuperação automática não remove esses limites nem autoriza operações comerciais adicionais.
