import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  mode: "allowed" as "allowed" | "missing" | "deny" | "foreign" | "inactive",
  middlewares: [] as Array<[string, string]>,
  filters: [] as Array<[string, unknown]>,
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (input: unknown) => unknown = (input) => input;
    let mw: unknown[] = [];
    const chain = {
      middleware: (m: unknown[]) => ((mw = m), chain),
      inputValidator: (fn: typeof validate) => ((validate = fn), chain),
      handler:
        (fn: (input: unknown) => unknown) =>
        async (input: { data?: unknown; context: unknown }) => {
          for (const m of mw as Array<{ check: () => void }>) m.check();
          return fn({ ...input, data: validate(input.data) });
        },
    };
    return chain;
  },
}));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: (resource: string, action: string) => {
    state.middlewares.push([resource, action]);
    return {
      check: () => {
        if (state.mode === "missing" || state.mode === "deny" || state.mode === "inactive")
          throw new Error("Sem permissão");
      },
    };
  },
}));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: async () => "wk" }));

import { setProjectArchived } from "@/lib/projects/archive.functions";

const P = "11111111-1111-4111-8111-111111111111";
function ctx() {
  const q: Record<string, unknown> = {};
  Object.assign(q, {
    update: () => q,
    eq: (col: string, v: unknown) => (state.filters.push([col, v]), q),
    select: () => q,
    // RLS de outro workspace devolve zero linhas
    maybeSingle: () =>
      Promise.resolve({
        data: state.mode === "foreign" ? null : { id: P, archived_at: "x" },
        error: null,
      }),
  });
  return { supabase: { from: () => q }, userId: "u1" } as never;
}
const call = () => setProjectArchived({ data: { id: P, archived: true }, context: ctx() } as never);

beforeEach(() => {
  state.mode = "allowed";
  state.filters = [];
});

it("arquiva projeto do workspace ativo com permissão de alterar", async () => {
  await expect(call()).resolves.toMatchObject({ id: P });
  expect(state.filters).toContainEqual(["workspace_id", "wk"]);
  expect(state.middlewares).toContainEqual(["techprojects.projects", "update"]);
});
it("arquivar: nega sem a chave techprojects.projects.update", async () => {
  state.mode = "missing";
  await expect(call()).rejects.toThrow("Sem permissão");
});
it("arquivar: nega com deny explícito", async () => {
  state.mode = "deny";
  await expect(call()).rejects.toThrow("Sem permissão");
});
it("arquivar: nega projeto de outro workspace", async () => {
  state.mode = "foreign";
  await expect(call()).rejects.toThrow("Sem permissão para arquivar este projeto.");
});
it("arquivar: nega membro inativo", async () => {
  state.mode = "inactive";
  await expect(call()).rejects.toThrow("Sem permissão");
});
