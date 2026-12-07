# Acesso completo ao TechProjects para Anderson Caldas

Porte P · estimativa ~15–20 min.

## Situação atual (consultada)
- Anderson Caldas (anderson.caldas@wktechnology.com.br) é membro ativo do workspace WK, com cargos "Gerente Técnico" (principal) e "Gerente Comercial".
- Já tem o pacote de permissões "TechProjects Manager".

## O que será feito
1. Atribuir a ele o pacote "TechProjects Admin" (acesso completo ao módulo: projetos, espaços, listas, tarefas, horas, custos e configurações do TechProjects), somente no workspace WK.
2. Remover o pacote "TechProjects Manager", que fica redundante.
3. Não alterar os cargos dele, os pacotes de outros usuários nem as regras de permissão — os "bloqueios" (deny) que existirem continuam valendo.
4. Registrar a mudança no histórico de auditoria de acesso.

## Validação
- Conferir as permissões efetivas dele no TechProjects após a troca (todas as ações do módulo liberadas).
- Conferir que nada mudou nos outros módulos.

## Detalhes técnicos
- `user_permission_sets`: inserir set `77777777-0000-4000-8000-000000000003` para user `d5d8dbd0-…` / workspace `184b9435-…`; excluir a linha `bbc35ab2-…` (Manager).
- Antes, revisar as permissões do set Admin para confirmar que cobre todos os recursos `techprojects.*`.
- Mudança de dados apenas; sem migration de schema, sem publicar.
