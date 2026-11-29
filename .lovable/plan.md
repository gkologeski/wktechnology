# Corrigir falha ao enriquecer contatos em lote

Porte P, estimativa 25–35 min. Não publico nada sem você pedir.

## Causa (confirmada no banco)
Cada contato enriquecido grava uma linha no histórico do lote ("itens do enriquecimento"). Essa tabela só tem regra de **leitura**; não tem regra de **gravação**. Por isso o banco bloqueia o registro e o lote inteiro falha. O cabeçalho do lote (`enrichment_jobs`) tem regras completas, então ele é criado normalmente.

## O que será feito
1. Adicionar regras de gravação e alteração nos itens herdadas do lote pai: só grava quem pode criar/ver aquele lote, no mesmo workspace, com membership ativo, respeitando `deny` e o modo "Ver como" somente leitura.
2. Fazer o motor de enriquecimento checar o erro de cada gravação de item, em vez de interromper o lote todo sem explicar.
3. Testes: permitido, sem permissão, deny, outro workspace e membro inativo; e um enriquecimento real de alguns contatos na prévia (Playwright).
4. Atualizar contratos de permissão e o artigo da Ajuda, se o comportamento visível mudar.

## Detalhes técnicos
- Migration aditiva em `enrichment_job_items`: políticas `sales_create` (INSERT) e `sales_update` (UPDATE) com `EXISTS (SELECT 1 FROM enrichment_jobs p WHERE p.id = job_id AND sales_context_access(..., p.workspace_id, <recurso por provider>, 'create'|'update', ARRAY[COALESCE(p.assigned_to,p.owner_id)]) AND ...'view'...)`, no mesmo formato da política `sales_view` existente; restritivas `view_as_ro_ins/upd` (`NOT is_read_only_view()`). Sem DELETE para usuário. Grants conferidos antes.
- `enrichment-engine.server.ts` (linhas 330/342) e `lusha.functions.ts` (107/117): verificar `error` do insert e contabilizar/relatar.
- Fora do escopo: regras de HubSpot e demais tabelas.
