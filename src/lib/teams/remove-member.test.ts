import { beforeEach, describe, expect, it, vi } from "vitest";

const ACTOR_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";
const TARGET_ID = "33333333-3333-4333-8333-333333333333";
const WORKSPACE_ID = "44444444-4444-4444-8444-444444444444";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  access: vi.fn(),
  ops: [] as string[],
  memberDeleteResult: {
    data: [{ user_id: "22222222-2222-4222-8222-222222222222" }],
    error: null,
  } as {
    data: unknown;
    error: unknown;
  },
  reassignTargetFound: true,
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

import { removeTeamMember } from "../teams.functions";

const callRemove = (data: { member_user_id: string; reassign_to?: string | null }) =>
  (removeTeamMember as unknown as (args: unknown) => Promise<{ ok: boolean; reassigned: number }>)({
    data,
    context: { userId: ACTOR_ID, supabase: {} },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ops.length = 0;
  mocks.memberDeleteResult = { data: [{ user_id: MEMBER_ID }], error: null };
  mocks.reassignTargetFound = true;
  mocks.access.mockResolvedValue(undefined);

  mocks.from.mockImplementation((table: string) => {
    let eqUserId: string | undefined;
    const query = {
      select: () => query,
      eq: (col: string, val: string) => {
        if (col === "user_id") eqUserId = val;
        return query;
      },
      limit: () => query,
      maybeSingle: async () => {
        if (table === "platform_admins") return { data: null, error: null };
        if (table === "profiles")
          return { data: { active_workspace_id: WORKSPACE_ID }, error: null };
        if (table === "workspace_members") {
          if (eqUserId === TARGET_ID) {
            return {
              data: mocks.reassignTargetFound ? { user_id: TARGET_ID } : null,
              error: null,
            };
          }
          return {
            data: { workspace_id: WORKSPACE_ID, role: "admin", status: "active" },
            error: null,
          };
        }
        return { data: { id: WORKSPACE_ID, created_by: ACTOR_ID }, error: null };
      },
      delete: () => ({
        match: (criteria: Record<string, unknown>) => ({
          select: async (col: string) => {
            mocks.ops.push(`delete:${table}:${col}:${String(criteria["user_id"])}`);
            return mocks.memberDeleteResult;
          },
        }),
        eq: () => ({
          eq: async () => {
            mocks.ops.push(`cleanup:${table}`);
            return { error: null };
          },
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: async () => {
            mocks.ops.push(`reassign:${table}`);
            return { count: 1, error: null };
          },
        }),
      }),
    };
    return query;
  });
});

describe("removeTeamMember", () => {
  it("deletes workspace_members returning user_id before reassigning CRM records", async () => {
    const res = await callRemove({ member_user_id: MEMBER_ID, reassign_to: TARGET_ID });

    expect(res).toEqual({ ok: true, reassigned: 4 });
    expect(mocks.ops).toEqual([
      `delete:workspace_members:user_id:${MEMBER_ID}`,
      "reassign:contacts",
      "reassign:companies",
      "reassign:leads",
      "reassign:deals",
      "cleanup:user_roles",
      "cleanup:team_members",
    ]);
  });

  it("does not reassign records when workspace_members deletion fails and wraps database error", async () => {
    mocks.memberDeleteResult = {
      data: null,
      error: { code: "23503", message: "violates foreign key constraint" },
    };

    await expect(callRemove({ member_user_id: MEMBER_ID, reassign_to: TARGET_ID })).rejects.toThrow(
      "Não é possível excluir este registro porque existem outros dados vinculados a ele.",
    );
    expect(mocks.ops).toEqual([`delete:workspace_members:user_id:${MEMBER_ID}`]);
  });

  it("does not reassign records when member does not belong to active workspace", async () => {
    mocks.memberDeleteResult = { data: [], error: null };

    await expect(callRemove({ member_user_id: MEMBER_ID, reassign_to: null })).rejects.toThrow(
      "Membro não encontrado neste workspace.",
    );
    expect(mocks.ops).toEqual([`delete:workspace_members:user_id:${MEMBER_ID}`]);
  });

  it("blocks unauthorized, denied or inactive callers before touching any table", async () => {
    mocks.access.mockRejectedValueOnce(new Error("Sem permissão para gerenciar membros."));

    await expect(callRemove({ member_user_id: MEMBER_ID, reassign_to: null })).rejects.toThrow(
      "Sem permissão para gerenciar membros.",
    );
    expect(mocks.ops).toEqual([]);
  });

  it("refuses self-removal and reassignment outside workspace", async () => {
    await expect(callRemove({ member_user_id: ACTOR_ID, reassign_to: null })).rejects.toThrow(
      "Você não pode remover a si mesmo.",
    );

    mocks.reassignTargetFound = false;
    await expect(callRemove({ member_user_id: MEMBER_ID, reassign_to: TARGET_ID })).rejects.toThrow(
      "Membro de destino não pertence ao workspace.",
    );
    expect(mocks.ops).toEqual([]);
  });
});
