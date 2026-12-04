# Corrigir erro ao remover usuário em Configurações › Membros

Porte P · estimativa 20–30 min.

## Causa confirmada
- A remoção apaga o membro pedindo de volta a coluna `id` da tabela de membros do workspace, mas essa tabela não tem `id` (a chave é workspace + usuário). O banco recusa a exclusão.
- O erro do banco chega à tela como objeto sem mensagem, por isso aparece só "Erro".
- Efeito colateral: a reatribuição de contatos, empresas, leads e negócios roda antes da exclusão falhar, então registros podem ter sido reatribuídos mesmo sem o usuário ter sido removido.

## O que muda
1. A exclusão do membro passa a confirmar as linhas afetadas pela chave real (usuário), sem pedir `id`.
2. Erros do banco viram mensagens legíveis em português na tela, em vez de "Erro".
3. Ordem segura: validar e excluir o membro antes de reatribuir registros, para não reatribuir quando a remoção falha. Permissões e regras atuais (só admin, não remover a si mesmo, destino no mesmo workspace) permanecem iguais.
4. Teste de regressão para a exclusão por chave composta e para a mensagem de erro.

## Detalhes técnicos
- `src/lib/db/delete-guarded.ts`: `deleteWhereGuarded` aceita a coluna de retorno (padrão `id`) e embrulha `PostgrestError` em `Error(message)`.
- `src/lib/teams.functions.ts` (`removeTeamMember`): usar retorno `user_id`; mover a exclusão para antes do laço `ASSIGNED_TABLES` (assigned_user_id não depende do vínculo de membership).
- Atualizar hash em `docs/security/permission-contracts.json`; rodar `permissions:check`, testes afetados, lint e build.
- Sem migration, sem alteração de RLS. Não publicado automaticamente.
