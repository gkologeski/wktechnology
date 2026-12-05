# Membros: ver inativos sob demanda

Porte P · estimativa 30–45 min (implementação, testes, Ajuda e gates). Sem alteração de banco.

## O que muda para o usuário
- A tela continua abrindo só com os **membros ativos** (sem carregar inativos).
- Nova opção **"Mostrar inativos"** (seletor Ativos / Inativos / Todos) na barra de filtros da aba Membros.
- Ao escolher Inativos ou Todos, a lista é buscada nesse momento; inativos aparecem com selo "Inativo" e a ação **Reativar** no menu ⋯ (já existente, mantendo as permissões atuais).
- A escolha fica na URL (`?status=inactive`), podendo ser compartilhada; voltar a Ativos restaura o padrão.
- Contadores e estado vazio específico ("Nenhum membro inativo").

## Detalhes técnicos
- `src/lib/teams.functions.ts`: ampliar `status` para `"active" | "inactive" | "all"`, filtrando no servidor (`.eq("status","inactive")`); autorização inalterada.
- `src/routes/_authenticated/settings.teams.tsx`: search param `status` validado (padrão `active`), `queryKey` inclui o status, consulta só dispara para o valor escolhido; remover o reforço que descartava inativos no cliente quando o filtro pede inativos.
- Testes: abertura chama `{status:"active"}`; selecionar Inativos chama `{status:"inactive"}` e exibe o selo; vínculos continuam sem consulta automática.
- Atualizar contrato de permissões (hash), artigo de Ajuda (bump de versão) e catálogo oficial.
- Gates: vitest dos módulos de teams, eslint, `permissions:check`, `help:coverage`, build.
