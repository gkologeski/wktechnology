# RESUMO-UNICO — Um resumo IA por usuário em cada registro

Porte P/M · estimativa 1,5–2 h.

## O que muda para o usuário
- Cada pessoa vê apenas o próprio resumo do registro (contato, lead, empresa, negócio).
- Clicar em "Gerar" (qualquer tipo e período) substitui o resumo anterior da pessoa; nunca acumula.
- O resumo atual fica guardado até a pessoa gerar outro ou excluí-lo.
- Se a geração falhar, o resumo anterior continua intacto.
- A tela deixa de mostrar lista; mostra um único cartão (ou o estado vazio).

## Limpeza dos acumulados
- Hoje há 2.273 resumos. Fica só o mais recente de cada pessoa em cada registro; os demais são apagados (sem desfazer).

## Detalhes técnicos
1. Migração: remover duplicatas mantendo o `created_at` mais recente por `(workspace_id, owner_id, entity, entity_id)`, depois criar índice único nessas colunas. Políticas, grants e permissões inalterados.
2. `generateAiSummary` (`src/lib/ai-summaries.functions.ts`): após a IA responder, gravar com upsert `onConflict` nesse índice, atualizando kind, texto, pontos, sentimento, janela, fontes e `updated_at`. Se o upsert esbarrar na RLS de UPDATE, criar política de UPDATE equivalente à de criação, restrita a `owner_id = auth.uid()`.
3. `listAiSummaries`: filtrar `owner_id` = usuário atual e limite 1.
4. `ai-summary-panel.tsx`: um cartão único, com loading/vazio/erro preservados e excluir com confirmação.
5. Teste unitário da regra (gerar duas vezes resulta em 1 resumo; lista só do usuário); contrato de permissões atualizado; artigo da Ajuda com bump de versão; `permissions:check`, `help:coverage`, build.
6. Conferência no navegador: gerar dois resumos seguidos num contato e ver um único cartão.
