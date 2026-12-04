# Tela de Membros mais amigável (Configurações › Membros)

Porte M · estimativa 1h30–2h (código + testes + Ajuda). Somente apresentação e carregamento; sem mudança de banco, RLS ou permissões.

## Mockup para aprovação

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Membros                                              [+ Convidar membro] │
│ 142 membros ativos                                                       │
├──────────────────────────────────────────────────────────────────────────┤
│ [🔍 Buscar nome ou e-mail      ] [Papel ▾] [Perfil ▾]     Limpar filtros │
├──────────────────────────────────────────────────────────────────────────┤
│  (AC) Ana Carvalho                 Administrador   Comercial    04/12/2026 │
│       ana.carvalho@wktechnology…   ● Ativo                        [⋯]    │
│──────────────────────────────────────────────────────────────────────────│
│  (BM) Benjamin Mendes Junior       Membro          Projetos     12/03/2025 │
│       benjamin@wktechnology…       ● Ativo                        [⋯]    │
│──────────────────────────────────────────────────────────────────────────│
│  ...                                                                     │
├──────────────────────────────────────────────────────────────────────────┤
│ Mostrando 1–50 de 142                               [‹ Anterior][Próx ›] │
└──────────────────────────────────────────────────────────────────────────┘

Menu [⋯] de cada membro:
  • Editar papel / perfil
  • Pessoa no TechPeople…   ← abre o painel e só então consulta o vínculo
  • Desativar usuário
  • Remover do workspace

Painel lateral "Pessoa no TechPeople" (aberto sob demanda):
┌───────────────────────────────┐
│ Ana Carvalho                  │
│ Pessoa vinculada: Ana C. Lima │
│ [Trocar pessoa] [Desvincular] │
└───────────────────────────────┘
```

## O que muda
- A lista mostra apenas membros ativos; inativos deixam de aparecer (o filtro de status sai da tela). Convites pendentes continuam na aba própria.
- Linha mais limpa: avatar com iniciais, nome em destaque, e-mail abaixo, papel, perfil, status e data de entrada.
- "Membro desde" mostra só a data (dd/mm/aaaa), sem hora.
- A consulta de vínculo com pessoa deixa de rodar ao abrir a tela; acontece apenas ao abrir "Pessoa no TechPeople…" para um membro.
- Como o vínculo não é carregado na lista, os filtros "Vínculo com pessoa" e "Tipo de identidade" e a coluna Pessoa saem da listagem; o cartão de regra de vinculação passa para dentro do painel.
- Busca, filtros por papel/perfil, paginação, ações de editar, desativar e remover são preservados.

## Detalhes técnicos
- `src/routes/_authenticated/settings.teams.tsx`: remover `useMemberPersonContext({}, true, "member-list")` do carregamento da lista; habilitar a query só quando o diálogo abre (`enabled` por `user_id`).
- Query de membros filtra `status = 'active'` no servidor (leitura existente, sob RLS).
- Trocar `formatDateTime(r.created_at)` por formatador só de data na coluna de membros.
- `MemberPersonPolicyCard` movido para dentro de `MemberPersonLinkDialog`.
- Atualizar artigo da Ajuda de Membros (bump de `version`), contrato em `permission-contracts.json` (classificação apresentação) e testes de filtros.
- Validação: testes unitários, `permissions:check`, `help:coverage`, lint, build; Playwright se o preview permitir.

## Pergunta em aberto (não bloqueia o mockup)
- Inativos ficam totalmente fora da tela, ou deseja um link discreto "Ver inativos" para reativar contas?
