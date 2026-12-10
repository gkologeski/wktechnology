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

import { moveProjectToSpace } from "@/lib/projects/move.functions";

const P = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
function ctx() {
  const q: Record<string, unknown> = {};
  Object.assign(q, {
    update: (patch: unknown) => (state.filters.push(["patch", patch]), q),
    eq: (col: string, v: unknown) => (state.filters.push([col, v]), q),
    select: () => q,
    // RLS de outro workspace devolve zero linhas
    maybeSingle: () =>
      Promise.resolve({
        data: state.mode === "foreign" ? null : { id: P, space_id: S, archived_at: null },
        error: null,
      }),
  });
  return { supabase: { from: () => q }, userId: "u1" } as never;
}
const call = () => moveProjectToSpace({ data: { id: P, spaceId: S }, context: ctx() } as never);

beforeEach(() => {
  state.mode = "allowed";
  state.filters = [];
});

it("move projeto do workspace ativo com permissão de alterar", async () => {
  await expect(call()).resolves.toMatchObject({ id: P });
  expect(state.filters).toContainEqual(["workspace_id", "wk"]);
  expect(state.filters).toContainEqual(["patch", { space_id: S, folder_id: null }]);
  expect(state.middlewares).toContainEqual(["techprojects.projects", "update"]);
});
it("mover: nega sem a chave techprojects.projects.update", async () => {
  state.mode = "missing";
  await expect(call()).rejects.toThrow("Sem permissão");
});
it("mover: nega com deny explícito", async () => {
  state.mode = "deny";
  await expect(call()).rejects.toThrow("Sem permissão");
});
it("mover: nega espaço/projeto de outro workspace", async () => {
  state.mode = "foreign";
  await expect(call()).rejects.toThrow("Espaço de destino não encontrado ou sem acesso.");
});
it("mover: nega membro inativo", async () => {
  state.mode = "inactive";
  await expect(call()).rejects.toThrow("Sem permissão");
});
