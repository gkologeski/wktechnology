---
module_key: crm
slug: conectar-gerenciar-calendarios
title: Conectar e gerenciar calendários
summary: Conectar o Google Calendar, testar e sincronizar eventos e gravações.
article_type: howto
route_pattern: /settings/calendars
min_permission: system.calendars.view.workspace
audience: internal
sort_order: 313
version: 6
is_published: true
---
# Conectar e gerenciar calendários
**Para que serve:** Integrar o Google Calendar, links do Meet e gravações.
**Quem pode fazer:** Gestor+ ou `system.calendars.view.workspace`/`.manage.workspace`; cada ação usa a chave de `system.calendars` correspondente. Cada pessoa vê e gerencia só a própria agenda conectada; o administrador do workspace vê todas.
**Onde fica:** Menu > TechSales > Relacionar > Reuniões > Calendários (`/settings/calendars`).
**Antes de começar:** Tenha acesso à conta Google.

## Passo a passo
1. Clique em "Conectar Google".
2. Autorize na nova aba.
3. Confira a conta.
4. Ligue ou desligue "Sync".
5. Ligue "Meet automático" para novas reuniões.
6. Clique em "Testar".
7. Use "Sincronizar agora".
8. Clique em "Sincronizar gravações".
9. Para remover, desconecte e confirme "Desconectar calendário?".
![Tela: conta de calendário com Sync e Meet automático](/help-media/crm/conectar-gerenciar-calendarios.webp)

## Resultado esperado
"Google Calendar conectado com sucesso"; teste mostra "Conexão funcionando" ou "Falha na conexão".

## Regras e limites
- Sincronização em lotes, até 20 tentativas por clique.
- Gravações podem levar 10–30 minutos para o Google publicar.
- Lembretes de WhatsApp ficam em Configurações › Engajamento › Lembretes de reunião.

## Erros comuns
- "Falha na conexão": veja a etapa e refaça a autorização.
- "Finalize a conexão do Google na nova aba.".

## Qual agenda a reunião usa
- Ao marcar uma reunião, o sistema escolhe a **sua** agenda Google conectada, nunca a de outra pessoa.
- O campo "Agenda para sincronizar" mostra suas agendas ativas; administradores também veem as dos colegas ativos.
- Agendas desconectadas, com erro ou de pessoas desligadas não aparecem.
- Se o Google informar que a conta foi excluída ou o acesso revogado, a sincronização dessa agenda é desligada sozinha; reconecte para voltar a usar.

## Relacionados
- [Criar e gerenciar páginas de agendamento](/ajuda/crm/criar-gerenciar-paginas-agendamento)

## Reunião desmarcada ainda na timeline
- Cancelamentos no Google removem as ocorrências futuras correspondentes; o histórico passado permanece. Cancelar uma ocorrência não cancela a série inteira.
- O sincronizador também confere, em lotes limitados, séries antigas que desapareceram da origem. Falhas de acesso ou do Google não autorizam remoção.
- Na reunião futura, use **Remover da timeline** e confirme **Conferir e remover**. O sistema verifica o Google antes de remover somente aquela ocorrência local. Não exclui nem altera eventos no Google.
- A ação exige a permissão de exclusão de `system.calendars`, acesso à própria agenda ou administração ativa do workspace e autorização do registro. Outras pessoas não podem remover eventos da sua agenda.
- Se o evento ainda existir no Google, desmarque na origem. Se a conferência falhar, tente novamente: nada será removido. Reuniões passadas são preservadas.
- A conferência de ausência e o pedido de remoção ficam registrados na auditoria; uma exclusão recusada não é apresentada como sucesso.
