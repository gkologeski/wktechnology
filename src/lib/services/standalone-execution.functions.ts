import { createServerFn } from "@tanstack/react-start";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";
import { workRpc } from "@/lib/access-control/work-core.server";
import {
  standaloneServiceCreateSchema,
  standaloneServiceStartSchema,
  standaloneServiceIdentitySchema,
  standaloneServiceDealSchema,
  type StandaloneServiceMutationResult,
  type StandaloneServiceExecutionContext,
  type StandaloneServiceRow,
} from "./standalone-execution";

/** Current user client only; the RPC owns actor/workspace, permissions and immutable history. */
export const createStandaloneService = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techservice.services", "create")])
  .inputValidator(standaloneServiceCreateSchema)
  .handler(async ({ data, context }) =>
    workRpc<StandaloneServiceMutationResult>(context.supabase, "service_standalone_create", {
      p_request: data.requestId,
      p_fields: data.fields,
      p_reason: data.reason,
    }),
  );

export const startStandaloneServiceExecution = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techservice.services", "update")])
  .inputValidator(standaloneServiceStartSchema)
  .handler(async ({ data, context }) =>
    workRpc<StandaloneServiceMutationResult>(context.supabase, "service_execution_start", {
      p_service: data.serviceId,
      p_starts: data.startsOn,
      p_reason: data.reason,
    }),
  );

export const getServiceExecutionContext = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techservice.services", "view")])
  .inputValidator(standaloneServiceIdentitySchema)
  .handler(async ({ data, context }) =>
    workRpc<StandaloneServiceExecutionContext | null>(
      context.supabase,
      "service_execution_context",
      { p_service: data.serviceId },
    ),
  );

export const listStandaloneServicesForDeal = createServerFn({ method: "POST" })
  .middleware([
    requireSalesPermission("techsales.deals", "view"),
    requireWorkPermission("techservice.services", "view"),
  ])
  .inputValidator(standaloneServiceDealSchema)
  .handler(async ({ data, context }) =>
    workRpc<StandaloneServiceRow[]>(context.supabase, "service_standalone_for_deal", {
      p_deal: data.dealId,
    }),
  );
