import { beforeEach, expect, it, vi } from "vitest";
const W = "10000000-0000-4000-8000-000000000001";
const P = "20000000-0000-4000-8000-000000000001";
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (i: unknown) => i;
    const builder: any = {
      middleware: () => builder,
      inputValidator: (v: typeof validate) => {
        validate = v;
        return builder;
      },
      handler: (h: any) => (args: any) => h({ ...args, data: validate(args.data) }),
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: async () => W }));
import { readProjectHours } from "./hours-grid.functions";
import { getProjectOperationalHours, getTaskStatusReferences } from "./project-detail.functions";

function fixture(options: { record?: boolean; grants?: string[]; rpcError?: string } = {}) {
  const query: any = {};
  for (const name of ["select", "eq", "order", "range", "gte", "lte", "in", "ilike"])
    query[name] = vi.fn(() => query);
  query.then = (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve);
  const db = {
    from: vi.fn(() => query),
    rpc: vi.fn(async (fn: string) => {
      if (fn === "work_record_access") return { data: options.record !== false, error: null };
      if (fn === "work_time_context")
        return { data: { time_grants: options.grants ?? ["view.own"] }, error: null };
      if (options.rpcError) return { data: null, error: { message: options.rpcError } };
      return {
        data:
          fn === "project_hours_grid_read"
            ? []
            : fn === "project_list_runtime_references"
              ? { statuses: [] }
              : { hours: 1501, entries: 1501, scope: "own" },
        error: null,
      };
    }),
  };
  return { db, query, context: { supabase: db, userId: W } };
}
const invoke = (h: ReturnType<typeof fixture>, data: unknown) =>
  (readProjectHours as any)({ data, context: h.context });
beforeEach(() => vi.clearAllMocks());

it("project hours grid shares server filters and stable sorting across pages and global selection", async () => {
  const h = fixture();
  const filters = {
    projectId: P,
    from: "2026-12-01",
    to: "2026-12-10",
    userId: W,
    status: "draft",
    search: "100%",
    sort: "hours",
    dir: "asc",
  };
  await invoke(h, { filters, offset: 100, limit: 101 });
  expect(h.db.rpc).toHaveBeenCalledWith("project_hours_grid_read", {
    p_project: P,
    p_from: "2026-12-01",
    p_to: "2026-12-10",
    p_user: W,
    p_status: "draft",
    p_search: "100%",
    p_sort: "hours",
    p_dir: "asc",
    p_offset: 100,
    p_limit: 101,
    p_ids: null,
    p_mode: "page",
  });
  await invoke(h, { filters, mode: "ids", offset: 500, limit: 500 });
  expect(h.db.rpc).toHaveBeenLastCalledWith(
    "project_hours_grid_read",
    expect.objectContaining({
      p_offset: 500,
      p_limit: 500,
      p_mode: "ids",
      p_project: P,
      p_search: "100%",
    }),
  );
});

it("project hours grid blocks a denied project before any table read", async () => {
  const h = fixture({ record: false });
  await expect(invoke(h, { filters: { projectId: P } })).rejects.toThrow(/indisponível/);
  expect(h.db.from).not.toHaveBeenCalled();
});
it("project hours grid blocks absent time grants before any entry read", async () => {
  const h = fixture({ grants: [] });
  await expect(invoke(h, { filters: { projectId: P } })).rejects.toThrow(/Sem permissão/);
  expect(h.db.from).not.toHaveBeenCalled();
});
it("project hours grid export requires a distinct effective export permission", async () => {
  const h = fixture();
  await expect(invoke(h, { filters: { projectId: P }, mode: "export", ids: [W] })).rejects.toThrow(
    /Sem permissão/,
  );
  expect(h.db.from).not.toHaveBeenCalled();
});
it("project hours grid export keeps the selected ids and current project filters", async () => {
  const h = fixture({ grants: ["view.own", "export.own"] });
  await invoke(h, { filters: { projectId: P }, mode: "export", ids: [W] });
  expect(h.db.rpc).toHaveBeenLastCalledWith(
    "project_hours_grid_read",
    expect.objectContaining({ p_ids: [W], p_project: P, p_mode: "export" }),
  );
});
it("project hours grid rejects inverted ranges and arbitrary SQL sorting fields", async () => {
  const h = fixture();
  await expect(
    Promise.resolve().then(() =>
      invoke(h, { filters: { projectId: P, from: "2026-12-10", to: "2026-12-01" } }),
    ),
  ).rejects.toThrow();
  await expect(
    Promise.resolve().then(() => invoke(h, { filters: { projectId: P, sort: "hourly_rate" } })),
  ).rejects.toThrow();
  expect(h.db.from).not.toHaveBeenCalled();
});
it("project operational hours delegates the full total to the invoker aggregate without a paged SELECT", async () => {
  const h = fixture();
  expect(
    await (getProjectOperationalHours as any)({ data: { projectId: P }, context: h.context }),
  ).toMatchObject({ hours: 1501 });
  expect(h.db.rpc).toHaveBeenCalledWith("project_operational_hours", { p_project: P });
  expect(h.db.from).not.toHaveBeenCalled();
});
it("project status references use the task boundary without fetching lists or other tasks", async () => {
  const h = fixture();
  await (getTaskStatusReferences as any)({ data: { taskId: P }, context: h.context });
  expect(h.db.rpc).toHaveBeenCalledWith("project_list_runtime_references", {
    p_list: null,
    p_task: P,
  });
  expect(h.db.from).not.toHaveBeenCalled();
});
it("project status references refuse denied task access before loading status metadata", async () => {
  const h = fixture({ record: false });
  await expect(
    (getTaskStatusReferences as any)({ data: { taskId: P }, context: h.context }),
  ).rejects.toThrow(/indisponível/);
  expect(h.db.rpc).toHaveBeenCalledTimes(1);
});
