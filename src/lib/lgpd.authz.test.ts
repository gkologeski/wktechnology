import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { exportMyData, requestAccountDeletion } from "./lgpd.functions";

const mock = vi.hoisted(() => ({
  read: vi.fn(),
  user: vi.fn(),
  owner: vi.fn(),
  gate: vi.fn(),
  remove: vi.fn(),
  authDelete: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware() {
      return this;
    },
    inputValidator() {
      return this;
    },
    handler(fn: unknown) {
      return fn;
    },
  }),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: mock.gate,
    from: (table: string) => ({
      select: (fields: string) =>
        table !== "workspace_subscriptions"
          ? { eq: (key: string, id: string) => mock.read(table, fields, key, id) }
          : {
              eq: () => ({
                limit: (n: number) => {
                  if (n !== 1) throw Error("limit");
                  return { maybeSingle: mock.owner };
                },
              }),
            },
      delete: () => ({ eq: (col: string, id: string) => mock.remove(table, col, id) }),
    }),
    auth: { admin: { getUserById: mock.user, deleteUser: mock.authDelete } },
  },
}));
afterEach(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T19:04:00Z"));
  mock.user.mockResolvedValue({ data: { user: { id: "self" } }, error: null });
  mock.owner.mockResolvedValue({ data: null, error: null });
  mock.gate.mockResolvedValue({ data: true, error: null });
  mock.remove.mockResolvedValue({ error: null });
  mock.authDelete.mockResolvedValue({ error: null });
});
const invoke = () =>
  (requestAccountDeletion as unknown as (args: unknown) => Promise<unknown>)({
    context: { userId: "self", claims: { sub: "self" } },
    data: { confirm: "EXCLUIR MINHA CONTA", userId: "foreign", workspaceId: "foreign" },
  });
it("LGPD checks the write gate before own deletion", async () => {
  await expect(invoke()).resolves.toEqual({ ok: true });
  expect(mock.gate.mock.invocationCallOrder[0]).toBeLessThan(
    mock.remove.mock.invocationCallOrder[0],
  );
});
it("LGPD refuses missing gate proof", async () => {
  mock.gate.mockResolvedValue({ data: null, error: {} });
  await expect(invoke()).rejects.toThrow();
  expect(mock.remove).not.toHaveBeenCalled();
});
it("LGPD refuses closed gate", async () => {
  mock.gate.mockResolvedValue({ data: false, error: null });
  await expect(invoke()).rejects.toThrow();
  expect(mock.authDelete).not.toHaveBeenCalled();
});
it("LGPD ignores foreign identity in deletion input", async () => {
  await invoke();
  expect(mock.remove.mock.calls.map((c) => c[2])).toEqual(["self", "self", "self"]);
  expect(mock.authDelete).toHaveBeenCalledWith("self");
});
it("LGPD refuses subscription owner", async () => {
  mock.owner.mockResolvedValue({ data: { workspace_owner_id: "self" }, error: null });
  await expect(invoke()).rejects.toThrow();
  expect(mock.remove).not.toHaveBeenCalled();
});
it("LGPD fails closed on uncertain ownership", async () => {
  mock.owner.mockResolvedValue({ data: null, error: { code: "PGRST116" } });
  await expect(invoke()).rejects.toThrow();
  expect(mock.remove).not.toHaveBeenCalled();
});
it("LGPD stops before deleting Auth if membership removal fails", async () => {
  mock.remove.mockResolvedValueOnce({ error: { code: "42501" } });
  await expect(invoke()).rejects.toThrow();
  expect(mock.authDelete).not.toHaveBeenCalled();
});

it("LGPD refuses suspended account", async () => {
  mock.user.mockResolvedValue({
    data: { user: { id: "self", banned_until: "2999-01-01T00:00:00Z" } },
    error: null,
  });
  await expect(invoke()).rejects.toThrow();
  expect(mock.remove).not.toHaveBeenCalled();
});
it("LGPD refuses missing identity", async () => {
  mock.user.mockResolvedValue({ data: { user: null }, error: {} });
  await expect(invoke()).rejects.toThrow();
  expect(mock.remove).not.toHaveBeenCalled();
});
const snapshot = (sub: string) =>
  (exportMyData as unknown as (a: unknown) => Promise<unknown>)({
    context: { userId: "self", claims: { sub } },
  });
it("personal export uses only subject-specific safe fields", async () => {
  mock.read.mockImplementation(async (_t, _f, key, id) => ({ data: [{ [key]: id }], error: null }));
  await expect(snapshot("self")).resolves.toMatchObject({ user_id: "self" });
  expect(mock.read).toHaveBeenCalledTimes(8);
  for (const [table, fields, key, id] of mock.read.mock.calls) {
    expect(fields).not.toMatch(/\*|token|endpoint|p256dh|auth/);
    expect(key).toBe(
      table === "profiles" ? "id" : table === "team_members" ? "member_user_id" : "user_id",
    );
    expect(id).toBe("self");
  }
});
it("personal export rejects a mismatched session and foreign results", async () => {
  await expect(snapshot("other")).rejects.toThrow();
  expect(mock.read).not.toHaveBeenCalled();
  mock.read.mockResolvedValue({ data: [{ id: "other" }], error: null });
  await expect(snapshot("self")).rejects.toThrow();
});

it("maintenance refuses deletion before any irreversible step", async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-27T02:59:59.999Z"));
  await expect(invoke()).rejects.toThrow("suspensa");
  expect(mock.remove).not.toHaveBeenCalled();
  expect(mock.authDelete).not.toHaveBeenCalled();
});

it("maintenance covers the original midnight boundary without touching linked rows", async () => {
  for (const when of ["2026-12-27T03:00:00Z", "2026-12-30T19:03:59.999Z"]) {
    vi.mocked(Date.now).mockReturnValue(Date.parse(when));
    await expect(invoke()).rejects.toThrow("suspensa");
  }
  expect(mock.remove).not.toHaveBeenCalled();
  expect(mock.authDelete).not.toHaveBeenCalled();
});
it("maintenance ends at 16:04 BRT and continues to enforce the independent write gate", async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-31T19:04:00Z"));
  mock.gate.mockResolvedValueOnce({ data: false, error: null });
  await expect(invoke()).rejects.toThrow();
  expect(mock.remove).not.toHaveBeenCalled();
  expect(mock.authDelete).not.toHaveBeenCalled();
  await expect(invoke()).resolves.toEqual({ ok: true });
  expect(mock.authDelete).toHaveBeenCalledTimes(1);
});
it("personal export remains scoped during the maintenance window", async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-27T03:00:00Z"));
  mock.read.mockImplementation(async (_t, _f, key, id) => ({ data: [{ [key]: id }], error: null }));
  await expect(snapshot("self")).resolves.toMatchObject({ user_id: "self" });
  await expect(snapshot("other")).rejects.toThrow();
  expect(mock.remove).not.toHaveBeenCalled();
  expect(mock.authDelete).not.toHaveBeenCalled();
});
