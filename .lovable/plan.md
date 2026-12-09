# Cargos Gerente Comercial e Gerente Técnico — acesso por módulo

Porte P/M · estimativa 40–60 min · somente workspace WK Technology · sem publicar.

## Objetivo
- **Gerente Comercial**: acesso somente ao TechSales (mais os cadastros comuns do núcleo, como Empresas e Contatos, que o TechSales usa).
- **Gerente Técnico**: acesso ao TechProjects, mais leitura e gravação no TechSales para responder ao comercial.
- Nenhum dos dois mantém TechHire, TechContracts, TechFinance, TechPeople ou atendimento.

## Passos
1. Reconfirmar no banco o que cada cargo recebe hoje (o banco estava indisponível agora). Na última leitura, o Gerente Comercial trazia os pacotes TechSales Manager, TechHire Viewer, TechContracts Manager, TechService Manager, TechFinance Viewer, TechProjects Manager e TechPeople Viewer, e o Gerente Técnico trazia permissões do TechFinance.
2. Listar quem tem cada cargo e mostrar o que cada pessoa perde. Atenção: o Anderson Caldas tem os dois cargos e vai ficar com a soma (TechSales e TechProjects), sem TechFinance.
3. Gerente Comercial: retirar do cargo os pacotes dos outros módulos e manter o TechSales Manager.
4. Gerente Técnico: manter o TechProjects e incluir no pacote do cargo as chaves de ver, criar e alterar do TechSales (leads, contatos, empresas, negócios, atividades, cotações e propostas), com escopo "Todos". Excluir, exportar e aprovar ficam de fora.
5. Ajustes só no workspace WK, com cópia de segurança das linhas alteradas e registro na auditoria de acessos, no mesmo esquema já usado no cargo Desenvolvedor.
6. Validar: conferir as permissões efetivas de uma pessoa de cada cargo e, no navegador, ver que os módulos retirados somem do seletor e que um endereço direto (por exemplo, /finance) é negado.

## Detalhes técnicos
- Alteração de dados (job_role_sets / pacote __role_bundle / overrides locais), sem migration nem mudança de código.
- deny continua prevalecendo; conjuntos de permissão atribuídos direto ao usuário não são tocados, e os que existirem serão listados.
- Cache de módulos de 5 min: as pessoas afetadas precisam recarregar a página.
