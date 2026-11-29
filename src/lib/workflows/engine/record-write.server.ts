import type { SupabaseClient } from "@supabase/supabase-js";
import { workRpc } from "@/lib/access-control/work-core.server";
import type { RunCtx } from "./run-context";
import { requiresReconciledWorkflowWriter } from "./standalone-service-finance-guard.server";
/** All commercial writes retain current RLS, column ACLs and process guards. */
export async function workflowRecord(
  client: SupabaseClient,
  ctx: RunCtx,
  table: string,
  action: "create" | "update" | "delete",
  id: string | null,
  payload: Record<string, unknown> = {},
) {
  if (!ctx.workflowId) throw new Error("Workflow sem origem de autorização.");
  const reconcile = requiresReconciledWorkflowWriter(ctx.entity, table);
  if (reconcile && (!ctx.entityId || !ctx.workspaceId))
    throw new Error("Workflow sem origem atual para a ação financeira.");
  return workRpc<{ id: string }>(
    client,
    reconcile ? "sales_workflow_record_reconciled" : "sales_workflow_record",
    {
      p_workflow: ctx.workflowId,
      p_version: ctx.workflowVersion ?? null,
      p_table: table,
      p_action: action,
      p_id: id,
      p_payload: payload,
      ...(reconcile ? { p_source_table: ctx.entity, p_source_id: ctx.entityId } : {}),
    },
  );
}
