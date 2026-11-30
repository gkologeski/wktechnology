import { z } from "zod";
import {
  serviceExecutionDateSchema,
  standaloneServiceReasonSchema,
} from "@/lib/services/standalone-execution";

export const OPERATIONAL_SCHEDULE_PERMISSIONS = {
  calendarView: "techcontracts.business_calendars.view.workspace",
  calendarManage: "techcontracts.business_calendars.manage.workspace",
  manage: "techcontracts.operational_schedules.manage.workspace",
} as const;
export const OPERATIONAL_SCHEDULE_LIMITS = {
  items: 50,
  exceptions: 500,
  businessDays: 1000,
} as const;
const uuid = z.string().uuid();
const day = serviceExecutionDateSchema;
export const businessCalendarDefinitionSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    timeZone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }, "Informe um fuso IANA válido."),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    exceptions: z
      .array(
        z.object({ date: day, isWorking: z.boolean(), label: z.string().trim().max(120) }).strict(),
      )
      .max(OPERATIONAL_SCHEDULE_LIMITS.exceptions),
    confirmed: z.literal(true),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.weekdays).size !== value.weekdays.length)
      ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Não repita dias da semana." });
    if (new Set(value.exceptions.map((row) => row.date)).size !== value.exceptions.length)
      ctx.addIssue({
        code: "custom",
        path: ["exceptions"],
        message: "Cadastre uma única exceção por data.",
      });
  });
export const operationalSchedulePlanSchema = z
  .object({
    startOn: day.nullable(),
    includeStartDay: z.boolean(),
    items: z
      .array(
        z
          .object({
            id: uuid,
            label: z.string().trim().min(1).max(200),
            offsetBusinessDays: z
              .number()
              .int()
              .min(0)
              .max(OPERATIONAL_SCHEDULE_LIMITS.businessDays),
            durationBusinessDays: z
              .number()
              .int()
              .min(1)
              .max(OPERATIONAL_SCHEDULE_LIMITS.businessDays),
          })
          .strict(),
      )
      .max(OPERATIONAL_SCHEDULE_LIMITS.items),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.items.map((row) => row.id.toLowerCase())).size !== value.items.length)
      ctx.addIssue({
        code: "custom",
        path: ["items"],
        message: "Não repita identificadores de etapas.",
      });
  });
export type BusinessCalendarDefinition = z.infer<typeof businessCalendarDefinitionSchema>;
export type OperationalSchedulePlan = z.infer<typeof operationalSchedulePlanSchema>;
export type OperationalScheduleComputed = {
  status: "ready" | "start_required" | "empty";
  firstWorkingOn: string | null;
  endsOn: string | null;
  items: { id: string; startsOn: string | null; endsOn: string | null }[];
};
export type BusinessCalendarRow = {
  id: string;
  revisionId: string;
  revision: number;
  definition: BusinessCalendarDefinition;
};
export type BusinessCalendarList = {
  items: BusinessCalendarRow[];
  canManage: boolean;
  hasMore: boolean;
};
export type OperationalScheduleContext = {
  available: boolean;
  revision: number;
  revisionId: string | null;
  canManage: boolean;
  canViewCalendars: boolean;
  canManageCalendars: boolean;
  needsReview: boolean;
  calendarUpdated: boolean;
  calendarSnapshot: BusinessCalendarRow | null;
  plan: OperationalSchedulePlan | null;
  computed: OperationalScheduleComputed | null;
  reason: string | null;
  actorName: string | null;
  createdAt: string | null;
  history: { revision: number; reason: string; createdAt: string; actorName: string | null }[];
};
export type OperationalSchedulePreview = {
  computed: OperationalScheduleComputed;
  previewHash: string;
};
export const operationalScheduleIdentitySchema = z.object({ contractId: uuid }).strict();
export const businessCalendarSaveSchema = z
  .object({
    calendarId: uuid.nullable(),
    expectedRevision: z.number().int().min(0).max(2_147_483_647),
    requestId: uuid,
    reason: standaloneServiceReasonSchema,
    definition: businessCalendarDefinitionSchema,
  })
  .strict();
export const operationalSchedulePreviewSchema = operationalScheduleIdentitySchema
  .extend({
    calendarRevisionId: uuid,
    plan: operationalSchedulePlanSchema,
  })
  .strict();
export const operationalScheduleSaveSchema = operationalSchedulePreviewSchema
  .extend({
    expectedRevision: z.number().int().min(0).max(2_147_483_647),
    requestId: uuid,
    reason: standaloneServiceReasonSchema,
    previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

/** Civil dates only. The selected calendar is explicit; no holiday or hours/day is inferred. */
export function computeOperationalSchedule(
  calendar: BusinessCalendarDefinition,
  plan: OperationalSchedulePlan,
): OperationalScheduleComputed {
  if (!plan.items.length) return { status: "empty", firstWorkingOn: null, endsOn: null, items: [] };
  if (!plan.startOn)
    return {
      status: "start_required",
      firstWorkingOn: null,
      endsOn: null,
      items: plan.items.map(({ id }) => ({ id, startsOn: null, endsOn: null })),
    };
  const exceptions = new Map(calendar.exceptions.map((row) => [row.date, row.isWorking]));
  const weekdays = new Set(calendar.weekdays);
  const needed = Math.max(
    ...plan.items.map((row) => row.offsetBusinessDays + row.durationBusinessDays),
  );
  const dates: string[] = [];
  const current = new Date(plan.startOn + "T12:00:00Z");
  if (!plan.includeStartDay) current.setUTCDate(current.getUTCDate() + 1);
  // One weekday is mandatory; at most 500 explicitly closed exceptions exist.
  for (
    let scanned = 0;
    dates.length < needed && scanned < needed * 7 + OPERATIONAL_SCHEDULE_LIMITS.exceptions + 7;
    scanned++
  ) {
    const date = current.toISOString().slice(0, 10);
    if (date.length !== 10 || date.startsWith("+"))
      throw Error("O cálculo ultrapassa o intervalo de datas suportado.");
    const weekday = current.getUTCDay() || 7;
    if (exceptions.get(date) ?? weekdays.has(weekday)) dates.push(date);
    current.setUTCDate(current.getUTCDate() + 1);
  }
  if (dates.length !== needed)
    throw Error("Não foi possível calcular o prazo com este calendário.");
  return {
    status: "ready",
    firstWorkingOn: dates[0],
    endsOn: dates[needed - 1],
    items: plan.items.map((row) => ({
      id: row.id,
      startsOn: dates[row.offsetBusinessDays],
      endsOn: dates[row.offsetBusinessDays + row.durationBusinessDays - 1],
    })),
  };
}
