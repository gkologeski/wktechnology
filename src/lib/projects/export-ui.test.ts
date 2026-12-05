// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const calls = vi.hoisted(() => ({ export: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/export/export-rows", () => ({ exportRows: calls.export }));
vi.mock("sonner", () => ({ toast: { error: calls.error } }));
vi.mock("@/components/export-menu-button", () => ({
  ExportMenuButton: (p: any) =>
    createElement("button", { onClick: () => p.onExport("csv") }, "Exportar"),
}));
vi.mock("@/components/grid/grid-filter-panel", () => ({
  GridFilterChips: () => null,
  GridFilterPanel: () => null,
}));
vi.mock("@/components/grid/grid-saved-views-menu", () => ({ GridSavedViewsMenu: () => null }));
vi.mock("@/components/grid/grid-list-shell", () => ({ useInGridShell: () => false }));
import { GridListToolbar } from "@/components/grid/grid-list-toolbar";
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  calls.export.mockReset();
  calls.error.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const props: any = {
  grid: {
    sorted: [{ id: "cached", name: "cached value" }],
    accessors: { name: (r: any) => r.name },
    query: "",
    setQuery: vi.fn(),
    total: 1,
  },
  labels: { name: "Nome" },
  filename: "test",
  search: false,
};
it("export uses reauthorized rows instead of cached values", async () => {
  const fresh = [{ id: "allowed", name: "fresh value" }];
  const load = vi.fn().mockResolvedValue(fresh);
  await act(async () =>
    root.render(
      createElement(GridListToolbar, { ...props, canExport: true, loadExportRows: load }),
    ),
  );
  await act(async () => host.querySelector("button")!.click());
  expect(load).toHaveBeenCalledOnce();
  expect(calls.export.mock.calls[0][0]).toEqual(fresh);
});
it("revoked export access prevents download and reports the error", async () => {
  const load = vi.fn().mockRejectedValue(Error("denied"));
  await act(async () =>
    root.render(
      createElement(GridListToolbar, { ...props, canExport: true, loadExportRows: load }),
    ),
  );
  await act(async () => host.querySelector("button")!.click());
  expect(calls.export).not.toHaveBeenCalled();
  expect(calls.error).toHaveBeenCalledWith("denied");
});
it("export denied in the UI exposes no download action", async () => {
  const load = vi.fn();
  await act(async () =>
    root.render(
      createElement(GridListToolbar, { ...props, canExport: false, loadExportRows: load }),
    ),
  );
  expect(host.querySelector("button")).toBeNull();
  expect(load).not.toHaveBeenCalled();
  expect(calls.export).not.toHaveBeenCalled();
});
it("a newly invisible row is not exported from the old cache", async () => {
  await act(async () =>
    root.render(
      createElement(GridListToolbar, { ...props, canExport: true, loadExportRows: async () => [] }),
    ),
  );
  await act(async () => host.querySelector("button")!.click());
  expect(calls.export.mock.calls[0][0]).toEqual([]);
});
