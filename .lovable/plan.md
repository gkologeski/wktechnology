# Cargo Head de RH — acesso apenas a TechPeople, TechHire e TechSales

Porte P, estimativa 30–40 min. Somente no WK Technology, sem publicar, mesmo método já aplicado a Gerente Comercial, Gerente Técnico e Vendedor.

## Situação atual (consultada no banco)
O cargo Head de RH dá hoje: TechPeople Admin, TechHire Manager, TechSales Viewer, TechContracts Viewer, TechFinance Viewer, TechProjects Viewer, além do pacote próprio do cargo e da visibilidade padrão.
Pessoas com o cargo no WK: Andressa Wolf Kologeski e Priscila Alves do Nascimento (ambas ativas).

## O que muda
1. Retirar do cargo, só no WK, TechContracts Viewer, TechFinance Viewer e TechProjects Viewer.
2. Manter TechPeople Admin, TechHire Manager e TechSales Viewer exatamente como estão (TechSales continua só leitura).
3. Bloquear com "negar" chaves de outros módulos que venham do pacote próprio do cargo ou de acessos extras.
4. Guardar o estado anterior no histórico de auditoria; outros cargos e workspaces não mudam; conjuntos atribuídos direto à pessoa não são tocados.
5. Validar as permissões efetivas das duas pessoas: só techpeople, techhire, techsales e as funções básicas do sistema.

## Detalhes técnicos
- Alteração de dados em `job_role_set_replacements` (troca local pelo conjunto "Sem acesso") e `job_role_permission_overrides` (deny), sem migration nem código.
- Menus podem levar até 5 min (cache) e exigem recarregar.
- Registrar a regra na memória de acessos dos cargos.
