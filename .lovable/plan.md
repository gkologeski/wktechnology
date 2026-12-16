# VALIDADE-PROPOSTA — Validade vale até o fim do dia escolhido

Porte **M**, estimativa **1h30–2h30** para correção, migration, testes, Ajuda e validação no navegador. Nenhuma publicação do app sem autorização.

## Causa confirmada

A proposta `7709bded-502d-4895-bb32-04056d5aee36` está em **Rascunho**, destravada, sem revisões internas e foi criada em **16/12/2026 às 19:02:56 UTC**. A cotação de origem tem `valid_until = 2026-12-16`, mas a proposta gravou `expires_at = 2026-12-16 00:00:00+00`.

A publicação em `proposal_publish_with_esign` compara esse timestamp diretamente com `clock_timestamp()`. Portanto, a validade escolhida para o próprio dia já estava vencida quando a proposta foi criada. A cotação já usa a regra correta: compara somente a data civil em `America/Sao_Paulo`.

A mesma comparação por timestamp existe no envio (`sales_proposal_guard`), no aceite/recusa pelo link (`sales_public_decision`) e nas telas; o PDF também pode exibir o dia anterior ao converter meia-noite UTC para São Paulo.

## Resultado esperado

- “Válida até 16/12/2026” permite publicar, abrir e responder durante **todo o dia 16/12 em São Paulo**.
- A proposta passa a estar expirada somente quando a data civil atual for **posterior** à validade.
- A proposta citada volta a poder gerar o link sem qualquer alteração manual em seus dados.
- Validades passadas continuam bloqueando envio e resposta; validade vazia continua sem expiração.
- Permissões, aprovação interna, selo, versionamento e histórico continuam iguais.

## Implementação

1. **Regra SQL de data civil**
   - Criar uma migration nova, sem editar migrations antigas, atualizando somente:
     - `proposal_publish_with_esign`;
     - `sales_proposal_guard` na transição para `sent`;
     - o ramo `proposals` de `sales_public_decision`.
   - Comparar a **data UTC gravada** (o seletor grava `YYYY-MM-DD` como meia-noite UTC) com a **data civil atual em `America/Sao_Paulo`**. Expirada somente quando `data_da_validade < data_atual`.
   - Não alterar o ramo de cotações, que já tem a comparação correta.
   - Para uma proposta realmente vencida, devolver orientação explícita para editar a validade, em vez do erro genérico.

2. **Mesma regra na interface e no PDF**
   - Criar um helper puro e client-safe em `src/lib/proposals/proposal-expiry.ts` para obter o dia UTC gravado, verificar expiração pela data de São Paulo e formatar somente o dia escolhido.
   - Usar o helper em:
     - `src/components/proposals/proposal-document.tsx`;
     - `src/routes/proposal.$token.tsx`;
     - `src/lib/proposals/proposal-assets.server.ts`.
   - Exibir “Válida até 16/12/2026”, sem horário e sem mudar para 15/12 por fuso.
   - Não desabilitar controles apenas na UI: a autorização e a validade continuam verificadas no servidor.

3. **Dados e permissões**
   - Nenhum `UPDATE` em propostas existentes e nenhuma conversão de coluna; a regra nova interpreta corretamente os valores já gravados.
   - Nenhuma mudança em propostas enviadas, aceitas, recusadas ou canceladas.
   - Reutilizar `techsales.proposal_send` e as verificações atuais de token, workspace, membership e RLS. Nenhuma permissão nova.

## Testes e validação

- Teste unitário do helper com valores fixos:
  - validade hoje às 19:02 UTC: **não expirada**;
  - 16/12 às 23:59 em São Paulo: **não expirada**;
  - 17/12 às 00:00 em São Paulo: **expirada**;
  - ontem, amanhã, validade nula e data inválida.
- Teste Postgres com as funções reais:
  - rascunho com validade no próprio dia publica e sela;
  - validade anterior continua rejeitada;
  - proposta enviada com validade no próprio dia aceita/recusa pelo token;
  - token inválido, proposta não enviada e proposta já respondida continuam bloqueados;
  - os cenários de autorização já existentes continuam válidos (permitido, sem permissão, outro workspace e inativo).
- Regressões direcionadas de propostas e escopo técnico; `permissions:check`, `help:coverage`, lint/format dos arquivos tocados e o typecheck/build automático da plataforma. Sem `verify` integral manual nem workflows manuais.
- Playwright em proposta descartável: copiar link no próprio dia da validade, abrir o link e conferir data e botões de resposta. Não selar nem enviar a proposta real `7709bded…` durante o teste sem confirmação específica.

## Ajuda e contratos

- Atualizar `docs/help/crm/editar-enviar-proposta.md` com a regra “a validade inclui o dia escolhido, até 23:59 em São Paulo”, bump de versão e regeneração do catálogo oficial.
- Atualizar `docs/security/permission-contracts.json` para a migration e os arquivos tocados, mantendo a fronteira de autorização existente e os cenários de negação.

## Fora do escopo

- Não mudar o tipo da coluna, valores comerciais, condições de pagamento, modelos, cotações, contratos ou fluxos de aprovação.
- Não reabrir propostas seladas nem alterar respostas já registradas.
- Não publicar o app automaticamente.
