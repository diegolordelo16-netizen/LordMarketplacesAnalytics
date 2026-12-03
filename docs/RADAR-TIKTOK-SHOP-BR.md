# Radar de TikTok Shop Brasil — piloto isolado

O painel lateral pode ler um detalhe público do produto em `https://shop.tiktok.com/br/pdp/…` quando houver **um único título renderizado** e um [Product Schema.org](https://schema.org/Product) público e inequívoco para a mesma publicação. Não visita links ou outras regiões, não usa contas do vendedor nem endpoints de hidratação. Não envia dados para fora do perfil do Chrome.

| Campo | Evidência necessária |
|---|---|
| Título e identificação | Uma página BR com ID estável em texto, título visível e JSON-LD `Product` com o mesmo título e URL. |
| Preço | Um único `Offer` em BRL, corroborado pelo preço exato e visível na seção de produto. Sem faixas, conversão de moeda ou preço atribuído a SKU. |
| Estrelas e loja | Dado público estruturado e o mesmo dado visível na seção do produto. Não usa a nota da loja como nota do produto. |
| Vendidos | Não coletado neste piloto. Nenhum selo comercial visível foi homologado em uma página de produto BR. |
| Vídeo | Não confirmado. Um vídeo ou LIVE do feed não prova a existência de vídeo no anúncio. |

O [TikTok documenta](https://seller-br.tiktok.com/university/essay?default_language=pt-BR&knowledge_id=6483182812759824) que as variantes são reunidas em uma página e que as ofertas brasileiras devem ser em português. O [guia oficial brasileiro de loja e vitrine](https://seller.tiktok.com/br/blog/como-vender-no-tiktok-shop-no-brasil-um-guia-para-a-aba-loja-e-vitrine/10025567/) descreve principalmente as experiências no aplicativo. O acesso público consultado exibiu uma verificação de segurança e não foi usado para concluir que o DOM brasileiro sempre expõe esses campos. As verificações automatizadas usam **fixtures sintéticas** em cima do padrão público de [dados estruturados de produto](https://developers.google.com/search/docs/appearance/structured-data/product-snippet?hl=pt-BR). Fora do recorte, a leitura retorna sem dados; não há tentativa de contornar login ou verificações. O envio ao comparador do desktop está desativado para este piloto.

Fontes que podem ser avaliadas futuramente com autorização própria: [100 mais vendidos por mercado autorizado](https://partner.tiktokshop.com/docv2/page/3dk9557y) e [pesquisa de produtos em colaboração aberta de afiliados](https://partner.tiktokshop.com/docv2/page/seller-search-open-collaboration-products-202405). Não são fontes universais de vendas de lojistas, não foram integradas ou consultadas por esta extensão.
