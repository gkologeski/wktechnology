# TechProjects — validação de gravações isoladas

## Resultado e escopo

Solicitação de 05/12/2026: concluir gravações no navegador com conta de teste isolada, limpar os dados temporários e fazer commit local, sem publicar. Porte M; previsão inicial 30–60 minutos.

Código funcional já estava salvo no commit `133504728`. Esta entrega registra validação e limpeza; não modifica regras de negócio, páginas, autenticação, schema, políticas ou permissões reais.

## Gravações comprovadas

Playwright/Chromium com sessão real de conta temporária, usando exclusivamente o workspace `[QA] TechProjects UX final`:

1. Projeto `QA UX final` e lista inicial `Tarefas` criados pelo assistente. A listagem permanece na mesma página após criar por usar `onCreated`; o teste original que esperava navegação estava incorreto. Projeto e lista foram lidos depois por nova navegação no navegador.
2. Tarefa criada inline e estimativa `1,5`/prioridade Alta gravadas. Após recarregar, valores lidos `1.5` e Alta.
3. Título alterado para `QA atividade validada` e status para Em execução, com leitura após recarregar.
4. Visualização Tabela escolhida e mantida após recarregar.
5. Cronômetro iniciado na tarefa, recuperado após recarregar, pausado sem pagamento, retomado e finalizado. Confirmação visível: “Cronômetro finalizado e horas salvas”.
6. Timesheet mostrou dois apontamentos Rascunho, 24 e 21 segundos, total exato 45 segundos, ligados à mesma tarefa. Nova recarga manteve as linhas.
7. Sete abas da ficha abertas: Visão geral, Listas e tarefas, Horas, Entrega e marcos, Financeiro, Vínculos comerciais e Equipe. Isso comprova abertura, não certifica todas as ações dessas abas.
8. Lista e Horas conferidas em 390×844; largura de documento 390, sem extravasamento horizontal da página. O grid mantém sua própria rolagem horizontal.

O fluxo final terminou com `PAGE_ERRORS []`. Não equivale a ausência de todo aviso de console ou erro funcional legado.

## Evidências de execução

Scripts e capturas locais, sem credenciais: `/tmp/browser/projects-validation/` (temporários, não são artefatos permanentes).

- `complete_flow.py`: retorno 0, verificação de valores persistidos, cronômetro, leitura de horas e abas.
- `inline-persisted.png`: tarefa/status editados.
- `timer-saved.png`: confirmação de finalização.
- `hours-persisted.png`: duas linhas, 45 segundos, Rascunho.
- `mobile-list.png` e `mobile-hours.png`: conferência móvel.

## Limpeza aplicada e auditada

Foi removido o workspace QA de slug `qa-techprojects-ux-final-20261205` por cascata. Antes da limpeza, havia exclusivamente registros sintéticos: 2 projetos, 2 listas, 1 espaço, 8 status, 1 tarefa, 2 membros de projeto, 2 sessões de cronômetro, 6 segmentos, 2 apontamentos, 1 evento de horas, 7 eventos de workflow, 1 empresa jurídica e seu grupo/vínculo, 3 modelos de cotação criados pelo sistema, 2 memberships e 1 módulo habilitado.

Papéis temporários removidos; perfil QA restante removido. A conta temporária anterior já não possuía perfil. Nenhuma conta real foi alterada. A ferramenta de sessão administra o encerramento da conta de autenticação temporária ao terminar o turno; não houve manipulação direta de tabelas gerenciadas de autenticação.

Consulta posterior percorreu todas as tabelas públicas que possuem `workspace_id`: nenhuma linha com o workspace QA permaneceu. Contagens finais: workspace 0, perfis QA 0, papéis QA 0, memberships QA 0. Os testes não carregaram arquivos, portanto não criaram objetos de armazenamento.

## Validações automáticas

