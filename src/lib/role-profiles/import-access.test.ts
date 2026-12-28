import { expect, it, vi } from "vitest";
import { runRoleProfileImport } from "./import.server";
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({ insert: async () => ({}) }) },
}));
vi.mock("./service.server", () => ({
  PERM: { create: "techsales.role_profiles.create.workspace" },
  BUCKET: "private",
}));
vi.mock("@/lib/import/document-source.server", () => ({
  prepareSource: async () => ({ hash: "test", sourceKind: "text" }),
}));
async function scenario(grant: boolean, deny: boolean, active: boolean, foreign: boolean) {
  const from = vi.fn((table: string) => {
    const q = {
      select: () => q,
      eq: (k: string, v: string) => {
        if (k === "workspace_id") expect(v).toBe("wk");
        return q;
      },
      maybeSingle: async () => ({
        data:
          table === "deals"
            ? foreign
              ? null
              : { id: "deal" }
            : { id: "imp", status: "ready", result: {} },
      }),
    };
    return q;
  });
  const rpc = vi.fn(async (name: string, args: unknown) => {
    expect(name).toBe("user_has_permission");
    expect(args).toEqual({
      _user_id: "user",
      _workspace_id: "wk",
      _permission_key: "techsales.role_profiles.create.workspace",
    });
    return { data: grant && !deny && active, error: null };
  });
  const result = runRoleProfileImport(
    { userId: "user", workspaceId: "wk", supabase: { from, rpc } } as never,
    { dealId: "deal", kind: "text", text: "test" } as never,
    () => {},
    new AbortController().signal,
  );
  if (!grant || deny || !active) {
    await expect(result).rejects.toMatchObject({ status: 403 });
    expect(from).not.toHaveBeenCalled();
  } else if (foreign) {
    await expect(result).rejects.toThrow("Negócio");
    expect(from).toHaveBeenCalledTimes(1);
  } else await expect(result).resolves.toMatchObject({ reused: true });
  return from.mock.calls.map(([table]) => table);
}
it("role import allowed", async () => {
  expect(await scenario(true, false, true, false)).toEqual(["deals", "deal_role_profile_imports"]);
});
it("role import missing permission", async () => {
  expect(await scenario(false, false, true, false)).toEqual([]);
});
it("role import explicit deny", async () => {
  expect(await scenario(true, true, true, false)).toEqual([]);
});
it("role import foreign workspace", async () => {
  expect(await scenario(true, false, true, true)).toEqual(["deals"]);
});
it("role import inactive member", async () => {
  expect(await scenario(true, false, false, false)).toEqual([]);
});
