import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  allowed: true,
  keys: true,
  deny: false,
  active: true,
  foreign: false,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (input: unknown) => unknown = (input) => input;
    const chain = {
      middleware: () => chain,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return chain;
      },
      handler: (fn: (input: unknown) => unknown) => (input: { data: unknown; context: unknown }) =>
        fn({ ...input, data: validate(input.data) }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: async () => "wk" }));
import { listProjectLists } from "./project-lists.functions";

function context() {
  const filters: Record<string, unknown> = {};
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters[column] = value;
      return query;
    },
    is: () => query,
    order: () => query,
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [{ id: "list-1", name: "QA" }], error: null }).then(resolve),
  };
  const from = vi.fn(() => query);
  return {
    filters,
    from,
    userId: "qa",
    supabase: {
      from,
      rpc: vi.fn(async () =>
        state.keys && !state.deny && state.active && !state.foreign
          ? { data: "wk", error: null }
          : { data: null, error: { code: "42501", message: "Sem permissão" } },
      ),
    },
  };
}
const invoke = listProjectLists as unknown as (input: unknown) => Promise<unknown>;
beforeEach(() => Object.assign(state, { keys: true, deny: false, active: true, foreign: false }));
it("project lists allows active authorized user and scopes workspace plus project", async () => {
  const ctx = context();
  expect(
    await invoke({ data: { projectId: "22222222-2222-4222-8222-222222222222" }, context: ctx }),
  ).toEqual([{ id: "list-1", name: "QA" }]);
  expect(ctx.filters).toEqual({
    workspace_id: "wk",
    project_id: "22222222-2222-4222-8222-222222222222",
  });
});
it("project lists denies missing permission before querying", async () => {
  state.keys = false;
  const ctx = context();
  expect(
    await invoke({ data: { projectId: "22222222-2222-4222-8222-222222222222" }, context: ctx }),
  ).toEqual([]);
  expect(ctx.from).not.toHaveBeenCalled();
});
it("project lists denies explicit deny before querying", async () => {
  state.deny = true;
  const ctx = context();
  expect(
    await invoke({ data: { projectId: "22222222-2222-4222-8222-222222222222" }, context: ctx }),
  ).toEqual([]);
  expect(ctx.from).not.toHaveBeenCalled();
});
it("project lists denies foreign workspace before querying", async () => {
  state.foreign = true;
  const ctx = context();
  expect(
    await invoke({ data: { projectId: "22222222-2222-4222-8222-222222222222" }, context: ctx }),
  ).toEqual([]);
  expect(ctx.from).not.toHaveBeenCalled();
});
it("project lists denies inactive member before querying", async () => {
  state.active = false;
  const ctx = context();
  expect(
    await invoke({ data: { projectId: "22222222-2222-4222-8222-222222222222" }, context: ctx }),
  ).toEqual([]);
  expect(ctx.from).not.toHaveBeenCalled();
});
