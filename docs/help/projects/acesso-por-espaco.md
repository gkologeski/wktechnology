---
module_key: projects
slug: acesso-por-espaco
title: Dar acesso a pessoas e grupos em um espaço
summary: Convide pessoas ou grupos para um espaço inteiro; o acesso vale para todos os projetos dele.
article_type: howto
route_pattern: /projects/spaces
min_permission: techprojects.members.view.workspace
audience: internal
sort_order: 21
version: 1
is_published: true
---

# Dar acesso a pessoas e grupos em um espaço

**Para que serve:** liberar de uma vez todos os projetos de um espaço para uma pessoa ou um grupo de usuários, como no ClickUp.

**Quem pode fazer:** admins ativos do workspace e Gestores do espaço com a permissão `techprojects.members.manage.workspace`. O cargo continua sendo o limite e um bloqueio (deny) sempre prevalece.

**Onde fica:** TechProjects › Espaços › menu **…** do espaço › **Acesso**.

**Antes de começar:** crie os Grupos de usuários em Configurações, se quiser convidar por grupo.

## Passo a passo
1. Abra **Espaços** no TechProjects.
2. No espaço desejado, clique em **…** e depois em **Acesso**.
3. Escolha a pessoa ou o grupo, o papel (**Gestor**, **Colaborador** ou **Observador**) e clique em **Adicionar**.

## Resultado esperado
A pessoa ou o grupo aparece na lista de acesso do espaço e passa a ver os projetos dele ao recarregar a página.

## Regras e limites
- Quem é convidado no espaço acessa todos os projetos dele, inclusive os criados depois.
- Se a pessoa também tiver convite direto em um projeto, vale o nível mais alto.
- Quem só tem convite em um projeto vê o espaço apenas como caminho, sem ver os outros projetos.
- Quem cria um espaço vira Gestor dele automaticamente.
- Admins do workspace sempre veem todos os espaços.

## Erros comuns
- **"Este acesso já existe no espaço"**: a pessoa ou o grupo já foi convidado; altere o papel na lista.
- **"Pessoa ou grupo precisa ser do mesmo workspace"**: só membros ativos e grupos do workspace atual podem ser convidados.

## Relacionados
- [Dar acesso a pessoas e grupos em um projeto](/help/projects/acesso-por-projeto)
