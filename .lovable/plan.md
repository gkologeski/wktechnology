# Importação forçada de todo o staging do Clockify

Porte: M · Estimativa: 1h30–2h (preparar, testar e aplicar). Publicação não é necessária: roda direto no banco.

## Objetivo
Gravar no TechProjects os 7.592 registros retidos no staging, ignorando as regras de sobreposição, duração zero/curta e conflito de edição manual, de forma rastreável e reversível.

## O que acontece com cada grupo
- 3.406 sobrepostos na origem: inseridos mesmo sobrepondo outros apontamentos.
- 301 de duração zero ou muito curta: inseridos com a duração original.
- 3.885 editados no ERP: sobrescritos com os valores do Clockify, depois de copiar a versão editada para uma tabela de backup.
- Cada registro forçado fica marcado com o motivo e a data (pedido do usuário em 03/12/2026).

## Passos
1. Conferir no banco a contagem atual por motivo e confirmar que não há importação em andamento.
2. Criar tabela privada de backup das versões editadas no ERP (sem acesso pela interface).
3. Criar rotina única, executável só pelo serviço, que libera as travas apenas durante sua execução, grava/atualiza os apontamentos, vínculos e situação do staging, e suprime automações e notificações.
4. Criar rotina de desfazer: apaga os inseridos forçados e restaura as versões editadas a partir do backup.
5. Testar em transação com ROLLBACK numa amostra; depois executar de verdade em lotes.
6. Validar: staging sem pendências, totais de horas antes/depois, backup com 3.885 linhas, nenhuma automação disparada.

## Detalhes técnicos
- Reaproveita o padrão de `clockify_import_force_pending` (exceção de 20/10/2026): flag `app.clockify_force_import` só vale dentro da função; gatilhos continuam recusando fora dela.
- Nova função `clockify_import_force_all_pending(run_id)` SECURITY DEFINER, GRANT só para `service_role`; `meta.forced_reason` e `meta.forced_at` em `clockify_import_links`.
- Backup `clockify_force_overwrite_backup` (RLS ligado, sem políticas para usuários).
- Rollback: `clockify_import_force_undo(batch_id)`.
- Atualizar AGENTS.md do Clockify registrando a nova exceção autorizada.

## Riscos
- Horas sobrepostas e duplicadas inflam totais de timesheet, relatórios e possíveis faturamentos por hora.
- Correções da equipe deixam de aparecer (recuperáveis pelo backup/desfazer).
