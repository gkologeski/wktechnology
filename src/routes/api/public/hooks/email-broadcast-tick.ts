import { maintenanceResponse } from "@/lib/migration/maintenance96.server";
import { createFileRoute } from "@tanstack/react-router";
import { tickEmailBroadcasts } from "@/lib/email-broadcast/engine.server";
import { campaignHoldActive } from "@/lib/email/hold-suppression.server";
import { requireCronAuth } from "@/lib/cron-auth.server";
import { runCronWithLogging } from "@/lib/cron-observability.server";

export const Route = createFileRoute("/api/public/hooks/email-broadcast-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const unauth = requireCronAuth(request);
        if (unauth) return unauth;
        const run = await runCronWithLogging("email-broadcast-tick", async () => {
          if (campaignHoldActive())
            return { skipped: "email_suppression_hold", processed: 0, sent: 0, failed: 0 };
          const r = await tickEmailBroadcasts(5);
          return r as unknown as Record<string, unknown>;
        });
        if (run.status === "error")
          return Response.json({ ok: false, error: run.error }, { status: 500 });
        return Response.json({ ok: true, duration_ms: run.duration_ms, ...run.metrics });
      },
      GET: async () => {
        const blocked = maintenanceResponse();
        if (blocked) return blocked;
        return Response.json({ ok: true, info: "POST with Bearer CRON_SECRET" });
      },
    },
  },
});
