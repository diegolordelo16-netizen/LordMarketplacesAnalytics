# Planilha automática da pesquisa competitiva existente

Na tela **Concorrência → Pesquisa e monitoramento autônomos**, inicie a pesquisa de um anúncio próprio válido ou use a varredura do catálogo capturado. Ao concluir com evidência o ciclo de cada anúncio próprio, o serviço salva uma planilha CSV em SQLite na mesma transação que atualiza o trabalho. A coluna de ações mostra **Baixar planilha** para a versão mais recente desse trabalho. O botão só baixa, não dispara nova pesquisa nem gera o arquivo.

- CSV compatível com Excel (UTF-8 com BOM, ponto e vírgula), uma linha por dado ou recomendação.
- Primeira integração reutiliza as buscas existentes de Mercado Livre/Shopee. Não adiciona busca automática de TikTok Shop ou Amazon à planilha.
- Link real, data, posição no cartão e escopo são mantidos. Variantes e lojas não comprovadas ficam como candidatas. A posição do recorte não comprova ranking geral. Preço de vitrine não vira preço comparável; o arquivo não atribui vendas de catálogo ao revendedor. Campos de descrição, fotos, vídeo, visitas e vendas por hora ficam não verificados quando não capturados.
- O coletor legado não inclui ID da reserva nas observações. A planilha usa somente as observações da mesma conta, produto, marketplace e janela da reserva, e exclui observações que já existiam ao reservar. Essa combinação não é um comprovante exclusivo de autoria da captura. Um ciclo sem publicação própria identificada ou sem dados aceitos não emite planilha.
- Um ciclo bem-sucedido com planilha é idempotente na repetição da mesma reserva. O arquivo anterior continua consultável pelo ID da versão. A leitura exige conta própria correta, ativa e o mesmo usuário local que agendou o trabalho.
- Este piloto entrega arquivos por publicação e ciclo, não um arquivo combinado de todas as lojas. Não altera anúncio, preço, agendador nem mecanismo de coleta.

## Planilha consolidada da loja

**Varrer catálogo capturado** cria um lote explícito com os anúncios próprios ativos já capturados da conta (limite configurável de 1 a 500). **Planilhas automáticas da loja** mostra a cobertura e disponibiliza um CSV por rodada, assim que cada tarefa admitida dessa rodada terminar uma tentativa. Anúncios com tarefa prévia ativa são identificados como excluídos no arquivo; não reaproveitamos evidência de outros trabalhos. Tarefas pausadas ou aguardando execução não geram um arquivo prematuro. Se nenhum anúncio puder entrar na fila, o sistema gera apenas um arquivo diagnóstico.

O arquivo mantém títulos, chaves de produto, identificadores de anúncios, fonte e linhas dos arquivos individuais originais disponíveis na rodada. Desfechos não verificados e ausência de planilha têm indicações separadas. Lotes limitados ou com evidência incompleta não contam como cobertura integral. Uma rodada publicada no painel não muda com tentativas posteriores; o anúncio pode ganhar planilha individual em uma nova tentativa e participar normalmente da rodada seguinte. O arquivo nunca mistura rodadas, autores ou contas. O catálogo mostrado é o que foi capturado, não uma garantia de representar a loja ao vivo.

### Equivalência no relatório
Somente equivalentes confirmados entram na comparação direta. Novas planilhas mantêm referências distintas ou inconclusivas em linhas separadas, com o preço público de vitrine quando disponível e sem cálculo de diferença. O HTML também lista esses links separadamente. Registros antigos não são reclassificados nem reescritos. Nem um GTIN de variante válido substitui a confirmação explícita da mesma cor (ou “não aplicável” comprovado de ambos os lados). Grafismo específico e itens e quantidades do kit, quando informados como fatos estruturados da variante, também precisam concordar; dado unilateral é insuficiente. Não inferimos acabamento, grafismo ou conteúdo por foto decorativa. Evidências e candidatos originais continuam no histórico interno de coleta. A extensão legada não confirma esses atributos: relatório parcial ou sem equivalentes não significa ausência de concorrentes.

## Diagnóstico na tela

Em **Concorrência → Planilhas automáticas da loja → Ver prioridades**, os cartões filtram ações com evidência e pontos a confirmar. Cada ação mostra anúncio, motivo, próximo passo e fonte quando disponível. A leitura é da rodada gravada, isolada por loja e autor, sem disparar captura. Rodadas antigas podem precisar ser geradas novamente para trazer as novas regras. O diagnóstico não estima receita perdida: o cálculo por margem e conversão próprias permanece separado.
