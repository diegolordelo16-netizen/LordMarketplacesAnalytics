# Núcleo do relatório de concorrência

Este módulo não coleta dados e não ativa uma rotina. O orquestrador pode entregar dados normalizados dos três marketplaces em `buildCompetitiveAuditReport({ listings, coverage })`. Nenhuma alteração nos comparadores, históricos ou rotas existentes.

- `listings`: par `{ own, candidates }` por anúncio/variante própria. Use `AuditSnapshot` com identidade, escopo (oferta individual ou catálogo), URL do anúncio, data, identidade da variante e fatos com fonte URL/data/escopo/acesso. Para rivais use apenas página pública ou fonte oficial pública; para a loja própria a origem autorizada é aceita.
- `coverage`: estado do recorte de cada plataforma, quantidade observada quando houver e nota. Relatórios não contam bloqueios e lacunas como zero.
- Só entra como concorrente equivalente um anúncio com identidade de lojista e com GTIN válido da mesma variante ou concordância explícita de marca/modelo/cor/tamanho/acabamento/geração. Normalize valores na entrada e declare não aplicável quando verificável, em vez de deixar que ausência de valor pareça igualdade. GTIN nunca invalida conflito conhecido. Candidatos e fichas de catálogo não entram como concorrente confirmado.
- Preço numérico comparado apenas entre variantes confirmadas, preços BRL específicos da variante, mesmo meio de pagamento, sem promoção e capturas no máximo a 24 h; frete só no mesmo CEP e janela. Visitas/vendas opcionais carregam período e precisão. Horas exigem observação explícita individual com janela de uma hora. Não derivados de selos acumulados. Não exibe CEP de consulta no HTML/CSV.
- `renderCompetitiveAuditReportHtml(report)` produz HTML local, escapado e imprimível. Vídeo é sinal separado de foto. `renderCompetitiveAuditReportCsv(report)` produz texto UTF‑8 BOM com separador de ponto e vírgula para Excel PT-BR, cabeçalho fixo, proteção contra fórmulas em texto e uma linha por métrica/fonte/período. A contagem zero só aparece se for um valor observado.
- Para histórico recorrente, o orquestrador deve persistir o resultado com identidade do lote, reaproveitar chamadas idempotentes, e escolher o destino de exportação autorizado; a biblioteca não agenda nem escreve arquivos.

A suíte usa casos de referência Signal, Volt e Play em dados sintéticos. Não equivale a homologação real dos adaptadores.
