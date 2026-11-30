import { describe, expect, it } from "vitest";
import {
  businessCalendarDefinitionSchema,
  businessCalendarSaveSchema,
  computeOperationalSchedule,
  operationalSchedulePlanSchema,
  operationalSchedulePreviewSchema,
  operationalScheduleSaveSchema,
  type BusinessCalendarDefinition,
  type OperationalSchedulePlan,
} from "./operational-schedule";
const ID = "10000000-0000-4000-8000-000000000001",
  OTHER = "10000000-0000-4000-8000-000000000002";
const cal: BusinessCalendarDefinition = {
  name: "Synthetic calendar",
  timeZone: "America/Sao_Paulo",
  weekdays: [1, 2, 3, 4, 5],
  exceptions: [{ date: "2026-11-20", isWorking: false, label: "Explicit closed day" }],
  confirmed: true,
};
const plan: OperationalSchedulePlan = {
  startOn: "2026-11-17",
  includeStartDay: true,
  items: [{ id: ID, label: "Delivery", offsetBusinessDays: 0, durationBusinessDays: 20 }],
};
describe("operational calendar calculation", () => {
  it("calculates the explicitly configured twenty-day purchase without changing inputs", () => {
    const before = JSON.stringify({ cal, plan });
    expect(computeOperationalSchedule(cal, plan)).toEqual({
      status: "ready",
      firstWorkingOn: "2026-11-17",
      endsOn: "2026-12-15",
      items: [{ id: ID, startsOn: "2026-11-17", endsOn: "2026-12-15" }],
    });
    expect(JSON.stringify({ cal, plan })).toBe(before);
  });
  it("keeps a twenty-seven-day sale separate from a twenty-day purchase", () => {
    expect(
      computeOperationalSchedule(cal, {
        ...plan,
        items: [{ ...plan.items[0], durationBusinessDays: 27 }],
      }).endsOn,
    ).toBe("2026-12-24");
    expect(computeOperationalSchedule(cal, plan).endsOn).toBe("2026-12-15");
  });
  it("does not invent a starting date or a calendar from an empty plan", () => {
    expect(computeOperationalSchedule(cal, { ...plan, startOn: null })).toMatchObject({
      status: "start_required",
      firstWorkingOn: null,
      endsOn: null,
      items: [{ id: ID, startsOn: null, endsOn: null }],
    });
    expect(
      computeOperationalSchedule(cal, { startOn: null, includeStartDay: false, items: [] }),
    ).toEqual({ status: "empty", firstWorkingOn: null, endsOn: null, items: [] });
  });
  it("applies the explicit include-start choice and closes only listed dates", () => {
    const one = {
      ...plan,
      startOn: "2026-11-19",
      items: [{ ...plan.items[0], durationBusinessDays: 1 }],
    };
    expect(computeOperationalSchedule(cal, one).endsOn).toBe("2026-11-19");
    expect(computeOperationalSchedule(cal, { ...one, includeStartDay: false }).endsOn).toBe(
      "2026-11-23",
    );
    expect(
      computeOperationalSchedule({ ...cal, exceptions: [] }, { ...one, includeStartDay: false })
        .endsOn,
    ).toBe("2026-11-20");
  });
  it("allows an explicitly opened weekend and an explicitly closed weekday", () => {
    expect(
      computeOperationalSchedule(
        {
          ...cal,
          exceptions: [
            ...cal.exceptions,
            { date: "2026-11-22", isWorking: true, label: "Explicit extra day" },
          ],
        },
        { ...plan, startOn: "2026-11-20", items: [{ ...plan.items[0], durationBusinessDays: 1 }] },
      ).firstWorkingOn,
    ).toBe("2026-11-22");
  });
  it("uses offsets rather than inventing a sequential plan from durations", () => {
    const result = computeOperationalSchedule(cal, {
      ...plan,
      items: [
        { ...plan.items[0], durationBusinessDays: 4 },
        { id: OTHER, label: "Parallel", offsetBusinessDays: 1, durationBusinessDays: 2 },
      ],
    });
    expect(result.items).toEqual([
      { id: ID, startsOn: "2026-11-17", endsOn: "2026-11-23" },
      { id: OTHER, startsOn: "2026-11-18", endsOn: "2026-11-19" },
    ]);
    expect(result.endsOn).toBe("2026-11-23");
  });
  it("preserves civil dates across valid calendar timezones and a leap day", () => {
    const leap = {
      ...plan,
      startOn: "2028-02-28",
      items: [{ ...plan.items[0], durationBusinessDays: 2 }],
    };
    expect(computeOperationalSchedule(cal, leap).endsOn).toBe("2028-02-29");
    expect(computeOperationalSchedule({ ...cal, timeZone: "Asia/Tokyo" }, leap)).toEqual(
      computeOperationalSchedule(cal, leap),
    );
  });
});
describe("operational schedule strict command boundary", () => {
  it("requires explicit timezone, workweek and calendar confirmation", () => {
    for (const bad of [
      { weekdays: [] },
      { weekdays: [1, 1] },
      { weekdays: [0] },
      { weekdays: [8] },
      { timeZone: "Moon/Unknown" },
      { confirmed: false },
      { confirmed: undefined },
    ])
      expect(businessCalendarDefinitionSchema.safeParse({ ...cal, ...bad }).success).toBe(false);
  });
  it("rejects impossible or repeated exception dates", () => {
    for (const date of ["2026-02-30", "0000-01-01", "20/11/2026"]) {
      expect(
        businessCalendarDefinitionSchema.safeParse({
          ...cal,
          exceptions: [{ date, isWorking: false, label: "Bad" }],
        }).success,
      ).toBe(false);
      expect(operationalSchedulePlanSchema.safeParse({ ...plan, startOn: date }).success).toBe(
        false,
      );
    }
    expect(
      businessCalendarDefinitionSchema.safeParse({
        ...cal,
        exceptions: [cal.exceptions[0], cal.exceptions[0]],
      }).success,
    ).toBe(false);
  });
  it("rejects duplicate phase UUIDs regardless of case and bounded invalid durations", () => {
    const mixed = "10000000-0000-4000-8000-000000000abc";
    expect(
      operationalSchedulePlanSchema.safeParse({
        ...plan,
        items: [
          { ...plan.items[0], id: mixed },
          { ...plan.items[0], id: mixed.toUpperCase() },
        ],
      }).success,
    ).toBe(false);
    for (const n of [-1, 0, 0.5, 1001, NaN, Infinity])
      expect(
        operationalSchedulePlanSchema.safeParse({
          ...plan,
          items: [{ ...plan.items[0], durationBusinessDays: n }],
        }).success,
      ).toBe(false);
  });
  it("keeps zero offset and at most fifty phases without silently truncating", () => {
    const items = Array.from({ length: 50 }, (_, i) => ({
      ...plan.items[0],
      id: `10000000-0000-4000-8000-${(i + 100).toString(16).padStart(12, "0")}`,
    }));
    expect(operationalSchedulePlanSchema.parse({ ...plan, items }).items).toEqual(items);
    expect(
      operationalSchedulePlanSchema.safeParse({ ...plan, items: [...items, plan.items[0]] })
        .success,
    ).toBe(false);
  });
  it("rejects user-supplied money, actor, workspace and lifecycle changes at all levels", () => {
    const command = {
      contractId: ID,
      calendarRevisionId: OTHER,
      plan,
      expectedRevision: 0,
      requestId: ID,
      reason: "Explicit operational review",
      previewHash: "a".repeat(64),
    };
    for (const key of [
      "actorId",
      "workspaceId",
      "amount",
      "hourlyRate",
      "signedAt",
      "activateService",
      "createFinance",
      "releaseStatus",
      "snapshot",
    ]) {
      expect(operationalScheduleSaveSchema.safeParse({ ...command, [key]: true }).success).toBe(
        false,
      );
      expect(operationalSchedulePlanSchema.safeParse({ ...plan, [key]: true }).success).toBe(false);
      expect(
        operationalSchedulePlanSchema.safeParse({
          ...plan,
          items: [{ ...plan.items[0], [key]: true }],
        }).success,
      ).toBe(false);
      expect(businessCalendarDefinitionSchema.safeParse({ ...cal, [key]: true }).success).toBe(
        false,
      );
    }
  });
  it("requires bounded CAS, request identity, reason and preview hash", () => {
    const command = {
      contractId: ID,
      calendarRevisionId: OTHER,
      plan,
      expectedRevision: 0,
      requestId: ID,
      reason: "Explicit operational review",
      previewHash: "a".repeat(64),
    };
    for (const bad of [
      { expectedRevision: -1 },
      { expectedRevision: 0.5 },
      { requestId: "x" },
      { reason: "short" },
      { previewHash: "x" },
    ])
      expect(operationalScheduleSaveSchema.safeParse({ ...command, ...bad }).success).toBe(false);
    expect(
      operationalSchedulePreviewSchema.safeParse({
        contractId: ID,
        calendarRevisionId: OTHER,
        plan,
        expectedHash: "caller",
      }).success,
    ).toBe(false);
    expect(
      businessCalendarSaveSchema.safeParse({
        calendarId: null,
        expectedRevision: 0,
        requestId: ID,
        reason: "Explicit calendar review",
        definition: cal,
        actor: ID,
      }).success,
    ).toBe(false);
  });
});
