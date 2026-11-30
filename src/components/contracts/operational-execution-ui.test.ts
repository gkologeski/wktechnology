// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { OperationalExecutionContext } from "@/lib/contracts/operational-execution";
const m = vi.hoisted(() => ({
  get: vi.fn(),
  search: vi.fn(),
  transition: vi.fn(),
  success: vi.fn(),
  keys: new Set<string>(),
  user: "actor",
  workspace: "wk",
  readonly: false,
  mode: "",
  viewId: "",
  loading: false,
  error: false,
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
  readViewAs: () => ({ readOnly: m.readonly, mode: m.mode, viewId: m.viewId }),
}));
vi.mock("@/lib/use-debounced-value", () => ({ useDebouncedValue: (value: string) => value }));
vi.mock("@/lib/contracts/operational-execution.functions", () => ({
  getOperationalExecution: m.get,
  searchOperationalResponsibles: m.search,
  transitionOperationalExecution: m.transition,
}));
vi.mock("sonner", () => ({ toast: { success: m.success, error: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: PropsWithChildren) => createElement("div", null, children),
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
  DialogDescription: ({ children }: PropsWithChildren) => createElement("p", null, children),
  DialogFooter: ({ children }: PropsWithChildren) => createElement("footer", null, children),
}));
vi.mock("@/components/iso-date-picker", () => ({
  IsoDatePicker: ({
    id,
    value,
    onChange,
    disabled,
  }: {
    id: string;
    value: string;
    onChange: (value: string) => void;
    disabled: boolean;
  }) =>
    createElement("input", {
      id,
      value,
      disabled,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
    }),
}));
import { OperationalExecutionCard } from "./operational-execution-card";
const id = "10000000-0000-4000-8000-000000000001",
  person = "20000000-0000-4000-8000-000000000001";
const VIEW = "techcontracts.operational_execution.view.workspace",
  MANAGE = "techcontracts.operational_execution.manage.workspace";
