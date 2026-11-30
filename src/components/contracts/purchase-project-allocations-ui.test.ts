// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PurchaseProjectAllocationContext } from "@/lib/contracts/purchase-project-allocations";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  projects: vi.fn(),
  deals: vi.fn(),
  save: vi.fn(),
  reverse: vi.fn(),
  salesGet: vi.fn(),
  salesSearch: vi.fn(),
  salesSet: vi.fn(),
  capabilities: vi.fn(),
  success: vi.fn(),
  errorToast: vi.fn(),
  close: vi.fn(),
  saved: vi.fn(),
  keys: new Set<string>(),
  denied: new Set<string>(),
  workspace: "wk",
  user: "buyer",
  loading: false,
  error: false,
  readonly: false,
  mode: "",
  viewId: "",
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params }: PropsWithChildren<{ to: string; params?: { id: string } }>) =>
    createElement("a", { href: to.replace("$id", params?.id ?? "") }, children),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    permissions: m.keys,
    isLoading: m.loading,
    isError: m.error,
    can: (key: string) => m.keys.has(key) && !m.denied.has(key),
    canAny: (keys: string[]) => keys.some((key) => m.keys.has(key) && !m.denied.has(key)),
  }),
}));
vi.mock("@/lib/view-as-client", () => ({
  readViewAs: () => ({ readOnly: m.readonly, mode: m.mode, viewId: m.viewId }),
}));
vi.mock("@/lib/use-debounced-value", () => ({ useDebouncedValue: (value: string) => value }));
vi.mock("@/lib/contracts/purchase-project-allocations.functions", () => ({
  getPurchaseProjectAllocations: m.get,
  searchPurchaseAllocationProjects: m.projects,
  searchPurchaseAllocationDeals: m.deals,
  savePurchaseProjectAllocations: m.save,
  getProjectPurchaseAllocations: m.reverse,
}));
vi.mock("@/lib/contracts/purchase-from-sale.functions", () => ({
  listPurchaseSales: m.salesGet,
  searchAdditionalPurchaseSales: m.salesSearch,
  setPurchaseSale: m.salesSet,
}));
vi.mock("@/lib/access-control/work-core.functions", () => ({
  getWorkCapabilities: m.capabilities,
}));
vi.mock("@/components/ui/confirm-dialog", () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock("sonner", () => ({ toast: { success: m.success, error: m.errorToast } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: PropsWithChildren) => createElement("div", null, children),
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
  DialogDescription: ({ children }: PropsWithChildren) => createElement("p", null, children),
  DialogFooter: ({ children }: PropsWithChildren) => createElement("footer", null, children),
}));
import { PurchaseProjectAllocationsCard } from "./purchase-project-allocations-card";
import { PurchaseProjectAllocationDialog } from "./purchase-project-allocation-dialog";
import { ProjectPurchaseAllocationsCard } from "@/components/projects/project-purchase-allocations-card";
import { PurchaseSalesPanel } from "./purchase-sales-panel";

