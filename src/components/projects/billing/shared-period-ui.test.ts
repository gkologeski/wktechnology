// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  estimated: vi.fn(async () => null),
  purchase: vi.fn(async () => null),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: any) => ({
    options,
    useParams: () => ({ id: "10000000-0000-4000-8000-000000000001" }),
  }),
  Link: ({ children }: any) => createElement("a", null, children),
}));
vi.mock("@/hooks/use-module-access", () => ({
  useModuleAccess: () => ({ loading: false, canAccessModule: () => true }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "qa" } }) }));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => null }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: "wk",
    permissions: new Set(["view"]),
    can: () => true,
    canAny: () => true,
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("@/components/work-access", () => ({ WorkRecordAccess: ({ children }: any) => children }));
vi.mock("@/components/hr-access", () => ({ HrScreenAccess: ({ children }: any) => children }));
vi.mock("@/components/projects/billing/measurements-panel", () => ({
  MeasurementsPanel: () => null,
}));
vi.mock("@/lib/projects/billing.functions", () => ({
  getProfitability: m.estimated,
  exportProfitability: vi.fn(),
}));
vi.mock("@/lib/projects/purchase-profitability.functions", () => ({
  getPurchaseProfitability: m.purchase,
}));
import { Route } from "@/routes/_authenticated/projects_.$id.financeiro";
let host: HTMLDivElement, root: Root, qc: QueryClient;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 5, 12));
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
  vi.useRealTimers();
});
async function render() {
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement((Route as any).options.component),
      ),
    ),
  );
  await act(async () => vi.advanceTimersByTimeAsync(30));
}
async function edit(id: string, value: string) {
  const el = host.querySelector("#" + id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(30));
}
it("uses October through December for both panels and one shared currency selector", async () => {
  await render();
  expect(m.estimated).toHaveBeenLastCalledWith({
    data: expect.objectContaining({ fromMonth: "2026-10", toMonth: "2026-12", currency: "BRL" }),
  });
  expect(m.purchase).toHaveBeenLastCalledWith({
    data: expect.objectContaining({ from: "2026-10-01", to: "2026-12-31", currency: "BRL" }),
  });
  expect(host.querySelectorAll('input[type="month"]')).toHaveLength(2);
  expect(host.textContent).toContain("Competência e data da baixa são bases diferentes");
});
it("refreshes both month-based and date-based queries when the common controls change", async () => {
  await render();
  await edit("finance-from", "2026-11");
  await edit("finance-currency", "USD");
  expect(m.estimated).toHaveBeenLastCalledWith({
    data: expect.objectContaining({ fromMonth: "2026-11", currency: "USD" }),
  });
  expect(m.purchase).toHaveBeenLastCalledWith({
    data: expect.objectContaining({ from: "2026-11-01", to: "2026-12-31", currency: "USD" }),
  });
});
