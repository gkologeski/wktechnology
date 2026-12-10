# Cargo Vendedor — acesso apenas ao TechSales

Porte P, estimativa 30–40 min. Somente no WK Technology, sem publicar, mesmo método aplicado a Gerente Comercial/Técnico.

## Situação atual (confirmada no banco)
- Cargo "Vendedor" (global, 1 pessoa) e "Vendedor Interno" (WK, 0 pessoas) recebem hoje TechSales e também TechHire, TechContracts, TechProjects e atendimento (via "Visibilidade total (padrão)").

## Passos
1. Listar quem tem o cargo no WK e o que cada um perde.
2. Nos dois cargos, manter TechSales e as permissões de sistema; retirar TechHire, TechContracts, TechProjects, TechPeople, TechFinance e atendimento.
3. Ajuste local do WK (substituição da visibilidade por pacote local + bloqueios locais), com cópia do estado anterior na auditoria; outros workspaces e cargos intactos.
4. Conjuntos dados direto às pessoas e acesso de administrador são preservados.
5. Validar permissões efetivas por módulo de cada pessoa afetada.

## Detalhes técnicos
- Alteração de dados em `job_role_set_replacements` / `__vis_local:<role>` / `job_role_permission_overrides` (deny), sem migration nem código.
- Menus podem levar até 5 min (cache) e exigem recarregar.
