# Espaços privados no TechProjects (igual aos projetos)

Porte M/G · estimativa 4–6 h · sem publicar.

## Situação atual (conferida no banco)
- 6 espaços no WK; a leitura de espaços depende só da permissão do cargo (`work_structure_select`), sem convite por espaço.
- Só existe convite por grupo para projetos (`project_group_access`); não há convite para espaços.

## O que muda
1. Cada Espaço passa a ter convites por pessoa e por Grupo de usuários, com os mesmos 3 níveis: Leitor, Colaborador e Gerente.
2. Quem é convidado no Espaço herda o acesso a todos os projetos dele (nível mais alto entre espaço e projeto vence).
3. Quem só tem convite em um projeto vê o Espaço dele apenas como caminho (nome), sem ver os outros projetos.
4. Admins ativos do workspace continuam vendo tudo; o cargo segue como teto e "negar" prevalece.
5. Criador do Espaço vira Gerente automaticamente.
6. Nova área "Acesso" na tela do Espaço (pessoas + grupos), como a aba Equipe do projeto.
7. Liga junto com o modo de projetos privados já ativo no WK; ninguém perde acesso que já tem por projeto.

## Detalhes técnicos
- Migration aditiva: `project_space_members(space_id, user_id, role_in_project)` e `project_space_group_access(space_id, group_id, role_in_project)`, com GRANT → RLS → políticas, trigger de mesmo workspace e trigger do criador.
- `project_access_role` / `project_visible_ids` passam a considerar convites do espaço; nova `project_space_visible_ids`; política RESTRITIVA `priv_spaces_select` em `project_spaces`.
- Server functions em `src/lib/projects/space-access.functions.ts` com checagem de Gerente/admin; painel reutilizando o de grupos.
- Testes (permitido, sem chave, deny, outro workspace, inativo), contrato de permissões, artigo de Ajuda, `permissions:check`, validação Playwright com conta isolada, commit local.

## Fora do escopo
- Publicação (só com sua autorização).
