import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { workRpc } from "@/lib/access-control/work-core.server";
import { tickWorkflows } from "./engine-runtime.server";

const batchesSchema = z
  .array(
    z
      .object({
        workspaceId: z.string().uuid(),
        eventIds: z.array(z.string().uuid()).min(1).max(10),
        workflowIds: z.array(z.string().uuid()).min(1).max(100),
      })
      .strict(),
  )
  .max(10);

/** Uses the established service cron and engine; no new scheduler or transport. */
export async function tickTechnicalScopeNotifications(client: SupabaseClient) {
  const due = z
    .object({
      enqueued: z.number().int().min(0),
      delegated: z.number().int().min(0),
      tasks_synced: z.number().int().min(0),
    })
    .parse(await workRpc(client, "deal_technical_scope_due_tick", { p_limit: 30 }));
  const batches = batchesSchema.parse(
    await workRpc(client, "deal_technical_scope_notification_batches", { p_limit: 10 }),
  );
  if (batches.reduce((count, batch) => count + batch.eventIds.length, 0) > 10)
    throw new Error("A fila técnica excedeu o lote autorizado.");
  let processed = 0;
  for (const scope of batches) {
    const result = await tickWorkflows(client, scope.eventIds.length, scope);
    processed += result.processed;
  }
  return { ...due, processed };
}
