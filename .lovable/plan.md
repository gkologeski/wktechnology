# Filtros em Configurações › Times (Membros)

Porte P/M · estimativa 1h–1h30 (inclui testes e artigo da Ajuda).

## O que muda para o usuário
Na barra acima da lista de membros, ao lado da busca e do filtro de papel, entram quatro filtros combináveis:
- **Status de acesso**: Todos, Ativo, Inativo, Convite pendente.
- **Vínculo com pessoa**: Todos, Com pessoa, Sem pessoa (pendente), Requer conferência.
- **Tipo de identidade**: Todos, Colaborador, Conta funcional/técnica, Externo (rótulos já usados na tela).
- **Perfil de permissões**: Todos, Sem perfil, e cada perfil existente.

Também: contador "X de Y membros", botão "Limpar filtros" e estado vazio "Nenhum membro corresponde aos filtros". Filtros ficam no endereço da página (link compartilhável, volta mantém a seleção).

Regras:
- Filtros só reduzem o que a pessoa já pode ver; nada novo é exibido.
- Se o vínculo não puder ser consultado (sem acesso ou erro), os filtros de vínculo/tipo ficam desabilitados com aviso, sem esconder membros.

## Detalhes técnicos
- `src/routes/_authenticated/settings.teams.tsx`: `validateSearch` passa a aceitar `q`, `role`, `status`, `link`, `kind`, `set` (mantendo `memberLinkUserId`); substituir `useState` de busca/papel pela URL; estender o `useMemo filtered`. Usa `FilterBar` do design system.
- Dados: `status`/`pending` já vêm nas linhas; vínculo e tipo de `memberLinks.current.links` (`linkStatus`, `person`, `identityKind`). Perfil de permissões: primeiro passo é confirmar a leitura existente da atribuição por membro; se não existir leitura autorizada em lote, o filtro usa a server function já protegida que lista atribuições (sem nova permissão, sem mudança de banco/RLS).
- Lógica de filtragem extraída para função pura em `src/lib/teams/member-filters.ts` com teste (`member-filters.test.ts`): um caso por filtro + combinação.
- Permissionamento: mudança só de apresentação sobre dados já autorizados; registrar classificação no contrato (`permission-contracts.json`) e rodar `permissions:check`.
- Ajuda: atualizar artigo de Times (`docs/help/...` + `help_articles`, bump de `version`), gate `help:coverage`.
- Validação: testes, lint, build, Playwright (se o erro preexistente `oj:start-import-protection` permitir).
