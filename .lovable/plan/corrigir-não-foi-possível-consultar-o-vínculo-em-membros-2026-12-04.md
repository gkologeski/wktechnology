# Corrigir "Não foi possível consultar o vínculo" em Membros

Porte P · estimativa 30–45 min (migração + testes + validação).

## Diagnóstico (confirmado)
- A tela Membros chama a consulta de vínculos pessoa↔usuário (`member_person_context`) e mostra o erro quando ela falha.
- Os registros do banco mostram "statement timeout" exatamente no horário do erro (12:13–12:14 UTC).
- A consulta percorre os 250 membros um a um e, para cada membro vinculado, repete a checagem completa de visibilidade da pessoa (inclui recalcular a regra de mascaramento de campos e a lista de workspaces com acesso total).
- Com os 124 vínculos feitos hoje (34 → 158), essa repetição passou a estourar o limite de 8 s. Dados e vínculos estão íntegros; só a leitura ficou lenta.

## O que será feito
1. Nova migração (0530) reescrevendo `member_person_context` de forma agregada:
   - calcular uma única vez por consulta a visibilidade do nome (mascaramento) e os workspaces com acesso total;
   - montar a lista de membros com uma consulta só (membros + cabeçalhos + pessoas vinculadas), usando a checagem individual `hr_record_access` apenas quando não houver acesso total;
   - manter exatamente o mesmo formato de resposta, as mesmas permissões, mensagens de negação, regra de "ambíguo"/"indisponível" e o histórico.
2. Fazer o mesmo cálculo único em `visible_people` (lista do seletor) se ela tiver o mesmo padrão.
3. Nada muda em permissões, RLS, grants, vínculos ou membros.

## Validação
- Medir o tempo da consulta antes/depois com a sessão real do Guilherme (meta < 1 s).
- Comparar a resposta antiga × nova (mesmos membros, status e pessoas).
- Testes de permissão: permitido, sem chave, negado, outro workspace e inativo.
- `permissions:check`, testes afetados, build; conferir a tela Membros.

## Detalhes técnicos
- Causa: `member_person_private.visible_person` é SQL SECURITY DEFINER com CTE MATERIALIZED que faz `sha256(pg_get_functiondef(...))` + `shared_field_mask_row` + `hr_people_full_workspaces('view')` por chamada; chamada dentro do LOOP por membro.
- Correção: CTE única `field_access`/`full_ws` + LEFT JOIN em `people` agrupado por `profile_id`; preserva `visible_person` para chamadas pontuais.
