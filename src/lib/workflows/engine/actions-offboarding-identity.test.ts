import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import type { RunCtx, RunnableAction } from "./run-context";
const mocks = vi.hoisted(() => ({ workRpc: vi.fn() }));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: mocks.workRpc }));
vi.mock("../engine-shared.server", () => ({ renderTokens: (value: unknown) => value }));
import { handleOffboardingAction } from "./actions-offboarding.server";
const PERSON = "0c52b0f2-f64f-4ccc-9866-e23334b87bf8";
const USER = "356b887a-d405-4304-a386-4e1578250b25";
const ctx = {
  workspaceId: "workspace",
  ownerId: "actor",
  entity: "people",
  entityId: PERSON,
  after: {},
  before: null,
  vars: {},
  workflowId: "workflow",
} as RunCtx;
function fixture(profile: string | null, actorStatus = "active") {
  const writes: Array<{ table: string; kind: string; filters: Array<[string, unknown]> }> = [];
  const rpc = vi.fn().mockRejectedValue(new Error("No inferred identity lookup is allowed"));
  const from = vi.fn((table: string) => {
    const filters: Array<[string, unknown]> = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      is: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      update: () => {
        writes.push({ table, kind: "update", filters });
        return query;
      },
      delete: () => {
        writes.push({ table, kind: "delete", filters });
        return query;
      },
      maybeSingle: async () => ({
        error: null,
        data:
          table === "people"
            ? {
                id: PERSON,
                full_name: "Person",
                email: "reused@example.test",
                profile_id: profile,
                termination_date: "2026-11-30",
              }
            : filters.some(([key, value]) => key === "user_id" && value === "actor")
              ? { role: "admin", status: actorStatus }
              : { role: "member", status: "active" },
      }),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return query;
  });
  return { client: { from, rpc } as unknown as SupabaseClient, from, rpc, writes };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.workRpc.mockResolvedValue(null);
});
it.each(["revoke_access", "disconnect_integrations", "transfer_portfolio"])(
  "%s blocks an unlinked person instead of identifying or revoking a member by reused email",
  async (type) => {
    const f = fixture(null);
    await expect(
      handleOffboardingAction(f.client, { type } as RunnableAction, ctx, "now"),
    ).rejects.toThrow("Pessoa sem usuário vinculado");
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  },
);
it.each(["revoke_access", "disconnect_integrations", "transfer_portfolio"])(
  "%s refuses an inactive workflow administrator before any access mutation",
  async (type) => {
    const f = fixture(USER, "inactive");
    await expect(
      handleOffboardingAction(f.client, { type } as RunnableAction, ctx, "now"),
    ).rejects.toThrow("administradores do workspace");
    expect(f.writes).toEqual([]);
  },
);
it("revocation uses only the explicit person/account and scoped person-bound pending invitations", async () => {
  const f = fixture(USER);
  const result = await handleOffboardingAction(
    f.client,
    { type: "revoke_access" } as RunnableAction,
    ctx,
    "now",
  );
  expect(result).toMatchObject({ ok: true, detail: { user_id: USER, status: "inactive" } });
  expect(f.rpc).not.toHaveBeenCalled();
  expect(f.writes).toHaveLength(2);
  expect(f.writes[0]).toEqual({
    table: "workspace_invites",
    kind: "delete",
    filters: [
      ["workspace_id", "workspace"],
      ["person_id", PERSON],
      ["accepted_at", null],
    ],
  });
  expect(f.writes[1]).toEqual({
    table: "workspace_members",
    kind: "update",
    filters: [
      ["workspace_id", "workspace"],
      ["user_id", USER],
    ],
  });
  expect(f.writes.some((write) => write.table === "people")).toBe(false);
});
