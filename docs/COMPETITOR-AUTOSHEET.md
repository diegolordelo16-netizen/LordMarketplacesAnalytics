# Planilha automática da pesquisa competitiva existente

Na tela **Concorrência → Pesquisa e monitoramento autônomos**, inicie a pesquisa de um anúncio próprio válido ou use a varredura do catálogo capturado. Ao concluir com evidência o ciclo de cada anúncio próprio, o serviço salva uma planilha CSV em SQLite na mesma transação que atualiza o trabalho. A coluna de ações mostra **Baixar planilha** para a versão mais recente desse trabalho. O botão só baixa, não dispara nova pesquisa nem gera o arquivo.

- CSV compatível com Excel (UTF-8 com BOM, ponto e vírgula), uma linha por dado ou recomendação.
- Primeira integração reutiliza as buscas existentes de Mercado Livre/Shopee. Não adiciona busca automática de TikTok Shop ou Amazon à planilha.
- Link real, data, posição no cartão e escopo são mantidos. Variantes e lojas não comprovadas ficam como candidatas. A posição do recorte não comprova ranking geral. Preço de vitrine não vira preço comparável; o arquivo não atribui vendas de catálogo ao revendedor. Campos de descrição, fotos, vídeo, visitas e vendas por hora ficam não verificados quando não capturados.
- O coletor legado não inclui ID da reserva nas observações. A planilha usa somente as observações da mesma conta, produto, marketplace e janela da reserva, mas essa janela não é comprovante exclusivo de uma execução. Um ciclo sem publicação própria identificada ou sem dados aceitos não emite planilha.
- Um ciclo bem-sucedido com planilha é idempotente na repetição da mesma reserva. O arquivo anterior continua consultável pelo ID da versão. A leitura exige conta própria correta, ativa e o mesmo usuário local que agendou o trabalho.
- Este piloto entrega arquivos por publicação e ciclo, não um arquivo combinado de todas as lojas. Não altera anúncio, preço, agendador nem mecanismo de coleta.

## Planilha consolidada da loja

**Varrer catálogo capturado** cria um lote explícito com os anúncios próprios ativos já capturados da conta (limite configurável de 1 a 500). **Planilhas automáticas da loja** mostra a cobertura e disponibiliza um CSV por rodada, assim que cada tarefa admitida dessa rodada terminar uma tentativa. Anúncios com tarefa prévia ativa são identificados como excluídos no arquivo; não reaproveitamos evidência de outros trabalhos. Tarefas pausadas ou aguardando execução não geram um arquivo prematuro. Se nenhum anúncio puder entrar na fila, o sistema gera apenas um arquivo diagnóstico.

O arquivo mantém títulos, chaves de produto, identificadores de anúncios, fonte e linhas dos arquivos individuais originais disponíveis na rodada. Desfechos não verificados e ausência de planilha têm indicações separadas. Lotes limitados ou com evidência incompleta não contam como cobertura integral. Uma rodada publicada no painel não muda com tentativas posteriores; o anúncio pode ganhar planilha individual em uma nova tentativa e participar normalmente da rodada seguinte. O arquivo nunca mistura rodadas, autores ou contas. O catálogo mostrado é o que foi capturado, não uma garantia de representar a loja ao vivo.
