# Linha de permissão em massa por recurso

Porte P/M · estimativa 45–60 min (implementação, testes, Ajuda e validação no navegador).

## O que muda para o usuário
Na matriz de Configurações › Permissões, cada recurso (ex.: Cotações, Empresas) ganha uma linha de cabeçalho em destaque, acima das suas ações (Visualizar, Criar, Editar, Excluir, Exportar, Acesso total…). Nessa linha, cada coluna de cargo tem um seletor "Aplicar a todas as ações":
- **Nenhuma** — remove todas as permissões daquele recurso para o cargo.
- **Próprios / Time / Todos** — aplica esse escopo a todas as ações do recurso.
- Ações que só admitem um escopo fixo (ex.: Exportar) recebem o escopo fixo delas; ações que não oferecem o escopo escolhido recebem o maior escopo disponível abaixo dele.
- Quando as ações estão diferentes entre si, o seletor mostra **"Misto"**.
- "Acesso total" (Gerenciar) continua uma linha à parte e só é incluída se existir para o recurso — a linha do recurso passa a existir para todos os recursos, com ou sem "Acesso total".
- Antes de aplicar **Todos** ou **Nenhuma**, uma confirmação curta mostra quantas permissões serão alteradas. Cargos de sistema continuam bloqueados. A barra inferior "Aplicar em massa" por cargo permanece.

## Detalhes técnicos
- `src/lib/access-control/scope-matrix.ts`: funções puras `groupRowsByResource(rows)`, `resourceSelectValue(rows, granted)` (valor comum ou "mixed") e `keysForResourceSelection(rows, scope)` reutilizando `keysForSelection` por linha, respeitando `lockedScope` e `options`.
- `src/components/access-control/permissions-matrix.tsx`: renderizar a linha de grupo antes das linhas de cada recurso; gravação pela mesma mutação `scopeMut` (revoga → concede via `bulkSetRolePermissions`), com atualização otimista existente e `AlertDialog` de confirmação.
- Sem mudança de banco, RLS ou server function: a gravação já exige `canManage` no servidor (owner/admin); a chave de permissão da tela não muda. Classificação no `permission-contracts.json` como alteração de apresentação sobre ação já protegida (hash atualizado).
- Testes em `scope-matrix.test.ts`: Todos aplica workspace em todas as ações; escopo fixo preservado; fallback quando o escopo não existe na ação; Nenhuma revoga tudo; valor "Misto".
- Ajuda: atualizar o artigo de permissões (`help_articles` + `docs/help/...`, bump de `version`).
- Validação: `permissions:check`, testes do arquivo, build, e Playwright na prévia aplicando "Todos" em um cargo de teste e conferindo as linhas filhas.
