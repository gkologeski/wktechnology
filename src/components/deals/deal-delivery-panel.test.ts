// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  updates: [] as Array<{ progress_value: number | null; health: string | null }>,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: any) => createElement("a", null, children),
}));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({ canAny: () => false }),
}));
vi.mock("@/lib/projects/delivery.functions", () => ({
  getDealDelivery: async () => ({
    projects: [{ id: "p", name: "Entrega", progress: 12, updates: state.updates }],
  }),
  deleteProjectUpdate: vi.fn(),
}));
vi.mock("@/components/deals/delivery/deal-delivery-preparation", () => ({
  DealDeliveryPreparation: () => null,
}));
vi.mock("@/components/projects/project-update-dialog", () => ({ ProjectUpdateDialog: () => null }));
vi.mock("@/components/projects/delivery-timeline", () => ({ DeliveryTimeline: () => null }));
import { DealDeliveryPanel } from "./deal-delivery-panel";
it.each([85, 0])(
  "shows the latest %s percent independently of an older health checkpoint",
  async (pct) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    state.updates = [
      { progress_value: pct, health: null },
      { progress_value: null, health: null },
      { progress_value: 40, health: "yellow" },
    ];
    const host = document.createElement("div"),
      root = createRoot(host),
      qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    document.body.append(host);
    try {
      await act(async () => {
        root.render(
          createElement(
            QueryClientProvider,
            { client: qc },
            createElement(DealDeliveryPanel, { dealId: "d" }),
          ),
        );
        await new Promise((r) => setTimeout(r, 20));
      });
      await act(async () => new Promise((r) => setTimeout(r, 20)));
      expect(host.textContent).toContain(`${pct}% de evolução`);
      expect(host.textContent).not.toContain("40% de evolução");
    } finally {
      await act(async () => root.unmount());
      qc.clear();
      host.remove();
    }
  },
);
