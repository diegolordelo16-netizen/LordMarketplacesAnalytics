# Radar público de concorrentes (piloto)

Abra uma busca, loja ou anúncio público e use **Radar de concorrentes** no painel lateral do Chrome.
**Ler esta página** examina até 20 cartões reconhecidos da área pública carregada e não dispara navegação, buscas adicionais ou requisições ao marketplace. Mercado Livre Brasil tem seletores da vitrine e anúncio reais; a Shopee tem suporte experimental apenas onde reconhece elementos públicos, sem contornar login ou verificação. Em uma visita de conferência, a Shopee Brasil pediu login e não foi possível homologar o layout público ao vivo.

- **Vendidos**: preserva o texto publicado e diferencia contagem, mínimo (como `+100`) e abreviação arredondada. Exibe separadamente o período publicado. Selo sem período não é vendas em 30 dias. Não estima vendas ou faturamento; “não exibido” não é zero.
- **Escopo**: catálogo e ficha do produto ficam separados do anúncio individual. Um código `wid` na URL não prova atribuição da métrica do catálogo ao lojista. A seleção de tamanho/cor vista na tela não torna o volume informado exclusivo daquela variação.
- **Acompanhar**: guarda uma observação sob demanda no perfil local do Chrome, até 100 referências e 30 observações por referência. Repita em visitas futuras; isso não cria agendamento. **Parar de acompanhar** remove o histórico selecionado deste perfil.
- **Comparar com o meu**: comparativo inicial entre título e preço observado do rival e produto próprio escolhido, sem presumir a mesma variante ou o frete no mesmo CEP. Confirmação envia anúncio individual ao fluxo existente **Concorrência** do Lord Analytics como candidato, sem aprovar ou criar rotina. Uma relação revisada pré-existente mantém seu estado. Catálogo não é enviado como se fosse vendedor. Se a variante foi selecionada, o preço observado permanece somente no histórico do Chrome: a URL salva não contém parâmetros e o cadastro do candidato não recebe esse preço. O histórico do Radar não é sincronizado com o desktop por este piloto.
- **Vídeo**: separado, identifica somente sinal positivo explicitamente visível na galeria. “Não confirmado” não significa ausência. O Radar não classifica fotos, calcula participação na Buy Box ou usa métricas privadas; use as ferramentas já existentes no painel para avaliação adicional. Não envia IA nem adiciona permissões ou dependências.

## Referências abertas avaliadas

- [MercadoTrack (MIT)](https://github.com/MercadoTrack/extension-local): referência de histórico de preços no Chrome. O projeto declara foco no Mercado Livre argentino.
- [MercadoLibre Más Vendidos (MIT)](https://github.com/lndgalante/mas-vendidos): referência de leitura de vendidos na busca. O README informa que o alcance é a página atual, e lista Brasil como suporte ainda por fazer.
- [Shopee Analyzer (MIT)](https://github.com/dboooloi02-crypto/shopee-analyzer): referência de separação entre extensão e painel; não foi homologado na Shopee Brasil. Não foram incorporados coletores, endpoints nem dependências de terceiros. A implementação foi feita em cima dos pontos de extensão existentes do Lord Analytics.

## Verificação

`npm run typecheck`, `npm run ext:build`, `npm test -- packages/extension/test`. O cenário de Chromium em `scripts/extension-browser-e2e.mjs` usa anúncios sintéticos, extensão empacotada e relação gravada no SQLite local. Ele não mede cobertura real da Shopee nem publica instalador.
