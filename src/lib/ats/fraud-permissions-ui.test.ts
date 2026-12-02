import { beforeEach, expect, it, vi } from "vitest";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const m = vi.hoisted(() => ({
  loading: false,
  failed: false,
  workspace: "workspace",
  readOnly: false,
  scopeLoading: false,
  scopeError: false,
  grants: new Set<string>(),
  scope: { scope: "workspace", owner_ids: null as string[] | null, workspace_id: "workspace" },
  queries: [] as Array<Record<string, unknown>>,
  mutations: [] as Array<{ mutationFn: (value?: unknown) => unknown }>,
  rows: [
    {
      id: "own",
      owner_id: "actor",
      workspace_id: "workspace",
      kind: "manual",
      severity: "low",
      resolved: false,
      ats_candidates: { full_name: "Próprio" },
    },
    {
      id: "peer",
      owner_id: "peer",
      workspace_id: "workspace",
      kind: "manual",
      severity: "low",
      resolved: false,
      ats_candidates: { full_name: "Equipe" },
    },
    {
      id: "foreign",
      owner_id: "actor",
      workspace_id: "foreign",
      kind: "manual",
      severity: "low",
      resolved: false,
      ats_candidates: { full_name: "Outro workspace" },
    },
  ],
  list: vi.fn(),
  scan: vi.fn(),
  resolve: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: (options: { queryKey: string[] }) => {
    m.queries.push(options);
    return options.queryKey[0] === "fraud-flags"
      ? { data: m.rows, isPending: false, isError: false }
      : { data: m.scope, isPending: m.scopeLoading, isError: m.scopeError };
  },
  useMutation: (options: { mutationFn: (value?: unknown) => unknown }) => {
    m.mutations.push(options);
    return { mutate: vi.fn(), isPending: false, error: null };
  },
}));
vi.mock("@/lib/ats/fraud.functions", () => ({
  listCandidateFlags: m.list,
  scanCandidateFraud: m.scan,
  resolveCandidateFlag: m.resolve,
}));
vi.mock("@/lib/access-control/resource-scope.functions", () => ({ getResourceScope: vi.fn() }));
vi.mock("@/lib/access-control/hr-capabilities.functions", () => ({ getHrCapabilities: vi.fn() }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "actor" } }) }));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => ({ readOnly: m.readOnly }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    isLoading: m.loading,
    isError: m.failed,
    workspaceId: m.workspace,
    permissions: m.grants,
    refetch: vi.fn(),
    can: (key: string) => m.grants.has(key),
    canAny: (keys: string[]) => keys.some((key) => m.grants.has(key)),
    canAll: (keys: string[]) => keys.every((key) => m.grants.has(key)),
  }),
}));

import { Route } from "@/routes/_authenticated/fraud-flags";
const render = () =>
  renderToStaticMarkup(
    createElement(
      (Route as unknown as { options: { component: ComponentType } }).options.component,
    ),
  );
const resolveButtons = (html: string) => (html.match(/Marcar resolvido/g) ?? []).length;

beforeEach(() => {
  m.loading = false;
  m.failed = false;
  m.workspace = "workspace";
  m.readOnly = false;
  m.scopeLoading = false;
  m.scopeError = false;
  m.scope = { scope: "workspace", owner_ids: null, workspace_id: "workspace" };
  m.grants = new Set([
    "techhire.fraud_flags.view.workspace",
    "techhire.fraud_flags.create.workspace",
    "techhire.fraud_flags.delete.workspace",
    "techhire.fraud_flags.update.workspace",
    "techhire.candidates.view.workspace",
  ]);
  m.queries = [];
  m.mutations = [];
  vi.clearAllMocks();
});

it("fraud UI permits workspace scan and resolution only for rows in the current workspace", () => {
  const html = render();
  expect(html).toContain("Rodar scan agora");
  expect(resolveButtons(html)).toBe(2);
  expect(m.queries.every((query) => query.enabled === true)).toBe(true);
  expect(m.queries[0].queryKey).toEqual(expect.arrayContaining(["actor", "workspace"]));
});

it("fraud UI denies direct screen access without a view key and mounts no data loaders", () => {
  m.grants.clear();
  expect(render()).toContain("Você não tem permissão para consultar esta tela");
  expect(m.queries).toEqual([]);
  expect(m.mutations).toEqual([]);
});

it("fraud UI waits for permission loading and fails closed on an access error", () => {
  m.loading = true;
  expect(render()).toContain("Verificando acesso");
  expect(m.queries).toEqual([]);
  m.loading = false;
  m.failed = true;
  expect(render()).toContain("Não foi possível carregar este conteúdo ou verificar seu acesso");
  expect(m.queries).toEqual([]);
});

it("fraud UI requires all exact workspace scan keys and guards invocation as well as the button", () => {
  for (const key of [
    "techhire.fraud_flags.view.workspace",
    "techhire.fraud_flags.create.workspace",
    "techhire.fraud_flags.delete.workspace",
    "techhire.candidates.view.workspace",
  ]) {
    m.grants.delete(key);
    m.grants.add(key.replace("workspace", "own"));
    expect(render()).not.toContain("Rodar scan agora");
    expect(() => m.mutations.at(-2)?.mutationFn()).toThrow("permissão");
    m.grants.add(key);
  }
  expect(m.scan).not.toHaveBeenCalled();
});

it("fraud UI limits own and team resolution to the actual owner IDs returned by the server", () => {
  m.grants.delete("techhire.fraud_flags.update.workspace");
  m.grants.add("techhire.fraud_flags.update.own");
  m.scope = { scope: "own", owner_ids: ["actor"], workspace_id: "workspace" };
  expect(resolveButtons(render())).toBe(1);
  expect(() => m.mutations.at(-1)?.mutationFn(m.rows[1])).toThrow("permissão");
  m.grants.delete("techhire.fraud_flags.update.own");
  m.grants.add("techhire.fraud_flags.update.team");
  m.scope = { scope: "team", owner_ids: ["actor", "peer"], workspace_id: "workspace" };
  expect(resolveButtons(render())).toBe(2);
});

it("fraud UI rejects stale scope from another workspace and waits for row permission resolution", () => {
  m.workspace = "new-workspace";
  expect(resolveButtons(render())).toBe(0);
  expect(m.queries[0].queryKey).toEqual(expect.arrayContaining(["new-workspace"]));
  expect(() => m.mutations.at(-1)?.mutationFn(m.rows[0])).toThrow("permissão");
  m.workspace = "workspace";
  m.scopeLoading = true;
  expect(resolveButtons(render())).toBe(0);
  m.scopeLoading = false;
  m.scopeError = true;
  expect(resolveButtons(render())).toBe(0);
});

it("fraud UI blocks mutation controls and callbacks in read-only view-as sessions", () => {
  m.readOnly = true;
  const html = render();
  expect(html).not.toContain("Rodar scan agora");
  expect(resolveButtons(html)).toBe(0);
  expect(() => m.mutations[0].mutationFn()).toThrow("permissão");
  expect(() => m.mutations[1].mutationFn(m.rows[0])).toThrow("permissão");
  expect(m.scan).not.toHaveBeenCalled();
  expect(m.resolve).not.toHaveBeenCalled();
});
