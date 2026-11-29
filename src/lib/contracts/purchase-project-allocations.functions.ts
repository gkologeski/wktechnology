import { createServerFn } from "@tanstack/react-start";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
import {
  purchaseAllocationIdentitySchema,
  purchaseAllocationProjectSearchSchema,
  purchaseAllocationDealSearchSchema,
  purchaseProjectAllocationSaveSchema,
  projectPurchaseAllocationIdentitySchema,
  type PurchaseAllocationCandidate,
  type PurchaseProjectAllocationContext,
  type PurchaseProjectAllocationResult,
  type ProjectPurchaseAllocations,
} from "./purchase-project-allocations";

/** Operational references and economic distribution remain separate in the caller-RLS RPC. */
export const getPurchaseProjectAllocations = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(purchaseAllocationIdentitySchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.purchaseId, "view");
    return workRpc<PurchaseProjectAllocationContext>(
      context.supabase,
      "contract_purchase_allocation_context",
      { p_purchase: data.purchaseId },
    );
  });

/** Finite current-user lookup, with compatibility and live target visibility owned by SQL. */
export const searchPurchaseAllocationProjects = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(purchaseAllocationProjectSearchSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.purchaseId, "view");
    return workRpc<PurchaseAllocationCandidate[]>(
      context.supabase,
      "contract_purchase_allocation_projects",
      { p_purchase: data.purchaseId, p_query: data.search },
    );
  });

export const searchPurchaseAllocationDeals = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(purchaseAllocationDealSearchSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.purchaseId, "view");
    return workRpc<PurchaseAllocationCandidate[]>(
      context.supabase,
      "contract_purchase_allocation_deals",
      { p_purchase: data.purchaseId, p_project: data.projectId, p_query: data.search },
    );
  });

/** No public business-row mutation; the RPC rechecks exact keys, all targets and revision atomically. */
export const savePurchaseProjectAllocations = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "update")])
  .inputValidator(purchaseProjectAllocationSaveSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.purchaseId, "view");
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.purchaseId, "update");
    return workRpc<PurchaseProjectAllocationResult>(
      context.supabase,
      "contract_purchase_allocation_save",
      {
        p_purchase: data.purchaseId,
        p_expected_revision: data.expectedRevision,
        p_request: data.requestId,
        p_reason: data.reason,
        p_items: data.items,
      },
    );
  });

/** A project read grants no purchase economics or external document access. */
export const getProjectPurchaseAllocations = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.projects", "view")])
  .inputValidator(projectPurchaseAllocationIdentitySchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techprojects.projects", data.projectId, "view");
    return workRpc<ProjectPurchaseAllocations>(context.supabase, "project_purchase_allocations", {
      p_project: data.projectId,
    });
  });
