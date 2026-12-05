// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  allowed: true,
  workspace: "wk",
  user: "u",
  readonly: false,
  fail: false,
  save: vi.fn(async () => ""),
  listSave: vi.fn(async () => ""),
  search: vi.fn(async () => [
    { id: "50000000-0000-4000-8000-000000000001", label: "Contrato cliente" },
  ]),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => ({ readOnly: m.readonly }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    permissions: new Set(["view"]),
    isLoading: false,
    isError: m.fail,
    canAny: () => m.allowed,
  }),
}));
vi.mock("@/lib/access-control/use-work-capabilities", () => ({
  useWorkCapabilities: () => ({ for: () => ({ can_update: m.allowed }) }),
}));
vi.mock("@/lib/projects/reference.functions", () => ({
  searchProjectReferences: m.search,
  regularizeProjectReferences: m.save,
  linkListProject: m.listSave,
}));
vi.mock("@/components/record/search-create-record-dialog", () => ({
  SearchCreateRecordDialog: () => null,
}));
import { ProjectReferencesButton, LinkListProjectButton } from "./reference-link-dialog";
let host: HTMLDivElement, root: Root, qc: QueryClient;
const P = "10000000-0000-4000-8000-000000000001";
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, { allowed: true, workspace: "wk", user: "u", readonly: false, fail: false });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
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
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ProjectReferencesButton, {
          project: { id: P, role: "provider", contract_id: null, service_id: null },
        }),
      ),
    ),
  );
}
async function click(text: string) {
  await act(async () => {
    const button = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === text,
    )!;
    expect(button).toBeTruthy();
    button.click();
  });
}
it("opens a sales-context preview without mutating or creating a purchase", async () => {
  await render();
  await click("Completar vínculos");
  expect(document.body.textContent).toContain("Venda — WK fornecedora");
  expect(document.body.textContent).toContain("Rateio de compras");
  await click("Cancelar");
  expect(m.save).not.toHaveBeenCalled();
  expect(m.listSave).not.toHaveBeenCalled();
});
it.each(["permission", "workspace", "inactive", "readonly"])(
  "hides reference actions under %s rejection",
  async (reason) => {
    if (reason === "permission") m.allowed = false;
    if (reason === "workspace") m.workspace = "";
    if (reason === "inactive") m.fail = true;
    if (reason === "readonly") m.readonly = true;
    await render();
    expect(host.textContent).not.toContain("Completar vínculos");
    expect(m.search).not.toHaveBeenCalled();
  },
);
it("drops an open draft on an actor/workspace change rather than reusing its source labels", async () => {
  await render();
  await click("Completar vínculos");
  m.user = "other";
  m.workspace = "other";
  await render();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(m.save).not.toHaveBeenCalled();
});
it("opens the orphan-list linker and cancellation does not change a list", async () => {
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(LinkListProjectButton, { listId: P }),
      ),
    ),
  );
  await click("Vincular projeto");
  expect(document.body.textContent).toContain("Nenhuma tarefa existente será transferida");
  await click("Cancelar");
  expect(m.listSave).not.toHaveBeenCalled();
});
