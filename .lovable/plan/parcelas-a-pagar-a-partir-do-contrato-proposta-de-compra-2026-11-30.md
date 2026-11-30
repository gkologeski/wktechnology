# Parcelas a pagar a partir do contrato/proposta de compra

Porte M · estimativa 60–90 min · sem publicação.

## Objetivo
O painel "Contas a pagar" do contrato de compra passa a sugerir as parcelas definidas na proposta técnica de compra (valores e vencimentos), com descrição padronizada `Parcela N/T · <fornecedor> · <número do contrato>` (ex.: `Parcela 1/2 · Am It · C-202611-1816`). O Financeiro continua revisando antes de gerar.

## Etapas
1. Proposta técnica de compra: além do texto livre (mantido para o PDF), incluir condições estruturadas reutilizando o mesmo editor de condições de pagamento das vendas (entrada, parcelas, datas fixas).
2. Ao gerar/atualizar o contrato de compra a partir da proposta, copiar essas condições para o contrato.
3. Sugestão de parcelas: usar as condições do contrato; aplicar o padrão de descrição a todas as parcelas; sem condições, manter parcela única (`Parcela 1/1 · ...`).
4. NEXID (C-202611-1816): como já está assinado, não alterar o documento; preencher as condições conforme o Anexo 1 assinado (2 × R$ 7.650, 04/12 e 21/12/2026) somente após sua confirmação.
5. Testes da regra (padrão da descrição, 2 parcelas, fallback), Ajuda atualizada, permissões inalteradas.

## Detalhes técnicos
- `src/lib/contracts/purchase-payables.ts`: `proposePurchasePayables` recebe fornecedor e número; label formatado `Parcela ${i}/${n} · ${fornecedor} · ${numero}`.
- `purchase-proposal.types.ts`: campo opcional `paymentSchedule: PaymentTerms` (schema de `src/lib/sales/payment-terms.ts`); proposta antiga sem ele segue válida.
- Cópia para `contracts.payment_terms` (coluna JSON existente) no fluxo atual de geração do contrato de compra.
- Nenhuma tabela nova; nenhuma mudança de RLS/permissão. Se o servidor de geração precisar ler o nome do fornecedor, usar o cliente do usuário (RLS).
