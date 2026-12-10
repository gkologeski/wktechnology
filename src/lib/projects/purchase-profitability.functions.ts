import { createServerFn } from "@tanstack/react-start";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { workRpc } from "@/lib/access-control/work-core.server";
import { purchaseProfitabilityInput, type PurchaseProfitability } from "./purchase-profitability";

/** Read-only intersection: record scopes, finance RLS and field rules remain in SQL. */
export const getPurchaseProfitability = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.profitability", "view")])
  .inputValidator(purchaseProfitabilityInput)
  .handler(async ({ data, context }) =>
    data.projectId
      ? workRpc<PurchaseProfitability>(context.supabase, "project_finance_purchase_profitability", {
          p_project: data.projectId,
          p_from: data.from,
          p_to: data.to,
          p_currency: data.currency,
        })
      : workRpc<PurchaseProfitability>(context.supabase, "purchase_profitability", {
          p_project: data.projectId ?? null,
          p_deal: data.dealId ?? null,
          p_from: data.from,
          p_to: data.to,
          p_currency: data.currency,
        }),
  );
