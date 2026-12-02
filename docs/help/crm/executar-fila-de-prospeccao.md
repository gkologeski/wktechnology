---
module_key: crm
slug: executar-fila-de-prospeccao
title: Executar uma fila de prospecção
summary: Escolha um questionário e percorra os leads ou contatos de uma fila.
article_type: howto
route_pattern: /prospecting/queues/$queueId/play
min_permission: techsales.prospecting_queue.view.workspace
audience: internal
sort_order: 403
version: 3
is_published: true
---
# Executar uma fila de prospecção
**Para que serve:** Trabalhar os registros de uma fila com um questionário comercial.
**Quem pode fazer:** Membros ativos com `techsales.prospecting_queue.view.workspace` e acesso aos registros da fila. Consultar qualificações exige visualizar `techsales.prospecting_qualifications`; salvar exige criar ou alterar, conforme seja uma qualificação nova ou existente. O lead ou contato e o questionário também precisam estar visíveis no mesmo workspace.
**Onde fica:** Menu > TechSales > Prospecção > Meu trabalho > Filas (`/prospecting/queues/$queueId/play`).
**Antes de começar:** Tenha uma fila com itens e um questionário ativo, ambos acessíveis no workspace atual.

## Passo a passo
1. Abra a execução da fila.
2. Em "Escolha um questionário", use "Selecionar questionário".
3. Clique em "Começar".
4. Revise os dados, o histórico e o painel de qualificação.
5. Responda ao questionário e use "Salvar rascunho" para guardar as respostas. Para concluir, use a ação adequada: "Qualificar", "Desqualificar" ou, para leads, "Enviar para nutrição". As ações dependem das permissões dos registros envolvidos.
6. Ao enviar um lead para nutrição, confira a confirmação. Se houver uma cadência ativa configurada na fila, a mensagem informa a cadência usada.
7. Avance pelos itens. Fora dos campos, S, N ou seta para a direita avançam.
8. Ao terminar, clique em "Voltar para filas".
![Tela: escolha de questionário e item da fila](/help-media/crm/executar-fila-de-prospeccao.webp)

## Resultado esperado
As respostas e a decisão são gravadas pelas ações do painel. Na nutrição, o lead fica "Em nutrição"; quando aplicável, sai da fila manual e entra na cadência configurada, sem duplicar uma inscrição ativa. Ao fim da execução, a tela mostra "Fila concluída 🎉".

## Regras e limites
- Carrega até 200 itens. Avançar só muda o item exibido; não salva respostas nem muda status.
- O lead ou contato, o questionário e a qualificação precisam pertencer ao workspace ativo e estar dentro do seu acesso. Uma qualificação existente não pode ser transferida para outro registro ou questionário durante a edição.
- Quando a qualificação está vinculada a uma atividade de pesquisa, a atividade precisa ser do mesmo registro e workspace, e você precisa poder alterá-la.
- Enviar para nutrição exige alterar o lead e a qualificação; se for criada uma qualificação, exige também a permissão de criação. A fila, a cadência e o funil usados na ação também são conferidos antes de alterar o lead. Remover o lead de uma fila manual exige alterar essa fila; uma nova inscrição exige acesso à cadência e autorização para criá-la ou alterá-la.
- As permissões da fila não substituem as permissões dos outros registros. Se faltar autorização para uma etapa da nutrição, a operação é recusada antes das alterações.
- A conferência prévia de acesso não garante sucesso em caso de falha técnica posterior. Se aparecer um erro, confira o estado do lead, da qualificação e da fila antes de repetir.

## Erros comuns
- "Sem acesso à Fila de prospecção": peça a permissão ao administrador.
- "Nenhum questionário ativo.": crie ou ative um questionário.
- "Esta fila não possui itens.": revise a fila.
- "Referência de qualificação indisponível neste contexto.": confira o workspace ativo e o acesso ao lead ou contato, questionário e demais registros usados na ação.
- Se "Enviar para nutrição" não estiver disponível ou for recusado, confira a permissão de alterar o lead e a qualificação, além das permissões da fila e da cadência envolvidas.

## Relacionados
- [Navegar na prospecção](/ajuda/crm/navegar-na-prospeccao)
- [Permissões](/ajuda/crm/permissoes)
