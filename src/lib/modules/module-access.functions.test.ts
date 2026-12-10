import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ workspace: "workspace-a" }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b: any = { middleware: () => b, handler: (fn: any) => fn };
    return b;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: async () => state.workspace,
}));
import { getMyModuleAccess } from "./module-access.functions";
function fixture(
  options: { active?: boolean; keys?: string[]; admin?: boolean; licensed?: boolean } = {},
) {
  const db = {
    rpc: vi.fn(async (fn: string, args: any) => ({
      data:
        fn === "is_workspace_member"
          ? options.active !== false && args._workspace === "workspace-a"
          : fn === "is_workspace_admin_v2"
            ? options.admin === true
            : (options.keys ?? ["techfinance.entries.view.own"]),
      error: null,
    })),
    from: vi.fn(() => ({
      select: () => ({
        eq: async () => ({
          data: [{ module_id: "finance", enabled: options.licensed !== false }],
          error: null,
        }),
      }),
    })),
  };
  return {
    db,
    invoke: () => (getMyModuleAccess as any)({ context: { supabase: db, userId: "active-user" } }),
  };
}
beforeEach(() => {
  state.workspace = "workspace-a";
});
it("module access server allows an active member with a licensed effective module key", async () => {
  expect(await fixture().invoke()).toMatchObject({
    workspaceId: "workspace-a",
    allowed: ["finance"],
    unrestricted: false,
  });
});
it("module access server does not allow finance without a finance key", async () => {
  expect(
    (await fixture({ keys: ["techprojects.profitability.view.workspace"] }).invoke()).allowed,
  ).not.toContain("finance");
});
it("module access server keeps an effective finance deny closed", async () => {
  // Effective keys already exclude the denied grant; the server never reintroduces it.
  expect((await fixture({ keys: [] }).invoke()).allowed).not.toContain("finance");
});
it("module access server rejects membership in a different active workspace", async () => {
  state.workspace = "workspace-b";
  await expect(fixture().invoke()).rejects.toThrow(/sem vínculo ativo/);
});
it("module access server rejects inactive administrators before checking the bypass", async () => {
  const h = fixture({ active: false, admin: true });
  await expect(h.invoke()).rejects.toThrow(/sem vínculo ativo/);
  expect(h.db.rpc.mock.calls.some((c) => c[0] === "is_workspace_admin_v2")).toBe(false);
});
it("module access server does not allow finance when the workspace license is disabled", async () => {
  expect((await fixture({ licensed: false }).invoke()).allowed).not.toContain("finance");
});
