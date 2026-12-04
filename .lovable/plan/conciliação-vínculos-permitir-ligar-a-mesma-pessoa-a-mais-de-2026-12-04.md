# Conciliação › Vínculos: permitir ligar a mesma pessoa a mais de uma conta (contas duplicadas)

## Diagnóstico (confirmado no banco)
- A mensagem vem da regra "uma pessoa ↔ um usuário" na confirmação de sugestões.
- Caso Benjamim Mendes Junior: existem **duas contas de usuário** com o mesmo nome (ambas inativas). A conta antiga já está ligada à pessoa em 1.732 apontamentos (10/2022–10/2023); a sugestão é da conta nova, com 3.868 apontamentos sem pessoa (10/2023–05/2026). Ou seja, é a mesma pessoa com duas identidades históricas (típico de importação Clockify/Jibble), e a regra bloqueia.
- Das 45 sugestões de pessoa pendentes, **9** caem nesse mesmo bloqueio.
- Se houver uma sugestão bloqueada na seleção, o lote inteiro falha.

## O que muda
1. Na tabela de sugestões, linhas bloqueadas ganham o aviso **"Pessoa já ligada a outra conta"** mostrando a outra conta e o período dos apontamentos dela.
2. Nova ação **"Confirmar como outra conta da mesma pessoa"**, só para admin, com justificativa obrigatória e confirmação. Liga somente apontamentos ainda sem pessoa da conta sugerida; nunca troca vínculos existentes.
3. "Confirmar" normal deixa de derrubar o lote: aplica as válidas e devolve a lista das bloqueadas com o motivo.
4. Continua proibido: a conta que já tem **outra** pessoa (conflito real) e escolher a mesma pessoa para duas contas no mesmo lote sem a ação explícita.
5. Tudo registrado em `project_link_changes` (reversível pelo desfazer existente) com critério `confirmed_same_person_alias`.

## Detalhes técnicos
- Migration nova: `project_link_suggestions_decide` ganha `p_allow_alias boolean default false`; com `true` pula apenas a checagem "pessoa já usada por outro user_id", exige `p_note` não vazio, mantém `project_recon_assert_admin`, trava advisory, flag `app.project_link_backfill` e bloqueio de "usuário já tem outra pessoa". Sem `p_allow_alias`, retorna `{applied, blocked:[{id, reason}]}` em vez de exceção para o caso de alias.
- Leitura de sugestões passa a trazer `alias_of_user` (conta já ligada + min/max datas) para exibir o aviso.
- Server fn/UI em `src/lib/projects/reconciliation*` e aba links; Ver Como continua bloqueando gravação.
- Testes: alias com/sem justificativa, conflito real continua bloqueado, lote misto, não-admin/outro workspace/inativo negados; contrato de permissão e artigo de Ajuda `operar-imports-reconciliation` (bump de versão).

## Porte e prazo
Porte M, 1h–1h30. Preparado/testado no fim; aplicar migration no banco faz parte; publicação fica com você.
