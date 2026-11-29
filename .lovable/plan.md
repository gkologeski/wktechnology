# Filtros avançados de Contatos sem limite

Porte M — estimativa 60–90 min. Sem publicação automática.

## Objetivo
Qualquer combinação de filtros avançados mostra todos os contatos encontrados no grid, paginados como a lista normal, com contagem total real. A mensagem "mais de 5.000 contatos" deixa de existir.

## O que muda para o usuário
- "WhatsApp › não está vazio" (ou qualquer filtro amplo) lista todos os resultados, página a página, com o total correto no topo.
- Ordenação, abas, busca e filtros laterais continuam funcionando junto com os avançados.
- Selecionar tudo, Exportar e Iniciar fila usam o mesmo conjunto completo (seleção global segue o limite já existente do grid, 50.000, com aviso).
- Link compartilhado com filtros volta a abrir corretamente (hoje o endereço guarda o filtro com aspas duplicadas).

## Detalhes técnicos
- Causa confirmada: `CONTACT_ADVANCED_LIMIT = 5000` em `src/lib/contact-advanced-filters.ts`; o servidor pede 5.001 IDs a `wa_campaign_audience_ids` e a tela bloqueia ao passar disso.
- Nova função SQL `contacts_advanced_search(p_workspace uuid, p_groups jsonb)` SECURITY INVOKER, `RETURNS SETOF contacts`, reaproveitando o compilador de grupos da RPC de campanhas (mesma whitelist de entidades/campos/operadores). Por ser SETOF, o grid encadeia `.select()`, filtros existentes, `.order()`, `.range()` e `count: 'exact'` sobre ela — paginação e contagem no banco, sem lista de IDs.
- RLS e mascaramento continuam valendo (invoker); GRANT EXECUTE só para `authenticated`; membership ativo, workspace e `deny` checados dentro da função (`work_access_context`) e permissão própria para filtros de Empresa/Lead/Negócio.
- Índices: conferir plano (`EXPLAIN`) para `whatsapp_e164 IS NOT NULL` e filtros relacionados em workspace grande; adicionar índice parcial se necessário (política de RLS quente já otimizada nas migrations anteriores).
- `contacts.tsx`: remover `loadMatchingIds`/lotes de 150 e o bloqueio; consulta normal passa a partir da RPC quando há filtro avançado. Export/fila/seleção global usam a mesma consulta paginada.
- URL: gravar o JSON sem dupla serialização e aceitar links antigos com aspas.
- Remover `CONTACT_ADVANCED_LIMIT`, ajustar testes (agora: amplo retorna total real, sem truncar) e mantêr testes de permitido/negado/outro workspace/inativo.
- Atualizar Ajuda `filtrar-contatos` (remover menção ao limite, bump de versão) e contrato de permissão.
- Validação: testes, `permissions:check`, build e Playwright com "WhatsApp não está vazio" mostrando total > 5.000 e navegação entre páginas.
