# Salvamento lento na matriz de permissões

Porte M · estimativa 2–3 h · sem publicar

## Causa confirmada
Cada troca de escopo (Meu/Minha, Da minha equipe, Todos) faz, em sequência:
1. Até 2 gravações (revogar e depois conceder), cada uma relendo todas as permissões efetivas do cargo para checar dependências.
2. Ao terminar, recarrega a página inteira de permissões (`["access"]`): a matriz relê **todas as 13.533 linhas** de itens de pacote de todos os workspaces em lotes de 1.000 (≈14 consultas, ~186 ms cada, 336 chamadas registradas), mais 1.513 exceções e o catálogo completo.
3. Enquanto isso, **todos os seletores da matriz ficam desabilitados** (`scopeMut.isPending`), o que dá a sensação de tela congelada.

## O que muda
1. **Uma única gravação por troca**: nova função de servidor que revoga e concede no mesmo pedido, com uma só checagem de dependências e as mesmas validações (admin ativo do workspace, workspace ativo, deny, auditoria atual).
2. **Leitura da matriz restrita ao workspace**: buscar só os itens dos pacotes ligados aos cargos do workspace ativo (filtrar por `set_id` em vez de ler a tabela inteira).
3. **Sem recarga total após salvar**: manter a atualização otimista já existente e, no sucesso, revalidar apenas a matriz em segundo plano (não o catálogo/pacotes).
4. **Não travar a tela**: desabilitar só a célula que está salvando (com indicador), deixando as demais editáveis; trocas na mesma célula ficam em fila.
5. Testes: unidade para a gravação combinada (revoga+concede, dependência negada, outro workspace, inativo, sem permissão) e validação no navegador medindo o tempo antes/depois.
6. Atualizar hash dos contratos de permissão, `permissions:check`, commit local.

## Fora do escopo
Lentidão da árvore de projetos no menu lateral (listas ~5,8 s por consulta) também apareceu nas consultas lentas; fica como item separado para depois.

## Detalhes técnicos
- `src/lib/access-control/role-bundle.functions.ts`: novo `setRoleScopeSelection({role_id, grant[], revoke[]})`; `getMatrixState` com `.in("set_id", setIds)` em lotes.
- `src/components/access-control/permissions-matrix.tsx`: `scopeMut` usa a nova função; `invalidateQueries({queryKey:["access","matrix"]})`; `disabled` por célula via chave pendente.
- Regras de RLS/permissão não mudam.
