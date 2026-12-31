import { vi, it, expect, afterEach } from "vitest";
import { supabaseForUser } from "../mcp/supabase";
import {
  importPeopleFromPublicSheet,
  reimportBrokenAttachments,
} from "../people/import-forms.functions";
const t = vi.hoisted(() => ({
  create: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(() => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { active_workspace_id: "wk" } }) }),
    }),
  })),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: t.create }));
vi.mock("@/lib/migration/maintenance96.server", () => ({ maintenanceFetch: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({ insert: vi.fn() }) },
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({
      inputValidator: () => ({
        handler:
          (fn: any) =>
          ({ data }: any) =>
            fn({ data, context: { userId: "u", supabase: t } }),
      }),
    }),
  }),
}));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it.each([null, "   "])("rejects missing caller %s", (token) => {
  expect(() => supabaseForUser({ getToken: () => token } as never)).toThrow();
  expect(t.create).not.toHaveBeenCalled();
});
it("preserves caller identity", () => {
  vi.stubEnv("SUPABASE_URL", "http://localhost").stubEnv("SUPABASE_PUBLISHABLE_KEY", "fake");
  supabaseForUser({ getToken: () => "fixture" } as never);
  expect(t.create.mock.calls[0][2].global.headers.Authorization).toBe("Bearer fixture");
});
for (const [name, run] of [
  ["import", importPeopleFromPublicSheet],
  ["repair", reimportBrokenAttachments],
] as const) {
  it("denies " + name + " before document access", async () => {
    vi.stubGlobal("fetch", vi.fn());
    t.rpc.mockResolvedValue({ data: false });
    if (name === "repair") t.rpc.mockResolvedValueOnce({ data: true });
    await expect(run({ data: {} as never })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(t.rpc).toHaveBeenCalledTimes(name === "repair" ? 2 : 1);
    expect(t.from.mock.calls).toEqual([["profiles"]]);
    expect(fetch).not.toHaveBeenCalled();
  });
}
