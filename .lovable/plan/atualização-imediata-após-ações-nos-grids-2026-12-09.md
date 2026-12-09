# Atualização imediata após ações nos grids

## Objetivo
Ao arquivar, restaurar, excluir, atribuir ou editar em massa, a tela muda na hora, sem recarregar a página. Vale para a tela de Espaços (prioridade) e para os grids de todas as telas.

## Causa confirmada na tela de Espaços
- Depois de arquivar, a tela já pede para recarregar a árvore, mas espera a resposta do servidor para mudar.
- Essa recarga é lenta: a leitura das listas traz junto os projetos de cada lista e o banco confere permissão linha a linha (cerca de 8 s, às vezes estoura o tempo). Enquanto isso a tela mostra o estado antigo, e só um recarregamento manual mostra o resultado.

## Etapa 1 — Espaços (P, 40–60 min)
1. Atualização otimista: ao arquivar/restaurar/excluir (individual e em massa), o item some ou ganha o selo "Arquivado" na hora; se o servidor recusar, volta ao estado anterior e mostra o erro real.
2. Leitura da árvore mais rápida: remover o vínculo aninhado de projetos na consulta de listas (o nome do projeto já vem da lista de projetos), sem mudar permissões.
3. Botões ficam desabilitados só no item em gravação, não na tela inteira.
4. Teste no navegador: arquivar, conferir sumiço imediato; "Mostrar arquivados" com selo; restaurar sem recarregar.

## Etapa 2 — Auditoria dos grids das demais telas (M, 2–3 h)
1. Levantar todas as ações de grid (barra em massa, atribuir responsável, excluir, mudar status, kanban) nos seis módulos e no Core.
2. Corrigir as que não atualizam a tela: atualizar a lista afetada logo após a ação (e de forma otimista onde a ação é simples), usando o mesmo padrão em todas.
3. Entregar uma tabela "tela × ação × situação" com o que foi corrigido e o que já funcionava.

## Fora do escopo
Sem mudança de regras, permissões ou dados. Nada é publicado sem sua autorização.

## Detalhes técnicos
- `projects.spaces.tsx` e `space-tree-bulk-bar.tsx`: `onMutate` com `qc.setQueriesData({queryKey:["project-space-tree"]})` + snapshot/rollback em `onError`, `invalidateQueries` em `onSettled`.
- `src/lib/projects.functions.ts` (`listSpaceTree`, linhas ~439/472): `select("*")` em `project_lists`, nome do projeto resolvido pelo mapa já carregado.
- Etapa 2: buscar `useMutation` sem `invalidateQueries`/`setQueryData` e `GridBulkBar` sem `onDone` de atualização; padronizar um helper `invalidateGrid(qc, keys)`.
- Validação: `verify:changed`, depois `verify` + `build`; Playwright nas telas corrigidas.

## Estimativa total
Porte M, 3–4 h (Etapa 1 entregue primeiro).
