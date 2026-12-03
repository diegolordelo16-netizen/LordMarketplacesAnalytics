# Homologação do relatório automático de concorrência — Race Tech

## Objetivo

Em uma conta própria autorizada, selecione a loja e inicie um lote pelo painel. Sem abrir anúncios individualmente, o software deve descobrir o catálogo próprio ativo, pesquisar os títulos, escolher até cinco concorrentes com evidência e exportar um relatório em português com links e recomendações por anúncio. A coleta é somente leitura; nenhuma ação comercial deve ser tomada. O Radar manual do PR #94 não cumpre esse objetivo sozinho.

## Casos de referência, não valores permanentes

| Caso | Fonte própria | Referência pública | Resultado esperado |
| --- | --- | --- | --- |
| Signal preto fosco | [MLB-4888373192](https://produto.mercadolivre.com.br/MLB-4888373192-capacete-race-tech-signal-monocolor-preto-fosco-_JM) | [Catálogo 55/56](https://www.mercadolivre.com.br/capacete-race-tech-signal-escamoteavel-monocolor-preto-fosco-tamanho-do-capacete-5556/p/MLB57473824) | A ficha do recorte estava pausada. Identificar isso sem concluir que o SKU inteiro saiu da venda. Não comparar 55/56 com 62 como mesma variante. Separar ficha compartilhada e vendedor da oferta principal. Capa própria 3/4 e guia na segunda foto. |
| Volt preto fosco, tamanho 56 | [MLB-3789127495](https://produto.mercadolivre.com.br/MLB-3789127495-capacete-race-tech-volt-monocolor-preto-fosco-_JM) | [Oferta APEX](https://produto.mercadolivre.com.br/MLB-3796635669-capacete-race-tech-volt-monocolor-preto-fosco-_JM?attributes=DESIGN%3ATW9ub2NvbG9y%2CCOLOR_SECONDARY_COLOR%3AUHJldG8%3D%2CHELMET_SIZE%3ANTY%3D&picker=true&quantity=1) | Confirmar tamanho, estilo e cor nos dois lados. No recorte, R$ 505,89 Pix vs. R$ 439,00 Pix (R$ 66,89 de diferença); não atribuir diferença de vendas ao preço. Nossa capa de estúdio e guia cedo; rival em contexto, sobre a moto, não capacete sendo usado por uma pessoa. |
| Play preto fosco, tamanho 62 | [Catálogo Play 62](https://www.mercadolivre.com.br/capacete-aberto-race-tech-play-monocolor-preto-fosco-62/p/MLB63315935) | Mesmo catálogo, oferta principal observada da APEX | Preservar escopo das avaliações, vendidos e mídia da ficha compartilhada. Atribuir apenas oferta e condição de preço ao vendedor mostrado. Foto lateral, fecho e guia no recorte; vídeo em campo separado. |

Os achados são de 03/12/2026. Use valores fixos apenas ao reproduzir um cenário sintético; em execução ao vivo, registre o valor encontrado e compare a precisão da classificação, não a estabilidade do preço ou da Buy Box.

## Passa / não passa

1. **Autonomia:** uma solicitação de lote deve bastar. Registre perfil e conta autorizada, limites, parâmetros de busca e horário. Ao reiniciar a extensão/serviço entre itens, retome sem duplicar; ao bloquear login/CAPTCHA, pare a coleta afetada e marque cobertura parcial. Não trate paginação incompleta como catálogo completo.
2. **Identidade:** priorize GTIN validado da variante; na falta dele, combine marca, modelo, cor/acabamento, tamanho e geração. Registre como candidato quando a equivalência não puder ser confirmada. Não complete cinco concorrentes com produto diferente. Guarde URLs própria e rivais, busca, posição observada, indicação de patrocinado quando visível e data da captura. Vitrines e estoque próprios dependem da conta autorizada.
3. **Métricas:** diferencie contagem, mínimo, arredondado e indisponível, sempre com período e escopo quando públicos. Nunca transforme “+500” em 500 exatos ou vazio em zero. Nota e contagem de avaliações de catálogo não pertencem ao vendedor. Compare preço nas mesmas condições (Pix com Pix) e frete/prazo só no mesmo CEP quando disponíveis. Buy Box é observação datada.
4. **Conteúdo:** apresente título, descrição, medidas em cm, como medir, conteúdo da caixa e encaixe quando aplicável; mostre o que está confirmado e o que não foi visto. Separe estilo das fotos (3/4, perfil, frente, close, contexto com moto, uso em pessoa, guia) da presença de clipe. Use mídia da página, não foto de comprador atribuída ao vendedor. Só marque presença de clipe ante sinal positivo. Não conclua causalidade por coexistirem vídeo e vendas.
5. **Entrega:** salve histórico com fonte, data, identificação da oferta e cobertura. Gere resumo e fichas por item, exportáveis, com recomendações específicas e gráficos que não relacionem número indisponível com zero nem somem catálogos. Diferencie relatório gerado, relatório parcial e execução bloqueada.
6. **Paridade e migração:** mantenha a ferramenta atual durante o piloto. Antes de trocar o fluxo padrão, prove exportação automática dos três casos e execute um lote de catálogo com retomada, comparando cobertura, taxa de correspondências erradas e campos verificáveis. Preserve histórico, cadastros e rotas existentes; permita voltar ao fluxo antigo sem perda. Não remover a função atual nesta fase.

## Bloqueio conhecido no Radar

Na CI [47168920546](https://github.com/diegolordelo16-netizen/LordMarketplacesAnalytics/actions/runs/47168920546/job/144476585651), as verificações preexistentes de painel, concorrência pública e persistência passaram. O teste novo passou pela vitrine e persistência do histórico, mas o trecho que abre a variante por URL após recarregar o painel esgotou 30 s esperando o cartão. O primeiro passo é registrar a aba ativa, URL normalizada, resposta do content script e status do painel nesse trecho; distinguir a prontidão do teste de um defeito efetivo de navegação. Não aumentar timeout ou declarar homologação antes de verificar a causa e manter as asserções.
