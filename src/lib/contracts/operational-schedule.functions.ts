import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
import {
  businessCalendarSaveSchema,
  operationalScheduleIdentitySchema,
  operationalSchedulePreviewSchema,
  operationalScheduleSaveSchema,
  type BusinessCalendarList,
  type BusinessCalendarRow,
  type OperationalScheduleContext,
  type OperationalSchedulePreview,
} from "./operational-schedule";

export const listBusinessCalendars = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(z.object({}).strict())
  .handler(async ({ context }) =>
    workRpc<BusinessCalendarList>(context.supabase, "business_calendar_list", {}),
  );
export const saveBusinessCalendar = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(businessCalendarSaveSchema)
  .handler(async ({ data, context }) =>
    workRpc<BusinessCalendarRow & { duplicate: boolean }>(
      context.supabase,
      "business_calendar_save",
      {
        p_calendar: data.calendarId,
        p_expected_revision: data.expectedRevision,
        p_request: data.requestId,
        p_reason: data.reason,
        p_definition: data.definition,
      },
    ),
  );
export const getOperationalSchedule = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(operationalScheduleIdentitySchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    return workRpc<OperationalScheduleContext>(context.supabase, "contract_schedule_context", {
      p_contract: data.contractId,
    });
  });
export const previewOperationalSchedule = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "update")])
  .inputValidator(operationalSchedulePreviewSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "update");
    return workRpc<OperationalSchedulePreview>(context.supabase, "contract_schedule_preview", {
      p_contract: data.contractId,
      p_calendar_revision: data.calendarRevisionId,
      p_plan: data.plan,
    });
  });
export const saveOperationalSchedule = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "update")])
  .inputValidator(operationalScheduleSaveSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "update");
    return workRpc<OperationalScheduleContext & { duplicate: boolean }>(
      context.supabase,
      "contract_schedule_save",
      {
        p_contract: data.contractId,
        p_calendar_revision: data.calendarRevisionId,
        p_plan: data.plan,
        p_expected_revision: data.expectedRevision,
        p_request: data.requestId,
        p_reason: data.reason,
        p_preview_hash: data.previewHash,
      },
    );
  });