const fixture = (
  patch: Partial<OperationalExecutionContext> = {},
): OperationalExecutionContext => ({
  revision: 0,
  state: "not_released",
  sourceHash: "a".repeat(64),
  sourceChanged: false,
  today: "2026-11-30",
  timeZone: "America/Sao_Paulo",
  lastEffectiveOn: null,
  blocker: null,
  canManage: true,
  actions: ["release"],
  history: [],
  historyHasMore: false,
  ...patch,
});
let host: HTMLDivElement, root: Root, qc: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, {
    user: "actor",
    workspace: "wk",
    readonly: false,
    mode: "",
    viewId: "",
    loading: false,
    error: false,
  });
  m.keys = new Set([
    VIEW,
    MANAGE,
    "techcontracts.contracts.view.workspace",
    "techcontracts.contracts.update.workspace",
  ]);
  m.get.mockResolvedValue(fixture());
  m.search.mockResolvedValue([{ id: person, label: "Responsável selecionado" }]);
  m.transition.mockResolvedValue({
    ...fixture({ revision: 1, state: "released", actions: ["start"] }),
    duplicate: false,
    operationRevision: 1,
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
});
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
async function render() {
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(OperationalExecutionCard, { contractId: id, canEdit: true }),
      ),
    ),
  );
  await flush();
}
async function click(label: string) {
  const node = button(label);
  expect(node, label).toBeTruthy();
  await act(async () => node!.click());
  await flush();
}
async function fill(id: string, value: string) {
  const node = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
  expect(node, id).toBeTruthy();
  const proto =
    node instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
}
async function prepare() {
  await click("Liberar prestação");
  await fill("operational-effective", "2026-11-29");
  await fill("operational-responsible", "Responsável");
  await click("Responsável selecionado");
  await fill("operational-reason", "Decisão operacional explícita e conferida.");
}
it("keeps technical display independent from customer/supplier money and canonical execution", async () => {
  await render();
  expect(host.textContent).toContain("Não ativa nem pausa serviços ou projetos");
  expect(host.textContent).not.toContain("R$");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/services");
});
it("does not fetch without the own read key, while loading or after inactive/denied access", async () => {
  m.keys.delete(VIEW);
  await render();
  expect(m.get).not.toHaveBeenCalled();
  m.keys.add(VIEW);
  m.loading = true;
  await render();
  expect(m.get).not.toHaveBeenCalled();
  m.loading = false;
  m.error = true;
  await render();
  expect(m.get).not.toHaveBeenCalled();
});
it("requires own manage and server manage while readonly sessions never write", async () => {
  m.keys.delete(MANAGE);
  await render();
  expect(button("Liberar prestação")).toBeUndefined();
  m.keys.add(MANAGE);
  m.readonly = true;
  await render();
  expect(button("Liberar prestação")).toBeUndefined();
  m.readonly = false;
  m.get.mockResolvedValue(fixture({ canManage: false }));
  await render();
  await act(async () => qc.invalidateQueries({ queryKey: ["contract-operational-execution"] }));
  await flush();
  expect(button("Liberar prestação")).toBeUndefined();
});
it("query failure remains unavailable instead of implying no decisions", async () => {
  m.get.mockRejectedValueOnce(Error("query failed"));
  await render();
  expect(host.textContent).toContain("Não foi possível consultar");
  expect(host.textContent).not.toContain("Sem liberação registrada");
  await click("Tentar novamente");
  expect(host.textContent).toContain("Sem liberação registrada");
});
it("selects an active canonical member explicitly and never defaults the current user", async () => {
  await render();
  await click("Liberar prestação");
  expect((document.getElementById("operational-responsible") as HTMLInputElement).value).toBe("");
  expect(button("Confirmar decisão operacional")?.disabled).toBe(true);
  await click("Cancelar");
  expect(m.transition).not.toHaveBeenCalled();
});
it("records only the explicit operational command and leaves other flows alone", async () => {
  await render();
  await prepare();
  await click("Confirmar decisão operacional");
  expect(m.transition).toHaveBeenCalledExactlyOnceWith({
    data: expect.objectContaining({
      contractId: id,
      expectedRevision: 0,
      expectedSource: "a".repeat(64),
      action: "release",
      responsibleId: person,
      effectiveOn: "2026-11-29",
      timeZone: "America/Sao_Paulo",
    }),
  });
  expect(Object.keys(m.transition.mock.calls[0][0].data)).toHaveLength(9);
});
it("blocks future dates and short reasons without claiming a saved decision", async () => {
  await render();
  await prepare();
  await fill("operational-effective", "2026-12-01");
  expect(button("Confirmar decisão operacional")?.disabled).toBe(true);
  await fill("operational-effective", "2026-11-29");
  await fill("operational-reason", "short");
  expect(button("Confirmar decisão operacional")?.disabled).toBe(true);
  expect(m.transition).not.toHaveBeenCalled();
});
it("retains reason and exact request UUID after transient failure, changing it only on payload edits", async () => {
  m.transition.mockRejectedValueOnce(Error("network failed"));
  await render();
  await prepare();
  await click("Confirmar decisão operacional");
  expect(host.textContent).toContain("O rascunho foi mantido");
  const first = m.transition.mock.calls[0][0].data;
  await click("Confirmar decisão operacional");
  expect(m.transition.mock.calls[1][0].data).toEqual(first);
});
it("blocks stale concurrent revisions without overwriting a draft", async () => {
  await render();
  await prepare();
  await act(async () => {
    qc.setQueriesData(
      { queryKey: ["contract-operational-execution"] },
      fixture({ revision: 1, state: "released", actions: ["start"] }),
    );
  });
  await flush();
  expect(host.textContent).toContain("A origem ou a revisão mudou");
  expect((document.getElementById("operational-reason") as HTMLTextAreaElement).value).toContain(
    "conferida",
  );
  expect(button("Confirmar decisão operacional")?.disabled).toBe(true);
  expect(m.transition).not.toHaveBeenCalled();
});
it("discards the former workspace draft and cached decisions", async () => {
  await render();
  await prepare();
  m.workspace = "other";
  m.user = "other-user";
  m.get.mockRejectedValue(Error("current workspace denied"));
  await render();
  expect(host.querySelector("[role=dialog]")).toBeNull();
  expect(host.textContent).not.toContain("Responsável selecionado");
  expect(m.transition).not.toHaveBeenCalled();
});
it("search failures never become missing users or ad hoc account creation", async () => {
  m.search.mockRejectedValueOnce(Error("lookup denied"));
  await render();
  await click("Liberar prestação");
  await fill("operational-responsible", "Responsável");
  expect(host.textContent).toContain("Não foi possível consultar os responsáveis");
  expect(host.textContent).not.toContain("Nenhum resultado encontrado");
  expect(m.transition).not.toHaveBeenCalled();
});
it("presents only server-allowed state transitions and retained schedule references", async () => {
  m.get.mockResolvedValue(
    fixture({
      revision: 3,
      state: "suspended",
      actions: ["resume"],
      history: [
        {
          revision: 3,
          action: "suspend",
          effectiveOn: "2026-11-29",
          timeZone: "UTC",
          reason: "Pausa expressamente registrada.",
          responsible: { id: person, name: "Responsável escolhido" },
          actorName: "Gestor autorizado",
          createdAt: "2026-11-29T12:00:00Z",
          schedule: { revisionId: id, revision: 7, sourceHash: "b".repeat(64) },
        },
      ],
    }),
  );
  await render();
  expect(button("Retomar prestação")).toBeTruthy();
  expect(button("Liberar prestação")).toBeUndefined();
  expect(host.textContent).toContain("Cronograma de referência: revisão 7");
  expect(host.textContent).toContain("Pausa expressamente registrada");
});
it("reopens with fresh source context after a CAS refusal instead of reusing the stale draft", async () => {
  m.transition.mockRejectedValueOnce(Error("O contexto operacional mudou"));
  await render();
  await prepare();
  await click("Confirmar decisão operacional");
  await click("Cancelar");
  m.get.mockResolvedValue(fixture({ sourceHash: "b".repeat(64) }));
  await prepare();
  await click("Confirmar decisão operacional");
  expect(m.transition.mock.calls[1][0].data.expectedSource).toBe("b".repeat(64));
});
