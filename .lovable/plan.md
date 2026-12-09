# Cargo no convite de novo usuário

## Por que "Desenvolvedor" não aparece
"Desenvolvedor" não é um Conjunto de Permissões: é um **Cargo** (como Gerente Técnico e Gerente Comercial). As permissões de cada cargo ficam num pacote interno oculto, que a lista "Conjunto de permissões" do convite filtra de propósito. Hoje o convite não tem campo de Cargo: o cargo só pode ser dado depois que a pessoa aceita, na tela de Membros.

## O que muda
1. Novo campo **Cargo** no diálogo "Convidar usuário" (Membros), listando os cargos do workspace ativo (Desenvolvedor incluído). Opcional; pode escolher mais de um.
2. Texto de ajuda abaixo de "Conjunto de permissões": "Para dar o acesso de um cargo (ex.: Desenvolvedor), use o campo Cargo."
3. Ao aceitar o convite, a pessoa recebe automaticamente os cargos escolhidos, junto com o conjunto de permissões.
4. Só owner/admin ativo do workspace pode escolher cargo no convite (mesma regra de quem já pode atribuir cargo); o servidor recusa cargo de outro workspace.
5. Projetos e Espaços privados continuam valendo: o cargo não libera projetos sem convite.

## Validação
- Testes: cargo do próprio workspace aceito; cargo de outro workspace recusado; quem não é admin recusado; membro inativo recusado; aceite grava o cargo uma única vez.
- Navegador: convidar com Desenvolvedor e conferir o cargo após o aceite (conta de teste isolada, limpa ao final).
- Contrato de permissões, `permissions:check`, Ajuda do convite atualizada, commit local, sem publicar.

## Porte e tempo
Porte M, 1,5–2,5 h.

## Detalhes técnicos
- Migration aditiva: `workspace_invites.job_role_ids uuid[]` (default `{}`), GRANT preservado.
- `createInvite` (`src/lib/workspace-invites.functions.ts`): valida cada id em `job_roles` do workspace; checagem de admin via `assertRoleEditable`/padrão existente.
- Aceite: inserir em `user_job_roles` com `on conflict do nothing`, no mesmo fluxo que aplica o `permission_set_id`.
- UI em `src/routes/_authenticated/settings.teams.tsx`, lista de cargos via leitura existente de `job_roles`.

## Atalho imediato (sem código)
Enquanto isso não existe: convide com um conjunto básico e, após o aceite, atribua o cargo Desenvolvedor em Membros.
