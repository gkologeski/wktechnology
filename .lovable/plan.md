# Cargo Desenvolvedor — TechProjects: suas tarefas, suas horas e seus projetos

Porte P, estimativa 30–45 min. Somente no WK Technology, sem publicar, mesmo método dos ajustes de cargos anteriores (backup + auditoria).

## Situação atual (conferida no banco)
- Cargo Desenvolvedor (1 pessoa: Thiago Mandrik) já tem TechProjects: tarefas próprias (ver/criar/alterar), horas e timesheet próprios, Meu trabalho, comentários próprios.
- Projetos e Espaços estão em "Todos", mas com projetos privados ligados ele só enxerga projetos/espaços para os quais foi convidado.
- Excessos para o pedido: `projects.assign` e `statuses.manage` em "Todos", `projects.update` próprio, e permissões de TechSales.
- Lacuna: tarefas só "próprias" (criadas/atribuídas a ele) — tarefas de colegas nos seus projetos ficam ocultas.

## Passos
1. Manter: tarefas, horas, timesheet, Meu trabalho e comentários no escopo próprio; Projetos/Espaços visíveis só onde for membro (via convite).
2. Retirar: atribuir projetos, gerenciar status, alterar projeto e TechSales (Desenvolvedor fica só com TechProjects + funções básicas).
3. Validar permissões efetivas do Thiago e, no navegador com a conta dele: lança tarefa, aponta horas, vê só os 3 projetos dele; outro módulo por URL é negado.

## Pergunta em aberto
- Retirar o TechSales do Desenvolvedor? (padrão do plano: retirar, seguindo "acesso ao TechProjects").

## Detalhes técnicos
- Alteração de dados em `__role_bundle` / `job_role_permission_overrides` (deny) do WK; sem migration nem código. Deny prevalece; sets diretos não tocados. Menus: recarregar, cache até 5 min.
