---
module_key: projects
slug: acesso-por-projeto
title: Dar acesso a pessoas e grupos em um projeto
summary: Convide pessoas ou grupos de usuários para um projeto como Gestor, Colaborador ou Observador.
article_type: howto
route_pattern: /projects/$id
min_permission: techprojects.members.view.workspace
audience: internal
sort_order: 20
version: 1
is_published: true
---

# Dar acesso a pessoas e grupos em um projeto

**Para que serve:** definir quem trabalha em cada projeto, individualmente ou por grupo de usuários, como no ClickUp.

**Quem pode fazer:** admins ativos do workspace e Gestores do projeto que tenham a permissão `techprojects.members.manage.workspace`. O cargo sempre é o limite: o convite nunca dá mais do que o cargo permite, e um bloqueio (deny) sempre prevalece.

**Onde fica:** TechProjects > ficha do projeto > aba **Equipe**.

**Antes de começar:** confirme o workspace ativo e, para grupos, cadastre-os antes em Configurações > Grupos de usuários.

## Níveis

- **Observador:** vê o projeto, as listas, as tarefas, os comentários e as horas.
- **Colaborador:** faz o mesmo que o Observador e também cria e edita listas e tarefas, comenta e aponta horas.
- **Gestor:** faz o mesmo que o Colaborador e também gerencia o acesso e as configurações do projeto.

Quando a pessoa recebe acesso individual e também por um grupo, vale o nível mais alto. Quem cria o projeto entra automaticamente como Gestor.

## Passo a passo

1. Abra o projeto e vá até a aba **Equipe**.
2. Para incluir uma pessoa, escolha o **Usuário** e o **Papel** e clique em **Adicionar**.
3. Para incluir um grupo, em **Grupos de usuários com acesso**, escolha o **Grupo** e o **Papel** e clique em **Adicionar grupo**. Quem entra ou sai do grupo (em Configurações > Grupos de usuários) ganha ou perde o acesso na hora.
4. Para trocar o nível, altere o papel na linha. Para retirar o acesso, use a lixeira e confirme.

## Projetos privados

Com o modo de projetos privados ligado no workspace, só os admins ativos e os convidados (pessoalmente ou por grupo) veem cada projeto. Com o modo desligado, valem apenas as permissões do cargo.

## Resultado esperado

A pessoa ou o grupo aparece na aba Equipe com o papel escolhido, e os membros passam a ver o projeto de acordo com o nível.

## Regras e limites

- Grupos e projeto precisam ser do mesmo workspace.
- O mesmo grupo não pode ser incluído duas vezes no mesmo projeto.
- Membros inativos do workspace não têm acesso, mesmo que estejam convidados.

## Erros comuns

- **"Este grupo já tem acesso ao projeto."**: altere o papel na linha existente.
- **"Sem permissão…"**: peça a um admin ou a um Gestor do projeto.

## Relacionados

- [Operar a ficha do projeto](/ajuda/projects/operar-ficha-projeto)
- [Permissões](/ajuda/projects/permissoes)
