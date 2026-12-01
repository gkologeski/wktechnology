import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  required: vi.fn(),
  writes: [] as string[],
  invite: {} as Record<string, unknown>,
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
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/people/member-link-policy.server", () => ({
  requiresMemberPersonIdentity: mocks.required,
  assertLegacyInviteAllowed: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: mocks.from,
    auth: {
      admin: { getUserById: async () => ({ data: { user: { email: "recipient@example.test" } } }) },
    },
  },
}));
import { completeInviteProfile } from "../teams.functions";
const call = () =>
  (completeInviteProfile as unknown as (args: unknown) => Promise<unknown>)({
    data: { full_name: "Recipient", phone: "+5548999999999" },
    context: { userId: "recipient" },
  });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.writes.length = 0;
  mocks.required.mockResolvedValue(false);
  mocks.invite = {
    id: "invite",
    workspace_id: "workspace",
    role: "member",
    email: "recipient@example.test",
    expires_at: new Date(Date.now() + 3600000).toISOString(),
    accepted_at: null,
    hiring_engagement_id: null,
  };
  mocks.from.mockImplementation((table: string) => {
    const write = (kind: string) => {
      mocks.writes.push(table + ":" + kind);
      return query;
    };
    const query = {
      select: () => query,
      eq: () => query,
      ilike: () => query,
      is: () => query,
      order: () => query,
      upsert: () => write("upsert"),
      insert: () => write("insert"),
      update: () => write("update"),
      delete: () => write("delete"),
      maybeSingle: async () => ({
        data: table === "profiles" ? { active_workspace_id: "workspace" } : null,
        error: null,
      }),
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve({
          error: null,
          data: table === "workspace_invites" ? [mocks.invite] : [],
        }).then(resolve),
    };
    return query;
  });
});
it("does not activate or consume a mandatory-identity invite by matching an email during profile completion", async () => {
  mocks.required.mockResolvedValue(true);
  await expect(call()).rejects.toThrow("abra o link do convite");
  expect(mocks.writes).toEqual(["profiles:upsert"]);
});
it("preserves general legacy invitation completion for a workspace with policy off", async () => {
  expect(await call()).toEqual({ ok: true });
  expect(mocks.required).toHaveBeenCalledWith("workspace");
  expect(mocks.writes).toEqual([
    "profiles:upsert",
    "workspace_members:insert",
    "workspace_invites:update",
    "user_roles:delete",
    "user_roles:insert",
  ]);
});
it("never consumes governed hiring invitations through the legacy email path, even with policy off", async () => {
  mocks.invite.hiring_engagement_id = "governed-engagement";
  expect(await call()).toEqual({ ok: true });
  expect(mocks.required).not.toHaveBeenCalled();
  expect(mocks.writes).toEqual(["profiles:upsert"]);
});
