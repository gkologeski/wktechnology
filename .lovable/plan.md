# Corrigir filas de prospecção que não mostram Leads

## Causa (confirmada)
A fila "Lista de Leads" (criada hoje 12:30) filtra Status = Novo, Em trabalho, Contatado, Qualificado. A opção "Em trabalho" grava o valor `working`, que não existe na lista de status de Lead do banco (válidos: new, contacted, qualified, disqualified, nurturing). Ao receber um valor inexistente, o banco recusa a consulta inteira com erro e a fila aparece vazia — mesmo havendo 155 Novos, 39 Contatados e 246 Qualificados que deveriam aparecer (440 leads).

A tela de criação também oferece outros status inexistentes: "Desqualificado" (`unqualified`, o correto é `disqualified`), "Convertido" (`converted`) e "Perdido" (`lost`). A tela de execução da fila (play) tem a mesma lista errada.

## O que será feito (Porte P, ~30–45 min)
1. Opções de Status de Lead no modal de fila e na tela de execução passam a usar só os status reais: Novo, Contatado, Qualificado, Desqualificado, Em nutrição.
2. Servidor (contagem e listagem da fila) descarta valores de status inexistentes antes de consultar, para que filas antigas com "working" não quebrem; se nenhum valor válido sobrar, aplica o padrão atual.
3. Corrigir a fila "Lista de Leads" já gravada removendo `working` do filtro (alteração de dado só nessa fila).
4. Teste automático do saneamento de status (válidos mantidos, inválidos descartados, todos inválidos → padrão).
5. Atualizar hashes do contrato de permissão dos arquivos tocados (sem mudar autorização) e rodar `permissions:check`.
6. Validar no navegador que a fila mostra os ~440 leads; commit local, sem publicar.

## Fora do escopo
Erros de consulta hoje aparecem como lista vazia; avaliar depois mostrar a mensagem de erro na fila em vez de "nenhum lead".
