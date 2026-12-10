// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const s = vi.hoisted(() => ({
  actor: "developer",
  workspace: "wk",
  allowed: true,
  loading: false,
  failed: false,
  scope: "own",
  hours: 0,
  error: false,
  identity: "developer/wk",
  calls: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/hooks/use-workspace-members", () => ({ useWorkspaceMembers: () => ({ data: [] }) }));
vi.mock("./project-reference-picker", () => ({
  useReferenceIdentity: () => ({
    identity: s.identity,
    user: { id: s.actor },
    p: {
      workspaceId: s.workspace,
      isLoading: s.loading,
      isError: s.failed,
      permissions: new Set(s.allowed ? ["techprojects.time_entries.view." + s.scope] : []),
      canAny: () => s.allowed,
    },
  }),
}));
vi.mock("@/lib/projects/project-detail.functions", () => ({
  getProjectOperationalHours: async () => {
    s.calls();
    if (s.error) throw Error("denied");
    return { hours: s.hours, entries: s.hours ? 10 : 0, scope: s.scope };
  },
}));
vi.mock("@/lib/projects/deal-delivery.functions", () => ({
  getProjectDeliveryOrigin: async () => ({
    id: "project",
    origin: null,
    imported_from: [],
    company: null,
    contact: null,
    assigned: null,
    contract_id: null,
    service_id: null,
    group_key: null,
    source_line_item: null,
    deals: [],
    reviews: [],
    logged_seconds: 104400,
    pending: [],
    can: { edit: false },
  }),
  setProjectOperationalOwner: vi.fn(),
}));
import { ProjectOriginCard } from "./project-origin-card";
let host: HTMLDivElement, root: Root, client: QueryClient;
beforeEach(() => {
  Object.assign(s, {
    actor: "developer",
    workspace: "wk",
    allowed: true,
    loading: false,
    failed: false,
    scope: "own",
    hours: 0,
    error: false,
    identity: "developer/wk",
  });
  s.calls.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(ProjectOriginCard, { projectId: "project" }),
      ),
    );
    await new Promise((r) => setTimeout(r, 10));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
}
it("origin UI developer sees zero own hours instead of a stale privileged legacy total", async () => {
  await render();
  expect(host.textContent).toContain("Minhas horas apontadas0:00:00");
  expect(host.textContent).toContain("0 apontamentos");
  expect(host.textContent).not.toContain("29:00:00");
});
it("origin UI manager uses authorized scope and preserves the separation from billing", async () => {
  s.actor = "manager";
  s.scope = "team";
  s.hours = 29;
  await render();
  expect(host.textContent).toContain("Horas da equipe autorizada29:00:00");
  expect(host.textContent).toContain("10 apontamentos");
  expect(host.textContent).toContain("Não representa aprovação ou faturamento");
});
it.each(["permission", "loading", "failure", "workspace"])(
  "origin UI does not query or show a total under %s rejection",
  async (reason) => {
    if (reason === "permission") s.allowed = false;
    if (reason === "loading") s.loading = true;
    if (reason === "failure") s.failed = true;
    if (reason === "workspace") s.workspace = "";
    await render();
    expect(host.textContent).toContain("Sem acesso");
    expect(host.textContent).not.toContain("29:00:00");
    expect(s.calls).not.toHaveBeenCalled();
  },
);
it("origin UI error is unavailable, not zero, and can be retried", async () => {
  s.error = true;
  await render();
  expect(host.textContent).toContain("Indisponível");
  expect(host.textContent).not.toContain("0:00:00");
  s.error = false;
  await act(async () => {
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent === "Tentar novamente horas")!
      .click();
    await new Promise((r) => setTimeout(r, 10));
  });
  await render();
  expect(host.textContent).toContain("0:00:00");
});
it("origin UI drops the manager total when actor and workspace change", async () => {
  s.actor = "manager";
  s.scope = "workspace";
  s.hours = 29;
  await render();
  expect(host.textContent).toContain("29:00:00");
  s.actor = "developer";
  s.workspace = "other";
  s.identity = "developer/other";
  s.scope = "own";
  s.hours = 0;
  await render();
  expect(host.textContent).toContain("Minhas horas apontadas0:00:00");
  expect(host.textContent).not.toContain("29:00:00");
});
it("origin UI removes a cached total when hours access is revoked", async () => {
  s.hours = 29;
  await render();
  s.allowed = false;
  await render();
  expect(host.textContent).toContain("Sem acesso");
  expect(host.textContent).not.toContain("29:00:00");
});
