# DESCONTO-INVESTIMENTO — Quadro de Investimento mostra desconto e total

Porte P/M · estimativa 1,5–2 h (código, modelo "Venda/CT/Pacote de Horas", testes, Ajuda).

## Problema
Na página "Investimento e condições comerciais" a tabela mostra só "R$ 300,00/hora × 100" (= R$ 30.000) e o quadro escuro mostra R$ 25.000,00. O desconto de R$ 5.000 não aparece em lugar nenhum, então a conta parece errada.

## O que muda
1. Tabela "Serviços contemplados" (vinculada aos itens) ganha duas colunas: **Desconto** e **Total do item**.
   - Ex.: Consultoria Técnica · R$ 300,00/hora × 100 · − R$ 5.000,00 (16,67%) · R$ 25.000,00
   - Item sem desconto mostra "—".
2. Novos campos do modelo: `{{subtotal}}` (antes do desconto) e `{{discount_total}}` (desconto total), disponíveis na lista de campos do editor visual.
3. Quadro escuro "Investimento total" no modelo Venda/CT/Pacote de Horas e na proposta 3757c1a4: linha acima do valor "Subtotal R$ 30.000,00 · Desconto − R$ 5.000,00", depois o total R$ 25.000,00 em destaque. Sem desconto, a linha some.
4. Número da página: "07 / INVESTIMENTO" passa a seguir a sequência das páginas de escopo (ex.: 04).

Propostas já assinadas/enviadas mantêm o documento congelado; nenhum outro modelo muda.

## Detalhes técnicos
- Valores vêm dos campos salvos do item (o mesmo cálculo do salvamento em `quotes.functions.ts`/`use-line-items.ts`), nunca recalculados de forma independente no documento (ponto de atenção registrado: hoje tela, link público e PDF calculam separado).
- `VisualRenderItem` em `visual-renderer.ts` ganha `discount` e `total` (strings formatadas); `toItems` em `proposal-draft.server.ts` preenche. Tabela com 4 colunas; paginação (`itemCellLines`/`cellWidth`) ajustada para 4 colunas; caminho legado de documentos selados intacto.
- Tokens novos no mapa de `visual-design.ts` e no resolvedor; `{{total}}` inalterado.
- Atualização do elemento price_card do modelo e da proposta via ajuste de dados (sem migração de schema).
- Testes: item com desconto em %, em R$, sem desconto; soma subtotal − desconto = total; paginação com 4 colunas.
- Contratos de permissões (hash) e artigo "Manter modelos de proposta comercial" (versão 15); `permissions:check`, `help:coverage`, build.
