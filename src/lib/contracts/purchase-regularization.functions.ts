import { createServerFn } from "@tanstack/react-start";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
import {
  purchaseRegularizationIdentitySchema,
  purchaseRegularizationSaveSchema,
  type PurchaseRegularizationContext,
} from "./purchase-regularization";

export const getPurchaseRegularization = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(purchaseRegularizationIdentitySchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    return workRpc<PurchaseRegularizationContext>(
      context.supabase,
      "contract_purchase_regularization_context",
      { p_contract: data.contractId },
    );
  });

export const savePurchaseRegularization = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "update")])
  .inputValidator(purchaseRegularizationSaveSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "update");
    return workRpc<PurchaseRegularizationContext>(
      context.supabase,
      "contract_purchase_regularization_save",
      {
        p_contract: data.contractId,
        p_expected_revision: data.expectedRevision,
        p_expected_source_stamp: data.expectedSourceStamp,
        p_request: data.requestId,
        p_reason: data.reason,
        p_confirmed: data.confirmed,
        p_data: data.data,
      },
    );
  });
