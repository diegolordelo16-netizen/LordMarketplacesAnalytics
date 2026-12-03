# JoomPulse opcional: contrato de evidência

Piloto local, desligado quando não são fornecidas observações. Nenhum login, chamada de rede, dependência adicional ou chave foi incluído.

- O [conector oficial](https://joompulse.com/mcp-connector) descreve o endpoint oficial e a autorização do titular da conta. A autorização de um teste no Lord Analytics não provisiona uma conta nem concede acesso ao MCP. Não usar endpoints internos, senhas ou cookies do navegador.
- A [documentação do produto](https://github.com/joomcode/joompulse-skills/blob/main/skills/ml-product-analysis/SKILL.md) descreve dados estimados e janelas diferentes. O contrato do Lord aceita dias explicitamente delimitados, Mercado Livre semanal/mensal e Shopee 30 dias. Não estima datas ausentes.
- `buildCompetitiveAuditReport` aceita `joomPulse` como observações estruturadas de oferta individual. Exige correspondência de marketplace, ID e link com oferta já localizada. Ausência não vira zero, conflito não é resolvido por média, referência de catálogo não vira oferta.
- No HTML e no CSV, a fonte e o período ficam em seção/linhas próprias. Os dados não modificam ranqueamento, equivalência de variante, alertas de preço, recomendações ou projeção financeira. O link identifica o anúncio do marketplace; não comprova a estimativa.
- Próximo passo: vincular acesso autorizado ao conector oficial, registrar o recorte e confrontar alguns pares do Mercado Livre/Shopee com o Radar já coletado. Confirmar antes formatos reais do MCP, condições de uso, continuidade e custos. Não enviar chaves na conversa. Não contratar plano nem ativar agendamento nesta etapa.
