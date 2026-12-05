---
module_key: projects
slug: trabalhar-lista
title: Trabalhar em uma lista
summary: Trabalhar em uma lista no TechProjects: operação, acesso e limites comprovados no código.
article_type: howto
route_pattern: /projects/lists/$id
min_permission: techprojects.spaces.view.team
audience: internal
sort_order: 40
version: 7
is_published: true
---

# Trabalhar em uma lista

**Para que serve:** As visualizações representam as tarefas da mesma lista; alterações confirmadas aparecem nas consultas seguintes.

**Quem pode fazer:** Membro ativo, no workspace ativo, com o módulo liberado e as capacidades de consulta e ação indicadas na tela. A chave de referência do menu é `techprojects.spaces.view.team`; alternativas e escopos constam em [Permissões](/ajuda/projects/permissoes).

**Onde fica:** TechProjects > Espaços (`/projects/lists/$id`).

**Antes de começar:** Confirme o workspace e o período, confira o registro de destino e disponha da permissão para a ação. Para importações, revise a prévia antes da gravação.

## Passo a passo

1. Abra uma lista pela árvore de Espaços.
2. Alterne entre quadro, lista, calendário, linha do tempo e carga de trabalho conforme a informação que precisa consultar.
3. Crie uma tarefa quando autorizado; abra sua ficha para atualizar campos, tags, checklist e dependências.
4. No quadro, mova o status somente quando tiver capacidade de alteração. Confira o resultado após salvar.
5. Use os controles de status, campos personalizados e templates somente com a permissão de gestão correspondente.

## Resultado esperado

As visualizações representam as tarefas da mesma lista; alterações confirmadas aparecem nas consultas seguintes.

## Regras e limites

Gerenciar status, campos personalizados e templates não é a mesma permissão de criar tarefas. Excluir tarefa exige capacidade no registro; não presuma exclusão em cascata.

## Erros comuns

- Registro indisponível ou sem permissão: confira o workspace, o escopo e a capacidade específica; não tente contornar por URL.
- Resultado diferente do esperado: confira filtros, período e confirmação da operação; uma consulta não confirma uma gravação.
- Falha ao salvar: leia a mensagem retornada, corrija os campos ou bloqueios indicados e confirme o estado antes de repetir.

## Relacionados

- [Campos e status](/ajuda/projects/campos-e-status)
- [Permissões](/ajuda/projects/permissoes)
- [Erros comuns](/ajuda/projects/erros-comuns)

![Tela: Trabalhar em uma lista](/help-media/projects/trabalhar-lista.webp)

## Atualização de navegação e consistência

Tarefas importadas sem status da lista aparecem na coluna **Sem status da lista**; seus vínculos não são alterados automaticamente. O calendário avança por mês. A carga de trabalho mostra estimativas das tarefas com prazo na semana; sem jornada individual consultada, a capacidade fica **não configurada**, sem indicar sobrecarga presumida.

## Consulta e exportação

Datas do calendário, cronograma e carga de trabalho preservam o dia de prazo cadastrado, inclusive no fuso brasileiro.

## Vincular uma lista sem projeto

Na lista ou em **Espaços**, clique em **Vincular projeto**. Busque um projeto autorizado ou, se tiver permissão, abra **Criar projeto** e conclua o cadastro oficial. Confira o projeto e clique em **Confirmar vínculo**. Cancelar não grava o vínculo. É necessário atualizar a lista no seu escopo e ter leitura do projeto.

Somente uma lista sem projeto e sem tarefas pode receber esse vínculo. O sistema não troca o projeto de listas já vinculadas nem move tarefas existentes. Depois de salvar, novas tarefas usam o projeto escolhido.

## Ver todas as tarefas de um dia

Na visão **Calendário**, dias com mais de três tarefas mostram **+N mais**. Clique ou use Tab e Enter nesse botão para abrir a lista completa daquele dia. Escolha qualquer tarefa para abrir sua ficha, inclusive as que não apareciam na célula. Escape fecha a lista e mantém o calendário.

## Painel completo da tarefa

A tarefa abre em um painel com **Detalhes**, **Subtarefas**, **Checklist**, **Horas** e **Atividade**. O botão de tela cheia amplia o painel sem mudar a rota nem salvar alterações.

- **Detalhes:** edite título, status da lista ou legado, prioridade, responsáveis, estimativa, prazo, descrição, tags, campos personalizados e dependências conforme suas capacidades.
- **Responsáveis:** busque membros ativos e use **Salvar responsáveis**. O primeiro da lista é o responsável principal; remover todos também limpa o principal. Um responsável inativo existente pode ser removido, mas não adicionado.
- **Subtarefas:** use **Nova subtarefa**. Ela sempre usa a mesma lista e o mesmo projeto da tarefa principal. Abra uma subtarefa para trabalhar nela e use **Tarefa principal** para voltar.
- **Horas:** consulte seus próprios apontamentos e use **Lançar horas** com projeto e tarefa preenchidos. O apontamento nasce como rascunho e segue as regras de aprovação e fechamento existentes.
- **Atividade:** leia e escreva comentários conforme as permissões `techprojects.task_comments.*`. O autor pode editar ou excluir o próprio comentário quando tem a permissão correspondente; o escopo workspace permite moderação. A exclusão é lógica e preserva a auditoria.

Sem permissão de alteração, os campos ficam somente leitura. Cada aba informa carregamento, falha com nova tentativa e estado vazio sem confundir ausência de dados com falha de acesso.

## Lista agrupada e edição rápida

Use **Lista** para agrupar tarefas por status ou **Tabela** para consultar todas as linhas. A preferência é salva por usuário, workspace e lista; o endereço também conserva a visualização. Quadro, Calendário, Linha do tempo e Carga continuam disponíveis.

Em cada grupo, digite um título em **Adicionar tarefa** e pressione Enter. Escape limpa o rascunho. A criação usa o projeto vinculado e o status do grupo; sem projeto, permanece bloqueada. Os grupos podem ser recolhidos.

Edite título, prazo, prioridade e estimativa na linha. Título e estimativa salvam ao sair do campo; valor vazio limpa a estimativa. Status usa os estados da lista e mantém a situação legada consistente. Clique nos responsáveis, selecione membros ativos e confirme **Salvar responsáveis**. As ações dependem da capacidade do registro e são confirmadas no servidor.

Use o botão de abrir tarefa para o painel completo; **Iniciar cronômetro nesta tarefa** preenche projeto e atividade. O cronômetro do cabeçalho permite pausar, retomar e finalizar em rascunho.