- `bun run permissions:check`: aprovado, `complete: true`, findings vazio.
- `bun run help:coverage`: aprovado, 259/259 telas.
- `bunx vitest run src/lib/projects/list-experience.test.ts src/lib/projects/project-lists.test.ts src/lib/projects/time-tracking-gate.test.ts src/lib/projects/time-entry.shared.test.ts --maxWorkers=2`: 4 arquivos, 23 testes aprovados (a execução incluiu também um padrão sem arquivo correspondente; nenhum teste foi atribuído a esse padrão).
- ESLint dirigido aos controles de lista, cronômetro, área de horas e leitura de listas: zero erros; 2 avisos de tamanho em `inline-task-list.tsx` e `timer-widget.tsx`.
- `git diff --check`: sem problemas antes da documentação; repetir na revisão final.
- Compilação automática observada em `/tmp/observability/build-errors.log`: `build OK` em 22:22:08Z e 22:31:10Z.
- `bun run perf:check`: falhou por ausência de `.verification/build.json`; não certifica desempenho. Build/typecheck integrais manuais não executados: ambiente os executa automaticamente; não foi apresentado resultado de typecheck integral separado.
- Suíte E2E completa e todas as ações de cada aba: não executadas; a validação desta entrega é o fluxo específico acima.

## Problemas encontrados e tratamento conservador

- O script anterior buscava “Próximo”; o botão real é “Continuar”. Ajustado somente o script de teste.
- O workspace QA não tinha empresa jurídica padrão, requisito obrigatório de cadastro. Criada empresa sintética exclusivamente nele; removida depois. A regra real permaneceu intacta.
- Tentativas iniciais esperavam navegação automática ao criar projeto; a tela usa callback para atualizar a listagem. O teste passou a ler os registros persistidos pela navegação real, sem modificar a tela.
- Trechos produtivos muito curtos podem falhar na finalização: o validador legado arredonda `hours` a duas casas e o limite exige valor positivo; segundos pequenos podem virar zero. A primeira sessão, com trecho curto, foi descartada pela UI com confirmação. A sessão final usou trechos reais de pelo menos 21 segundos e gravou normalmente. Não houve edição de timestamps, fabricação de duração nem alteração da regra. **Limitação remanescente**, não declarar o caso curto corrigido.
- A ficha retorna erro legado de relacionamento `project_members` → perfil (`PGRST200`) em consulta de membros. A abertura das abas foi verificada, mas leitura completa da equipe não foi certificada. Fora do pedido de validar gravações, nenhuma migração foi aplicada para isso.
- Avisos legados do chat sobre `queryFn` e avisos de tamanho continuam fora deste escopo.

## Arquivos e revisão

- Criado: este relatório.
- Alterado: `roadmap.md`, apenas evidências desta solicitação.
- Removidos do repositório: nenhum arquivo.
- Testes de produto criados/alterados: nenhum; regressões existentes executadas e scripts temporários usados no navegador.
- Banco: limpeza de dados QA aplicada; nenhuma migration ou mudança de permissões reais.
- Segurança/privacidade: conta isolada, workspace exclusivo, sem segredos no relatório, sem leitura/gravação de registros reais no fluxo.
- UX/acessibilidade: seletores por nomes acessíveis, controles reais usados; capturas desktop/mobile inspecionadas. Dark mode e auditoria ampla de acessibilidade não executados nesta validação.

## Pendências e próximo passo

Esta solicitação não autoriza publicação, redesign ou correção de regras. Não houve publicação. Os itens gerais anteriores do roadmap não são marcados integralmente concluídos somente por este teste.

Próximo passo recomendado, sem implementar automaticamente: correção dedicada da duração curta e da leitura de equipe, seguida dos gates integrais de release e decisão explícita de publicação.

Validação manual reproduzível: em novo workspace QA com empresa jurídica padrão e conta autorizada, criar projeto/lista, criar e editar tarefa, recarregar, iniciar cronômetro, trabalhar mais de 20 segundos antes e depois da pausa, finalizar e conferir os apontamentos em Horas → Timesheet; remover o workspace QA ao finalizar.