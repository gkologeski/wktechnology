import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import type { RunCtx, RunnableAction } from "./run-context";
const mocks = vi.hoisted(() => ({ guard: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/people/member-link-policy.server", () => ({
  assertLegacyInviteAllowed: mocks.guard,
}));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: mocks.rpc }));
vi.mock("../engine-shared.server", () => ({ renderTokens: (value: unknown) => value }));
vi.mock("@/lib/contracts/contract-create.server", () => ({ createContractShared: vi.fn() }));
import { handleHiringAction } from "./actions-hiring.server";
const ctx = (): RunCtx => ({
  workspaceId: "workspace",
  ownerId: "actor",
  entity: "people",
  entityId: "40000000-0000-4000-8000-000000000001",
  after: {},
  before: null,
  workflowId: "workflow",
});
const action = {
  type: "provision_workspace_user",
  email: "fixture@example.test",
  permission_set_id: "selected-set",
} as RunnableAction;
function fixture(
  status: string | undefined = "active",
  setWorkspace: string | null = "workspace",
  systemSet = false,
) {
  const writes: Record<string, unknown>[] = [];
  const from = vi.fn((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      limit: () => query,
      insert: (value: Record<string, unknown>) => {
        writes.push(value);
        return query;
      },
      maybeSingle: async () => ({
        error: null,
        data:
          table === "workspace_members"
            ? { role: "admin", status }
            : { id: "selected-set", workspace_id: setWorkspace, is_system: systemSet },
      }),
      single: async () => ({ data: { id: "invitation" }, error: null }),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [], count: 1, error: null }).then(resolve),
    };
    return query;
  });
  const rpc = vi.fn().mockResolvedValue({ data: 100, error: null });
  return { client: { from, rpc } as unknown as SupabaseClient, from, rpc, writes };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.guard.mockResolvedValue(undefined);
});
it("blocks legacy workflow invitations under mandatory identity before any person/account/invite side effect", async () => {
  const f = fixture();
  mocks.guard.mockRejectedValue(new Error("Use o convite por link em Membros"));
  await expect(handleHiringAction(f.client, action, ctx(), "now")).rejects.toThrow(
    "Use o convite por link em Membros",
  );
  expect(mocks.guard).toHaveBeenCalledWith("workspace");
  expect(f.from).not.toHaveBeenCalled();
  expect(f.rpc).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
});
it("preserves policy-off legacy preparation of one pending invitation without creating an auth account", async () => {
  const f = fixture();
  expect(await handleHiringAction(f.client, action, ctx(), "now")).toMatchObject({
    ok: true,
    detail: { invite_id: "invitation" },
  });
  expect(f.writes).toEqual([
    expect.objectContaining({
      workspace_id: "workspace",
      email: "fixture@example.test",
      invited_by: "actor",
      permission_set_id: "selected-set",
    }),
  ]);
  expect(f.from.mock.calls.some(([table]) => table === "people" || table === "profiles")).toBe(
    false,
  );
});
it.each(["inactive", "pending", ""])(
  'refuses a workflow inviter with non-active status "%s"',
  async (status) => {
    const f = fixture(status);
    await expect(handleHiringAction(f.client, action, ctx(), "now")).rejects.toThrow(
      "Somente administradores",
    );
    expect(f.writes).toEqual([]);
  },
);
it("rejects a system-marked permission set belonging to a different tenant", async () => {
  const f = fixture("active", "foreign-workspace", true);
  await expect(handleHiringAction(f.client, action, ctx(), "now")).rejects.toThrow(
    "Conjunto de permissões inválido",
  );
  expect(f.writes).toEqual([]);
});
it("preserves canonical governed hiring that already supplies the person instead of blocking its admission", async () => {
  const f = fixture();
  mocks.guard.mockRejectedValue(new Error("Legacy path blocked"));
  mocks.rpc.mockResolvedValue({
    handled: true,
    id: "hiring-invite",
    person_id: "explicit-person",
    engagement_id: "engagement",
  });
  const source = { ...ctx(), entity: "ats_applications" as const };
  expect(await handleHiringAction(f.client, action, source, "now")).toMatchObject({
    ok: true,
    detail: { origin: "integrated_hiring", person_id: "explicit-person" },
  });
  expect(mocks.guard).not.toHaveBeenCalled();
  expect(f.from).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
});
it("blocks an unhandled ATS fallback before it can create an identity-less invitation", async () => {
  const f = fixture();
  mocks.guard.mockRejectedValue(new Error("Legacy path blocked"));
  mocks.rpc.mockResolvedValue({ handled: false });
  await expect(
    handleHiringAction(f.client, action, { ...ctx(), entity: "ats_applications" }, "now"),
  ).rejects.toThrow("Legacy path blocked");
  expect(f.from).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
});
