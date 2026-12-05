// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  user: "first",
  workspace: "wk",
  readonly: false,
  viewId: "",
  keys: new Set(["techprojects.projects.view.own"]),
  fetch: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: m.user ? { id: m.user } : null }) }));
vi.mock("@/lib/view-as-client", () => ({
  readViewAs: () => ({ viewId: m.viewId, readOnly: m.readonly, mode: "user" }),
}));
vi.mock("./use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    permissions: m.keys,
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("./work-core.functions", () => ({
  getWorkCapabilities: (...args: unknown[]) => m.fetch(...args),
}));
import { useWorkCapabilities } from "./use-work-capabilities";
let host: HTMLDivElement, root: Root, qc: QueryClient;
function Probe() {
  const p = useWorkCapabilities("techprojects.projects", ["record"]);
  return createElement("p", null, p.for("record").can_update ? "can edit" : "denied");
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(m, { user: "first", workspace: "wk", readonly: false, viewId: "" });
  vi.clearAllMocks();
  m.fetch.mockImplementation(async () => [
    { id: "record", can_update: m.user === "first" && !m.readonly },
  ]);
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
  await act(async () =>
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(Probe))),
  );
  await act(async () => new Promise((r) => setTimeout(r, 10)));
}
it("does not reuse own-record capabilities for another actor with identical workspace and permission keys", async () => {
  await render();
  expect(host.textContent).toBe("can edit");
  m.user = "second";
  await render();
  expect(host.textContent).toBe("denied");
  expect(m.fetch).toHaveBeenCalledTimes(2);
});
it("rechecks the same actor after entering a read-only view-as session", async () => {
  await render();
  m.readonly = true;
  m.viewId = "preview";
  await render();
  expect(host.textContent).toBe("denied");
  expect(m.fetch).toHaveBeenCalledTimes(2);
});
it("has no cached record actions while signed out", async () => {
  await render();
  m.user = "";
  await render();
  expect(host.textContent).toBe("denied");
  expect(m.fetch).toHaveBeenCalledTimes(1);
});
