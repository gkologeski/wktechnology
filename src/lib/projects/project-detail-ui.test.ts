// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  finance: false,
  loading: false,
  canEdit: true,
  refs: [] as Array<{ id: string; name: string; sort_order: number }>,
  statusCalls: vi.fn(),
  edits: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/hooks/use-module-access", () => ({
  useModuleAccess: () => ({ loading: state.loading, canAccessModule: () => state.finance }),
}));
vi.mock("@/components/work-access", () => ({
  WorkRecordAccess: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/hr-access", () => ({
  HrScreenAccess: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/projects/billing/profitability-panel", () => ({
  ProfitabilityPanel: () => createElement("p", null, "Margem autorizada"),
}));
vi.mock("@/components/projects/billing/purchase-profitability-panel", () => ({
  PurchaseProfitabilityPanel: () => createElement("p", null, "Rateio autorizado"),
}));
vi.mock("@/components/projects/billing/measurements-panel", () => ({
  MeasurementsPanel: () => createElement("p", null, "Medições autorizadas"),
}));
vi.mock("@/components/work-action", () => ({
  useWorkRecordCapability: () => ({ can_update: state.canEdit, can_view: true }),
}));
vi.mock("@/components/projects/project-reference-picker", () => ({
  useReferenceIdentity: () => ({ identity: "actor/workspace/effective-grants" }),
}));
vi.mock("@/lib/projects/project-detail.functions", () => ({
  getTaskStatusReferences: async () => {
    state.statusCalls();
    return { statuses: state.refs };
  },
}));
vi.mock("@/lib/projects.functions", () => ({ updateTask: state.edits }));
vi.mock("@/lib/project-hierarchy.functions", () => ({ moveTaskStatus: state.edits }));
vi.mock("@/components/projects/task-assignees-field", () => ({ TaskAssigneesField: () => null }));
import { ProjectFinanceContent } from "@/components/projects/project-finance-content";
import { TaskCoreFields } from "@/components/projects/task-core-fields";
let host: HTMLDivElement, root: Root, client: QueryClient;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.finance = false;
  state.loading = false;
  state.canEdit = true;
  state.refs = [];
  state.statusCalls.mockClear();
  state.edits.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
});
async function render(child: ReactNode) {
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client }, child));
    await new Promise((r) => setTimeout(r, 10));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
}
it("project finance direct content hides every financial panel without module access", async () => {
  await render(createElement(ProjectFinanceContent, { projectId: "project" }));
  expect(host.textContent).toContain("Sem acesso ao TechFinance");
  expect(host.textContent).not.toContain("Margem autorizada");
  expect(host.textContent).not.toContain("Rateio autorizado");
  expect(host.textContent).not.toContain("Medições autorizadas");
});
it("project finance content remains closed while module permissions load", async () => {
  state.loading = true;
  state.finance = true;
  await render(createElement(ProjectFinanceContent, { projectId: "project" }));
  expect(host.textContent).toContain("Conferindo acesso");
  expect(host.textContent).not.toContain("Margem autorizada");
});
it("project finance content retains the existing inner resource guards for authorized users", async () => {
  state.finance = true;
  await render(createElement(ProjectFinanceContent, { projectId: "project" }));
  expect(host.textContent).toContain("Margem autorizada");
  expect(host.textContent).toContain("Medições autorizadas");
});
it("task without a custom status displays its real completed state without mutating history", async () => {
  state.refs = [{ id: "custom", name: "Entrega concluída", sort_order: 0 }];
  await render(
    createElement(TaskCoreFields, {
      task: {
        id: "task",
        title: "Histórico preservado",
        status: "done",
        list_id: "list",
        custom_status_id: null,
      },
    }),
  );
  expect(host.querySelector('[id="task-task-status"]')?.textContent).toContain(
    "Concluída (status atual)",
  );
  expect(host.textContent).not.toContain("Sem status");
  expect(state.edits).not.toHaveBeenCalled();
  expect(state.statusCalls).toHaveBeenCalledTimes(1);
});
it("task with an authorized custom status retains its original classification", async () => {
  state.refs = [{ id: "custom", name: "Entrega concluída", sort_order: 0 }];
  await render(
    createElement(TaskCoreFields, {
      task: {
        id: "task",
        title: "Histórico preservado",
        status: "done",
        list_id: "list",
        custom_status_id: "custom",
      },
    }),
  );
  expect(host.querySelector('[id="task-task-status"]')?.textContent).toContain("Entrega concluída");
  expect(state.edits).not.toHaveBeenCalled();
});
it("task status is readable but disabled for a restricted reader", async () => {
  state.canEdit = false;
  await render(
    createElement(TaskCoreFields, {
      task: { id: "task", title: "Somente leitura", status: "done" },
    }),
  );
  expect(host.querySelector('[id="task-task-status"]')?.hasAttribute("disabled")).toBe(true);
  expect(host.textContent).toContain("Concluída");
  expect(state.edits).not.toHaveBeenCalled();
});
