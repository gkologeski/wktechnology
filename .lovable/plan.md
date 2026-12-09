# Arquivar espaços e projetos

Porte M, estimativa 2–3 h. Sem publicar.

## O que muda para o usuário
- No menu "…" de cada Espaço e de cada Projeto: **Arquivar** (com confirmação) e, quando arquivado, **Restaurar**.
- Arquivados somem da árvore lateral, da lista de espaços, de "Ver em tabela", do dashboard e dos seletores (apontar horas, mover tarefa, vincular negócio).
- Novo filtro **"Mostrar arquivados"** na lista de Espaços e na tabela de Projetos, exibindo os itens com o selo "Arquivado" e a data.
- Arquivar um espaço oculta também seus projetos da visão normal, sem alterá-los; ao restaurar o espaço, eles voltam.
- Item arquivado fica somente leitura: não aceita novas tarefas nem apontamentos de horas até ser restaurado. Histórico de horas, tarefas e vínculos é preservado (nada é excluído).
- Quem pode: admin ativo do workspace ou Gestor do espaço/projeto, com permissão de alterar. Acessos privados continuam valendo.

## Detalhes técnicos
- Espaços já têm `project_spaces.archived_at`; projetos não. Migration aditiva: `projects.archived_at timestamptz`, `archived_by uuid`, `project_spaces.archived_by uuid`, índices parciais `WHERE archived_at IS NULL`.
- Guarda no banco (trigger) recusando INSERT em `project_tasks`/`project_time_entries` de projeto arquivado ou em espaço arquivado; auditoria em `access_audit_log` ao arquivar/restaurar.
- Server functions `archiveProject/restoreProject` e `archiveSpace/restoreSpace` com checagem de membership ativo, workspace e `project_manageable_ids`/`project_space_manageable_ids`; usuário/RLS.
- Leituras de listas e árvore filtram `archived_at IS NULL` por padrão, com parâmetro `includeArchived`.
- Permissões: reaproveita `techprojects.projects.update` e `techprojects.spaces.update` (mesma ação); contratos em `permission-contracts.json` com os 5 cenários.
- Testes: regra de visibilidade/arquivamento e bloqueio de gravação em arquivado; validação no navegador com Playwright.
- Ajuda: artigo de TechProjects atualizado (`help_articles` + `docs/help/projects/...`, bump de versão).
