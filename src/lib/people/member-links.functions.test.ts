import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ workspace: vi.fn(), permission: vi.fn(), rpc: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (value: unknown) => unknown;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => (args: { data?: unknown; context: unknown }) =>
        fn({ ...args, data: validate(args.data) }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: m.workspace,
  assertPermission: m.permission,
}));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: m.rpc }));
import {
  getMemberPersonContext,
  setMemberPersonLink,
  setMemberPersonPolicy,
  MEMBER_PERSON_VIEW,
  MEMBER_PERSON_MANAGE,
} from "./member-links.functions";

const W = "10000000-0000-4000-8000-000000000001";
const U = "10000000-0000-4000-8000-000000000002";
const M = "10000000-0000-4000-8000-000000000003";
const P = "10000000-0000-4000-8000-000000000004";
const client = {};
const context = { supabase: client, userId: U };
const invoke = async (fn: unknown, data?: unknown) =>
  (fn as (args: { data?: unknown; context: typeof context }) => Promise<unknown>)({
    data,
    context,
  });
const input = {
  memberId: M,
  personId: P,
  expectedPerson: null,
  revision: 0,
  kind: "collaborator",
  reason: "Identidade conferida explicitamente pelo administrador.",
};
beforeEach(() => {
  vi.clearAllMocks();
  m.workspace.mockResolvedValue(W);
  m.permission.mockResolvedValue(undefined);
  m.rpc.mockResolvedValue({
    canManage: true,
    policyRequired: true,
    policyRevision: 1,
    links: [],
    people: [],
    members: [],
    history: [],
  });
});

it("reads through the authenticated active workspace rather than a supplied tenant", async () => {
  await invoke(getMemberPersonContext, { memberId: M, workspaceId: P, search: "  Aline  " });
  expect(m.workspace).toHaveBeenCalledExactlyOnceWith(client, U);
  expect(m.permission).toHaveBeenCalledExactlyOnceWith(client, U, W, MEMBER_PERSON_VIEW);
  expect(m.rpc).toHaveBeenCalledExactlyOnceWith(client, "member_person_context", {
    w: W,
    p_member: M,
    p_person: null,
    p_search: "Aline",
  });
});

it("checks identity read/manage and member administration before one CAS mutation", async () => {
  await invoke(setMemberPersonLink, input);
  expect(m.permission.mock.calls).toEqual([
    [client, U, W, MEMBER_PERSON_VIEW],
    [client, U, W, MEMBER_PERSON_MANAGE],
    [client, U, W, "system.members.manage.workspace"],
  ]);
  expect(m.rpc).toHaveBeenCalledExactlyOnceWith(client, "member_person_link_set", {
    w: W,
    p_member: M,
    p_person: P,
    p_kind: "collaborator",
    p_reason: input.reason,
    p_expected_person: null,
    p_revision: 0,
  });
});

it.each([MEMBER_PERSON_VIEW, MEMBER_PERSON_MANAGE, "system.members.manage.workspace"])(
  "does not invoke the mutation when %s is denied",
  async (denied) => {
    m.permission.mockImplementation(async (_client, _user, _workspace, key) => {
      if (key === denied) throw new Error("Permission denied");
    });
    await expect(invoke(setMemberPersonLink, input)).rejects.toThrow("Permission denied");
    expect(m.rpc).not.toHaveBeenCalled();
  },
);

it("does not read identity data when active-workspace resolution fails", async () => {
  m.workspace.mockRejectedValue(new Error("Workspace inactive"));
  await expect(invoke(getMemberPersonContext, {})).rejects.toThrow("Workspace inactive");
  expect(m.rpc).not.toHaveBeenCalled();
});

it("rejects missing audit reason and malformed revision before any operation", async () => {
  await expect(invoke(setMemberPersonLink, { ...input, reason: "" })).rejects.toThrow();
  await expect(invoke(setMemberPersonLink, { ...input, revision: -1 })).rejects.toThrow();
  expect(m.workspace).not.toHaveBeenCalled();
  expect(m.rpc).not.toHaveBeenCalled();
});

it("never retries a stale revision or disguises the SQL conflict as success", async () => {
  m.rpc.mockRejectedValue(new Error("Vínculo alterado. Atualize antes de confirmar."));
  await expect(invoke(setMemberPersonLink, input)).rejects.toThrow("Vínculo alterado");
  expect(m.rpc).toHaveBeenCalledTimes(1);
});

it("uses an explicit versioned policy RPC without changing users or roles", async () => {
  await invoke(setMemberPersonPolicy, { required: true, revision: 3, reason: input.reason });
  expect(m.permission.mock.calls).toEqual([
    [client, U, W, MEMBER_PERSON_VIEW],
    [client, U, W, MEMBER_PERSON_MANAGE],
    [client, U, W, "system.members.manage.workspace"],
  ]);
  expect(m.rpc).toHaveBeenCalledExactlyOnceWith(client, "member_person_policy_set", {
    w: W,
    p_required: true,
    p_expected_revision: 3,
    p_reason: input.reason,
  });
});
