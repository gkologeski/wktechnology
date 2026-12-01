import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  policy: vi.fn(),
  platform: vi.fn(),
  from: vi.fn(),
  list: vi.fn(),
  invite: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let parse: (x: unknown) => unknown = (x) => x;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof parse) => {
        parse = fn;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => (args: { data: unknown; context: unknown }) =>
        fn({ ...args, data: parse(args.data) }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: m.from,
    auth: { admin: { listUsers: m.list, inviteUserByEmail: m.invite } },
  },
}));
vi.mock("@/lib/people/member-link-policy.server", () => ({ assertLegacyInviteAllowed: m.policy }));
import { inviteUserToWorkspace } from "./platform-admin.functions";
const W = "10000000-0000-4000-8000-000000000001";
const U = "10000000-0000-4000-8000-000000000002";
const input = { workspace_id: W, email: "member@example.com", full_name: "Membro", role: "member" };
const invoke = () =>
  (inviteUserToWorkspace as unknown as (args: unknown) => Promise<unknown>)({
    data: input,
    context: { userId: U, supabase: {} },
  });
beforeEach(() => {
  vi.clearAllMocks();
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: m.platform };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  m.from.mockImplementation((table) => {
    if (table !== "platform_admins") throw new Error("Unexpected write/read: " + table);
    return query;
  });
  m.platform.mockResolvedValue({ data: { user_id: U }, error: null });
  m.policy.mockResolvedValue(undefined);
  m.list.mockRejectedValue(new Error("Legacy next stage reached"));
});
it("blocks the platform legacy invitation before any auth lookup or email when identity review is required", async () => {
  m.policy.mockRejectedValue(new Error("Use o convite por link em Membros"));
  await expect(invoke()).rejects.toThrow("Use o convite por link em Membros");
  expect(m.policy).toHaveBeenCalledExactlyOnceWith(W);
  expect(m.list).not.toHaveBeenCalled();
  expect(m.invite).not.toHaveBeenCalled();
});
it("keeps the legacy provisioning path available for workspaces without the new requirement", async () => {
  await expect(invoke()).rejects.toThrow("Legacy next stage reached");
  expect(m.policy).toHaveBeenCalledExactlyOnceWith(W);
  expect(m.list).toHaveBeenCalledTimes(1);
});
it("requires platform authority before inspecting another workspace's policy", async () => {
  m.platform.mockResolvedValue({ data: null, error: null });
  await expect(invoke()).rejects.toThrow("Acesso negado");
  expect(m.policy).not.toHaveBeenCalled();
  expect(m.list).not.toHaveBeenCalled();
});
