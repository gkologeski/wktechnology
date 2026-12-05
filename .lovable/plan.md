# TechProjects mais próximo do ClickUp — análise e plano de UX/UI

## O que já existe (conferido no código)
- Estrutura Espaços → Projetos → Listas → Tarefas, com telas próprias para cada nível.
- Tarefas em tabela e quadro (kanban); listas com abas Quadro e Calendário.
- Detalhe da tarefa em painel lateral com checklist, dependências e etiquetas.
- Criação rápida de projeto, lançamento rápido de horas, Minhas Horas (dia, semana, calendário), copiar semana, Timesheet, Revisão de Horas e fechamento de período.
- Meu trabalho, Dashboard, campos personalizados, modelos de lista, vínculos com TechSales/TechContracts e importadores ClickUp/Clockify/Jibble.

Tudo isso é preservado; o plano muda a forma de usar, não as regras.

## O que deixa a experiência confusa hoje
- Muitos pontos de entrada separados (Espaços, Projetos, Tarefas, Meu trabalho, Minhas Horas, Timesheet, Revisão) sem uma árvore única de navegação.
- Criar tarefa ou lançar horas exige abrir telas/diálogos diferentes conforme o lugar.
- A tela do projeto concentra muito conteúdo numa página longa; horas, entrega e financeiro ficam em páginas à parte.
- Visualizações diferentes por tela (Tarefas tem tabela/kanban; Listas tem quadro/calendário) e sem lista agrupada por status como no ClickUp.

## Lacunas em relação ao ClickUp (a confirmar item a item na fase 0)
- Árvore lateral Espaço › Projeto › Lista expansível, com favoritos.
- Botão global "+ Novo" (tarefa, projeto, lista, horas) e atalho de teclado.
- Criação inline de tarefa direto na lista/quadro ("+ Adicionar tarefa" em cada grupo).
- Visualização Lista agrupada por status, com edição inline de responsável, prazo, prioridade e estimativa.
- Cronômetro global fixo no topo (iniciar/pausar a partir de qualquer tarefa), gerando apontamento em rascunho.
- Tarefa com subtarefas, comentários e histórico visíveis no mesmo painel; abrir em tela cheia.
- Assistente de novo projeto: modelo, espaço, cliente/contrato, equipe e listas iniciais em um só fluxo.
- Seletor de visualização único (Lista, Quadro, Calendário, Tabela) com visualização salva por usuário.

## Entregas propostas (em ordem)

### Fase 0 — Mockup e confirmação (P, ~1h)
Conferir as lacunas acima no código real (subtarefas, comentários, cronômetro, múltiplos responsáveis) e produzir mockup visual de: navegação em árvore, tela de lista unificada, painel da tarefa e cronômetro. Nada é construído antes da aprovação do mockup.

### Fase 1 — Navegação e criação (M, 3–4h)
- Árvore lateral expansível dentro do menu do TechProjects, respeitando permissões atuais.
- Botão "+ Novo" e atalho, reutilizando os diálogos já existentes de projeto e horas.
- Assistente de novo projeto sobre o fluxo atual de criação rápida.

### Fase 2 — Trabalho com tarefas (M/G, 4–6h)
- Tela de lista com seletor único Lista / Quadro / Calendário / Tabela, preferência salva.
- Visualização Lista agrupada por status, criação e edição inline.
- Painel da tarefa reorganizado: cabeçalho com status/responsável/prazo, abas Detalhes, Subtarefas, Checklist, Horas e Atividade; opção tela cheia.

### Fase 3 — Horas sem atrito (M, 3–4h)
- Cronômetro global no topo, iniciado a partir da tarefa, gerando rascunho em Minhas Horas.
- "Lançar horas" dentro do painel da tarefa já com projeto/tarefa preenchidos.
- Menu de Horas simplificado em uma área com abas (Minhas horas, Timesheet, Revisão), mantendo as rotas atuais.

### Fase 4 — Tela do projeto (M, 2–3h)
Cabeçalho fixo com abas Visão geral, Listas, Horas, Entrega, Financeiro e Vínculos (TechSales/TechContracts), reaproveitando as páginas existentes.

Total estimado: porte G, 13–18h, entregue em pacotes por fase, cada um testado e com Ajuda atualizada antes do próximo.

## Regras preservadas
- Nenhuma alteração de permissões, RLS, aprovação de horas, fechamento de período, faturamento ou importadores.
- Negócio ganho continua sem criar projeto; vínculo segue manual.
- Rotas atuais continuam funcionando (links antigos não quebram).

## Detalhes técnicos
- Seletor de visualização via search param (`use-view-mode.ts`), `KanbanBoard` e `ViewModeToggle` existentes.
- Cronômetro: estado em contexto do layout autenticado, persistido como apontamento rascunho no servidor (não em localStorage) usando as server functions atuais de horas; sem nova tabela se o rascunho atual suportar início sem fim — confirmar na fase 0.
- Novas ações herdam chaves `techprojects.*` existentes; chave nova só se surgir ação não equivalente, com contrato em `permission-contracts.json`.
- Cada fase: testes da lógica nova, `verify`, `build`, `permissions:check`, `help:coverage` e artigos em `docs/help/projects/`.
- Componentes de `@/components/techhire/ui` e tokens de `src/styles.css`; loading/vazio/erro, dark mode e responsivo.

## Ideias opcionais
- Gráfico de Gantt/linha do tempo por projeto.
- Múltiplos responsáveis por tarefa (exige mudança de dados).
- Automações estilo ClickUp via Workflows existentes.
