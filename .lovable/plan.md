# Corrigir erro ao criar fila de prospecção

Porte **P** — estimativa **30 a 45 min**. Sem publicar.

## Causa confirmada
- Ao criar a fila, o servidor grava a fila sem informar a qual workspace ela pertence.
- A proteção do banco precisa do workspace para conferir o responsável. Sem ele, conclui que você "não é membro ativo do workspace" e recusa a criação.
- No banco, as 4 filas existentes também estão sem workspace (todas criadas até 22/09/2026, antes dessa proteção). Por isso elas podem não aparecer para ninguém.

## O que será feito
1. Na criação da fila, gravar o workspace ativo de quem cria (o mesmo que a tela já usa para checar permissão). A edição continua sem trocar o dono.
2. Corrigir as 4 filas antigas, atribuindo a cada uma o workspace do seu dono, somente quando o dono for membro de um único workspace; se houver mais de um, deixo a fila de fora e listo para você decidir.
3. Conferir o outro caminho de criação ("Criar fila de prospecção" a partir da Base) e aplicar a mesma correção, se ele também gravar sem workspace.
4. Teste automático: criar fila grava o workspace ativo; sem workspace ativo a criação é recusada.
5. Validar no navegador: criar uma fila em Prospecção > Filas, ver "Fila criada." e a fila na lista após recarregar; apagar a fila de teste em seguida.

## Detalhes técnicos
- `src/lib/prospecting/queues.functions.ts` › `upsertQueue`: insert passa a incluir `workspace_id: ws` (de `getActiveWorkspaceId`).
- `sales_row_guard` resolve `w` a partir de `n.workspace_id`; com `NULL`, o check de `workspace_members` do responsável (`owner_id`/`assigned_to`) falha (42501).
- Ajuste dos 4 registros legados como alteração de dados (UPDATE) fora de migration, restrito a donos com membership ativa única.
- Atualizar hash do contrato de permissão do arquivo tocado (`permissions:check`).