const PURCHASE = "10000000-0000-4000-8000-000000000001";
const PROJECT_A = "20000000-0000-4000-8000-000000000001";
const PROJECT_B = "30000000-0000-4000-8000-000000000001";
const DEAL = "40000000-0000-4000-8000-000000000001";
const SALE = "50000000-0000-4000-8000-000000000001";
const VIEW = "techcontracts.purchase_allocations.view.workspace";
const MANAGE = "techcontracts.purchase_allocations.manage.workspace";
const fixture = (
  patch: Partial<PurchaseProjectAllocationContext> = {},
): PurchaseProjectAllocationContext => ({
  available: true,
  revision: 2,
  redacted: false,
  needsReview: false,
  canViewAllocation: true,
  canManage: true,
  items: [
    {
      project: { id: PROJECT_A, name: "Projeto Alfa", status: "active" },
      basisPoints: 6000,
      deals: [],
    },
  ],
  remainingBasisPoints: 4000,
  reason: "Motivo econômico reservado",
  actorName: "Gestor Financeiro",
  createdAt: "2026-11-29T12:00:00Z",
  history: [
    {
      revision: 1,
      reason: "Histórico econômico reservado",
      actorName: "Gestor anterior",
      createdAt: "2026-11-28T12:00:00Z",
    },
  ],
  ...patch,
});
const saleRow = {
  id: SALE,
  title: "Contrato de venda visível",
  number: "CV-1",
  starts_at: "2026-11-01",
  ends_at: "2026-11-30",
  deal_id: DEAL,
  deal_title: "Negócio visível",
  primary: true,
};
let host: HTMLDivElement, root: Root, qc: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, {
    workspace: "wk",
    user: "buyer",
    loading: false,
    error: false,
    readonly: false,
    mode: "",
    viewId: "",
    denied: new Set(),
  });
  m.keys = new Set([
    VIEW,
    MANAGE,
    "techcontracts.contracts.view.workspace",
    "techcontracts.contracts.update.workspace",
    "techprojects.projects.view.workspace",
  ]);
  m.get.mockResolvedValue(fixture());
  m.projects.mockResolvedValue([
    { id: PROJECT_A, label: "Projeto Alfa" },
    { id: PROJECT_B, label: "Projeto Beta" },
  ]);
  m.deals.mockResolvedValue([{ id: DEAL, label: "Negócio autorizado" }]);
  m.save.mockResolvedValue({ ...fixture({ revision: 3 }), duplicate: false });
  m.reverse.mockResolvedValue({
    available: true,
    rows: [
      {
        purchase: { id: PURCHASE, label: "Compra autorizada" },
        revision: 2,
        needsReview: false,
        canViewAllocation: true,
        basisPoints: 6000,
      },
    ],
    hasMore: false,
  });
  m.salesGet.mockResolvedValue({ role: "client", rows: [saleRow], redacted: false });
  m.salesSearch.mockResolvedValue([{ id: SALE, label: "Venda adicional disponível" }]);
  m.capabilities.mockResolvedValue([{ id: SALE, can_update: true }]);
  m.saved.mockResolvedValue(undefined);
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
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
async function render(node: ReactNode) {
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, node)));
  await flush();
}
async function card(canEdit = true) {
  await render(
    createElement(PurchaseProjectAllocationsCard, {
      purchaseId: PURCHASE,
      role: "client",
      canEdit,
    }),
  );
}
async function dialog(context = fixture()) {
  await render(
    createElement(PurchaseProjectAllocationDialog, {
      purchaseId: PURCHASE,
      context,
      contextKey: "actor:workspace:purchase",
      parentAllowed: true,
      onClose: m.close,
      onSaved: m.saved,
    }),
  );
}
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((node) => node.textContent?.trim() === text);
async function click(text: string) {
  const node = button(text);
  expect(node, text).toBeTruthy();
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
async function pick(text: string) {
  const node = [...host.querySelectorAll("[role=option]")].find(
    (node) => node.textContent === text,
  );
  expect(node, text).toBeTruthy();
  await act(async () => (node as HTMLButtonElement).click());
  await flush();
}
async function review() {
  await click("Continuar");
  await click("Continuar");
  await fill("purchase-allocation-reason", "Revisão explícita autorizada.");
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("shows explicit partial allocation and its history without financial transaction values", async () => {
  await card();
  expect(host.textContent).toContain("Projeto Alfa");
  expect(host.textContent).toContain("60%");
  expect(host.textContent).toContain("A distribuir entre projetos: 40%");
  expect(host.textContent).toContain("Motivo econômico reservado");
  expect(host.textContent).toContain("Histórico econômico reservado");
  expect(host.textContent).not.toContain("R$");
});
it("projects technical references only when allocation viewing is not granted", async () => {
  m.keys.delete(VIEW);
  await card();
  expect(host.textContent).toContain("Projeto Alfa");
  for (const secret of [
    "60%",
    "40%",
    "Motivo econômico reservado",
    "Histórico econômico reservado",
    "Gestor Financeiro",
  ])
    expect(host.textContent).not.toContain(secret);
  expect(button("Definir projetos e rateio")).toBeUndefined();
});
it("honors server denial, explicit denial, read-only and missing parent update independently", async () => {
  m.get.mockResolvedValue(fixture({ canManage: false }));
  await card();
  expect(button("Definir projetos e rateio")).toBeUndefined();
  m.get.mockResolvedValue(fixture());
  m.denied.add(MANAGE);
  await card();
  expect(button("Definir projetos e rateio")).toBeUndefined();
  m.denied.clear();
  m.readonly = true;
  await card();
  expect(button("Definir projetos e rateio")).toBeUndefined();
  m.readonly = false;
  await card(false);
  expect(button("Definir projetos e rateio")).toBeUndefined();
});
it("blocks hidden partial plans without displaying any returned target or percentage", async () => {
  m.get.mockResolvedValue(fixture({ redacted: true }));
  await card();
  expect(host.textContent).toContain("preservar o plano completo");
  expect(host.textContent).not.toContain("Projeto Alfa");
  expect(host.textContent).not.toContain("60%");
  expect(button("Definir projetos e rateio")).toBeUndefined();
});
it("does not turn query failure into an empty plan", async () => {
  m.get.mockRejectedValueOnce(new Error("query failed"));
  await card();
  expect(host.textContent).toContain("Não foi possível consultar");
  expect(host.textContent).not.toContain("Nenhum projeto associado");
  await click("Tentar novamente");
  expect(host.textContent).toContain("Projeto Alfa");
});
it("does not request references for a missing project permission or unsettled session", async () => {
  m.keys.delete("techprojects.projects.view.workspace");
  await card();
  expect(m.get).not.toHaveBeenCalled();
  m.loading = true;
  await card();
  expect(m.get).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Projeto Alfa");
});
it("adds canonical projects with blank allocation and preserves partial remainder on save", async () => {
  await dialog();
  await fill("purchase-allocation-project", "Projeto");
  expect(m.projects).toHaveBeenCalledWith({ data: { purchaseId: PURCHASE, search: "Projeto" } });
  expect([...host.querySelectorAll("[role=option]")].map((n) => n.textContent)).toEqual([
    "Projeto Beta",
  ]);
  await pick("Projeto Beta");
  await click("Continuar");
  expect((document.getElementById("project-percent-1") as HTMLInputElement).value).toBe("");
  await click("Continuar");
  await fill("purchase-allocation-reason", "Alocação parcial sem inferir horas.");
  await click("Confirmar vínculos e rateio");
  expect(m.save).toHaveBeenCalledWith({
    data: expect.objectContaining({
      expectedRevision: 2,
      items: [
        { projectId: PROJECT_A, basisPoints: 6000, deals: [] },
        { projectId: PROJECT_B, basisPoints: null, deals: [] },
      ],
    }),
  });
});
it("requires explicit percentages with at most two decimals and rejects excess total", async () => {
  await dialog();
  await fill("purchase-allocation-project", "Beta");
  await pick("Projeto Beta");
  await click("Continuar");
  await fill("project-percent-1", "50");
  expect(button("Continuar")?.disabled).toBe(true);
  await fill("project-percent-1", "101");
  expect(button("Continuar")?.disabled).toBe(true);
  expect(host.textContent).toContain(
    "Informe percentuais entre 0% e 100%, com até duas casas decimais.",
  );
  expect(host.textContent).not.toContain("Expected number");
  expect(host.textContent).not.toMatch(/\bnan\b/i);
  expect(m.save).not.toHaveBeenCalled();
  await fill("project-percent-1", "12,345");
  expect(button("Continuar")?.disabled).toBe(true);
  expect(host.textContent).toContain(
    "Informe percentuais entre 0% e 100%, com até duas casas decimais.",
  );
  expect(host.textContent).not.toContain("Expected number");
  expect(host.textContent).not.toMatch(/\bnan\b/i);
  expect(m.save).not.toHaveBeenCalled();
  await fill("project-percent-1", "12,34");
  expect(button("Continuar")?.disabled).toBe(false);
  await click("Continuar");
  expect(host.querySelector('[aria-current="step"]')?.textContent).toContain("Conferência");
  expect(host.textContent).not.toContain("Informe percentuais entre 0% e 100%");
  expect(host.textContent).toContain("12,34%");
  await fill("purchase-allocation-reason", "Duas casas decimais revisadas.");
  await click("Confirmar vínculos e rateio");
  expect(m.save.mock.calls[0][0].data.items[1].basisPoints).toBe(1234);
});
it("records optional deal percentages within the project parcel rather than deriving them from the purchase", async () => {
  await dialog();
  await click("Continuar");
  await click("Distribuir entre negócios (opcional)");
  await fill("allocation-deal-0", "Negócio");
  await pick("Negócio autorizado");
  expect(button("Continuar")?.disabled).toBe(true);
  await fill("deal-percent-0-0", "50");
  await click("Continuar");
  await fill("purchase-allocation-reason", "Rateio interno dos negócios revisado.");
  await click("Confirmar vínculos e rateio");
  expect(m.save.mock.calls[0][0].data.items[0]).toEqual({
    projectId: PROJECT_A,
    basisPoints: 6000,
    deals: [{ dealId: DEAL, basisPoints: 5000 }],
  });
});
it("blocks deals attached to an undistributed project without silently dropping them", async () => {
  await dialog(
    fixture({
      items: [
        {
          project: { id: PROJECT_A, name: "Projeto Alfa", status: "active" },
          basisPoints: null,
          deals: [{ deal: { id: DEAL, name: "Negócio autorizado" }, basisPoints: 5000 }],
        },
      ],
    }),
  );
  await click("Continuar");
  expect(button("Continuar")?.disabled).toBe(true);
  expect(m.save).not.toHaveBeenCalled();
  expect((document.getElementById("deal-percent-0-0") as HTMLInputElement).value).toBe("50");
});
it("permits explicit zero and empty plans without guessing one hundred percent", async () => {
  await dialog();
  await click("Continuar");
  await fill("project-percent-0", "0");
  await click("Continuar");
  await fill("purchase-allocation-reason", "Percentual zero confirmado.");
  await click("Confirmar vínculos e rateio");
  expect(m.save.mock.calls[0][0].data.items[0].basisPoints).toBe(0);
  await act(async () => root.unmount());
  root = createRoot(host);
  m.save.mockClear();
  await dialog();
  await click("Remover projeto");
  await review();
  await click("Confirmar vínculos e rateio");
  expect(m.save.mock.calls[0][0].data.items).toEqual([]);
});
it("cancels without saving and requires a meaningful reason before confirmation", async () => {
  await dialog();
  await click("Continuar");
  await click("Continuar");
  await fill("purchase-allocation-reason", "Curto");
  expect(button("Confirmar vínculos e rateio")?.disabled).toBe(true);
  await click("Cancelar");
  expect(m.close).toHaveBeenCalledOnce();
  expect(m.save).not.toHaveBeenCalled();
});
it("preserves a failed draft and retries the exact command identity until the payload changes", async () => {
  m.save.mockRejectedValueOnce(new Error("Falha temporária"));
  await dialog();
  await review();
  await click("Confirmar vínculos e rateio");
  expect(host.textContent).toContain("O rascunho foi mantido");
  const first = m.save.mock.calls[0][0].data;
  await click("Confirmar vínculos e rateio");
  expect(m.save.mock.calls[1][0].data).toEqual(first);
  m.save.mockRejectedValueOnce(new Error("Nova falha"));
  await fill("purchase-allocation-reason", "Motivo alterado depois da primeira tentativa.");
  await click("Confirmar vínculos e rateio");
  expect(m.save.mock.calls[2][0].data.requestId).not.toBe(first.requestId);
});
it("keeps a stale CAS draft visible and blocks replacing a concurrent revision", async () => {
  await dialog();
  await review();
  await dialog(fixture({ revision: 3 }));
  expect(host.textContent).toContain("Existe uma revisão mais recente");
  expect((document.getElementById("purchase-allocation-reason") as HTMLTextAreaElement).value).toBe(
    "Revisão explícita autorizada.",
  );
  expect(button("Confirmar vínculos e rateio")?.disabled).toBe(true);
  expect(m.save).not.toHaveBeenCalled();
});
it("reopens against a fresh revision after a server CAS conflict", async () => {
  m.save.mockRejectedValueOnce(new Error("Revisão concorrente"));
  await card();
  await click("Definir projetos e rateio");
  await review();
  await click("Confirmar vínculos e rateio");
  expect(host.textContent).toContain("Revisão concorrente");
  await click("Cancelar");
  m.get.mockResolvedValue(fixture({ revision: 4 }));
  await click("Definir projetos e rateio");
  await review();
  m.save.mockResolvedValueOnce({ ...fixture({ revision: 5 }), duplicate: false });
  await click("Confirmar vínculos e rateio");
  expect(m.save.mock.calls[1][0].data.expectedRevision).toBe(4);
});
it("does not accept obsolete project results after a new search or revision context", async () => {
  const old = deferred<{ id: string; label: string }[]>();
  m.projects.mockReturnValueOnce(old.promise);
  await dialog();
  await fill("purchase-allocation-project", "Antigo");
  await fill("purchase-allocation-project", "Novo");
  expect(host.textContent).toContain("Projeto Beta");
  await act(async () => old.resolve([{ id: PROJECT_B, label: "Resultado obsoleto" }]));
  await flush();
  expect(host.textContent).not.toContain("Resultado obsoleto");
});
it("hides cached picker options while a fresh permission-sensitive revalidation is pending", async () => {
  await dialog();
  await fill("purchase-allocation-project", "Beta");
  expect(host.querySelector("[role=option]")).toBeTruthy();
  const pending = deferred<{ id: string; label: string }[]>();
  m.projects.mockReturnValueOnce(pending.promise);
  await act(async () => {
    void qc.invalidateQueries({ queryKey: ["purchase-allocation-picker"] });
  });
  await flush();
  expect(host.querySelector("[role=option]")).toBeNull();
  await act(async () => pending.resolve([]));
  await flush();
  expect(host.querySelector("[role=option]")).toBeNull();
});
it("distinguishes search failure from a missing project and does not offer ad hoc creation", async () => {
  m.projects.mockRejectedValueOnce(new Error("RLS query failure"));
  await dialog();
  await fill("purchase-allocation-project", "Projeto");
  expect(host.textContent).toContain("Não foi possível buscar");
  expect(host.textContent).not.toContain("Nenhum resultado encontrado");
  expect(button("Criar projeto")).toBeUndefined();
});
it("discards the former actor's modal and ignores its late save completion", async () => {
  const pending = deferred<ReturnType<typeof fixture> & { duplicate: boolean }>();
  m.save.mockReturnValueOnce(pending.promise);
  await card();
  await click("Definir projetos e rateio");
  await review();
  await click("Confirmar vínculos e rateio");
  m.user = "other-user";
  m.workspace = "other-workspace";
  m.get.mockResolvedValue(fixture({ available: false, items: [], canManage: false }));
  await card();
  expect(host.querySelector("[role=dialog]")).toBeNull();
  await act(async () => pending.resolve({ ...fixture({ revision: 3 }), duplicate: false }));
  await flush();
  expect(m.success).not.toHaveBeenCalled();
});
it("removes economic details immediately when the viewing grant is withdrawn", async () => {
  await card();
  await click("Definir projetos e rateio");
  m.keys.delete(VIEW);
  await card();
  expect(host.querySelector("[role=dialog]")).toBeNull();
  expect(host.textContent).not.toContain("60%");
  expect(host.textContent).not.toContain("Motivo econômico reservado");
});
it("projects reverse purchase links without economic details and reports a bounded scan accurately", async () => {
  m.keys.delete(VIEW);
  m.reverse.mockResolvedValue({
    available: true,
    rows: [
      {
        purchase: { id: PURCHASE, label: "Compra autorizada" },
        revision: 2,
        needsReview: false,
        canViewAllocation: true,
        basisPoints: 6000,
      },
    ],
    hasMore: true,
  });
  await render(createElement(ProjectPurchaseAllocationsCard, { projectId: PROJECT_A }));
  expect(host.textContent).toContain("Compra autorizada");
  expect(host.textContent).not.toContain("60%");
  expect(host.textContent).toContain("A consulta atingiu o limite");
  expect(host.textContent).not.toContain("mais compras acessíveis");
});
it("searches additional sales with update authority only and links only after explicit confirmation", async () => {
  await render(
    createElement(PurchaseSalesPanel, { contractId: PURCHASE, role: "client", canEdit: true }),
  );
  expect(host.textContent).not.toContain("R$");
  await fill(`purchase-add-sale-${PURCHASE}`, "Venda");
  expect(m.salesSearch).toHaveBeenCalledWith({ data: { purchaseId: PURCHASE, search: "Venda" } });
  await pick("Venda adicional disponível");
  expect(m.salesSet).not.toHaveBeenCalled();
  await click("Incluir");
  expect(m.salesSet).toHaveBeenCalledWith({
    data: { purchaseId: PURCHASE, saleId: SALE, link: true },
  });
});
it("does not claim completeness or suggest dates for a known hidden sales subset", async () => {
  m.salesGet.mockResolvedValue({
    role: "client",
    rows: [saleRow, { ...saleRow, id: PROJECT_B }],
    redacted: true,
  });
  await render(
    createElement(PurchaseSalesPanel, { contractId: PURCHASE, role: "client", canEdit: true }),
  );
  expect(host.textContent).toContain("vínculos indisponíveis");
  expect(host.textContent).not.toContain("Contrato de venda visível");
  expect(host.textContent).not.toContain("Intervalo das vendas visíveis");
  expect(button("Incluir")).toBeUndefined();
});
it("keeps reverse unlink unavailable without exact target update capability", async () => {
  m.salesGet.mockResolvedValue({
    role: "provider",
    rows: [{ ...saleRow, primary: false }],
    redacted: false,
  });
  m.capabilities.mockResolvedValue([{ id: SALE, can_update: false }]);
  await render(
    createElement(PurchaseSalesPanel, { contractId: PURCHASE, role: "provider", canEdit: true }),
  );
  expect(host.textContent).toContain("Contrato de venda visível");
  expect(button("Remover vínculo")).toBeUndefined();
  expect(m.salesSet).not.toHaveBeenCalled();
});

it("discards cached references and an editing draft when the simulated view session changes", async () => {
  await card();
  await click("Definir projetos e rateio");
  m.viewId = "fresh-view-session";
  m.get.mockResolvedValue(fixture({ available: false, canManage: false, items: [] }));
  await card();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).not.toContain("Projeto Alfa");
  expect(m.get.mock.calls.length).toBeGreaterThanOrEqual(3);
});

function fullPlan(): PurchaseProjectAllocationContext["items"] {
  return Array.from({ length: 4 }, (_, index) => ({
    project: {
      id: `a0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      name: `Projeto de escala ${index + 1}`,
      status: "active",
    },
    basisPoints: 2500,
    deals: Array.from({ length: 50 }, (_, dealIndex) => ({
      deal: {
        id: `b0000000-0000-4000-8000-${String(dealIndex + 1).padStart(12, "0")}`,
        name: `Negócio de escala ${dealIndex + 1}`,
      },
      basisPoints: 200,
    })),
  }));
}
it("counts every project-deal relationship and offers additions again only after explicit removal", async () => {
  await dialog(fixture({ items: fullPlan(), remainingBasisPoints: 0 }));
  await click("Continuar");
  expect(host.textContent).toContain("Relações projeto-negócio: 200/200");
  expect(host.textContent).toContain("Limite global atingido");
  expect(host.querySelectorAll('input[id^="deal-percent-"]')).toHaveLength(200);
  expect(host.querySelector('input[id^="allocation-deal-"]')).toBeNull();
  expect(button("Continuar")?.disabled).toBe(false);
  await click("Remover negócio");
  expect(host.textContent).toContain("Relações projeto-negócio: 199/200");
  expect(host.querySelectorAll('input[id^="deal-percent-"]')).toHaveLength(199);
  expect(document.getElementById("allocation-deal-0")).toBeTruthy();
  expect(m.save).not.toHaveBeenCalled();
});
it("preserves an over-limit received plan and blocks conference instead of truncating targets", async () => {
  const items = fullPlan();
  items.push({
    project: {
      id: "a0000000-0000-4000-8000-000000000011",
      name: "Projeto adicional",
      status: "active",
    },
    basisPoints: 0,
    deals: [{ deal: { id: DEAL, name: "Relação excedente" }, basisPoints: 10000 }],
  });
  await dialog(fixture({ items, remainingBasisPoints: 0 }));
  await click("Continuar");
  expect(host.textContent).toContain("Relações projeto-negócio: 201/200");
  expect(host.textContent).toContain("O limite global foi excedido");
  expect(host.querySelectorAll('input[id^="deal-percent-"]')).toHaveLength(201);
  expect(button("Continuar")?.disabled).toBe(true);
  expect(m.save).not.toHaveBeenCalled();
});
