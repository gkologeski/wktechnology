# Projetos x Espaços — diagnóstico e proposta

## Por que existem as duas opções hoje
Duas estruturas nasceram em momentos diferentes e nunca foram unificadas:

- **Projetos** (`projects`): o modelo original de entrega. Carrega o que é de negócio — cliente/empresa, contrato, orçamento, horas, marcos, financeiro, equipe, vínculos comerciais e permissões por projeto.
- **Espaços** (`project_spaces` → pastas → listas): adicionado depois ("Sprint C – Fase 4.2", hierarquia estilo ClickUp) e alimentado pela importação do ClickUp. Serve só para organizar listas e tarefas; não tem cliente, contrato nem horas.

A ligação entre eles é indireta: uma **lista** aponta para um espaço e, opcionalmente, para um projeto. Não existe "projeto pertence a espaço".

```text
Hoje:
 Espaço ─ Pasta ─ Lista ─ Tarefa          Projeto ─ Tarefa (sem lista)
                     └── project_id ─────────┘ (opcional)
```

## O que os dados mostram (consulta de hoje)
- 5 espaços, 2 pastas, 44 listas; 182 projetos; 32.338 tarefas.
- Só **22 dos 182 projetos** têm alguma lista; 160 projetos vivem fora da árvore de Espaços.
- **15.864 tarefas (49%) não estão em lista nenhuma** — só aparecem pelo projeto.
- 1 lista sem projeto; nenhum projeto espalhado em mais de um espaço (a regra "projeto em um único espaço" já vale na prática).

Consequências para quem usa: dois menus que parecem a mesma coisa; criar uma lista em Espaços sem projeto deixa as tarefas sem horas/financeiro; metade das tarefas some da visão por Espaços; permissões diferentes (`techprojects.spaces` x projetos) para o mesmo trabalho.

## Proposta: Espaço como "pasta de projetos", Projeto como unidade de trabalho
```text
Proposto:
 Espaço ─ (Pasta opcional) ─ Projeto ─ Lista(s) ─ Tarefa ─ Subtarefa
```
- **Espaço** = agrupador (cliente, área, carteira). Só organiza e define padrões (cor, status padrão, membros sugeridos).
- **Projeto** = onde ficam cliente, contrato, horas, financeiro e permissões. Todo projeto pertence a um espaço.
- **Lista** = sempre dentro de um projeto. Toda tarefa sempre em uma lista (lista padrão "Geral" do projeto).

### Fases
1. **Estrutura e regularização (M, 3–4 h)**
   - Adicionar `space_id` (e `folder_id` opcional) em `projects`; preencher a partir das listas existentes; projetos sem lista vão para um espaço "Sem espaço" por workspace (nada é apagado).
   - Criar lista "Geral" para cada projeto que tem tarefas soltas e mover as 15.864 tarefas para ela, com backup reversível e sem mudar status, horas ou responsáveis.
   - Tratar a 1 lista sem projeto: listar para decisão manual (não criar projeto automaticamente).
2. **Navegação única (M, 3–4 h)**
   - A árvore lateral e `/projects/spaces` passam a mostrar Espaço → Projeto → Listas; `/projects` vira a visão em tabela da mesma árvore (filtro por espaço). Um só item de menu "Projetos", com Espaços como agrupamento.
   - Wizard "Novo projeto" exige o espaço; "Nova lista" exige o projeto.
   - Ficha do projeto mostra o espaço e permite movê-lo.
3. **Permissões e importações (P, 1–2 h)**
   - Ver um espaço = ver os projetos que a pessoa já pode ver dentro dele (espaço não concede acesso extra); `deny` continua prevalecendo; testes com permitido, sem chave, deny, outro workspace e inativo.
   - Importação ClickUp grava espaço no projeto e lista sempre ligada a projeto.
4. **Ajuda, testes e commit (P, 1 h)** — artigos atualizados, Playwright da árvore e do wizard, commit local sem publicar.

**Total: Porte G, 8–11 h.**

## Detalhes técnicos
- Migration nova (não editar antigas): `projects.space_id uuid null references project_spaces`, índice `(workspace_id, space_id)`; backfill via lista mais usada do projeto; depois tornar obrigatório só para novos projetos (check em gatilho), mantendo leitura de legados.
- Backup das tarefas movidas em tabela de lote com `run_id` para desfazer.
- RLS de `projects` inalterada; política de `project_spaces` continua por workspace; leitura da árvore passa por `workCanRead`.
- Respeitar a regra: negócio ganho nunca cria projeto; nenhum projeto criado automaticamente na regularização.

## Decisões para você
- Nome do espaço padrão para projetos sem espaço ("Sem espaço" ou "Geral").
- Se Pastas continuam existindo (hoje só 2) ou são removidas da interface.
