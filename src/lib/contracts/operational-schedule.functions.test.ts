import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ record: vi.fn(), rpc: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: { parse: (data: unknown) => unknown };
    const builder = {
      middleware: () => builder,
      inputValidator: (value: typeof validator) => {
        validator = value;
        return builder;
      },
      handler:
        (fn: (args: { data: unknown; context: unknown }) => unknown) =>
        (args: { data: unknown; context: unknown }) =>
          fn({ ...args, data: validator.parse(args.data) }),
    };
    return builder;
  },
}));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: vi.fn(() => ({})),
}));
vi.mock("@/lib/access-control/work-core.server", () => ({
  assertWorkRecord: mocks.record,
  workRpc: mocks.rpc,
}));
import {
  getOperationalSchedule,
  listBusinessCalendars,
  previewOperationalSchedule,
  saveBusinessCalendar,
  saveOperationalSchedule,
} from "./operational-schedule.functions";
const ID = "10000000-0000-4000-8000-000000000001",
  REV = "10000000-0000-4000-8000-000000000002";
const plan = { startOn: null, includeStartDay: true, items: [] };
const context = { supabase: { from: vi.fn() }, userId: ID };
const endpoints = [
  {
    fn: getOperationalSchedule,
    data: { contractId: ID },
    name: "contract_schedule_context",
    args: { p_contract: ID },
    write: false,
  },
  { fn: listBusinessCalendars, data: {}, name: "business_calendar_list", args: {}, write: false },
  {
    fn: previewOperationalSchedule,
    data: { contractId: ID, calendarRevisionId: REV, plan },
    name: "contract_schedule_preview",
    args: { p_contract: ID, p_calendar_revision: REV, p_plan: plan },
    write: true,
  },
  {
    fn: saveOperationalSchedule,
    data: {
      contractId: ID,
      calendarRevisionId: REV,
      plan,
      expectedRevision: 0,
      requestId: REV,
      reason: "Explicit reviewed schedule",
      previewHash: "a".repeat(64),
    },
    name: "contract_schedule_save",
    args: {
      p_contract: ID,
      p_calendar_revision: REV,
      p_plan: plan,
      p_expected_revision: 0,
      p_request: REV,
      p_reason: "Explicit reviewed schedule",
      p_preview_hash: "a".repeat(64),
    },
    write: true,
  },
  {
    fn: saveBusinessCalendar,
    data: {
      calendarId: null,
      expectedRevision: 0,
      requestId: REV,
      reason: "Explicit calendar review",
      definition: { name: "QA", timeZone: "UTC", weekdays: [1], exceptions: [], confirmed: true },
    },
    name: "business_calendar_save",
    args: {
      p_calendar: null,
      p_expected_revision: 0,
      p_request: REV,
      p_reason: "Explicit calendar review",
      p_definition: { name: "QA", timeZone: "UTC", weekdays: [1], exceptions: [], confirmed: true },
    },
    write: false,
  },
];
const invoke = (row: (typeof endpoints)[number], data: unknown = row.data) =>
  Promise.resolve().then(() =>
    (row.fn as unknown as (input: unknown) => unknown)({ context, data }),
  );
beforeEach(() => {
  mocks.record.mockReset().mockResolvedValue(undefined);
  mocks.rpc.mockReset().mockResolvedValue({ available: true });
  context.supabase.from.mockClear();
});
for (const row of endpoints) {
  it(`${row.name} uses only the current-user RPC and source scope`, async () => {
    await invoke(row);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(context.supabase, row.name, row.args);
    if ("contractId" in row.data) {
      expect(mocks.record).toHaveBeenCalledWith(
        context.supabase,
        "techcontracts.contracts",
        ID,
        "view",
      );
      if (row.write)
        expect(mocks.record).toHaveBeenCalledWith(
          context.supabase,
          "techcontracts.contracts",
          ID,
          "update",
        );
    }
    expect(context.supabase.from).not.toHaveBeenCalled();
  });
  it(`${row.name} rejects an actor/workspace or bypass flag before RPC`, async () => {
    for (const key of [
      "actorId",
      "workspaceId",
      "skipCalendarValidation",
      "startService",
      "sourceSnapshot",
    ])
      await expect(invoke(row, { ...row.data, [key]: true })).rejects.toThrow();
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it(`${row.name} preserves permission and persistence errors`, async () => {
    mocks.rpc.mockRejectedValue(Error("Current policy denied"));
    await expect(invoke(row)).rejects.toThrow("Current policy denied");
    expect(context.supabase.from).not.toHaveBeenCalled();
  });
}
it("source denial prevents schedule preview or writes", async () => {
  mocks.record.mockRejectedValue(Error("Source hidden"));
  await expect(invoke(endpoints[2])).rejects.toThrow("Source hidden");
  expect(mocks.rpc).not.toHaveBeenCalled();
});
