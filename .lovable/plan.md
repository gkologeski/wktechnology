# Mover projetos entre espaços

## Objetivo
Trocar o espaço de um projeto, ou de vários de uma vez, pela tela de Espaços. A mudança aparece na hora, sem recarregar.

## O que já existe (confirmado no código)
- A edição de projeto no servidor já aceita trocar o espaço, conferindo a permissão de editar projetos.
- Ao mudar o projeto de espaço, as listas dele acompanham automaticamente (regra da hierarquia já existente).
- Falta só o caminho na tela.

## Como vai funcionar
1. **Um projeto:** novo botão "Mover" em cada linha de projeto. Ele abre uma janela "Mover para espaço" que lista os espaços ativos que você pode ver. O espaço atual vem desabilitado.
2. **Em massa:** na barra inferior, o botão "Mover (N)" aparece quando há projetos marcados. Ele abre a mesma janela. Espaços e listas marcados são ignorados nessa ação.
3. **Na hora:** o projeto sai do espaço de origem e aparece no de destino imediatamente. Se o servidor recusar, ele volta e aparece o motivo. Em massa, um aviso lista os itens não movidos.
4. **Pasta:** ao mudar de espaço, o projeto sai da pasta opcional do espaço antigo e fica sem pasta.
5. **Aviso de acesso:** a janela avisa que quem tinha acesso só pelo espaço de origem pode deixar de ver o projeto, e quem tem acesso ao destino passa a ver. Convites diretos no projeto continuam valendo.
6. **Ajuda:** atualizo o artigo "Organizar espaços, projetos e listas".

## Regras de permissão
- Mover exige permitir editar o projeto (mesma permissão de hoje) e ver o espaço de destino. O servidor confere item a item. Quem não tem a permissão não vê o botão.
- Projeto arquivado não pode ser movido, e o destino não pode ser um espaço arquivado.
- Nenhuma permissão nova e nenhuma mudança de cargo.

## Detalhes técnicos
- Nova server function fina `moveProjectToSpace({ id, spaceId })` em `src/lib/projects/move.functions.ts`, com `requireWorkPermission("techprojects.projects","update")`, `assertWorkRecord`, a checagem de que o espaço de destino está visível e no mesmo workspace e não arquivado (leitura com o cliente do usuário/RLS), e a gravação de `space_id` + `folder_id = null`. Recusa projeto arquivado.
- `SpaceTreeChange` ganha `{ kind: "project"; id; moveTo: spaceId }` em `space-tree-cache.ts` (atualiza `projects[].space_id`, `folder_id` e `lists[].space_id`), com teste.
- `MoveToSpaceDialog` (componente presentacional, recebe os espaços por prop), usado em `ProjectRow` e em `SpaceTreeBulkBar`, dentro de `WorkAction resource="techprojects.projects" action="update"`.
- Contrato de permissões novo com 5 cenários (permitido, sem chave, deny, outro workspace, inativo), `permissions:check`, `help:coverage` e testes de `src/lib/projects`.
- Validação no Playwright: mover um projeto e devolvê-lo ao espaço original; mover 2 em massa e devolver.

## Estimativa
Porte P/M, 1,5–2 h. Fica só na prévia, sem publicar.
