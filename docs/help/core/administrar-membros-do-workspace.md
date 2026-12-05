---
module_key: core
slug: administrar-membros-do-workspace
title: Administrar membros do workspace
summary: Administrar membros do workspace.
article_type: howto
route_pattern: /settings/teams
min_permission: system.members.view.workspace
audience: internal
sort_order: 171
version: 7
is_published: true
---
# Administrar membros do workspace

**Para que serve:** Administrar membros do workspace, no contexto da tela `/settings/teams`.

**Quem pode fazer:** Membro ativo do workspace, com as permissões efetivas da tela e da ação. O gate de rota referencia `system.members`.

**Onde fica:** Configurações ou navegação do workspace > `/settings/teams`.

**Antes de começar:** Confirme o workspace e o contexto corretos. Tenha autorização para a operação, e não apenas para consultar a tela.

## Passo a passo
1. Abra Configurações > Pessoas & Acesso > Membros.
2. A aba **Membros** abre exibindo apenas contas ativas, com **Membro desde** em formato de data e paginação de 50 membros por página.
3. Para consultar contas desativadas sob demanda, use o seletor **Mostrar inativos** (`Ativos`, `Inativos` ou `Todos`) na barra de filtros. Combine com busca por nome ou e-mail, **papel** e **perfil de permissões**. As escolhas ficam salvas no endereço da página (`?status=inactive`) e podem ser limpas em **Limpar filtros**.
4. No menu de ações (`⋯`) de cada linha, acesse **Editar dados e papel**, **Cargos e perfis**, **Pessoa no TechPeople…**, **Desativar usuário** (em contas ativas), **Reativar** (em contas inativas) ou **Remover do workspace**.
5. Consulte convites ainda não aceitos na aba **Convites pendentes** e a matriz de papéis e contas sem workspace na aba **Papéis e contas**.
6. Confira os efeitos da confirmação no diálogo de desativação ou remoção antes de concluir.

## Pessoa vinculada e regra do workspace

A consulta de vínculo com o TechPeople ocorre sob demanda, apenas ao abrir **Pessoa no TechPeople…** no menu de ações de um membro ou ao preparar um convite. Administradores autorizados podem conferir o cadastro vinculado, selecionar uma Pessoa existente e justificar a alteração. "Indisponível" não significa ausência de vínculo. Para criar o cadastro, use o formulário oficial de Pessoas e retorne para conferir o vínculo; o cadastro não vincula nem ativa a conta automaticamente.

Dentro do painel **Pessoa e acesso ao TechERP**, expanda **Regra de vinculação do workspace** para consultar ou alterar a obrigatoriedade para novos colaboradores e reativações somente após revisar o motivo. Contas já ativas continuam funcionando e aparecem para regularização; não há associação automática por nome ou e-mail. Usuários externos e contas técnicas exigem classificação explícita e justificativa. Nenhuma permissão de cargo é concedida por essa escolha.

Ao emitir convite, selecione a Pessoa do colaborador ou justifique a exceção. O vínculo é concluído no aceite pelo destinatário correto. Convites antigos sem a informação necessária devem ser revisados e reemitidos quando a regra estiver ativa. Sem as novas permissões, os convites existentes continuam sujeitos à verificação no servidor; uma exigência de vínculo pode impedir o envio.

## Resultado esperado
A tela apresenta o resultado da consulta ou da ação descrita. Confira a confirmação e o estado exibidos; uma configuração gravada não prova execução no provedor externo.

## Regras e limites
Membro inativo perde acesso mas permanece identificável como responsável. Não confunda Membros com Times nem conceda acesso só para importar um nome do HubSpot.

## Erros comuns
- Se houver acesso negado, confira membership ativo, workspace e permissões da ação; não tente contornar por URL direta.
- Se o link ou registro estiver indisponível, retorne à origem para verificar o contexto; não altere tokens para procurar outros registros.
- Em falha de gravação ou integração, verifique a mensagem antes de repetir. Não compartilhe senha, token ou dados pessoais em chamados.

## Relacionados
- [Visão geral do Core](/ajuda/core/visao-geral)
- [Vincular Pessoa e usuário do TechERP](/ajuda/people/vincular-pessoa-ao-usuario)
- [Permissões do Core](/ajuda/core/permissoes)

![Tela: capturar /settings/teams com dados fictícios, ocultando tokens, segredos e dados pessoais](/help-media/core/administrar-membros-do-workspace.webp)
