import { tickNotificationDeliveries } from "@/lib/notifications/delivery-worker.server";
import { tickTechnicalScopeNotifications } from "@/lib/workflows/technical-scope-tick.server";
import { workRpc } from "@/lib/access-control/work-core.server";
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { tickWorkflows } from "@/lib/workflows/engine.server";
import { requireCronAuth } from "@/lib/cron-auth.server";
import { runCronWithLogging } from "@/lib/cron-observability.server";
import {
  dispatchContractApprovalEmails,
  type ContractHandoffTickResult,
} from "@/lib/contracts/approval-email.server";

export const Route = createFileRoute("/api/public/hooks/workflows-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const unauth = requireCronAuth(request);
        if (unauth) return unauth;
        // Migração P2: transporte seletivo. Sem destino e chave configurados no
        // servidor, ou sem estar armado no banco, não faz nada.
        const { tickSelectiveTransfer } =
          await import("@/lib/migration/selective-transport.server");
        await tickSelectiveTransfer(supabaseAdmin);
        const run = await runCronWithLogging("workflows-tick", async () => {
          const { cleanupExpiredRoleViews } = await import("@/lib/view-as.server");
          const cleanup = await cleanupExpiredRoleViews();
          if (cleanup.blocked)
            console.warn(
              "[view-as] Contas de teste desativadas aguardando revisão:",
              cleanup.blocked,
            );
          // Reserve a small technical queue slice first, then always drain the
          // established queues even if the new domain producer needs a retry.
          const [technical] = await Promise.allSettled([
            tickTechnicalScopeNotifications(supabaseAdmin),
          ]);
          const [workflows, handoffs, notifications] = await Promise.allSettled([
            tickWorkflows(supabaseAdmin, 50),
            workRpc<ContractHandoffTickResult>(supabaseAdmin, "contract_handoff_tick", {
              p_limit: 30,
            }),
            tickNotificationDeliveries(supabaseAdmin, 20),
          ]);
          const approvalEmails =
            handoffs.status === "fulfilled"
              ? await dispatchContractApprovalEmails(supabaseAdmin, handoffs.value.notices ?? [])
              : null;
          if (
            technical.status === "rejected" ||
            workflows.status === "rejected" ||
            handoffs.status === "rejected" ||
            notifications.status === "rejected"
          )
            throw new Error(
              "Falha em um dos processamentos de workflow/encaminhamento. As filas permanecem para nova tentativa.",
            );
          return {
            ...workflows.value,
            contract_handoffs: handoffs.value,
            notifications: notifications.value,
            approval_emails: approvalEmails,
            technical_scope: technical.value,
          } as unknown as Record<string, unknown>;
        });
        if (run.status === "error") {
          return Response.json({ ok: false, error: run.error }, { status: 500 });
        }
        return Response.json({ ok: true, duration_ms: run.duration_ms, ...run.metrics });
      },
      GET: async ({ request }) => {
        const unauth = requireCronAuth(request);
        if (unauth) return unauth;
        return Response.json({ ok: true, info: "POST with Bearer CRON_SECRET" });
      },
    },
  },
});
