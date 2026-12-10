# CONTA-PROPRIA — Conexões de e-mail visíveis só para o dono (admin vê todas)

Porte: P/M · Estimativa: 1,5–2 h (banco 30 min, telas 30 min, testes 45 min)

## O que foi confirmado
- A tela Configurações › Minha conta › Conexão de e-mail lista todas as contas que o banco libera, sem filtrar pela pessoa.
- O banco libera as contas pelo escopo comercial (`techsales.email_accounts.view.own/team/workspace`): quem tem escopo de time ou workspace enxerga as contas dos colegas (como a da Eduarda no print), e também pode editar a assinatura ou desconectar, conforme o escopo de alterar/excluir.
- Os tokens de acesso já não podem ser lidos pelos usuários; o vazamento é de e-mail, status, erros e assinatura, mais as ações.

## Regra nova
- Cada pessoa vê, sincroniza, edita a assinatura e desconecta apenas as próprias contas de e-mail.
- O administrador ativo do workspace pode ver e gerenciar todas as contas do workspace.
- Nenhum cargo, escopo ou permissão concedida é alterado; a regra vale por cima deles e um "negar" continua valendo.

## Mudanças
1. Banco: novas políticas RESTRITIVAS em `email_accounts` para leitura, alteração e exclusão: `owner_id = auth.uid()` OU `is_workspace_admin(workspace_id, auth.uid())`, com o contexto calculado uma vez por consulta. As políticas comerciais atuais continuam como estão.
2. Minha conta › Conexão de e-mail: mostrar só as contas da pessoa; o administrador ganha o filtro "Minhas contas / Todas do workspace", com o nome do dono em cada conta.
3. Servidor: listar, salvar a assinatura, sincronizar e desconectar conferem dono ou admin antes de agir, com mensagem em português quando negado.
4. Outros pontos que leem as contas com a sessão do usuário (escolha da conta de envio em Workflows e na configuração de canais da prospecção) passam a mostrar só as contas que a pessoa pode ver. Os envios automáticos já usam o dono da conta e não mudam.
5. Artigo da Ajuda atualizado e contrato de permissões registrado.

## Validação
- Testes no banco: dono vê a própria conta; colega com escopo de workspace não vê nem altera; admin ativo vê todas; admin inativo e outro workspace são negados.
- Playwright: em "Ver como" um usuário comum vê só a própria conta; o administrador vê todas pelo filtro.
- `permissions:check`, testes e build.

## Detalhes técnicos
- Arquivos: nova migração (políticas restritivas `email_owner_or_admin_*`), `src/lib/email-accounts.functions.ts`, `src/lib/gmail-sync.functions.ts`, `src/components/service-channels/email-configuration.tsx`, `src/lib/workflow-send-policy.functions.ts`, `src/lib/prospecting/sdr/channel-accounts.functions.ts`, `docs/security/permission-contracts.json`, `docs/help/...`.
