// @vitest-environment jsdom
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const W = "aaaaaaaa-1111-4111-8111-111111111111";
const P = "bbbbbbbb-1111-4111-8111-111111111111";
const T = "cccccccc-1111-4111-8111-111111111111";
const M = "dddddddd-1111-4111-8111-111111111111";
const state = vi.hoisted(() => ({
  userId: "user",
  workspaceId: "aaaaaaaa-1111-4111-8111-111111111111" as string | null,
  view: true,
  create: false,
  record: true,
  permissionError: false,
  permissionLoading: false,
  grants: null as string[] | null,
  finance: false,
  members: vi.fn(),
  operational: vi.fn(),
  profitability: vi.fn(),
  search: {} as Record<string, Record<string, unknown>>,
  task: vi.fn(),
  list: vi.fn(),
  project: vi.fn(),
  milestones: vi.fn(),
  time: vi.fn(),
  mutation: vi.fn(),
  clearSelection: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: unknown) => ({
    options,
    useSearch: () => state.search[path] ?? {},
    useParams: () => ({ id: "bbbbbbbb-1111-4111-8111-111111111111" }),
    useNavigate:
      () =>
      ({ search }: { search: (previous: Record<string, unknown>) => Record<string, unknown> }) => {
        state.search[path] = search(state.search[path] ?? {});
      },
  }),
  Link: ({ children, to }: { children: ReactNode; to: string }) =>
    createElement("a", { href: to }, children),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: state.userId } }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: state.workspaceId,
    isLoading: state.permissionLoading,
    isError: state.permissionError,
    can: (key: string) => state.grants?.includes(key) ?? false,
    canAny: (keys: string[]) =>
      state.grants === null ? state.view : keys.some((key) => state.grants!.includes(key)),
    permissions: new Set(state.grants ?? []),
    refetch: vi.fn(),
  }),
}));
vi.mock("@/lib/access-control/use-hr-capabilities", () => ({ useHrCapabilities: () => ({}) }));
vi.mock("@/lib/access-control/use-work-capabilities", () => ({
  useWorkCapabilities: () => ({
    isLoading: false,
    isError: false,
    for: () => ({ can_view: state.record, can_update: false, can_delete: false }),
  }),
}));
vi.mock("@/components/work-action", () => ({
  WorkAction: ({ children }: { children: ReactNode }) => (state.create ? children : null),
  WorkCapabilityScope: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/hooks/use-module-access", () => ({
  useModuleAccess: () => ({ canAccessModule: () => state.finance }),
}));
vi.mock("@/components/projects/project-party-links", () => ({ ProjectPartyLinks: () => null }));
vi.mock("@/lib/projects/project-detail.functions", () => ({
  getProjectOperationalHours: (input: unknown) => state.operational(input),
}));
vi.mock("@/lib/projects/hours-grid.functions", () => ({
  readProjectHours: (input: unknown) => state.time(input),
}));
vi.mock("@/hooks/use-grid-columns", () => ({
  useGridColumns: ({ columns, defaults }: any) => ({
    columns: columns.filter((c: any) => defaults.includes(c.key)),
    columnKeys: defaults,
    reorderColumns: () => {},
    ColumnsButton: () => null,
    ColumnsEditor: () => null,
  }),
}));
vi.mock("@/lib/audit-session", () => ({
  beginAuditSession: () => "fixture",
  endAuditSession: () => {},
  touchAuditSession: () => {},
}));
vi.mock("@/lib/projects.functions", () => ({
  getProjectTaskById: (input: unknown) => state.task(input),
  listAllProjectTasks: (input: unknown) => state.list(input),
  listAllProjectTaskIds: async () => [],
  listProjects: async () => [],
  exportProjectTaskRows: async () => [],
  getProject: (input: unknown) => state.project(input),
  listMilestones: (input: unknown) => state.milestones(input),
  listTasks: async () => [],
  listTimeEntries: (input: unknown) => state.time(input),
  listMembers: (input: unknown) => state.members(input),
  getTimeActionCapabilities: async () => ({ rows: [] }),
  getProjectFinancials: async () => ({}),
  updateProject: state.mutation,
  createTask: state.mutation,
  updateTask: state.mutation,
  deleteTask: state.mutation,
  createMilestone: state.mutation,
  completeMilestone: state.mutation,
  deleteMilestone: state.mutation,
  logTime: state.mutation,
  deleteTimeEntry: state.mutation,
  addMember: state.mutation,
  removeMember: state.mutation,
}));
vi.mock("@/lib/projects/billing.functions", () => ({
  getProfitability: (input: unknown) => state.profitability(input),
}));
vi.mock("@/hooks/use-workspace-members", () => ({
  useWorkspaceMembers: () => ({ members: [], nameFor: () => "Pessoa" }),
}));
vi.mock("@/components/projects/project-origin-card", () => ({ ProjectOriginCard: () => null }));
vi.mock("@/components/projects/project-purchase-allocations-card", () => ({
  ProjectPurchaseAllocationsCard: () => null,
}));
vi.mock("@/components/projects/task-details-sheet", () => ({
  TaskDetailsSheet: ({ task, open }: { task: { title: string } | null; open: boolean }) =>
    open && task ? createElement("aside", { "aria-label": "Ficha autorizada" }, task.title) : null,
}));
vi.mock("@/components/projects/task-core-fields", () => ({
  TASK_STATUS_LABEL: {
    todo: "A fazer",
    doing: "Em execução",
    review: "Em revisão",
    done: "Concluída",
  },
}));
vi.mock("@/components/grid/use-grid-selection", () => ({
  useGridSelection: () => ({
    hasSelection: false,
    isSelected: () => false,
    clear: state.clearSelection,
  }),
}));
vi.mock("@/hooks/use-grid-filters", () => ({
  useGridFilters: (_: unknown, rows: unknown[]) => ({ filtered: rows }),
}));
vi.mock("@/components/grid/grid-list-shell", () => ({
  GridListShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/grid/grid-list-toolbar", () => ({ GridListToolbar: () => null }));
vi.mock("@/components/grid/grid-bulk-bar", () => ({ GridBulkBar: () => null }));
vi.mock("@/components/kanban/kanban-board", () => ({ KanbanBoard: () => null }));

vi.mock("@/lib/projects/reference.functions", () => ({
  searchProjectReferences: async () => [],
  regularizeProjectReferences: state.mutation,
  linkListProject: state.mutation,
}));

vi.mock("@/lib/project-hierarchy.functions", () => ({ listSpaces: async () => [] }));
vi.mock("@/components/projects/project-group-access-panel", () => ({
  ProjectGroupAccessPanel: () => null,
}));
vi.mock("@/components/projects/project-lists-section", () => ({ ProjectListsSection: () => null }));
vi.mock("@/components/projects/project-delivery-content", () => ({
  ProjectDeliveryContent: () => null,
}));
vi.mock("@/components/projects/project-governance-content", () => ({
  ProjectGovernanceContent: () => null,
}));
vi.mock("@/components/projects/project-finance-content", () => ({
  ProjectFinanceContent: () => null,
}));
vi.mock("@/components/projects/task-timer-button", () => ({ TaskTimerButton: () => null }));
import { Route as TasksRoute } from "@/routes/_authenticated/projects.tasks";
import { Route as ProjectRoute } from "@/routes/_authenticated/projects.$id";
type TestRoute = {
  options: {
    component: ComponentType;
    validateSearch: (search: Record<string, unknown>) => Record<string, unknown>;
  };
};
const tasks = TasksRoute as unknown as TestRoute;
const project = ProjectRoute as unknown as TestRoute;
const taskPath = "/_authenticated/projects/tasks";
const projectPath = "/_authenticated/projects/$id";
let host: HTMLDivElement, root: Root, client: QueryClient;
const task = {
  id: T,
  title: "Tarefa além da primeira página",
  status: "todo",
  project_id: P,
  projects: { id: P, name: "Projeto demonstrativo" },
};
const milestone = {
  id: M,
  name: "Marco demonstrativo",
  due_at: "2026-12-15",
  status: "pending",
  billable: false,
  bill_amount: null,
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.assign(state, {
    userId: "user",
    workspaceId: W,
    view: true,
    create: false,
    record: true,
    permissionError: false,
    permissionLoading: false,
    grants: null,
    finance: false,
    search: {},
  });
  state.task.mockReset().mockResolvedValue(task);
  state.list.mockReset().mockResolvedValue([]);
  state.project
    .mockReset()
    .mockResolvedValue({ id: P, name: "Projeto demonstrativo", status: "active" });
  state.milestones.mockReset().mockResolvedValue([milestone]);
  state.members.mockReset().mockResolvedValue([]);
  state.operational.mockReset().mockResolvedValue({ hours: 0, entries: 0, scope: "own" });
  state.profitability.mockReset().mockResolvedValue({
    effort: { total_seconds: 0 },
    cost: { monthly_rates: 0, estimated: 0 },
    coverage: { cost_pct: null },
    revenue: { approved: 0 },
    finance: { received: 0 },
    margin: { estimated: null },
    currency: "BRL",
  });
  state.time.mockReset().mockResolvedValue([]);
  state.mutation.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
});
async function render(route: TestRoute) {
  await act(async () =>
    root.render(
      createElement(QueryClientProvider, { client }, createElement(route.options.component)),
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
function direct(route: TestRoute, path: string, url: string) {
  state.search[path] = route.options.validateSearch(
    Object.fromEntries(new URL(url, "https://local.invalid").searchParams),
  );
}
it("opens an authorized task by direct URL even when the filtered page has no rows", async () => {
  direct(tasks, taskPath, `/projects/tasks?taskId=${T}`);
  await render(tasks);
  expect(state.task).toHaveBeenCalledExactlyOnceWith({ data: { id: T } });
  expect(host.querySelector('[aria-label="Ficha autorizada"]')?.textContent).toBe(task.title);
  expect(state.mutation).not.toHaveBeenCalled();
});
it.each(["no view permission", "effective deny", "inactive membership"])(
  "does not request a direct-link task with %s",
  async () => {
    state.view = false;
    direct(tasks, taskPath, `/projects/tasks?taskId=${T}`);
    await render(tasks);
    expect(state.task).not.toHaveBeenCalled();
    expect(state.list).not.toHaveBeenCalled();
    expect(host.textContent).toContain("não tem permissão");
  },
);
it("does not request task content without an active workspace", async () => {
  state.workspaceId = null;
  direct(tasks, taskPath, `/projects/tasks?taskId=${T}`);
  await render(tasks);
  expect(state.task).not.toHaveBeenCalled();
});
it("hides the previous task during a workspace change and after the new workspace refuses it", async () => {
  direct(tasks, taskPath, `/projects/tasks?taskId=${T}`);
  await render(tasks);
  expect(host.textContent).toContain(task.title);
  state.workspaceId = "eeeeeeee-1111-4111-8111-111111111111";
  state.task.mockResolvedValue(null);
  await render(tasks);
  expect(host.querySelector("aside")).toBeNull();
  expect(host.textContent).toContain("indisponível ou você não tem acesso");
});
it("does not show cached task content while a fresh lookup is pending or after failure", async () => {
  direct(tasks, taskPath, `/projects/tasks?taskId=${T}`);
  client.setQueryData(["project_tasks", "user", W, "detail", T], task);
  let reject!: (cause: Error) => void;
  state.task.mockImplementation(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  await render(tasks);
  expect(host.querySelector("aside")).toBeNull();
  expect(host.textContent).not.toContain(task.title);
  await act(async () => reject(new Error("Falha de leitura")));
  await render(tasks);
  expect(host.querySelector("aside")).toBeNull();
  expect(host.textContent).toContain("Não foi possível conferir a tarefa");
});
it("clears task data when the user identity changes in the same workspace", async () => {
  direct(tasks, taskPath, `/projects/tasks?taskId=${T}`);
  await render(tasks);
  state.userId = "second";
  state.task.mockResolvedValue(null);
  await render(tasks);
  expect(host.querySelector("aside")).toBeNull();
  expect(host.textContent).not.toContain(task.title);
});
it("rejects malformed task and milestone URL IDs without creating arbitrary selections", () => {
  expect(
    tasks.options.validateSearch({ taskId: "other&redirect=external" }).taskId,
  ).toBeUndefined();
  expect(project.options.validateSearch({ tab: "unknown", milestoneId: "not-a-uuid" })).toEqual({
    tab: "overview",
    milestoneId: undefined,
  });
});
it("opens the authorized Marcos tab from its URL and highlights the exact milestone without mutating it", async () => {
  direct(project, projectPath, `/projects/${P}?tab=milestones&milestoneId=${M}`);
  await render(project);
  expect(host.querySelector('[role="tab"][data-state="active"]')?.textContent).toBe(
    "Entrega e marcos",
  );
  const selected = host.querySelector('tr[aria-current="true"]');
  expect(selected?.textContent).toContain(milestone.name);
  expect(selected?.textContent).toContain("Marco do aviso");
  expect(state.milestones).toHaveBeenCalledExactlyOnceWith({ data: { projectId: P } });
  expect(state.mutation).not.toHaveBeenCalled();
});
it("does not query project or milestone content when the parent record is unauthorized", async () => {
  state.record = false;
  direct(project, projectPath, `/projects/${P}?tab=milestones&milestoneId=${M}`);
  await render(project);
  expect(state.project).not.toHaveBeenCalled();
  expect(state.milestones).not.toHaveBeenCalled();
  expect(host.textContent).toContain("sem permissão de consulta");
});
it("does not highlight a guessed milestone absent from the authorized project", async () => {
  state.milestones.mockResolvedValue([]);
  direct(project, projectPath, `/projects/${P}?tab=milestones&milestoneId=${M}`);
  await render(project);
  expect(host.querySelector('tr[aria-current="true"]')).toBeNull();
  expect(host.textContent).toContain("O marco do link está indisponível");
  expect(state.mutation).not.toHaveBeenCalled();
});
it("keeps project and milestone calendar dates on15/12 instead of shifting them to the previous day in São Paulo", async () => {
  state.project.mockResolvedValue({
    id: P,
    name: "Projeto demonstrativo",
    status: "active",
    starts_at: "2026-12-15",
    due_at: "2026-12-15",
  });
  direct(project, projectPath, `/projects/${P}?tab=milestones&milestoneId=${M}`);
  await render(project);
  expect(host.textContent).toContain("Início: 15/12/2026");
  expect(host.textContent).toContain("Prazo: 15/12/2026");
  expect(host.querySelector('tr[aria-current="true"]')?.textContent).toContain("15/12/2026");
  expect(host.querySelector('tr[aria-current="true"]')?.textContent).not.toContain("14/12/2026");
});
it("keeps a task deadline on15/12 in the real list instead of showing the previous day", async () => {
  state.list.mockResolvedValue([{ ...task, due_at: "2026-12-15" }]);
  direct(tasks, taskPath, "/projects/tasks");
  await render(tasks);
  expect(host.querySelector("tbody")?.textContent).toContain("15/12/2026");
  expect(host.querySelector("tbody")?.textContent).not.toContain("14/12/2026");
});
it("preserves an unsaved milestone dialog through background revalidation while hiding stale controls", async () => {
  state.create = true;
  direct(project, projectPath, `/projects/${P}?tab=milestones&milestoneId=${M}`);
  await render(project);
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent?.includes("Novo marco"))!
      .click(),
  );
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "Marco em preparação",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  let finish!: (data: unknown) => void;
  state.project.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () => {
    void client.refetchQueries({ queryKey: ["project", P, "user", W, ""], exact: true });
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
  expect(host.querySelector("[inert][hidden]")).not.toBeNull();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => finish({ id: P, name: "Projeto demonstrativo", status: "active" }));
  await render(project);
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe(
    "Marco em preparação",
  );
  state.project.mockRejectedValueOnce(new Error("Leitura interrompida"));
  await act(async () => {
    await client.refetchQueries({ queryKey: ["project", P, "user", W, ""], exact: true });
  });
  await render(project);
  expect(host.querySelector("[inert][hidden]")).not.toBeNull();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).toContain("Não foi possível conferir o projeto");
  expect(state.mutation).not.toHaveBeenCalled();
});

it("pages the real Timesheet beyond 500 entries and preserves complete DATE labels", async () => {
  const entries = Array.from({ length: 650 }, (_, index) => ({
    id: `entry-${index}`,
    entry_date: "2026-12-15",
    description: `Apontamento ${index}`,
    hours: 1,
    billable: false,
  }));
  state.time.mockImplementation(({ data }: any) =>
    Promise.resolve(entries.slice(data.offset, data.offset + data.limit)),
  );
  direct(project, projectPath, `/projects/${P}?tab=timesheet`);
  await render(project);
  expect(host.textContent).toContain("15/12/2026");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(100);
  for (let n = 0; n < 5; n++) {
    await act(async () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === "Próxima")!.click(),
    );
    await render(project);
  }
  expect(host.textContent).toContain("Página 6");
  expect(host.textContent).toContain("Apontamento 500");
  expect(state.time).toHaveBeenLastCalledWith({
    data: {
      filters: {
        projectId: P,
        from: undefined,
        to: undefined,
        search: "",
        userId: undefined,
        status: undefined,
        sort: "entry_date",
        dir: "desc",
      },
      offset: 500,
      limit: 101,
    },
  });
  expect(state.mutation).not.toHaveBeenCalled();
});
it("shows a Timesheet read failure as an error instead of an empty history", async () => {
  state.time.mockRejectedValue(Error("Read failed"));
  direct(project, projectPath, `/projects/${P}?tab=timesheet`);
  await render(project);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Não foi possível carregar os apontamentos",
  );
  expect(host.textContent).not.toContain("Nenhum apontamento ainda");
  expect(state.mutation).not.toHaveBeenCalled();
});
it("does not reuse cached Timesheet entries across workspace changes", async () => {
  state.time.mockResolvedValue([
    { id: "time-a", entry_date: "2026-12-15", description: "Private history A", hours: 1 },
  ]);
  direct(project, projectPath, `/projects/${P}?tab=timesheet`);
  await render(project);
  expect(host.textContent).toContain("Private history A");
  state.workspaceId = "eeeeeeee-1111-4111-8111-111111111111";
  state.time.mockResolvedValue([]);
  await render(project);
  expect(host.textContent).not.toContain("Private history A");
  expect(state.mutation).not.toHaveBeenCalled();
});

// Optional overview blocks must never mount their loaders just to display a denial.
const projectView = "techprojects.projects.view.workspace";
const membersView = "techprojects.members.view.workspace";
const hoursView = "techprojects.time_entries.view.own";
const profitabilityView = "techprojects.profitability.view.workspace";
const memberRow = {
  id: M,
  user_id: "authorized-person",
  role_in_project: "contributor",
  profiles: { full_name: "Pessoa autorizada" },
  cost_rate_hour: 75,
  bill_rate_hour: 150,
};
function overview(keys: string[]) {
  state.grants = [projectView, ...keys];
  direct(project, projectPath, `/projects/${P}`);
}
it("overview hides the optional team and its tab without members read permission", async () => {
  overview([hoursView]);
  await render(project);
  expect(host.textContent).toContain("Minhas horas apontadas");
  expect(host.textContent).not.toContain("Você não tem permissão para consultar esta tela");
  expect(host.querySelector('[role="tab"][data-state][id$="trigger-members"]')).toBeNull();
  expect(host.querySelector('[aria-label="Equipe do projeto"]')).toBeNull();
  expect(state.members).not.toHaveBeenCalled();
  expect(state.profitability).not.toHaveBeenCalled();
});
it("overview shows authorized team data without management controls or protected rates", async () => {
  overview([membersView]);
  state.members.mockResolvedValue([memberRow]);
  await render(project);
  expect(host.textContent).toContain("Pessoa autorizada");
  expect(host.querySelector('[aria-label="Equipe do projeto"]')).not.toBeNull();
  expect(host.textContent).not.toContain("Adicionar membro");
  expect(host.textContent).not.toContain("Custo/h");
  expect(host.textContent).not.toContain("Bill/h");
  expect(host.textContent).not.toContain("R$");
  expect(host.querySelector('[aria-label="Remover membro"]')).toBeNull();
  expect(state.operational).not.toHaveBeenCalled();
  expect(state.members).toHaveBeenCalled();
  expect(state.mutation).not.toHaveBeenCalled();
});
it("overview keeps an authorized manager form without ungranted price fields", async () => {
  overview([membersView, "techprojects.members.manage.workspace"]);
  state.create = true;
  await render(project);
  expect(host.textContent).toContain("Adicionar membro");
  expect(host.textContent).not.toContain("Custo/h");
  expect(host.textContent).not.toContain("Bill/h");
  expect(state.mutation).not.toHaveBeenCalled();
});
it("overview preserves separately authorized rate controls", async () => {
  overview([
    membersView,
    "techprojects.members.manage.workspace",
    "techprojects.rates.view.workspace",
    "techprojects.rates.manage.workspace",
  ]);
  state.create = true;
  state.members.mockResolvedValue([memberRow]);
  await render(project);
  expect(host.textContent).toContain("Custo/h");
  expect(host.textContent).toContain("Bill/h");
  expect(host.querySelector('[aria-label="Remover membro"]')).not.toBeNull();
  expect(state.mutation).not.toHaveBeenCalled();
});
it("overview renders description without empty grids or denied indicators when no optional blocks are allowed", async () => {
  overview([]);
  await render(project);
  expect(host.textContent).toContain("Descrição");
  expect(host.textContent).not.toContain("Minhas horas apontadas");
  expect(host.textContent).not.toContain("Rentabilidade");
  expect(host.textContent).not.toContain("Você não tem permissão para consultar esta tela");
  expect(state.members).not.toHaveBeenCalled();
  expect(state.operational).not.toHaveBeenCalled();
  expect(state.profitability).not.toHaveBeenCalled();
});
it.each(["module", "key"])(
  "overview does not mount financial reads when missing %s",
  async (missing) => {
    overview(missing === "module" ? [profitabilityView] : []);
    state.finance = missing === "key";
    await render(project);
    expect(host.textContent).not.toContain("Custo estimado");
    expect(host.textContent).not.toContain("Rentabilidade");
    expect(state.profitability).not.toHaveBeenCalled();
  },
);
it("overview mounts financial indicators only with module and effective profitability key", async () => {
  overview([profitabilityView]);
  state.finance = true;
  await render(project);
  expect(host.textContent).toContain("Custo estimado");
  expect(host.textContent).toContain("Receita medida aprovada");
  expect(state.profitability).toHaveBeenCalled();
});
it("overview drops cached team data and controls after effective permission revocation", async () => {
  overview([membersView]);
  state.members.mockResolvedValue([memberRow]);
  await render(project);
  expect(host.textContent).toContain("Pessoa autorizada");
  const calls = state.members.mock.calls.length;
  state.grants = [projectView];
  await render(project);
  expect(host.textContent).not.toContain("Pessoa autorizada");
  expect(host.querySelector('[aria-label="Equipe do projeto"]')).toBeNull();
  expect(state.members).toHaveBeenCalledTimes(calls);
});
it("overview keeps the direct members URL denied instead of bypassing its screen gate", async () => {
  overview([]);
  direct(project, projectPath, `/projects/${P}?tab=members`);
  await render(project);
  expect(host.textContent).toContain("Você não tem permissão para consultar esta tela");
  expect(state.members).not.toHaveBeenCalled();
});
it.each(["loading", "failure", "inactive", "foreign-project"])(
  "overview does not mount protected blocks during %s",
  async (reason) => {
    overview([membersView, hoursView, profitabilityView]);
    state.finance = true;
    if (reason === "loading") state.permissionLoading = true;
    if (reason === "failure") state.permissionError = true;
    if (reason === "inactive") state.grants = [];
    if (reason === "foreign-project") {
      state.workspaceId = "eeeeeeee-1111-4111-8111-111111111111";
      state.record = false;
    }
    await render(project);
    expect(state.members).not.toHaveBeenCalled();
    expect(state.operational).not.toHaveBeenCalled();
    expect(state.profitability).not.toHaveBeenCalled();
    expect(state.project).not.toHaveBeenCalled();
  },
);
it("overview keeps real authorized hours failures visible rather than fabricating zero", async () => {
  overview([hoursView]);
  state.operational.mockRejectedValue(new Error("Falha real"));
  await render(project);
  expect(host.textContent).toContain("Indisponível");
  expect(host.textContent).not.toContain("0 h");
});
it("overview distinguishes a failed team read from an empty team and supports retry", async () => {
  overview([membersView]);
  state.members.mockRejectedValue(new Error("Falha real"));
  await render(project);
  expect(host.textContent).toContain("Não foi possível carregar a equipe deste projeto");
  expect(host.textContent).not.toContain("Nenhum membro.");
  state.members.mockResolvedValue([memberRow]);
  await act(async () => {
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent === "Tentar novamente equipe")!
      .click();
    await new Promise((r) => setTimeout(r, 15));
  });
  await render(project);
  expect(host.textContent).toContain("Pessoa autorizada");
});
