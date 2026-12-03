# Radar Shopee Brasil: descoberta em páginas públicas

Piloto. Além de busca e vitrine já existentes, a leitura por clique reconhece páginas públicas `/list/…` da Shopee Brasil. Elas permitem descobrir links candidatos, mas não demonstram cobertura de catálogo, ordem orgânica nem volume de vendas. Não usa APIs internas, não navega e não contorna login.

A [lista pública Race Tech](https://shopee.com.br/list/Capacete/Race%20Tech/Titanium%20Fosco) apresenta título, preço e indicadores que podem ter escopo de loja. O Radar extrai título e URL do anúncio quando há âncora verificável; não transforma nota sem escopo em nota do item, não inventa quantidade, não usa a lista textual “Mais Vendidos” como métricas e não armazena preço com condição Pix ou faixa sem representação segura. Se a URL pública inclui parâmetros que podem selecionar variante, só a URL canônica é guardada e preço da seleção não entra no comparador desktop.

A [ficha pública indexada do Hit Titânio Fosco](https://shopee.com.br/Capacete-Race-Tech-Hit-Monocolor-Tit%C3%A2nio-Fosco-i.399729312.22498462448) traz um ícone de reprodução identificado antes do título. O Radar marca apenas esse indício positivo; nenhuma conclusão sobre ausência de vídeo. As classes e seletores devem ser homologados em sessão comercial autorizada antes de saída de experimental: uma tentativa anterior de abrir a Shopee ao vivo exigiu login.

A [Shopee Open Platform](https://open.shopee.com/documents/v2/v2.product.get_item_list?module=89&type=1) fica para consultar o catálogo da conta própria por integração autorizada, não para descobrir dados privados de rivais.

Validação desta branch: fixtures determinísticas baseadas nas páginas indexadas; não equivalem a homologação ao vivo.
