# Avaliação e melhorias — Projetos (TechProjects)

## Diagnóstico (dados reais do workspace WK e código atual)

Dados: 182 projetos; 152 com empresa, **0 com contrato**, **0 com serviço**, só 2 com prazo, 21 ativos.

Funcionalidades e integração
- Lista tem filtro "Empresa", mas ele lê a empresa do contrato. Como nenhum projeto tem contrato, o filtro e a coluna ficam vazios, embora 152 projetos tenham empresa própria. É um defeito real.
- Integração com o TechContracts existe (link para o contrato, card de projetos na ficha do contrato), mas na prática não é usada: nenhum projeto está ligado a um contrato.
- Integração com o TechSales: ficha mostra a origem (negócio/empresa); a criação automática por negócio ganho foi desativada (regra atual), só fica o vínculo manual. Não há atalho na ficha do projeto para "Vincular negócio/contrato".
- O texto da tela vazia ainda diz "Crie a partir de um contrato/serviço", sem caminho correspondente na criação.

UX/UI
- Lista mostra "Carregando…" em texto, em vez do esqueleto padrão; sem estado de erro (falha aparece como "nenhum projeto").
- Cores de status fixas (verde/âmbar/azul/rosa) fora dos tokens do design system; badge não usa o StatusBadge oficial.
- Card do quadro mostra prazo como data e hora; quase nenhum projeto tem prazo, então "sem prazo" domina.
- Ficha tem 4 abas (Tarefas, Marcos, Timesheet, Membros) mais páginas separadas de Horas, Entrega e Financeiro: navegação dividida.

## Proposta (porte M, estimativa 2h–2h30)

1. Empresa: coluna/filtro usam a empresa do projeto, com o contrato como alternativa.
2. Estados da lista: esqueleto de carregamento, estado de erro com "Tentar novamente", vazio coerente com a regra (sem citar criação automática).
3. Status com StatusBadge e tokens semânticos, na lista e no quadro; prazo só com data.
4. Ficha: ação "Vincular contrato" e "Vincular negócio" (manual, com permissões existentes de atualização) e barra de navegação única ligando Tarefas/Marcos/Horas/Entrega/Financeiro.
5. Indicador na lista de projetos sem contrato/sem prazo (filtro rápido) para saneamento.
6. Ajuda atualizada (versão nova), testes da regra de empresa e de permissão do vínculo.

## Detalhes técnicos
- `listProjects`: projetar `companies` via `projects.company_id`; `useGridFilters` empresa = `p.company_id ?? p.contracts?.counterparty_company_id`.
- Vínculo de contrato: `projects.contract_id` via server function existente de update com checagem `techprojects.projects.update.*` e mesmo workspace do contrato; negócio via `deal_delivery_link_core`.
- Sem mudança de schema; sem alterar RLS.

## Fora de escopo / ideias opcionais
- Vincular em lote os 182 projetos a contratos por empresa (exige revisão humana).
- Unificar ficha em abas únicas (redesign exige mockup aprovado).
