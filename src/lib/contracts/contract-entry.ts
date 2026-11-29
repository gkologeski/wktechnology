import { standaloneReasonSchema } from "@/lib/sales/standalone-entry";
import { kindToColumns, type ContractKind } from "./contract-kinds";

/** Customer sales sources must never become the supplier's commercial document. */
export function assertPurchaseSourceSeparation(input: {
  role: "provider" | "client";
  dealId?: unknown;
  proposalId?: unknown;
  quoteId?: unknown;
  itemsFromSale?: boolean;
}) {
  if (
    input.role === "client" &&
    (input.dealId || input.proposalId || input.quoteId || input.itemsFromSale)
  )
    throw new Error(
      "Contratos de compra usam os dados da prestadora. Crie a compra pelo fluxo próprio, sem copiar negócio, cotação ou proposta do cliente.",
    );
}

/** A reason never substitutes for an existing proposal's own approval gates. */
export function contractEntryReason(input: {
  kind: ContractKind;
  role?: "provider" | "client" | null;
  proposalId?: unknown;
  standaloneReason?: string;
}): string | undefined {
  const columns = kindToColumns(input.kind, input.role);
  const standalone = columns.role === "provider" && columns.document_kind === "main";
  if (input.standaloneReason !== undefined && (!standalone || input.proposalId))
    throw new Error("O motivo de entrada avulsa é exclusivo de contrato de venda sem proposta.");
  return standalone && !input.proposalId
    ? standaloneReasonSchema.parse(input.standaloneReason)
    : undefined;
}
