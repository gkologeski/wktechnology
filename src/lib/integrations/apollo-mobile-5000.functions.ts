import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";

export const previewApolloMobileCampaign = createServerFn({ method: "GET" })
  .middleware([requireSalesPermission("techsales.prospecting_enrichment", "manage")])
  .handler(async ({ context }) => {
    const mod = await import("./apollo-mobile-5000.server");
    return mod.mobileCampaignPreview(context);
  });

export const runApolloMobileCampaign = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.prospecting_enrichment", "manage")])
  .inputValidator((input) =>
    z
      .object({
        id: z.string().uuid(),
        mode: z.enum(["dispatch", "reconcile"]),
        confirm: z.literal(true),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const mod = await import("./apollo-mobile-5000.server");
    return data.mode === "dispatch"
      ? mod.dispatchMobileCampaign(context, data.id)
      : mod.reconcileMobileCampaign(context, data.id);
  });

export const canTestApolloMobileConnection = createServerFn({ method: "GET" })
  .middleware([requireSalesPermission("techsales.prospecting_enrichment", "manage")])
  .handler(async ({ context }) => {
    const { canDiagnoseApolloConnection } = await import("./apollo-connection-health.server");
    return canDiagnoseApolloConnection(context);
  });

export const testApolloMobileConnection = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.prospecting_enrichment", "manage")])
  .handler(async ({ context }) => {
    const { diagnoseApolloConnection } = await import("./apollo-connection-health.server");
    return diagnoseApolloConnection(context);
  });
