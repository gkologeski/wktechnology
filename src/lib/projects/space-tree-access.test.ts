import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  spaces: true,
  projects: true,
  folders: true,
  lists: true,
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
      handler: (fn: (input: unknown) => unknown) => (input: { data?: unknown; context: unknown }) =>
        fn({ ...input, data: validate(input.data) }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: () => ({}),
}));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: async () => "wk" }));
vi.mock("@/lib/access-control/work-cost-projection", () => ({
  workCostTable: (db: { from: (t: string) => unknown }, table: string) => db.from(table),
}));

import { createList, listSpaceTree } from "@/lib/project-hierarchy.functions";
import { createProject } from "@/lib/projects.functions";

function makeContext() {
  const queriedTables: string[] = [];
  const filtersByTable: Record<string, Record<string, unknown>> = {};
  const from = vi.fn((table: string) => {
    queriedTables.push(table);
    const filters: Record<string, unknown> = {};
    filtersByTable[table] = filters;
    const sampleByTable: Record<string, unknown[]> = {
      project_spaces: [{ id: "sp-1", name: "OutSourcing", color: null }],
      project_folders: [{ id: "fd-1", name: "Clientes", space_id: "sp-1" }],
      projects: [
        { id: "pr-1", name: "OS - Citel", status: "active", space_id: "sp-1", folder_id: null },
      ],
      project_lists: [
        {
          id: "ls-1",
          name: "Geral",
          space_id: "sp-1",
          folder_id: null,
          project_id: "pr-1",
          projects: { id: "pr-1", name: "OS - Citel" },
        },
      ],
    };
    const q = {
      select: () => q,
      eq: (col: string, val: unknown) => {
        filters[col] = val;
        return q;
      },
      is: () => q,
      order: () => q,
      limit: () => q,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: sampleByTable[table] ?? [], error: null }).then(resolve),
    };
    return q;
  });
  const rpc = vi.fn(async (_fn: string, args: { r?: string }) => {
    if (state.deny || !state.active || state.foreign) {
      return { data: null, error: { code: "42501", message: "Sem permissão" } };
    }
    const map: Record<string, boolean> = {
      "techprojects.spaces": state.spaces,
      "techprojects.projects": state.projects,
      "techprojects.folders": state.folders,
      "techprojects.lists": state.lists,
    };
    const ok = args.r ? Boolean(map[args.r]) : false;
    return ok
      ? { data: "wk", error: null }
      : { data: null, error: { code: "42501", message: "Sem permissão" } };
  });
  return { queriedTables, filtersByTable, from, userId: "qa", supabase: { from, rpc } };
}

const invokeTree = listSpaceTree as unknown as (input: {
  data?: unknown;
  context: unknown;
}) => Promise<{
  spaces: unknown[];
  folders: unknown[];
  projects: unknown[];
  lists: unknown[];
}>;

beforeEach(() =>
  Object.assign(state, {
    spaces: true,
    projects: true,
    folders: true,
    lists: true,
    deny: false,
    active: true,
    foreign: false,
  }),
);

it("listSpaceTree allows active authorized user and scopes every resource to active workspace", async () => {
  const ctx = makeContext();
  const result = await invokeTree({ context: ctx });
  expect(result.spaces).toHaveLength(1);
  expect(result.projects).toHaveLength(1);
  expect(result.lists).toHaveLength(1);
  expect(ctx.filtersByTable.project_spaces?.workspace_id).toBe("wk");
  expect(ctx.filtersByTable.projects?.workspace_id).toBe("wk");
  expect(ctx.filtersByTable.project_lists?.workspace_id).toBe("wk");
});

it("listSpaceTree denies user without space or project key before querying", async () => {
  state.spaces = false;
  state.projects = false;
  const ctx = makeContext();
  expect(await invokeTree({ context: ctx })).toEqual({
    spaces: [],
    folders: [],
    projects: [],
    lists: [],
  });
  expect(ctx.from).not.toHaveBeenCalled();
});

it("listSpaceTree denies explicit deny before querying", async () => {
  state.deny = true;
  const ctx = makeContext();
  expect(await invokeTree({ context: ctx })).toEqual({
    spaces: [],
    folders: [],
    projects: [],
    lists: [],
  });
  expect(ctx.from).not.toHaveBeenCalled();
});

it("listSpaceTree denies foreign workspace before querying", async () => {
  state.foreign = true;
  const ctx = makeContext();
  expect(await invokeTree({ context: ctx })).toEqual({
    spaces: [],
    folders: [],
    projects: [],
    lists: [],
  });
  expect(ctx.from).not.toHaveBeenCalled();
});

it("listSpaceTree denies inactive member before querying", async () => {
  state.active = false;
  const ctx = makeContext();
  expect(await invokeTree({ context: ctx })).toEqual({
    spaces: [],
    folders: [],
    projects: [],
    lists: [],
  });
  expect(ctx.from).not.toHaveBeenCalled();
});

it("ver um espaço não concede leitura de projetos sem permissão de projetos", async () => {
  state.spaces = true;
  state.projects = false;
  const ctx = makeContext();
  const result = await invokeTree({ context: ctx });
  expect(result.spaces).toHaveLength(1);
  expect(result.projects).toEqual([]);
  expect(ctx.queriedTables).not.toContain("projects");
});

it("rejeita criação de projeto sem espaço e criação de lista sem projeto", () => {
  const invokeCreateProject = createProject as unknown as (input: unknown) => unknown;
  const invokeCreateList = createList as unknown as (input: unknown) => unknown;
  expect(() =>
    invokeCreateProject({ data: { name: "Sem espaço" }, context: makeContext() }),
  ).toThrow();
  expect(() =>
    invokeCreateList({
      data: { spaceId: "11111111-1111-4111-8111-111111111111", name: "Lista solta" },
      context: makeContext(),
    }),
  ).toThrow();
});
