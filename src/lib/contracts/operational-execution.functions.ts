import { createServerFn } from "@tanstack/react-start";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
import {
  operationalContextSchema,
  operationalSearchSchema,
  operationalTransitionSchema,
  type OperationalExecutionContext,
  type OperationalExecutionResult,
  type OperationalResponsible,
} from "./operational-execution";
export const getOperationalExecution = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(operationalContextSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    return workRpc<OperationalExecutionContext>(context.supabase, "contract_operational_context", {
      p_contract: data.contractId,
      p_timezone: data.timeZone,
    });
  });
export const searchOperationalResponsibles = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "update")])
  .inputValidator(operationalSearchSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "update");
    return workRpc<OperationalResponsible[]>(
      context.supabase,
      "contract_operational_responsibles",
      { p_contract: data.contractId, p_query: data.search },
    );
  });
export const transitionOperationalExecution = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "update")])
  .inputValidator(operationalTransitionSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "update");
    return workRpc<OperationalExecutionResult>(
      context.supabase,
      "contract_operational_transition",
      {
        p_contract: data.contractId,
        p_expected_revision: data.expectedRevision,
        p_expected_source: data.expectedSource,
        p_request: data.requestId,
        p_action: data.action,
        p_effective: data.effectiveOn,
        p_timezone: data.timeZone,
        p_responsible: data.responsibleId,
        p_reason: data.reason,
      },
    );
  });
