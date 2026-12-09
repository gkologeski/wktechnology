---
module_key: projects
slug: operar-spaces
title: Organizar espaços, projetos e listas
summary: Organizar espaços, projetos e listas no TechProjects: operação, acesso e limites comprovados no código.
article_type: howto
route_pattern: /projects/spaces
min_permission: techprojects.spaces.view.team
audience: internal
sort_order: 170
version: 8
is_published: true
---

# Organizar espaços, projetos e listas

**Para que serve:** Agrupar projetos por cliente, área ou carteira em espaços, mantendo cada lista vinculada ao seu projeto.

**Quem pode fazer:** Membro ativo, no workspace ativo, com o módulo liberado e as capacidades de consulta e ação indicadas na tela. A chave de referência do menu é `techprojects.spaces.view.team`; alternativas e escopos constam em [Permissões](/ajuda/projects/permissoes).

**Onde fica:** TechProjects > Projetos > **Gerenciar espaços** ou no link **Gerenciar** da árvore lateral (`/projects/spaces`).

**Antes de começar:** Confirme o workspace e o período, confira o registro de destino e disponha da permissão para a ação. Para importações, revise a prévia antes da gravação.

## Passo a passo

1. Abra **Projetos > Gerenciar espaços** (`/projects/spaces`) ou expanda **Espaços e projetos** no menu lateral para navegar diretamente por **Espaço → Projeto → Listas**.
2. Com capacidade de criação, clique em **Novo espaço**, informe o nome e a cor. Projetos antigos que ainda não tinham espaço ficam agrupados em **Sem espaço** até serem movidos.
3. Dentro de um espaço, clique em **+ Projeto** para criar um projeto já naquele espaço ou expanda um projeto para criar novas listas (**+ Lista** ou **Nova lista de template**).
4. Use **Ver projetos em tabela** ou o botão **Tabela** do espaço para abrir os mesmos projetos filtrados na grade de `/projects`.
5. Pastas continuam disponíveis apenas como opção avançada recolhida no menu do espaço, sem poluir a árvore principal.
6. Antes de excluir espaço, pasta ou lista, revise o item selecionado e a confirmação exibida.

## Resultado esperado

Cada projeto pertence a um espaço e concentra suas listas, tarefas, horas e financeiro em uma única árvore de navegação.

## Regras e limites

Espaço, projeto, pasta e lista são recursos distintos com permissões próprias. Ver um espaço mostra apenas os projetos aos quais seu perfil já tem acesso; o espaço não concede permissão extra. Novas listas sempre exigem um projeto e herdam o espaço dele. Ao mover um projeto de espaço, suas listas o acompanham automaticamente.

## Erros comuns

- Registro indisponível ou sem permissão: confira o workspace, o escopo e a capacidade específica; não tente contornar por URL.
- Resultado diferente do esperado: confira filtros, período e confirmação da operação; uma consulta não confirma uma gravação.
- Falha ao salvar: leia a mensagem retornada, corrija os campos ou bloqueios indicados e confirme o estado antes de repetir.

## Relacionados

- [Campos e status](/ajuda/projects/campos-e-status)
- [Permissões](/ajuda/projects/permissoes)
- [Erros comuns](/ajuda/projects/erros-comuns)

![Tela: Organizar espaços, pastas e listas](/help-media/projects/operar-spaces.webp)

## Arquivar e restaurar

- **Espaço:** no menu **…** do espaço, escolha **Arquivar espaço**. Ele e todos os seus projetos saem da visão normal.
- **Projeto:** no espaço, clique no ícone de arquivo ao lado do projeto e confirme.
- Para ver arquivados, use **Mostrar arquivados** em Espaços ou o filtro **Somente arquivados / Ativos e arquivados** na tabela de projetos. Itens arquivados mostram o selo **Arquivado em** com a data.
- Para voltar, use **Restaurar espaço** ou o ícone de restaurar no projeto.
- Arquivado fica somente leitura: não aceita novas tarefas nem novos apontamentos de horas. Nada é excluído; tarefas, horas e vínculos continuam preservados. Arquivar e restaurar ficam registrados na auditoria.
- Exige permissão de alterar o espaço ou o projeto no workspace ativo; os acessos privados continuam valendo.

## Listas legadas pendentes de vínculo

Novas listas exigem a escolha de um projeto na criação. Listas antigas que ficaram sem projeto aparecem destacadas em **Listas pendentes de vínculo** com o botão **Vincular projeto** para decisão manual — nenhum projeto é criado automaticamente.

A ação exige leitura e atualização da lista no seu escopo e leitura do projeto no mesmo workspace. Só uma lista sem projeto e sem tarefas pode receber esse vínculo; tarefas existentes não são movidas. Um projeto já vinculado, mas indisponível ao seu perfil, é identificado como indisponível e não pode ser trocado por esta ação. Novas tarefas usam o projeto da lista.

## Mover projetos entre espaços

- **Um projeto:** na linha do projeto, clique no ícone de seta (**Mover projeto**), escolha o espaço de destino e confirme em **Mover**.
- **Vários projetos:** marque as caixas dos projetos e use **Mover (N)** na barra inferior.
- As listas do projeto vão junto e ele sai da pasta opcional do espaço antigo.
- O acesso acompanha o espaço: quem via o projeto só pelo espaço de origem pode deixar de ver; convites diretos no projeto continuam valendo.
- Projetos arquivados precisam ser restaurados antes; espaços arquivados não aparecem como destino.
- Exige a permissão de alterar projetos e acesso ao espaço de destino.

## Seleção múltipla e ações em massa

Marque a caixa ao lado de espaços, projetos e listas (pode misturar). Uma barra aparece no rodapé com:

- **Arquivar** e **Restaurar** para espaços e projetos selecionados;
- **Excluir** para espaços e listas selecionados (projetos não são excluídos por aqui; use Arquivar);
- **Limpar** para desmarcar tudo.

Cada item é conferido com as suas permissões; os que você não pode alterar aparecem no aviso de itens não processados.
