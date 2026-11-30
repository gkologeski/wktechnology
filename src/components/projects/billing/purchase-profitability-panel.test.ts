// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  get: vi.fn(),
  user: "user-a",
  workspace: "workspace-a",
  keys: new Set<string>(),
  loading: false,
  error: false,
  viewId: "",
  mode: "",
  readOnly: false,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    permissions: m.keys,
    isLoading: m.loading,
    isError: m.error,
    can: (key: string) => m.keys.has(key),
    canAny: (keys: string[]) => keys.some((key) => m.keys.has(key)),
  }),
}));
vi.mock("@/lib/view-as-client", () => ({
  readViewAs: () => ({ viewId: m.viewId, mode: m.mode, readOnly: m.readOnly }),
}));
vi.mock("@/lib/projects/purchase-profitability.functions", () => ({
  getPurchaseProfitability: m.get,
}));
vi.mock("@/components/iso-date-picker", () => ({
  IsoDatePicker: ({ id, value }: { id: string; value: string }) =>
    createElement("button", { id }, value),
}));
import { PurchaseProfitabilityPanel } from "./purchase-profitability-panel";
const PROJECT = "10000000-0000-4000-8000-000000000001";
const VIEW = "techprojects.profitability.view.workspace";
const ALLOCATION = "techcontracts.purchase_allocations.view.workspace";
const response = {
  available: true,
  scope: "project",
  currency: "BRL",
  from: "2026-11-01",
  to: "2026-11-30",
  status: "complete",
  issues: [],
  contracted: { allocatedCost: 17000, complete: true, sources: 1 },
  finance: { revenue: 26100, cost: 17000, margin: 9100 },
  cash: { received: 12000, paid: 5000, margin: 7000 },
};
let host: HTMLDivElement, root: Root, qc: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, {
    user: "user-a",
    workspace: "workspace-a",
    loading: false,
    error: false,
    viewId: "",
    mode: "",
    readOnly: false,
  });
  m.keys = new Set([VIEW, ALLOCATION, "techprojects.projects.view.workspace"]);
  m.get.mockResolvedValue(response);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
});
async function render() {
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(PurchaseProfitabilityPanel, { projectId: PROJECT }),
      ),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
}
it("shows contracted, competence and cash as separate stages without a mutation action", async () => {
  await render();
  expect(host.textContent).toContain("parcela registrada");
  expect(host.textContent).toContain("Títulos a receber");
  expect(host.textContent).toContain("Margem de caixa");
  expect(host.textContent).toContain("não são somados");
  expect(host.textContent).not.toContain("Gerar pagamento");
  expect(m.get).toHaveBeenCalledOnce();
});
it.each([VIEW, ALLOCATION, "techprojects.projects.view.workspace"])(
  "does not fetch without %s",
  async (key) => {
    m.keys.delete(key);
    await render();
    expect(m.get).not.toHaveBeenCalled();
    expect(host.textContent).toBe("");
  },
);
it.each(["loading", "error"] as const)(
  "does not fetch while permission state is %s",
  async (state) => {
    m[state] = true;
    await render();
    expect(m.get).not.toHaveBeenCalled();
  },
);
it("omits unavailable monetary stages instead of showing a fabricated zero", async () => {
  m.get.mockResolvedValue({
    available: true,
    scope: "project",
    currency: "BRL",
    status: "restricted",
    issues: ["FINANCE_UNAVAILABLE"],
  });
  await render();
  expect(host.textContent).toContain("não estão integralmente disponíveis");
  expect(host.querySelector('[aria-label="Títulos por competência"]')).toBeNull();
  expect(host.textContent).not.toContain("R$ 0");
});
it("shows unknown margin and coverage explanation for partial sources", async () => {
  m.get.mockResolvedValue({
    ...response,
    status: "partial",
    issues: ["PARTIAL_ALLOCATION"],
    finance: { ...response.finance, margin: null },
  });
  await render();
  expect(host.textContent).toContain("Desconhecido / sem cobertura");
  expect(host.textContent).toContain("parcelas não distribuídas");
});
it.each(["user", "workspace", "viewId"] as const)(
  "does not reuse monetary cache after changing %s",
  async (key) => {
    await render();
    expect(host.textContent).toContain("17.000");
    m[key] += "-changed";
    m.get.mockResolvedValue({
      available: true,
      scope: "project",
      currency: "BRL",
      status: "restricted",
      issues: ["SOURCE_UNAVAILABLE"],
    });
    await render();
    expect(m.get).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain("17.000");
  },
);
it("drops old values on a new server authorization failure", async () => {
  m.get.mockRejectedValue(Error("denied"));
  await render();
  expect(host.textContent).toContain("Não foi possível conferir");
  expect(host.textContent).not.toContain("17.000");
});
