# Jibble retido → TechProjects como "Devolvido" para correção

Porte M · estimativa 1h30–2h (migration + função + teste com ROLLBACK + aplicação em lotes + verificação).

## O que existe hoje (conferido no banco)
- Nenhum apontamento foi aprovado hoje em `project_time_entries` (zero `approved_at` nas últimas 36 h).
- As "aprovações" de hoje são 500 marcações "Procedente" na Conciliação (07:13 UTC), todas de itens Jibble que ainda estão só no staging, sem apontamento:
  - 457 ajustes manuais (`hour_entry_unmatched`)
  - 28 eventos desconhecidos, 11 sem projeto, 4 intervalos longos
- Intervalos retidos no staging: 27 longos, 6 sem projeto, 2 abertos, 68 com origem alterada (já ligados a apontamento existente); time_entry em revisão: 37 longos, 10 sem projeto, 2 abertos, 111 origem alterada, 197 evento desconhecido.

## O que será feito
1. Cópia de segurança privada (padrão já usado no Clockify) de tudo que for tocado.
2. Criar apontamento com situação **Devolvido** (motivo: "Importado do Jibble para correção — <motivo original>") para cada item retido sem apontamento: data, pessoa, projeto/tarefa quando houver, início/fim e duração da origem.
   - Sem projeto: fica sem projeto/atividade quando a tela permitir; se o apontamento exigir projeto, o item fica listado no relatório para lançamento manual, nunca com projeto inventado.
   - Intervalo aberto: sem saída inventada — duração zero e motivo explícito para o responsável preencher.
   - Os 457 ajustes manuais (hour_entry) confirmados hoje entram todos (decisão do usuário): data + duração, sem horário inventado.
3. Itens "origem alterada" já ligados a apontamento: não duplicar; o apontamento existente volta para **Devolvido** com o motivo.
4. Os 500 itens marcados "Procedente" hoje entram pelo passo 2/3 (viram Devolvido/Rascunho editável) e o alerta fica resolvido com nota apontando o apontamento criado.
5. Desfazer por lote: apaga só os criados que não foram editados e restaura a situação anterior dos existentes.

## Detalhes técnicos
- Migration nova: tabela privada de backup + RPC `jibble_force_return_apply/undo` (service_role, flag `app.project_time_workflow`, sem workflow_events), gravando `project_link_changes`/eventos de conciliação; vínculo em `time_import_links`.
- Competência fechada é respeitada (`closed_insert_guard`); itens em período fechado ficam listados, não forçados.
- Teste transacional com ROLLBACK antes de aplicar; depois lotes e contagens.
- Ajuda: nota no artigo da Conciliação sobre o lote; AGENTS.md do Jibble ganha a regra.
