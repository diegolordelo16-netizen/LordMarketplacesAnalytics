# Planilha automática da pesquisa competitiva existente

Na tela **Concorrência → Pesquisa e monitoramento autônomos**, inicie a pesquisa de um anúncio próprio válido ou use a varredura do catálogo capturado. Ao concluir com evidência o ciclo de cada anúncio próprio, o serviço salva uma planilha CSV em SQLite na mesma transação que atualiza o trabalho. A coluna de ações mostra **Baixar planilha** para a versão mais recente desse trabalho. O botão só baixa, não dispara nova pesquisa nem gera o arquivo.

- CSV compatível com Excel (UTF-8 com BOM, ponto e vírgula), uma linha por dado ou recomendação.
- Primeira integração reutiliza as buscas existentes de Mercado Livre/Shopee. Não adiciona busca automática de TikTok Shop ou Amazon à planilha.
- Link real, data, posição no cartão e escopo são mantidos. Variantes e lojas não comprovadas ficam como candidatas. A posição do recorte não comprova ranking geral. Preço de vitrine não vira preço comparável; o arquivo não atribui vendas de catálogo ao revendedor. Campos de descrição, fotos, vídeo, visitas e vendas por hora ficam não verificados quando não capturados.
- O coletor legado não inclui ID da reserva nas observações. A planilha usa somente as observações da mesma conta, produto, marketplace e janela da reserva, mas essa janela não é comprovante exclusivo de uma execução. Um ciclo sem publicação própria identificada ou sem dados aceitos não emite planilha.
- Um ciclo bem-sucedido com planilha é idempotente na repetição da mesma reserva. O arquivo anterior continua consultável pelo ID da versão. A leitura exige conta própria correta, ativa e o mesmo usuário local que agendou o trabalho.
- Este piloto entrega arquivos por publicação e ciclo, não um arquivo combinado de todas as lojas. Não altera anúncio, preço, agendador nem mecanismo de coleta.
