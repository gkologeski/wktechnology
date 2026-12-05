import { describe, expect, it, vi } from "vitest";

const WS = "184b9435-0a9b-4334-9e89-8854dc883f5d";
const OTHER_WS = "11111111-1111-4111-8111-111111111111";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PROJECT = "22222222-2222-4222-8222-222222222222";
const TASK = "33333333-3333-4333-8333-333333333333";
const ENTRY = "44444444-4444-4444-8444-444444444444";

const state = {
  timeGrants: ["view.own", "create.own", "update.own", "delete.own"] as string[],
  readOnly: false,
  active: true,
  activeWs: WS,
  queried: false,
  taskFilter: undefined as string | undefined,
};

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: ((input: unknown) => unknown) | undefined;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: (input: unknown) => unknown) => {
        validator = fn;
        return chain;
      },
      handler:
        (fn: (args: { data: unknown; context: unknown }) => Promise<unknown>) =>
        async (args: { data?: unknown; context: unknown }) =>
          fn({ data: validator ? validator(args.data) : args.data, context: args.context }),
    };
    return chain;
  },
}));

vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {},
}));

vi.mock("@/lib/active-workspace.server", () => ({
  resolveActiveWorkspace: async () => state.activeWs,
}));

vi.mock("@/lib/access-control/work-core.server", () => ({
  workRpc: async () => [],
}));

import {
  duplicateTimeEntry,
  listTimeEntries,
  listTrackableProjects,
  listTrackableTasks,
  removeTimeEntry,
  saveTimeEntry,
} from "./time-tracking.functions";

function makeContext() {
  state.queried = false;
  state.taskFilter = undefined;
  const query = {
    select: () => query,
    update: () => query,
    insert: () => query,
    delete: () => query,
    gte: () => query,
    lte: () => query,
    in: () => query,
    eq: (col: string, val: string) => {
      if (col === "task_id") state.taskFilter = val;
      return query;
    },
    order: () => query,
    limit: () => query,
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    single: () => Promise.resolve({ data: { id: ENTRY }, error: null }),
    then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return {
    userId: USER,
    supabase: {
      rpc: async (fn: string) => {
        if (fn === "work_time_context") {
          if (!state.active || state.activeWs !== WS) {
            return { data: { time_grants: [], read_only: false }, error: null };
          }
          return {
            data: { time_grants: state.timeGrants, read_only: state.readOnly },
            error: null,
          };
        }
        state.queried = true;
        return { data: { projects: [], person_linked: true, policy: null }, error: null };
      },
      from: () => {
        state.queried = true;
        return query;
      },
    },
  };
}

describe("time-tracking server boundaries", () => {
  it("allows listing time entries filtered by taskId when actor has view grant", async () => {
    state.timeGrants = ["view.own"];
    state.readOnly = false;
    state.active = true;
    state.activeWs = WS;
    const res = await (
      listTimeEntries as unknown as (a: unknown) => Promise<{ entries: unknown[] }>
    )({
      data: { from: "2026-12-01", to: "2026-12-31", taskId: TASK },
      context: makeContext(),
    });
    expect(res.entries).toEqual([]);
    expect(state.queried).toBe(true);
    expect(state.taskFilter).toBe(TASK);
  });

  it("returns empty without querying when time view/create permission is missing", async () => {
    state.timeGrants = [];
    state.readOnly = false;
    state.active = true;
    state.activeWs = WS;
    const entries = await (
      listTimeEntries as unknown as (a: unknown) => Promise<{ entries: unknown[] }>
    )({
      data: { from: "2026-12-01", to: "2026-12-31" },
      context: makeContext(),
    });
    expect(entries.entries).toEqual([]);
    expect(state.queried).toBe(false);

    const projects = await (
      listTrackableProjects as unknown as (a: unknown) => Promise<{ projects: unknown[] }>
    )({ context: makeContext() });
    expect(projects.projects).toEqual([]);
    expect(state.queried).toBe(false);

    const tasks = await (
      listTrackableTasks as unknown as (a: unknown) => Promise<{ tasks: unknown[] }>
    )({ data: { projectId: PROJECT }, context: makeContext() });
    expect(tasks.tasks).toEqual([]);
    expect(state.queried).toBe(false);
  });

  it("rejects save, duplicate and remove when write permission is denied, inactive or foreign workspace", async () => {
    state.timeGrants = ["view.own"];
    state.readOnly = false;
    state.active = true;
    state.activeWs = WS;
    await expect(
      (saveTimeEntry as unknown as (a: unknown) => Promise<unknown>)({
        data: {
          projectId: PROJECT,
          taskId: TASK,
          entryDate: "2026-12-05",
          mode: "duration",
          durationSeconds: 1800,
        },
        context: makeContext(),
      }),
    ).rejects.toThrow(/Sem permissão/);
    expect(state.queried).toBe(false);

    state.timeGrants = ["create.own", "delete.own"];
    state.active = false;
    await expect(
      (duplicateTimeEntry as unknown as (a: unknown) => Promise<unknown>)({
        data: { id: ENTRY },
        context: makeContext(),
      }),
    ).rejects.toThrow(/Sem permissão/);

    state.active = true;
    state.activeWs = OTHER_WS;
    await expect(
      (removeTimeEntry as unknown as (a: unknown) => Promise<unknown>)({
        data: { id: ENTRY },
        context: makeContext(),
      }),
    ).rejects.toThrow(/Sem permissão/);
  });
});
