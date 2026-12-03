---
name: lord-homologacao
description: Reproduzir e reduzir o ciclo de validação do Lord Analytics em GitHub Actions, Chromium, SQLite e Windows; use para falhas de CI, coleta do Director, regressões de painel e homologação de PRs.
---

# Homologação rápida do Lord Analytics

1. Confirme o PR, SHA e CI atuais. Liste nome, status e conclusão de cada job. Só abra o log do primeiro passo que falhou. Se a CI ainda estiver executando, preserve os jobs em andamento; não dispare reruns só para consultar.
2. Use primeiro a reprodução focada `node .agents/skills/lord-homologacao/scripts/check.mjs --plan <regression|panel|extension|director|ipc>`. Retire `--plan` para executar. Use `--repo /caminho/do/checkout` quando a skill e o PR estiverem em worktrees separados; o script valida os caminhos e não baixa dependências.
3. Em coleta/identidade, leia [Director e evidência](references/director.md). Em falha de Chromium, preserve só artefatos sintéticos e use [Playwright Trace Viewer](https://playwright.dev/docs/trace-viewer) localmente se precisar de um trace, em vez de gravar bateria inteira. Em voz no Windows, separe teste de interface com áudio simulado de teste com dispositivo físico, idioma local e permissão.
4. Depois da reprodução aprovada, rode TypeScript, suíte completa, auditoria IPC instrumentada e os jobs reais do PR. Teste focado não substitui CI integral: declare explicitamente o que não rodou e não considere CI de outro SHA como evidência.
5. Reporte: SHA, link da CI/falha, cenário, evidência de persistência/reinício quando aplicável, limites (dados simulados, conta real, dispositivo), e próximo passo. Não faça merge, publicação ou consulta de conta real sem autorização específica. Não enfraqueça validação de conta, sessão, origem, permissões ou política para passar teste.

Referências: [skills no repositório](https://developers.openai.com/blog/skills-agents-sdk), [inspecionar logs de jobs](https://cli.github.com/manual/gh_run_view) e [skill Playwright](https://github.com/openai/skills/blob/main/skills/.curated/playwright/SKILL.md). Prefira os scripts e versões já usados no projeto, sem adicionar dependência no app.
