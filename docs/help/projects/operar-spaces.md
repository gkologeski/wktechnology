---
module_key: projects
slug: operar-spaces
title: Organizar espaços, pastas e listas
summary: Organizar espaços, pastas e listas no TechProjects: operação, acesso e limites comprovados no código.
article_type: howto
route_pattern: /projects/spaces
min_permission: techprojects.spaces.view.team
audience: internal
sort_order: 170
version: 4
is_published: true
---

# Organizar espaços, pastas e listas

**Para que serve:** A organização criada aparece na árvore e a lista abre seu ambiente de tarefas.

**Quem pode fazer:** Membro ativo, no workspace ativo, com o módulo liberado e as capacidades de consulta e ação indicadas na tela. A chave de referência do menu é `techprojects.spaces.view.team`; alternativas e escopos constam em [Permissões](/ajuda/projects/permissoes).

**Onde fica:** TechProjects > Espaços (`/projects/spaces`).

**Antes de começar:** Confirme o workspace e o período, confira o registro de destino e disponha da permissão para a ação. Para importações, revise a prévia antes da gravação.

## Passo a passo

1. Abra Projetos > Espaços e consulte a árvore de organização. No menu lateral do módulo, expanda **Espaços e projetos** para navegar diretamente por espaço, projeto e lista.
2. Com capacidade de criação, crie um espaço e informe seu nome. Adicione pasta quando precisar agrupar listas.
3. Crie a lista no espaço ou pasta desejado, informe o nome e abra a lista. Também é possível usar **+ Novo > Lista** no cabeçalho ou iniciar por template quando disponível.
4. Antes de excluir espaço, pasta ou lista, revise o item selecionado e a confirmação exibida.

## Resultado esperado

A organização criada aparece na árvore e a lista abre seu ambiente de tarefas.

## Regras e limites

Espaço, pasta e lista são recursos distintos com permissões próprias. A posição da lista não equivale a permissão de editar todas as tarefas.

## Erros comuns

- Registro indisponível ou sem permissão: confira o workspace, o escopo e a capacidade específica; não tente contornar por URL.
- Resultado diferente do esperado: confira filtros, período e confirmação da operação; uma consulta não confirma uma gravação.
- Falha ao salvar: leia a mensagem retornada, corrija os campos ou bloqueios indicados e confirme o estado antes de repetir.

## Relacionados

- [Campos e status](/ajuda/projects/campos-e-status)
- [Permissões](/ajuda/projects/permissoes)
- [Erros comuns](/ajuda/projects/erros-comuns)

![Tela: Organizar espaços, pastas e listas](/help-media/projects/operar-spaces.webp)

## Completar o projeto de uma lista

Ao criar uma lista, o projeto é opcional. Depois de salvar, a lista sem projeto mostra **Vincular projeto** em Espaços e na própria ficha. Busque um projeto autorizado ou conclua o formulário oficial **Criar projeto**, confira e confirme o vínculo. Cancelar mantém os registros originais.

A ação exige leitura e atualização da lista no seu escopo e leitura do projeto no mesmo workspace. Só uma lista sem projeto e sem tarefas pode receber esse vínculo; tarefas existentes não são movidas. Um projeto já vinculado, mas indisponível ao seu perfil, é identificado como indisponível e não pode ser trocado por esta ação. Novas tarefas usam o projeto da lista.
