import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  profile: vi.fn(),
  role: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  invite: null as null | Record<string, unknown>,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    const chain = {
      middleware: () => chain,
      inputValidator: () => chain,
      handler: (fn: unknown) => fn,
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: mocks.signIn,
      signOut: mocks.signOut,
    },
  }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: mocks.from,
    rpc: mocks.rpc,
    auth: {
      admin: { listUsers: mocks.list, createUser: mocks.create, updateUserById: mocks.update },
    },
  },
}));
vi.mock("@lovable.dev/email-js", () => ({ sendLovableEmail: vi.fn() }));
vi.mock("@/lib/email-templates/registry", () => ({ TEMPLATES: {} }));
vi.mock("@/lib/access-control/default-job-role.server", () => ({
  resolveDefaultJobRoleId: mocks.role,
}));
import { consumeInvite, lookupInviteByToken } from "./workspace-invites.functions";
const token = "a".repeat(43);
const call = () =>
  (consumeInvite as unknown as (args: unknown) => Promise<unknown>)({
    data: {
      token,
      password: "fixture-password-only",
      full_name: "Recipient",
      phone: "+5548999999999",
    },
  });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.invite = {
    id: "invite",
    workspace_id: "workspace",
    email: "recipient@example.test",
    role: "member",
    expires_at: new Date(Date.now() + 3600000).toISOString(),
    accepted_at: null,
    permission_set_id: "chosen-set",
  };
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.list.mockResolvedValue({ data: { users: [] }, error: null });
  mocks.create.mockResolvedValue({ data: { user: { id: "recipient" } }, error: null });
  mocks.update.mockResolvedValue({ error: null });
  mocks.profile.mockResolvedValue({ error: null });
  mocks.role.mockResolvedValue("canonical-role");
  mocks.signIn.mockResolvedValue({ data: { user: { id: "recipient" } }, error: null });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.from.mockImplementation((table: string) => {
    if (table === "workspace_invites") {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: mocks.invite }),
      };
      return query;
    }
    if (table === "profiles") return { upsert: mocks.profile };
    throw new Error("No parallel membership/grant write is allowed: " + table);
  });
});
it("rejects an identity-incomplete invitation before listing or creating auth accounts", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { message: "identity missing" } });
  await expect(call()).rejects.toThrow("revisado pelo administrador");
  expect(mocks.list).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.profile).not.toHaveBeenCalled();
});
it("does not release an existing ban or write membership/grants outside the atomic SQL completion", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: true,
    error: name.endsWith("complete") ? { message: "identity changed" } : null,
  }));
  await expect(call()).rejects.toThrow("identity changed");
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.from.mock.calls.map(([table]) => table)).toEqual(["workspace_invites", "profiles"]);
});
it("completes the exact recipient through one atomic RPC before releasing account access", async () => {
  expect(await call()).toEqual({ ok: true, email: "recipient@example.test" });
  expect(mocks.rpc.mock.calls).toEqual([
    ["workspace_invite_identity_preflight", { p_token: token }],
    ["migration_p2_gate", undefined],
    [
      "workspace_invite_identity_complete",
      { p_token: token, p_user: "recipient", p_default_role: "canonical-role" },
    ],
    ["migration_p2_gate", undefined],
  ]);
  expect(mocks.update).toHaveBeenCalledWith("recipient", { ban_duration: "none" });
  expect(mocks.rpc.mock.invocationCallOrder[2]).toBeLessThan(
    mocks.update.mock.invocationCallOrder[0],
  );
});
it("returns a safe review reason before exposing account existence for an invalid identity invite", async () => {
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  const result = await (lookupInviteByToken as unknown as (args: unknown) => Promise<unknown>)({
    data: { token },
  });
  expect(result).toEqual({ valid: false, reason: "identity_review" });
  expect(mocks.list).not.toHaveBeenCalled();
  expect(mocks.from.mock.calls.map(([table]) => table)).toEqual(["workspace_invites"]);
});
it.each([null, "2026-01-01T00:00:00Z"])(
  "requires control of every existing account, including last_sign_in_at=%s, without resetting its password",
  async (lastSignIn) => {
    mocks.list.mockResolvedValue({
      data: {
        users: [{ id: "recipient", email: "recipient@example.test", last_sign_in_at: lastSignIn }],
      },
      error: null,
    });
    mocks.signIn.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid fixture credentials" },
    });
    await expect(call()).rejects.toThrow("Esqueci minha senha");
    expect(mocks.signIn).toHaveBeenCalledWith({
      email: "recipient@example.test",
      password: "fixture-password-only",
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "workspace_invite_identity_preflight",
    ]);
  },
);
it("rejects an authentication result for another account before any membership or identity mutation", async () => {
  mocks.list.mockResolvedValue({
    data: { users: [{ id: "recipient", email: "recipient@example.test", last_sign_in_at: null }] },
    error: null,
  });
  mocks.signIn.mockResolvedValue({ data: { user: { id: "different-account" } }, error: null });
  await expect(call()).rejects.toThrow("Esta conta já existe");
  expect(mocks.profile).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});
it("accepts an existing account only after real authentication and never writes its password or confirms its email", async () => {
  mocks.list.mockResolvedValue({
    data: { users: [{ id: "recipient", email: "recipient@example.test", last_sign_in_at: null }] },
    error: null,
  });
  expect(await call()).toEqual({ ok: true, email: "recipient@example.test" });
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  expect(mocks.update.mock.calls).toEqual([["recipient", { ban_duration: "none" }]]);
  expect(mocks.signIn.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.profile.mock.invocationCallOrder[0],
  );
});

it("closed auth administration gate refuses account creation and preserves invitation", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name !== "migration_p2_gate",
    error: null,
  }));
  await expect(call()).rejects.toThrow("temporariamente indisponível");
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.profile).not.toHaveBeenCalled();
});
