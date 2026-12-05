import { beforeEach, expect, it, vi } from "vitest";
const ws = "10000000-0000-4000-8000-000000000001";
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: any;
    const b: any = {
      middleware: () => b,
      inputValidator: (v: any) => {
        validate = v;
        return b;
      },
      handler: (h: any) => (args: any) => h({ ...args, data: validate(args.data) }),
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: () => ({}),
}));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: async () => ws }));
vi.mock("@/lib/access-control/enforce.server", () => ({ assertAnyPermission: vi.fn() }));
import {
  listProjects,
  listAllProjectTasks,
  listAllProjectTaskIds,
  listTimeEntries,
} from "@/lib/projects.functions";
function fixture(denied = false, records: Array<{ id: string }> = []) {
  const q: any = {};
  for (const k of ["select", "eq", "in", "is", "or", "gte", "lte", "order", "range"])
    q[k] = vi.fn(() => q);
  q.then = (f: any) => {
    const last = q.range.mock.calls.at(-1) ?? [0, records.length - 1];
    return Promise.resolve({ data: records.slice(last[0], last[1] + 1), error: null }).then(f);
  };
  const db = {
    rpc: vi.fn(async (name: string) => ({
      data:
        name === "work_cost_projection"
          ? []
          : name === "work_time_context"
            ? { time_grants: denied ? {} : { "view.workspace": true } }
            : ws,
      error:
        denied && name !== "work_time_context" ? { code: "42501", message: "Sem permissão" } : null,
    })),
    from: vi.fn(() => q),
  };
  return { db, q, context: { supabase: db, userId: ws } };
}
beforeEach(() => vi.clearAllMocks());
it("filters tasks before returning a page and uses the same predicates for selection", async () => {
  const h = fixture();
  const filters = {
    project: { kind: "in", values: [ws] },
    status: { kind: "in", values: ["todo", "doing"] },
    priority: { kind: "in", values: ["high"] },
    owner: { kind: "owner", ownerIds: [ws], includeUnassigned: true },
    due: { kind: "range", from: "2026-12-01", to: "2026-12-31" },
  };
  await (listAllProjectTasks as any)({
    data: { filters, offset: 100, limit: 101 },
    context: h.context,
  });
  expect(h.q.eq).toHaveBeenCalledWith("workspace_id", ws);
  expect(h.q.eq).toHaveBeenCalledWith("project_id", ws);
  expect(h.q.or).toHaveBeenCalledWith("status.eq.todo,status.eq.doing");
  expect(h.q.or).toHaveBeenCalledWith(`assignee_id.in.(${ws}),assignee_id.is.null`);
  expect(h.q.eq).toHaveBeenCalledWith("priority", "high");
  expect(h.q.gte).toHaveBeenCalledWith("due_at", "2026-12-01");
  expect(h.q.lte).toHaveBeenCalledWith("due_at", "2026-12-31");
  expect(h.q.range).toHaveBeenCalledWith(100, 200);
  const predicates = Object.fromEntries(
    ["eq", "in", "is", "or", "gte", "lte"].map((k) => [k, [...h.q[k].mock.calls]]),
  );
  for (const k of Object.keys(predicates)) h.q[k].mockClear();
  await (listAllProjectTaskIds as any)({ data: { filters }, context: h.context });
  for (const [k, v] of Object.entries(predicates)) expect(h.q[k].mock.calls).toEqual(v);
});
it("rejects malformed saved filters before issuing a query", async () => {
  const h = fixture();
  await expect(
    Promise.resolve().then(() =>
      (listAllProjectTasks as any)({
        data: {
          filters: {
            owner: { kind: "owner", ownerIds: ["bad),id.not.is.null"], includeUnassigned: true },
          },
        },
        context: h.context,
      }),
    ),
  ).rejects.toThrow();
  expect(h.db.from).not.toHaveBeenCalled();
});

it("denied task reader cannot page or enumerate IDs", async () => {
  const h = fixture(true);
  for (const f of [listAllProjectTasks, listAllProjectTaskIds])
    expect(await (f as any)({ data: {}, context: h.context })).toEqual([]);
  expect(h.db.from).not.toHaveBeenCalled();
});
it("time history reads a stable bounded page without editing the source", async () => {
  const h = fixture();
  await (listTimeEntries as any)({
    data: { projectId: ws, offset: 500, limit: 101 },
    context: h.context,
  });
  expect(h.q.range).toHaveBeenCalledWith(500, 600);
  expect(h.q.order).toHaveBeenCalledWith("id", { ascending: true });
  expect(h.q.eq).toHaveBeenCalledWith("project_id", ws);
  expect(h.q.eq).toHaveBeenCalledWith("workspace_id", ws);
  expect(h.q.select).toHaveBeenCalledExactlyOnceWith(
    "id,workspace_id,project_id,user_id,entry_date,description,billable,hours",
  );
  expect(h.q.select.mock.calls[0][0]).not.toMatch(/\*|metadata|raw|projects\(|project_tasks\(/);
  expect(h.db.from).toHaveBeenCalledExactlyOnceWith("project_time_entries");
});
it("time history stays unavailable without time read permission", async () => {
  const h = fixture(true);
  expect(await (listTimeEntries as any)({ data: { projectId: ws }, context: h.context })).toEqual(
    [],
  );
  expect(h.db.from).not.toHaveBeenCalled();
});

it("global selection enumerates every matching ID beyond the API page size", async () => {
  const records = Array.from({ length: 1234 }, (_, n) => ({ id: String(n) }));
  const h = fixture(false, records);
  const ids = await (listAllProjectTaskIds as any)({ data: {}, context: h.context });
  expect(ids).toEqual(records.map((r) => r.id));
  expect(h.q.range.mock.calls).toEqual([
    [0, 499],
    [500, 999],
    [1000, 1499],
  ]);
});
it("time history can reach entries beyond the old 500-row boundary", async () => {
  const records = Array.from({ length: 750 }, (_, n) => ({ id: String(n) }));
  const h = fixture(false, records);
  const rows = await (listTimeEntries as any)({
    data: { projectId: ws, offset: 500, limit: 101 },
    context: h.context,
  });
  expect(rows).toHaveLength(101);
  expect(rows[0].id).toBe("500");
  expect(rows[100].id).toBe("600");
});

it("project company filter receives the canonical company without requiring a contract and reads every page", async () => {
  const h = fixture(
    false,
    Array.from({ length: 1201 }, (_, i) => ({ id: String(i) })),
  );
  h.q.ilike = vi.fn(() => h.q);
  const rows = await (listProjects as any)({ data: { all: true }, context: h.context });
  expect(rows).toHaveLength(1201);
  expect(h.q.range.mock.calls).toEqual([
    [0, 499],
    [500, 999],
    [1000, 1499],
  ]);
  expect(h.q.eq).toHaveBeenCalledWith("workspace_id", ws);
  expect(h.q.select.mock.calls[0][0]).toContain("companies:company_id(id, name)");
});
it("project list refuses a denied reader before enumerating company options", async () => {
  const h = fixture(true);
  expect(await (listProjects as any)({ data: { all: true }, context: h.context })).toEqual([]);
  expect(h.db.from).not.toHaveBeenCalled();
});
