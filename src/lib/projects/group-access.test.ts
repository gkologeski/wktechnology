import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  mode: "allowed" as "allowed" | "missing" | "deny" | "foreign" | "inactive",
  middlewares: [] as Array<[string, string]>,
  inserted: [] as unknown[],
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (input: unknown) => unknown = (input) => input;
    let mw: unknown[] = [];
    const chain = {
      middleware: (m: unknown[]) => {
        mw = m;
        return chain;
      },
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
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

import {
  addProjectGroupAccess,
  removeProjectGroupAccess,
} from "@/lib/projects/group-access.functions";

const P = "11111111-1111-4111-8111-111111111111";
const G = "22222222-2222-4222-8222-222222222222";

function ctx() {
  const q: Record<string, unknown> = {};
  Object.assign(q, {
    insert: (row: unknown) => {
      state.inserted.push(row);
      return Promise.resolve(
        state.mode === "foreign"
          ? {
              error: { code: "42501", message: "Grupo e projeto precisam ser do mesmo workspace." },
            }
          : { error: null },
      );
    },
    delete: () => q,
    eq: () => q,
    select: () =>
      Promise.resolve({ data: state.mode === "allowed" ? [{ id: "x" }] : [], error: null }),
  });
  return { supabase: { from: () => q }, userId: "u1" } as never;
}

beforeEach(() => {
  state.mode = "allowed";
  state.inserted = [];
});

it("adiciona grupo quando o usuário pode gerenciar membros no workspace ativo", async () => {
  await expect(
    addProjectGroupAccess({
      data: { projectId: P, groupId: G, role: "viewer" },
      context: ctx(),
    } as never),
  ).resolves.toEqual({ ok: true });
  expect(state.inserted[0]).toMatchObject({ workspace_id: "wk", project_id: P, group_id: G });
  expect(state.middlewares).toContainEqual(["techprojects.members", "manage"]);
});

it("nega sem a chave techprojects.members.manage", async () => {
  state.mode = "missing";
  await expect(
    addProjectGroupAccess({
      data: { projectId: P, groupId: G, role: "viewer" },
      context: ctx(),
    } as never),
  ).rejects.toThrow("Sem permissão");
  expect(state.inserted).toHaveLength(0);
});

it("nega com deny explícito", async () => {
  state.mode = "deny";
  await expect(
    removeProjectGroupAccess({ data: { id: P }, context: ctx() } as never),
  ).rejects.toThrow();
});

it("nega grupo ou projeto de outro workspace", async () => {
  state.mode = "foreign";
  await expect(
    addProjectGroupAccess({
      data: { projectId: P, groupId: G, role: "manager" },
      context: ctx(),
    } as never),
  ).rejects.toThrow("mesmo workspace");
});

it("nega membro inativo", async () => {
  state.mode = "inactive";
  await expect(
    addProjectGroupAccess({
      data: { projectId: P, groupId: G, role: "viewer" },
      context: ctx(),
    } as never),
  ).rejects.toThrow("Sem permissão");
});
