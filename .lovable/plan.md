# Acesso por projeto no TechProjects (padrão ClickUp)

Porte G, estimativa de 6–9 h. Nada é publicado sem a sua autorização.

## Regra decidida
- Todos os projetos passam a ser privados. A pessoa só vê o projeto se foi convidada individualmente ou por meio de um grupo de usuários.
- Admins ativos do workspace veem e gerenciam todos os projetos.
- Os níveis de acesso continuam 3: Gerente, Colaborador e Leitor.
  - Leitor: vê o projeto, as listas, as tarefas, os comentários e as horas.
  - Colaborador: faz o mesmo que o Leitor e também cria e edita tarefas, comenta e aponta horas.
  - Gerente: faz o mesmo que o Colaborador e também gerencia o acesso e as configurações do projeto.
- As equipes são os Grupos de usuários que já existem nas Configurações. Quem entra ou sai do grupo ganha ou perde o acesso na hora.
- Quando a pessoa recebe acesso individual e também por um grupo, vale o nível mais alto.
- As permissões do cargo continuam sendo o teto, e um bloqueio (deny) sempre prevalece. Um convite nunca dá mais do que o cargo permite.

## Etapas
1. Transição sem perda de acesso (≈1 h): antes de ativar a regra, gerar um backup e convidar como Leitor quem já vê cada projeto hoje. A lista proposta vai para a sua aprovação.
2. Regra no banco (≈2–3 h): novo convite por grupo de usuários com o nível de acesso. A leitura e a gravação de projetos, listas, tarefas, comentários e horas passam a exigir um convite (individual ou por grupo) ou ser admin. A regra de apontamento de horas é mantida.
3. Tela "Compartilhar" no projeto (≈2 h): a aba Equipe vira "Acesso", com pessoas e grupos, a escolha do nível, a remoção com confirmação e mensagens de erro claras. A árvore e a tabela de projetos mostram só o que a pessoa pode ver.
4. Ajuda, contrato de permissões e testes (≈1–2 h): os 5 cenários (permitido, sem convite, deny, outro workspace, inativo), além de grupo e nível mais alto.
5. Validação no navegador com conta isolada e limpeza dos dados de teste (≈1 h).

## Detalhes técnicos
- Nova tabela `project_group_access(project_id, group_id → user_groups, role_in_project, workspace_id)` com GRANT/RLS. A tabela `project_members` continua para o acesso individual.
- Função `project_access_role(project_id)` SECURITY DEFINER que devolve o maior papel (individual ou grupo) ou 'admin'. Ela é usada como política RESTRITIVA adicional em `projects`, `project_lists`, `project_tasks`, comentários e `project_time_entries`, sem alterar as políticas `work_*` existentes.
- Desempenho: o conjunto de projetos acessíveis é calculado uma única vez por consulta (`IN (SELECT ...)`), para não repetir o problema das ~32 mil tarefas.
- API v1, importadores e o painel também passam a respeitar a nova regra, porque usam a mesma RLS.
