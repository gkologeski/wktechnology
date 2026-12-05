---
module_key: projects
slug: permissoes
title: Permissões do TechProjects
summary: Permissões do TechProjects no TechProjects: operação, acesso e limites comprovados no código.
article_type: reference
route_pattern: 
min_permission: 
audience: internal
sort_order: 320
version: 4
is_published: true
---

# Permissões do TechProjects

## Requisitos comuns

Acesso pretendido: membro ativo, workspace ativo, módulo licenciado e permissão efetiva. Negação prevalece. Escopos own, team e workspace não são intercambiáveis. Menu é navegação; a tela, o registro, as funções e o banco podem negar uma ação mesmo quando o item aparece.

## Menu e suas chaves declaradas

A tabela reproduz o contrato estático do menu, não certifica autorização de URL nem concede acesso.

| Item                        | Rota                                        | need declarado | permissionAny (alternativas)                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard                   | `/projects/dashboard`                       | sem need       | `techprojects.projects.view.own`, `techprojects.projects.view.team`, `techprojects.projects.view.workspace`, `techprojects.tasks.view.own`, `techprojects.tasks.view.team`, `techprojects.tasks.view.workspace` |
| My Work                     | `/projects/my-work`                         | sem need       | `techprojects.my_work.view.own`, `techprojects.my_work.view.team`, `techprojects.my_work.view.workspace`                                                                                                        |
| Espaços                     | `/projects/spaces`                          | manager        | `techprojects.spaces.view.team`, `techprojects.spaces.view.workspace`                                                                                                                                           |
| Projetos                    | `/projects`                                 | manager        | `techprojects.projects.view.own`, `techprojects.projects.view.team`, `techprojects.projects.view.workspace`                                                                                                     |
| Tarefas                     | `/projects/tasks`                           | sem need       | `techprojects.tasks.view.own`, `techprojects.tasks.view.team`, `techprojects.tasks.view.workspace`                                                                                                              |
| Minhas Horas                | `/projects/my-hours`                        | sem need       | `techprojects.time_entries.view.own`, `techprojects.time_entries.view.workspace`                                                                                                                                |
| Revisão de Horas            | `/projects/hours-review`                    | manager        | `techprojects.time_entries.approve.workspace`, `techprojects.timesheet.approve.workspace`, `techprojects.time_entries.view.own`                                                                                 |
| Timesheet                   | `/projects/timesheet`                       | manager        | `techprojects.timesheet.view.team`, `techprojects.timesheet.view.workspace`                                                                                                                                     |
| Importações                 | `/projects/settings/imports`                | admin          | `techprojects.clockify_import.view.workspace`, `techprojects.jibble_import.view.workspace`, `techprojects.clickup_import.view.workspace`                                                                        |
| Conciliação de horas        | `/projects/settings/imports/reconciliation` | admin          | `techprojects.reconciliation.view.workspace`                                                                                                                                                                    |
| Entrega de negócios         | `/projects/settings/delivery`               | admin          | sem chave; min_permission vazio                                                                                                                                                                                 |
| Política de horas e modelos | `/projects/settings/time`                   | admin          | `techprojects.time_policy.view.workspace`, `techprojects.delivery_templates.view.workspace`                                                                                                                     |
| Tarifas e custos            | `/projects/settings/rates`                  | admin          | `techprojects.rates.view.workspace`                                                                                                                                                                             |
| Operação e saúde            | `/projects/settings/operations`             | admin          | sem chave; min_permission vazio                                                                                                                                                                                 |

## Ações e dados sensíveis

- Projetos, tarefas, espaços, pastas, listas, marcos e membros têm capacidades por recurso e registro. Criar, atualizar e excluir não decorrem de view.
- Comentários de tarefa usam `techprojects.task_comments.view/create.own|team|workspace`, seguindo a visibilidade e os responsáveis da tarefa. Editar e excluir exigem `update/delete.own` para o próprio comentário ou `update/delete.workspace` para moderar outros. Nenhuma dessas chaves é concedida automaticamente a cargos; deny, membership inativa, outro workspace e modo somente leitura continuam bloqueando. A exclusão é lógica e preserva a auditoria.
- Múltiplos responsáveis exigem capacidade de atribuição e edição da tarefa. Todos precisam ser membros ativos do workspace; o primeiro é o principal e remover todos limpa também `assignee_id`. Subtarefas usam a permissão de criação e devem permanecer na mesma lista e projeto da tarefa principal.
- Status, campos personalizados e templates de lista exigem gestão dos recursos correspondentes.
- Horas: consultar, apontar, enviar, aprovar, registrar aceite e fechar/reabrir competência são operações distintas. A fila exige elegibilidade de decisão; não presuma autoaprovação.
- Acompanhamento macro usa project_updates para criar, atualizar e excluir.
- Tarifas: leitura por `techprojects.rates.view.workspace`, gestão por `techprojects.rates.manage.workspace`.
- Rentabilidade e medições têm recursos próprios; custos e receitas são projetados conforme acesso, não liberados por visualizar projeto.
- Conciliação e operação exigem administrador ativo do workspace ativo. Conciliação não permite gravação em Ver Como.
- Importações usam uma entrada única. Cada origem exige `view.workspace` para consultar e `manage.workspace` para iniciar, retomar ou conferir, além de administrador ativo. Sem chave, deny, outro workspace, inatividade e modo somente leitura continuam bloqueando as ações correspondentes. Configurar uma conexão não concede acesso a pessoas ou a outros workspaces.

## Quando o menu aparece mas a operação é negada

Solicite ao administrador revisão do recurso, ação e escopo; informe apenas a rota e a mensagem sanitizada. Não compartilhe credenciais nem exporte dados para contornar bloqueios. A divergência entre fallback de menu e política de negação está registrada no relatório de auditoria, fora dos artigos operacionais.

## Leitura da Ajuda

Artigos são internos e filtrados no servidor por módulo e min_permission. Uma única chave de referência não representa toda a lista permissionAny; a compatibilidade dos leitores com escopos alternativos precisa ser tratada antes de publicar.

## Projetos atendidos e rateio interno

A ficha possui **Compras associadas ao projeto**, uma consulta interna separada de **Origem e cliente**. Acesso ao projeto não concede leitura de contratos, preços ou rateios. Compras e vendas conservam documentos, quantidades e prazos próprios.

A leitura da distribuição econômica e de seu histórico exige `techcontracts.purchase_allocations.view.workspace`. Alterar exige também `techcontracts.purchase_allocations.manage.workspace`, leitura e edição da compra no escopo do registro e acesso aos projetos e negócios escolhidos. Nenhuma chave é concedida automaticamente aos cargos. Membro ativo, workspace ativo, negação e modo somente leitura continuam obrigatórios. A consulta operacional não retorna percentuais, saldo a distribuir, motivo ou histórico financeiro quando falta a chave de leitura do rateio.

Se algum destino deixar de estar disponível, a edição do plano completo fica bloqueada. Falha de consulta é exibida com nova tentativa, não como ausência de vínculos. Mudança de origem ou de vínculos pede revisão; nenhuma distribuição é completada pelas horas vendidas.

[Veja o passo a passo de projetos e rateio](/ajuda/contracts/definir-projetos-rateio).
