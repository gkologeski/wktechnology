# MESCLA-LOTE-2 — Corrigir "Escolha dois registros diferentes" e o tempo esgotado da WK Technology

Porte: M · Estimativa: 2–3 h (diagnóstico 30 min, correção 1–1,5 h, testes 45 min)

## O que já foi confirmado
- Existe só uma empresa ativa "Quick Help" no workspace. A mensagem vem da validação do servidor quando os dois registros enviados são o mesmo; ela aparece crua (lista técnica) em vez de um aviso em português.
- A tela "Mesclar duplicados"/barra inferior abre a janela com os ids da seleção (`ids[0]`, `ids[1]`) sem conferir se são diferentes.
- Após a mudança anterior ainda houve `statement timeout` às 17:50 UTC: mover as 11 mil atividades em uma só instrução ainda dispara, linha a linha, os gatilhos de atividades (auditoria, eventos, permissões), e passa de 8 s.

## Correções
1. Quick Help
   - Confirmar de qual tela o pedido saiu (ficha, sugestões ou barra) reproduzindo no navegador.
   - Barra/sugestões: remover ids repetidos e exigir dois registros distintos antes de abrir; senão mostrar "Selecione duas empresas diferentes".
   - Busca da ficha: nunca listar o próprio registro como candidato.
   - Erros de validação passam a aparecer como frase em português (sem o JSON).
2. WK Technology
   - Medir no banco quais gatilhos de `activities` (e demais tabelas grandes) rodam na mudança de `company_id` e quanto custam.
   - Na mesclagem, pular os gatilhos que não se aplicam a uma troca de vínculo (auditoria/eventos por linha), registrando um único evento da mesclagem; permissões continuam checadas uma vez no início.
   - Se ainda não couber em 8 s: mover as tabelas grandes em etapas (lotes) no servidor, com progresso na janela e Desfazer cobrindo todas as etapas. Sem aumentar o tempo-limite e sem contornar permissões.
   - Janela: botão "Mesclar" mostra estado de espera e não pode ser clicado duas vezes.

## Validação
- Teste no banco: mesclagem com ~12 mil atividades abaixo de 8 s e Desfazer restaurando tudo.
- Playwright: Quick Help pela barra com seleção repetida (aviso em PT-BR) e mesclagem WK Technology em preview.
- Testes de mesclagem existentes + novo teste de ids repetidos; `permissions:check`, artigo da Ajuda atualizado.

## Detalhes técnicos
- Arquivos: `merge-suggestions-dialog.tsx`, `merge-record-dialog.tsx`, `merge.server.ts`/`merge.functions.ts`, nova migração em `merge_private.record_merge_apply` (ex.: `SET LOCAL` de flag lida pelos gatilhos de atividades), `permission-contracts.json`, `docs/help/...`.
