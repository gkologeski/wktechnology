import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkflowAction } from "../types";
import type { RunCtx } from "./run-context";

const financialTables = new Set([
  "financial_entries",
  "bank_payments",
  "recurring_plans",
  "subscription_invoices",
  "customer_invoices",
]);

/** These existing actions create or change financial obligations, even without a service_id. */
export function isServiceWorkflowFinancialAction(action: WorkflowAction): boolean {
  if (
    action.type === "create_payable_schedule" ||
    action.type === "create_receivable_invoice" ||
    action.type === "cancel_payable_schedules"
  )
    return true;
  return (
    (action.type === "create_record" ||
      action.type === "update_record" ||
      action.type === "delete_record") &&
    financialTables.has(action.table)
  );
}

/**
 * Call only after the canonical workflow/executor/source authorization succeeds.
 * Read the actual source in its proved workspace: event snapshots and action
 * payloads cannot classify an operational service as a contracted one. The
 * service's immutable provenance forbids later contract reassignment in P12.
 */
export async function assertServiceWorkflowFinanceAllowed(
  client: SupabaseClient,
  ctx: Pick<RunCtx, "entity" | "entityId" | "workspaceId">,
  action: WorkflowAction,
): Promise<void> {
  if (ctx.entity !== "services" || !isServiceWorkflowFinancialAction(action)) return;
  const unavailable =
    "Não foi possível confirmar a origem atual do serviço para esta ação financeira.";
  if (!ctx.entityId || !ctx.workspaceId) throw new Error(unavailable);
  const { data, error } = await client
    .from("services")
    .select("id,workspace_id,contract_id")
    .eq("id", ctx.entityId)
    .eq("workspace_id", ctx.workspaceId)
    .maybeSingle();
  if (
    error ||
    !data ||
    data.id !== ctx.entityId ||
    data.workspace_id !== ctx.workspaceId ||
    !(data.contract_id === null || (typeof data.contract_id === "string" && data.contract_id))
  )
    throw new Error(unavailable);
  if (data.contract_id === null)
    throw new Error(
      "Serviço sem contrato tem financeiro manual. Este workflow não pode gerar ou alterar obrigações financeiras automaticamente; use o TechFinance com suas permissões próprias.",
    );
}
