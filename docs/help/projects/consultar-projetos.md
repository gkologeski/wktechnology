---
module_key: projects
slug: consultar-projetos
title: Consultar e criar projetos
summary: Consultar e criar projetos no TechProjects: operação, acesso e limites comprovados no código.
article_type: howto
route_pattern: /projects
min_permission: techprojects.projects.view.own
audience: internal
sort_order: 30
version: 6
is_published: true
---

# Consultar e criar projetos

**Para que serve:** O projeto criado aparece na listagem disponível ao seu usuário e pode ser aberto pela ficha.

**Quem pode fazer:** Membro ativo, no workspace ativo, com o módulo liberado e as capacidades de consulta e ação indicadas na tela. A chave de referência do menu é `techprojects.projects.view.own`; alternativas e escopos constam em [Permissões](/ajuda/projects/permissoes).

**Onde fica:** TechProjects > Projetos (`/projects`).

**Antes de começar:** Confirme o workspace e o período, confira o registro de destino e disponha da permissão para a ação. Para importações, revise a prévia antes da gravação.

## Passo a passo

1. Abra Projetos > Projetos e busque pelo nome ou filtre o status. Confira os resultados antes de selecionar registros.
2. Clique em **Novo projeto** na listagem ou em **+ Novo > Projeto** no cabeçalho do TechProjects. O atalho **Alt+N** abre o mesmo menu, que também oferece Tarefa, Lista e Horas conforme as permissões efetivas.
3. No assistente, informe Nome e, quando necessário, Descrição, Prazo e Horas planejadas. Em Organização, escolha se quer criar uma lista inicial; selecione espaço, nome e, quando disponível, modelo. Revise antes de confirmar.
4. Abra o projeto para consultar tarefas, marcos, timesheet e membros. Use a seleção da grade apenas depois de revisar os filtros e o escopo da ação.

## Resultado esperado

O projeto criado aparece na listagem disponível ao seu usuário e pode ser aberto pela ficha.

## Regras e limites

O nome é obrigatório. Criar projeto exige capacidade de criação; consultar não autoriza editar nem excluir. A lista inicial exige também leitura de Espaços e criação de Listas; modelos dependem da leitura correspondente. Se o projeto for criado e a lista inicial falhar, o aviso separa os dois resultados e o projeto é preservado. A grade usa filtros e seleção; a seleção não altera as permissões de cada registro.

No menu lateral, a árvore **Espaços e projetos** expande espaços e projetos para abrir listas já vinculadas. Listas sem projeto visível continuam acessíveis, sem inferir vínculo. A árvore só aparece para quem tem leitura de Espaços; falha de leitura mostra nova tentativa e não altera dados.

## Erros comuns

- Registro indisponível ou sem permissão: confira o workspace, o escopo e a capacidade específica; não tente contornar por URL.
- Resultado diferente do esperado: confira filtros, período e confirmação da operação; uma consulta não confirma uma gravação.
- Falha ao salvar: leia a mensagem retornada, corrija os campos ou bloqueios indicados e confirme o estado antes de repetir.

## Relacionados

- [Campos e status](/ajuda/projects/campos-e-status)
- [Permissões](/ajuda/projects/permissoes)
- [Erros comuns](/ajuda/projects/erros-comuns)

![Tela: Consultar e criar projetos](/help-media/projects/consultar-projetos.webp)

## Atualização de navegação e consistência

A coluna **Progresso informado** mostra o percentual cadastrado no projeto, não a proporção de tarefas concluídas do Dashboard.

## Consulta e exportação

As datas de prazo exibem dia, mês e ano, preservando o dia cadastrado. Exportar exige a permissão específica de exportação de projetos e reconfirma o acesso aos registros.

## Filtrar por empresa

O filtro **Empresa** usa a empresa canônica do projeto, mesmo sem contrato. Somente quando esse vínculo não existe, usa a empresa do contrato visível. Um vínculo indisponível não revela o nome da empresa. A seleção de todos os filtrados usa o mesmo conjunto da grade. A listagem lê as páginas autorizadas completas; se ultrapassar 50.000 projetos, refine a busca em vez de usar resultados truncados.
