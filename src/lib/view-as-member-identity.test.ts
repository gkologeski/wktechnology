import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  actor: vi.fn(),
  gate: vi.fn(),
  prepare: vi.fn(),
  from: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  get: vi.fn(),
  magic: vi.fn(),
  insertRole: vi.fn(),
  workspace: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: (name: string, args?: unknown) =>
      name === "migration_p2_gate" ? m.gate() : m.prepare(name, args),
    from: m.from,
    auth: {
      admin: {
        createUser: m.create,
        deleteUser: m.remove,
        getUserById: m.get,
        generateLink: m.magic,
      },
    },
  },
}));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: m.workspace }));
import { start } from "./view-as.server";
const W = "10000000-0000-4000-8000-000000000001";
const A = "10000000-0000-4000-8000-000000000002";
const U = "10000000-0000-4000-8000-000000000003";
const R = "10000000-0000-4000-8000-000000000004";
const S = "10000000-0000-4000-8000-000000000005";
const invoke = () => start({ rpc: m.actor } as never, A, { role_id: R });
beforeEach(() => {
  vi.clearAllMocks();
  m.gate.mockResolvedValue({ data: true, error: null });
  m.workspace.mockResolvedValue(W);
  m.actor.mockResolvedValue({ data: true, error: null });
  m.prepare.mockResolvedValue({ data: null, error: null });
  m.create.mockResolvedValue({ data: { user: { id: U } }, error: null });
  m.remove.mockResolvedValue({ error: null });
  m.get.mockResolvedValue({ data: { user: { email: "test@example.invalid" } }, error: null });
  m.magic.mockResolvedValue({
    data: { properties: { hashed_token: "fixture-only" } },
    error: null,
  });
  m.from.mockImplementation((table: string) => {
    if (
      !["job_roles", "profiles", "user_job_roles", "view_as_sessions", "access_audit_log"].includes(
        table,
      )
    )
      throw new Error("Unexpected table: " + table);
    const result = {
      data: table === "job_roles" ? { id: R, name: "Apontador" } : { id: S },
      error: null,
    };
    const q = {
      select: vi.fn(),
      eq: vi.fn(),
      delete: vi.fn(),
      insert: vi.fn(),
      upsert: vi.fn(),
      maybeSingle: async () => result,
      single: async () => result,
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject),
    };
    for (const method of [q.select, q.eq, q.delete, q.upsert]) method.mockReturnValue(q);
    q.insert.mockImplementation((value) => {
      if (table === "user_job_roles") m.insertRole(value);
      return q;
    });
    return q;
  });
});
it("prepares the isolated technical identity with the verified admin and role before generating a login capability", async () => {
  const result = await invoke();
  expect(m.prepare).toHaveBeenCalledExactlyOnceWith("member_person_prepare_test_member", {
    w: W,
    p_actor: A,
    p_user: U,
    p_role: R,
  });
  expect(result).toMatchObject({ mode: "role", readOnly: true, viewId: S });
  expect(m.prepare.mock.invocationCallOrder[0]).toBeLessThan(
    m.insertRole.mock.invocationCallOrder[0],
  );
  expect(m.prepare.mock.invocationCallOrder[0]).toBeLessThan(m.magic.mock.invocationCallOrder[0]);
  expect(m.remove).not.toHaveBeenCalled();
});
it("cleans up only the new disposable account when technical identity preparation is refused", async () => {
  m.prepare.mockResolvedValue({ data: null, error: { message: "Identidade inválida" } });
  await expect(invoke()).rejects.toThrow("Identidade inválida");
  expect(m.remove).toHaveBeenCalledExactlyOnceWith(U);
  expect(m.insertRole).not.toHaveBeenCalled();
  expect(m.magic).not.toHaveBeenCalled();
});
it("does not create an account or exception for a caller without workspace administration", async () => {
  m.actor.mockResolvedValue({ data: false, error: null });
  await expect(invoke()).rejects.toThrow("proprietários e administradores");
  expect(m.create).not.toHaveBeenCalled();
  expect(m.prepare).not.toHaveBeenCalled();
});

it("closed auth gate cannot create a technical identity or generate a login capability", async () => {
  m.gate.mockResolvedValue({ data: false, error: null });
  await expect(invoke()).rejects.toThrow("temporariamente indisponível");
  expect(m.create).not.toHaveBeenCalled();
  expect(m.prepare).not.toHaveBeenCalled();
  expect(m.magic).not.toHaveBeenCalled();
});
