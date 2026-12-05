import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  access: vi.fn(),
  scope: vi.fn(),
  eqs: [] as Array<[string, string, unknown]>,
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
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock("@/lib/teams/unlinked.server", () => ({ assertWorkspaceAdmin: mocks.access }));
import {
  inviteTeamMember,
  listTeamMembers,
  listWorkspaceJobRoles,
  listWorkspacePermissionSets,
} from "../teams.functions";
const client = {};
const call = (fn: unknown, data?: unknown) =>
  (fn as (args: unknown) => Promise<unknown>)({
    data,
    context: { userId: "actor", supabase: client },
  });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.eqs.length = 0;
  mocks.access.mockResolvedValue(undefined);
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: (col: string, val: unknown) => {
        mocks.eqs.push([table, col, val]);
        return query;
      },
      limit: () => query,
      in: () => query,
      order: () => query,
      or: (scope: string) => {
        mocks.scope(table, scope);
        return query;
      },
      maybeSingle: async () => ({
        error: null,
        data:
          table === "platform_admins"
            ? null
            : table === "profiles"
              ? { active_workspace_id: "workspace" }
              : table === "workspace_members"
                ? { workspace_id: "workspace", role: "member", status: "active" }
                : { id: "workspace", created_by: "creator" },
      }),
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return query;
  });
});
it.each([
  ["job_roles", listWorkspaceJobRoles],
  ["permission_sets", listWorkspacePermissionSets],
] as const)(
  "consults %s with the separate read boundary and only local/global catalogue entries",
  async (table, handler) => {
    await expect(call(handler)).resolves.toEqual([]);
    expect(mocks.access).toHaveBeenCalledWith("workspace", "actor", client, "read");
    expect(mocks.scope).toHaveBeenCalledWith(
      table,
      "workspace_id.eq.workspace,and(is_system.eq.true,workspace_id.is.null)",
    );
  },
);
it("does not query permission-set contents if the read boundary is denied", async () => {
  mocks.access.mockRejectedValue(new Error("View denied"));
  await expect(call(listWorkspacePermissionSets)).rejects.toThrow("View denied");
  expect(mocks.from.mock.calls.some(([table]) => table === "permission_sets")).toBe(false);
});
it("keeps invitation creation on the mutation boundary", async () => {
  mocks.access.mockRejectedValue(new Error("Manage denied"));
  await expect(
    call(inviteTeamMember, { email: "fixture@example.test", role: "member" }),
  ).rejects.toThrow("Manage denied");
  expect(mocks.access).toHaveBeenCalledWith("workspace", "actor", client, "mutate");
});
it("filters workspace_members by status='active' when requested by the members list", async () => {
  await expect(call(listTeamMembers, { status: "active" })).resolves.toEqual([]);
  expect(mocks.access).toHaveBeenCalledWith("workspace", "actor", client, "read");
  expect(mocks.eqs).toContainEqual(["workspace_members", "status", "active"]);
});
it("filters workspace_members by status='inactive' when inactive members are requested on demand", async () => {
  await expect(call(listTeamMembers, { status: "inactive" })).resolves.toEqual([]);
  expect(mocks.access).toHaveBeenCalledWith("workspace", "actor", client, "read");
  expect(mocks.eqs).toContainEqual(["workspace_members", "status", "inactive"]);
});
it("returns all statuses without filtering by status when status='all' is requested", async () => {
  await expect(call(listTeamMembers, { status: "all" })).resolves.toEqual([]);
  expect(mocks.access).toHaveBeenCalledWith("workspace", "actor", client, "read");
  expect(mocks.eqs.some(([table, col]) => table === "workspace_members" && col === "status")).toBe(
    false,
  );
});
it("does not query workspace_members when the read boundary is denied on listTeamMembers", async () => {
  mocks.access.mockRejectedValue(new Error("View denied"));
  await expect(call(listTeamMembers, { status: "active" })).rejects.toThrow("View denied");
  expect(mocks.eqs.some(([table, col]) => table === "workspace_members" && col === "status")).toBe(
    false,
  );
});
