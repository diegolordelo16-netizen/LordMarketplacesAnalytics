# Auditoria de fechamento E/F — 3.24.26 (candidata)
Base auditada: master 3.24.25, e83f10134c8a8d3c45c779c385b4f57397794626. CI 46685349635: 547/547 testes, 45 arquivos, 1182/1182 checks, builds, regressão, smoke, integridade e instalador/rollback Windows aprovados. A CI desta candidata ainda é necessária.
## Inventário dos 44 eixos da etapa E
A matriz identifica presença estrutural e restrições documentadas, não homologação independente de cada função ou revisão exaustiva de todas as linhas. Os IDs da etapa 11 (01, 02, 03, 05, 32, 33) não fazem parte dos 44.
| ID | Eixo | Grupo de implementação | Limite importante |
|---|---|---|---|
| 06 | Product Hunter | market | pesquisa declarada, não descoberta autônoma |
| 07 | Mercado mal atendido | market | sinal de buscas/oferta, não demanda total |
| 08 | Tendências | market | janelas declaradas |
| 09 | Canais | market | equivalência declarada |
| 10 | Novos concorrentes | market | primeira observação, não lançamento confirmado |
| 11 | Reclamações concorrentes | market | amostra/temas declarados |
| 12 | Elasticidade | pricing | proxy observacional |
| 13 | Vantagem competitiva | pricing | preço/frete e relações aprovadas |
| 14 | Guerra de preços | pricing | quedas paralelas, sem causalidade |
| 15 | Descontos desperdiçados | pricing | desconto declarado e lucro conciliado |
| 16 | Orçamento Ads | ads | revisão local |
| 17 | Saturação | ads | CTR/CPC observados |
| 18 | Horários | ads | agregados horários declarados |
| 19 | Dependência Ads | ads | participação atribuída, não incrementalidade |
| 20 | Escala | ads | hipótese com limites de estoque |
| 04 | Engenharia reversa | content | cartões observados, sem vendas comprovadas |
| 21 | Auditor visual | content | capa inequívoca, medidas quando disponíveis |
| 22 | Intenção | content | hipóteses lexicais |
| 23 | Atributos comerciais | content | associação, não efeito causal |
| 25 | Portfólio | portfolio | vínculo atual do catálogo |
| 26 | Previsão SKU | skuForecast | backtest retrospectivo, faixa empírica |
| 27 | Capital em estoque | stockCapital | posição declarada |
| 28 | Kits | kitAffinity | cestas declaradas |
| 29 | Lacunas | assortment | pesquisa/mapeamento declarados |
| 30 | Ciclo de vida | lifecycle | histórico e vínculo atual |
| 31 | Simulador digital | digital | hipóteses declaradas |
| 34 | Metas | goals | janelas e filtros exatos |
| 35 | Memória lucrativa | strategy | antes/depois, sem causalidade |
| 40 | Lançamentos | launchIntel | coortes e evidências observadas |
| 24 | Simulador de busca | searchSimulator | cenário condicional |
| 36 | Share of search | shareSearch | amostras, não universo |
| 37 | Buy Box | buyBox | destaque explicitamente observado |
| 38 | Força comercial | strength | escore, não probabilidade |
| 39 | Benchmark | benchmark | pares externos declarados |
| 41 | Sazonalidade | seasonality | ciclos semanais, não calendário |
| 42 | Frete | freight | agregados regionais declarados |
| 43 | Reputação | reputation | agregados e limites internos |
| 47 | Capital imobilizado | immobilized | lotes declarados/custo vigente |
| 50 | Saúde comercial | predictiveHealth | avaliação retrospectiva, sem calibração probabilística |
| 44 | Recompra | repeatPurchase | pedidos pseudonimizados externos |
| 45 | Coortes | cohorts | pedidos pseudonimizados externos |
| 46 | Fornecedores | suppliers | recebimentos/qualidade declarados |
| 48 | Expansão | expansion | cenários, sem capital de giro |
| 49 | Regiões | regional | visitas/pedidos agregados declarados |
## Achados e correções
- 126 métodos growth, 32 grupos (incluindo iniciativas e árvore); todos no enum IPC e com referência no painel. Três ausentes do contracts.json: growth.initiative.upsert, growth.initiative.setStatus, growth.metricTree. Correção documental e guard estático bidirecional nesta candidata.
- 13 métodos sem referência direta no arquivo local-agent.test.ts (12 getters e metricTree). Teste transversal cobre as 29 leituras de política e os três métodos legados. Não significa cobertura exaustiva de branches, permissões ou UI.
- F: benchmark sintético automatizado registra milissegundos e checa resultados para indexação de capturas, afinidade e coortes; sem limite de tempo frágil dependente do runner. Tempos só podem ser registrados após CI. Não mede latência IPC, SQL, memória de pico ou hardware do operador.
## Pendências priorizadas (não confundir com ausência de código)
1. Homologar captura/integração de dados por marketplace, conta e layout. Em especial pesquisa/concorrentes, Ads por hora, estoque/ERP, pedidos pseudonimizados, reputação, frete, fornecedores, regiões. Onde a plataforma não disponibilizar dado autorizado, manter importação explícita e indisponibilidade.
2. Melhorar entrada de dados dos módulos declarativos: substituir JSON manual por formulário/tabela com importação validada, prévia, erros por linha e confirmação; preservar esquemas e autoria.
3. Testar UI real, permissões por perfil e isolamento de todos os caminhos, incluindo fluxos legados. Avaliar revisão otimista e auditoria de iniciativas antigas, que atualmente registram autor mas não têm a mesma revisão de política dos módulos novos.
4. Benchmark F complementar: SQL em base sintética com planos de consulta, memória e tempos por tamanho de base; IPC/painel e hardware real em fase separada. Não declarar otimização geral concluída com microbenchmarks.
5. Validar previsões e escores prospectivamente e por canal; calibrar em amostra independente antes de interpretar probabilidade ou efeito incremental.
6. Fechar matriz de aceite por requisito, com evidência de teste e origem de dados; manter lacunas explícitas. Não executar ações comerciais externas sem autorização e política.

## Avanço 3.24.27 (candidata)
Primeira ação da prioridade de entrada: importação CSV/XLSX nos estudos de recompra e coortes. A entrada JSON permanece como alternativa avançada. A próxima entrega deve ampliar o padrão para agregados de fornecedores, frete e regiões. Validação CI e homologação real distintas.
