import { beforeEach, expect, it, vi } from "vitest";
import { createSdrAgentProfile } from "./sdr-agent-identity.functions";

const m = vi.hoisted(() => ({
  context: vi.fn(),
  sales: vi.fn(),
  coarse: vi.fn(),
  permission: vi.fn(),
  create: vi.fn(),
  gate: vi.fn(),
  insert: vi.fn(),
  active: true,
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({
    middleware() {
      return this;
    },
    server: (fn: unknown) => fn,
  }),
  createServerFn: () => ({
    middleware: ([dispatch]: [(args: unknown) => unknown]) => ({
      inputValidator() {
        return this;
      },
      handler: (next: unknown) => () =>
        dispatch({ context: { userId: "actor", supabase: {} }, next }),
    }),
  }),
}));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: m.context }));
vi.mock("@/lib/access-control/sales-core.server", () => ({
  assertSalesArea: m.sales,
  assertSalesAnyArea: m.coarse,
}));
vi.mock("@/lib/access-control/enforce.server", () => ({ assertPermission: m.permission }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: m.gate,
    auth: { admin: { createUser: m.create } },
    from: (table: string) => ({
      select() {
        return this;
      },
      eq(field: string, value: string) {
        expect(value).toBe(field === "workspace_id" ? "local" : "actor");
        return this;
      },
      maybeSingle: () => ({
        data:
          table === "workspace_members"
            ? { role: "owner", status: m.active ? "active" : "inactive" }
            : null,
      }),
      upsert: () => ({ error: null }),
      insert: (row: unknown) => m.insert(table, row),
    }),
  },
}));
beforeEach(() => {
  vi.resetAllMocks();
  m.active = true;
  m.context.mockResolvedValue({ workspace: "local", actor: "actor" });
  m.gate.mockResolvedValue({ data: true, error: null });
  m.create.mockResolvedValue({ data: { user: { id: "agent" } } });
  m.insert.mockReturnValue({ error: null });
});
it("SDR identity allowed", async () => {
  await expect(createSdrAgentProfile()).resolves.toEqual({ created: true, userId: "agent" });
  expect(m.coarse).toHaveBeenCalledWith(
    expect.anything(),
    "techsales.marketing.sdr_agent",
    "create",
  );
  expect(m.sales).toHaveBeenCalledWith(
    expect.anything(),
    "techsales.marketing.sdr_agent",
    "manage",
  );
  expect(m.permission).toHaveBeenCalledWith(
    expect.anything(),
    "actor",
    "local",
    "system.members.manage.workspace",
  );
  expect(m.gate.mock.calls[0][0]).toBe("migration_p2_gate");
  expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ ban_duration: "876000h" }));
  expect(m.insert).toHaveBeenCalledWith(
    "workspace_members",
    expect.objectContaining({
      role: "admin",
      workspace_id: "local",
      user_id: "agent",
      invited_by: "actor",
    }),
  );
});
it("SDR identity missing permission", async () => {
  m.sales.mockRejectedValueOnce(Error("missing"));
  await expect(createSdrAgentProfile()).rejects.toThrow("missing");
  expect(m.create).not.toHaveBeenCalled();
  expect(m.insert).not.toHaveBeenCalled();
});
it("SDR identity explicit deny", async () => {
  m.permission.mockRejectedValueOnce(Error("denied"));
  await expect(createSdrAgentProfile()).rejects.toThrow("denied");
  expect(m.create).not.toHaveBeenCalled();
  expect(m.insert).not.toHaveBeenCalled();
});
it("SDR identity foreign workspace", async () => {
  m.context.mockResolvedValueOnce({ workspace: "foreign", actor: "actor" });
  await expect(createSdrAgentProfile()).rejects.toThrow("Workspace inválido");
  expect(m.create).not.toHaveBeenCalled();
  expect(m.insert).not.toHaveBeenCalled();
});
it("SDR identity inactive member", async () => {
  m.active = false;
  await expect(createSdrAgentProfile()).rejects.toThrow("não está ativo");
  expect(m.create).not.toHaveBeenCalled();
  expect(m.insert).not.toHaveBeenCalled();
});
it("SDR identity maintenance", async () => {
  m.gate.mockResolvedValue({ data: false, error: null });
  await expect(createSdrAgentProfile()).rejects.toThrow("temporariamente indisponível");
  expect(m.create).not.toHaveBeenCalled();
  expect(m.insert).not.toHaveBeenCalled();
});
