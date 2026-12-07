import { beforeEach, expect, it, vi } from "vitest";

const access = vi.hoisted(() => ({
  ws: "ws-active" as string | null,
  denied: null as string | null,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const chain = {
      middleware: () => chain,
      inputValidator: () => chain,
      handler: (fn: unknown) => fn,
    };
    return chain;
  },
}));
vi.mock("@/lib/access-control/sales-permission.middleware", () => ({
  requireSalesPermission: () => ({}),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/sales-core.server", () => ({
  assertSalesRecord: async () => undefined,
}));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: async () => {
    if (!access.ws) throw new Error("Sem workspace ativo.");
    return access.ws;
  },
  assertAnyPermission: async () => {
    if (access.denied) throw new Error(access.denied);
  },
}));

import { upsertQueue } from "./queues.functions";

type Handler = (i: { context: unknown; data: unknown }) => Promise<unknown>;
const data = {
  name: "Fila",
  description: null,
  entity: "lead",
  kind: "dynamic",
  item_ids: [],
  filters: {},
  sort: {},
  is_shared: false,
  nurture_cadence_id: null,
};
function fakeClient() {
  const inserts: Record<string, unknown>[] = [];
  const supabase = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        return { select: () => ({ single: async () => ({ data: { id: "q1" }, error: null }) }) };
      },
    }),
  };
  return {
    inserts,
    run: () =>
      (upsertQueue as unknown as Handler)({ context: { supabase, userId: "actor" }, data }),
  };
}

beforeEach(() => {
  access.ws = "ws-active";
  access.denied = null;
});

it("upsertQueue create allows authorized active member and stores the active workspace", async () => {
  const f = fakeClient();
  await expect(f.run()).resolves.toEqual({ id: "q1" });
  expect(f.inserts[0]).toMatchObject({ workspace_id: "ws-active", owner_id: "actor" });
});

it("upsertQueue create denies user without queue create key before inserting", async () => {
  access.denied = "Sem permissão.";
  const f = fakeClient();
  await expect(f.run()).rejects.toThrow();
  expect(f.inserts).toEqual([]);
});

it("upsertQueue create respects explicit deny before inserting", async () => {
  access.denied = "Negado explicitamente.";
  const f = fakeClient();
  await expect(f.run()).rejects.toThrow("Negado");
  expect(f.inserts).toEqual([]);
});

it("upsertQueue create never writes a workspace other than the caller's active one", async () => {
  access.ws = "ws-other";
  const f = fakeClient();
  await f.run();
  expect(f.inserts[0]?.["workspace_id"]).toBe("ws-other");
  expect(f.inserts[0]?.["workspace_id"]).not.toBe("ws-active");
});

it("upsertQueue create denies inactive member without active workspace before inserting", async () => {
  access.ws = null;
  const f = fakeClient();
  await expect(f.run()).rejects.toThrow();
  expect(f.inserts).toEqual([]);
});
