---
module_key: projects
slug: editar-detalhes-tarefa
title: Editar checklist, tags e dependências de uma tarefa
summary: Editar checklist, tags e dependências de uma tarefa no TechProjects: operação, acesso e limites comprovados no código.
article_type: howto
route_pattern: 
min_permission: 
audience: internal
sort_order: 260
version: 4
is_published: true
---

# Editar checklist, tags e dependências de uma tarefa

**Para que serve:** A ficha da tarefa reflete as alterações autorizadas e confirmadas.

**Quem pode fazer:** Membro ativo, no workspace ativo, com o módulo liberado e as capacidades de consulta e ação indicadas na tela. Configurações administrativas e ações sensíveis exigem autorização própria; menu visível não concede a ação.

**Onde fica:** TechProjects > Espaços > Lista > Tarefa (`/projects/lists/$id`).

**Antes de começar:** Confirme o workspace e o período, confira o registro de destino e disponha da permissão para a ação. Para importações, revise a prévia antes da gravação.

## Passo a passo

1. Abra a tarefa na lista ou na grade de tarefas.
2. Confira as capacidades de alteração antes de editar os campos principais.
3. Em **Detalhes**, adicione tags, selecione dependências e atualize campos personalizados existentes. Status personalizado, prioridade, responsáveis, estimativa e prazo usam as ações e permissões da tarefa.
4. Em **Checklist**, inclua ou marque itens. Em **Subtarefas**, crie entregas menores sempre na mesma lista e projeto da tarefa principal. Em **Atividade**, comente conforme as permissões próprias de comentários.
5. Aguarde a confirmação de cada alteração. Use tela cheia para ampliar o painel sem salvar ou mudar de rota.

## Resultado esperado

A ficha da tarefa reflete as alterações autorizadas e confirmadas.

## Regras e limites

Referências de campos e dependências dependem dos registros disponíveis. Gerenciar a definição do campo não é o mesmo que atualizar seu valor.

## Erros comuns

- Registro indisponível ou sem permissão: confira o workspace, o escopo e a capacidade específica; não tente contornar por URL.
- Resultado diferente do esperado: confira filtros, período e confirmação da operação; uma consulta não confirma uma gravação.
- Falha ao salvar: leia a mensagem retornada, corrija os campos ou bloqueios indicados e confirme o estado antes de repetir.

## Relacionados

- [Campos e status](/ajuda/projects/campos-e-status)
- [Permissões](/ajuda/projects/permissoes)
- [Erros comuns](/ajuda/projects/erros-comuns)

<!-- screenshot: Editar checklist, tags e dependências de uma tarefa; usar workspace demonstrativo, sem nomes, horas, valores ou credenciais reais. -->

## Links da central

Avisos autorizados podem abrir a mesma ficha por `/projects/tasks?taskId=…`. Essa consulta não depende da primeira página ou dos filtros carregados; exige leitura atual da tarefa no workspace ativo. Erro ou perda de acesso esconde o conteúdo anterior. Abrir ou ler o aviso não modifica status, checklist, prazo ou dependências.


## Histórico e revalidação de acesso

O seletor preserva o status personalizado. Sem esse vínculo, apresenta o status básico como **(status atual)**, sem gravar correção automática. As opções são carregadas pela autorização da tarefa, sem carregar todas as tarefas da lista. Durante uma nova conferência de acesso, os campos ficam ocultos, bloqueados e não interativos; o rascunho local é preservado. Se a tarefa deixar de estar disponível, a ficha é retirada.
