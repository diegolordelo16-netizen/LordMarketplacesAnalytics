# Lord Profit no Cockpit

Abra **Finanças e Ads → Financeiro → Lord Profit — precificação e margem**. A busca de módulos por “Lord Profit” abre Financeiro.

O cartão simula preço após oferta e cupom, custos unitários, imposto, frete, afiliados, margem-alvo, ponto de equilíbrio em preço e volume, ROAS/ACoS e resultado hipotético de Ads. No modo tabela histórica, compara Shopee, Mercado Livre, TikTok Shop, Shein e Temu com os mesmos custos informados. É uma simulação, não um registro de rentabilidade realizada.

- Use **Taxas da minha loja** para reproduzir os valores do seu painel. O preset do v15 é uma hipótese de 2026 do modelo original, não uma fonte oficial ou automática. Temu com tarifa zero é apenas o valor do preset original.
- Informe o frete real pago e o efetivamente recebido pela loja. O sistema não usa uma tarifa de pacote leve para produtos mais pesados. Desconto Pix bancado pela plataforma muda o valor mostrado ao comprador, não a receita estimada da loja.
- O ponto de equilíbrio usa o preço final, não o preço pré-desconto. Quatro indicadores adicionais calculam o menor preço de vitrine para equilíbrio e margem-alvo, com e sem afiliado, invertendo os descontos sequenciais com arredondamento em centavos. Se o valor necessário exceder o limite da vitrine, o indicador informa que não é atingível. Como algumas tarifas mudam por faixa, use o preço final exato no simulador.
- Salvar guarda apenas o último cenário por loja e origem do navegador. Exportar CSV baixa um arquivo local. Nenhuma operação altera anúncios, promoções ou campanhas. Nenhuma dependência de CDN é incluída.
- Esta integração não migra o armazenamento do HTML independente, nem o módulo separado de ordens de costura/produção. Custos oficiais por SKU e lucro conciliado continuam nos cartões próprios de Financeiro.

## Regressão

A suíte numérica cobre faixas de comissão, descontos sequenciais, Pix, contribuição com/sem afiliado, Ads, preenchimento inválido e CSV. O fluxo Chromium verifica o cartão no painel compilado, cálculo, salvo/carregado, exportação e comparação histórica; usa banco de teste, não uma conta de marketplace.
