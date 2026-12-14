# SALVA-PERMISSOES — Editar qualquer cargo e salvar só no botão

Porte M, estimativa 2–3 h (tela, gravação em lote, testes e verificação no navegador). Sem publicação até sua autorização.

## O que muda para você

1. **Todos os cargos editáveis**, inclusive os modelos (Gerente Comercial, Vendedor, Diretor…). Hoje os combos dos modelos ficam travados na tela.
2. **Nada é gravado ao mexer nos combos.** Cada alteração fica como rascunho, marcada visualmente na célula, com um contador "N alterações não salvas".
3. **Botão "Salvar alterações"** (e "Descartar") fixo no topo da matriz. Ao salvar, tudo é processado de uma vez, com uma confirmação resumindo cargos e permissões que serão concedidas/retiradas.
4. Aviso ao sair da página ou trocar de módulo com alterações pendentes (o rascunho vale para todos os módulos até salvar).
5. Ações de "conceder/retirar tudo" da coluna e "aplicar a todo o recurso" também viram rascunho.

## O que continua igual

- Somente dono/administrador ativo pode salvar (checado no servidor e no banco).
- Alterar um cargo modelo vale **só para este workspace**: o modelo global e os outros workspaces não mudam. "Restaurar padrão" continua disponível para voltar ao modelo original.
- Renomear e excluir cargos modelo continuam bloqueados (só as permissões ficam livres).
- Regra de "negar" prevalece.

## Detalhes técnicos

- `src/components/access-control/permissions-matrix.tsx`: remover `r.is_system` dos `disabled` de célula/recurso/coluna; trocar `scopeMut`/`bulkMut` imediatos por um estado local `draft: Map<roleId, {grant:Set, revoke:Set}>` aplicado sobre a matriz carregada (célula mostra valor do rascunho + marcador); barra com contador, Salvar, Descartar; `useBlocker` do TanStack Router + `beforeunload`.
- Nova server function `saveRolePermissionDraft` em `role-bundle.functions.ts`: recebe lista `{role_id, grant[], revoke[]}`, valida admin/membership ativo/workspace, valida com `planScopeSelection` por cargo e aplica via `applyRoleKeys` (já grava em pacote local do workspace, inclusive para cargos de sistema); retorna resumo; erro parcial informa qual cargo falhou. As server fns atuais ficam (outros pontos podem usá-las).
- Permissão: reutiliza `system.roles.manage.workspace` (mesma ação); contrato em `permission-contracts.json` atualizado; testes: admin salva, sem chave negado, deny, outro workspace, inativo, e cargo de sistema altera só o workspace ativo.
- Ajuda: atualizar artigo de Permissões (salvar explícito, modelos editáveis), bump de `version`.
