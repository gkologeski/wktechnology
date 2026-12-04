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
version: 5
is_published: true
---
# Administrar membros do workspace

**Para que serve:** Administrar membros do workspace, no contexto da tela `/settings/teams`.

**Quem pode fazer:** Membro ativo do workspace, com as permissões efetivas da tela e da ação. O gate de rota referencia `system.members`.

**Onde fica:** Configurações ou navegação do workspace > `/settings/teams`.

**Antes de começar:** Confirme o workspace e o contexto corretos. Tenha autorização para a operação, e não apenas para consultar a tela.

## Passo a passo
1. Abra Configurações > Pessoas & Acesso > Membros.
2. Use a barra de filtros acima da lista para localizar membros por nome ou e-mail, **papel**, **status de acesso** (Ativo, Inativo ou Convite pendente), **vínculo com pessoa**, **tipo de identidade** e **perfil de permissões**. Os filtros combinados ficam salvos no endereço da página e podem ser limpos em **Limpar filtros**.
3. Consulte os membros e a coluna **Pessoa no TechPeople**. Com a permissão específica, use **Configurar vínculo** para conferir o cadastro; "indisponível" não significa ausência de vínculo. Se seu acesso não permitir consultar vínculos (ou houver falha na consulta), os filtros de vínculo e tipo de identidade permanecem desabilitados sem ocultar membros.
4. Revise o usuário antes de convidar, editar ou desativar pelo controle disponível.
5. Confira os efeitos da confirmação no diálogo de desativação.

## Pessoa vinculada e regra do workspace

Administradores autorizados podem abrir **Configurar vínculo**, selecionar uma Pessoa existente e justificar a alteração. Para criar o cadastro, use o formulário oficial de Pessoas e retorne para conferir o vínculo; o cadastro não vincula nem ativa a conta automaticamente.

Em **Vínculo obrigatório para colaboradores**, ative a regra deste workspace somente após revisar o motivo. A regra vale para novos colaboradores e reativações. Contas já ativas continuam funcionando e aparecem para regularização; não há associação automática por nome ou e-mail. Usuários externos e contas técnicas exigem classificação explícita e justificativa. Nenhuma permissão de cargo é concedida por essa escolha.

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
