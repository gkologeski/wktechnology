import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  mode: "allowed" as "allowed" | "missing" | "deny" | "foreign" | "inactive",
  calls: [] as Array<[string, unknown]>,
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (input: unknown) => unknown = (input) => input;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof validate) => ((validate = fn), chain),
      handler:
        (fn: (input: unknown) => unknown) => async (input: { data?: unknown; context: unknown }) =>
          fn({ ...input, data: validate(input.data) }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: async () => {
    if (state.mode === "inactive") throw new Error("Sem permissão para mesclar.");
    return "wk";
  },
}));

import { mergeRecords } from "@/lib/merge/merge.functions";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
// record_merge_apply (banco) decide: admin ativo ou chave techsales.<cadastro>.merge.workspace,
// deny prevalece, mesmo workspace e membership ativo.
function ctx() {
  return {
    supabase: {
      rpc: (fn: string, args: unknown) => {
        state.calls.push([fn, args]);
        if (fn === "record_merge_can")
          return Promise.resolve({
            data: state.mode === "allowed" || state.mode === "foreign",
            error: null,
          });
        if (state.mode === "allowed") return Promise.resolve({ data: "m1", error: null });
        const message =
          state.mode === "foreign"
            ? "Os registros pertencem a workspaces diferentes."
            : "Sem permissão para mesclar.";
        return Promise.resolve({ data: null, error: { message } });
      },
    },
    userId: "u1",
  } as never;
}
const call = (fields: string[] = ["email"]) =>
  mergeRecords({
    data: { entity: "contacts", primaryId: A, secondaryId: B, fields },
    context: ctx(),
  } as never);

beforeEach(() => {
  state.mode = "allowed";
  state.calls = [];
});

it("mesclar: permite com a chave de mesclar no workspace ativo", async () => {
  await expect(call()).resolves.toEqual({ mergeId: "m1" });
  expect(state.calls[1]).toEqual([
    "record_merge_apply",
    { p_entity: "contacts", p_primary: A, p_secondary: B, p_fields: ["email"] },
  ]);
});
it("mesclar: nega sem a chave techsales.contacts.merge", async () => {
  state.mode = "missing";
  await expect(call()).rejects.toThrow("Sem permissão para mesclar.");
});
it("mesclar: nega com deny explícito", async () => {
  state.mode = "deny";
  await expect(call()).rejects.toThrow("Sem permissão para mesclar.");
});
it("mesclar: nega registros de outro workspace", async () => {
  state.mode = "foreign";
  await expect(call()).rejects.toThrow("workspaces diferentes");
});
it("mesclar: nega membro inativo", async () => {
  state.mode = "inactive";
  await expect(call()).rejects.toThrow("Sem permissão para mesclar.");
});
it("mesclar: recusa campo fora da lista sem chamar o banco", async () => {
  await expect(call(["owner_id"])).rejects.toThrow("Campo não pode ser mesclado.");
  expect(state.calls).toHaveLength(0);
});
