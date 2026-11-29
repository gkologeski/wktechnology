import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkflowAction } from "../types";
import type { RunCtx } from "./run-context";
import { workRpc } from "@/lib/access-control/work-core.server";

const financialTables = new Set([
  "financial_entries",
  "bank_payments",
  "recurring_plans",
  "subscription_invoices",
  "customer_invoices",
]);
const reconciliationSources = new Set([
  "contracts",
  "services",
  "financial_entries",
  "projects",
  "project_tasks",
  "project_milestones",
]);
const sourceFieldWrites = new Set<WorkflowAction["type"]>([
  "set_field",
  "clear_field",
  "increment_field",
  "copy_field_from_association",
  "assign_to",
  "associate_records",
  "disassociate_records",
]);

/** The same finite source context accompanies the financial write atomically. */
export function requiresReconciledWorkflowWriter(entity: string, table: string): boolean {
  return reconciliationSources.has(entity) && financialTables.has(table);
}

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
 * service's immutable provenance continues to forbid canonical reassignment.
 * P13's later private associations never become authorization or billing input.
 * The deny-only service-role RPC resolves current source references internally;
 * it cannot write, return financial data or be called by an authenticated user.
 */
export async function assertServiceWorkflowFinanceAllowed(
  client: SupabaseClient,
  ctx: Pick<RunCtx, "entity" | "entityId" | "workspaceId">,
  action: WorkflowAction,
): Promise<void> {
  const financialAction =
    isServiceWorkflowFinancialAction(action) ||
    (ctx.entity === "financial_entries" && sourceFieldWrites.has(action.type));
  if (!financialAction || !reconciliationSources.has(ctx.entity)) return;
  const unavailable =
    "Não foi possível confirmar a origem atual do serviço para esta ação financeira.";
  if (!ctx.entityId || !ctx.workspaceId) throw new Error(unavailable);
  if (ctx.entity === "services") {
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
  let blocked: boolean;
  try {
    blocked = await workRpc<boolean>(client, "finance_source_automation_blocked", {
      p_table: ctx.entity,
      p_source: ctx.entityId,
      p_workspace: ctx.workspaceId,
    });
  } catch {
    throw new Error("Não foi possível conferir a conciliação atual para esta ação financeira.");
  }
  if (typeof blocked !== "boolean")
    throw new Error("Não foi possível conferir a conciliação atual para esta ação financeira.");
  if (blocked)
    throw new Error(
      "Contrato conciliado usa financeiro manual. Este workflow não pode gerar ou alterar obrigações financeiras automaticamente; use o TechFinance com suas permissões próprias.",
    );
}
