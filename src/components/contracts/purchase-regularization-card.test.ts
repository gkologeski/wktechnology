// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import {
  emptyRegularizationData,
  PURCHASE_REGULARIZATION_KEYS,
} from "@/lib/contracts/purchase-regularization";
const m = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  user: "owner",
  workspace: "wk",
  keys: new Set<string>(),
  readOnly: false,
  mode: "",
  error: false,
  schedule: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    permissions: m.keys,
    workspaceId: m.workspace,
    isLoading: false,
    isError: m.error,
    can: (key: string) => m.keys.has(key),
  }),
}));
vi.mock("@/lib/view-as-client", () => ({
  readViewAs: () => ({ readOnly: m.readOnly, mode: m.mode, viewId: m.user }),
}));
vi.mock("@/lib/contracts/purchase-regularization.functions", () => ({
  getPurchaseRegularization: m.get,
  savePurchaseRegularization: m.save,
}));
vi.mock("./purchase-proposal-wizard", () => ({ PurchaseProposalWizard: () => null }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: PropsWithChildren) => createElement("div", null, children),
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
  DialogDescription: ({ children }: PropsWithChildren) => createElement("p", null, children),
  DialogFooter: ({ children }: PropsWithChildren) => createElement("footer", null, children),
}));
import { PurchaseRegularizationCard } from "./purchase-regularization-card";
const id = "10000000-0000-4000-8000-000000000001";
let host: HTMLDivElement, root: Root, qc: QueryClient;
const fixture = () => ({
  contractId: id,
  sourceStamp: "a".repeat(64),
  revision: 0,
  canManage: true,
  needsReview: false,
  confirmed: false,
  data: emptyRegularizationData(),
  history: [],
  historyHasMore: false,
  document: { status: "awaiting_signature", hasSignedDate: false },
});
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, { user: "owner", workspace: "wk", readOnly: false, mode: "", error: false });
  m.keys = new Set([
    PURCHASE_REGULARIZATION_KEYS.view,
    PURCHASE_REGULARIZATION_KEYS.manage,
    "techcontracts.purchase_proposals.view.workspace",
  ]);
  m.get.mockResolvedValue(fixture());
  m.save.mockResolvedValue(fixture());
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
const settle = () => new Promise((r) => setTimeout(r, 20));
async function render(role = "client") {
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(PurchaseRegularizationCard, {
          contractId: id,
          role,
          canEdit: true,
          onSchedule: m.schedule,
        }),
      ),
    );
    await settle();
  });
  await act(settle);
}
async function click(text: string) {
  const b = [...host.querySelectorAll("button")].find((x) => x.textContent === text);
  expect(b).toBeDefined();
  await act(async () => {
    b!.click();
    await settle();
  });
}
it("presents one review journey without changing records when opened or closed", async () => {
  await render();
  await click("Conferir preparação");
  expect(host.textContent).toContain("Diagnóstico");
  expect(host.textContent).toContain("não comprova assinatura");
  expect(host.textContent).toContain("Documento atual: Aguardando assinatura.");
  expect(host.textContent).not.toContain("awaiting_signature");
  expect(m.save).not.toHaveBeenCalled();
  await click("Fechar");
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
it("gives all four real date-picker buttons distinct names and matching visible labels", async () => {
  m.get.mockResolvedValue({
    ...fixture(),
    data: {
      ...emptyRegularizationData(),
      payments: [
        { id, basisPoints: 5000, expectedOn: null },
        { id: "10000000-0000-4000-8000-000000000002", basisPoints: 5000, expectedOn: null },
      ],
    },
  });
  await render();
  await click("Conferir preparação");
  await click("Continuar");
  const labels = [
    "Início da compra",
    "Término da compra",
    "Data prevista da parcela 1",
    "Data prevista da parcela 2",
  ];
  const buttons = labels.map((label) => {
    const matches = [...host.querySelectorAll<HTMLButtonElement>("button")].filter(
      (button) => button.getAttribute("aria-label") === label,
    );
    expect(matches).toHaveLength(1);
    const button = matches[0];
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.textContent).toContain("Selecionar data");
    expect(button.id).not.toBe("");
    expect(host.querySelector(`label[for="${button.id}"]`)?.textContent).toBe(label);
    return button;
  });
  expect(new Set(buttons)).toHaveProperty("size", 4);
  expect(host.querySelector('button[aria-label="Selecionar data"]')).toBeNull();
  expect(m.save).not.toHaveBeenCalled();
});
it("does not load purchase negotiation metadata without its key", async () => {
  m.keys.delete("techcontracts.purchase_proposals.view.workspace");
  await render();
  expect(host.textContent).toBe("");
  expect(m.get).not.toHaveBeenCalled();
});
it("does not load a client sale in the supplier preparation journey", async () => {
  await render("provider");
  expect(host.textContent).toBe("");
  expect(m.get).not.toHaveBeenCalled();
});
it("shows query failures instead of a false empty or confirmed preparation", async () => {
  m.get.mockRejectedValue(Error("unavailable"));
  await render();
  expect(host.textContent).toContain("Não foi possível consultar");
  expect(host.textContent).not.toContain("Condições conferidas internamente");
});
it("preserves the distinction between preparation and signature or finance", async () => {
  m.get.mockResolvedValue({ ...fixture(), revision: 1, confirmed: true });
  await render();
  expect(host.textContent).toContain(
    "Documentos, assinatura, execução e financeiro mantêm suas próprias etapas",
  );
  expect(m.save).not.toHaveBeenCalled();
});
it("resets the current dialog when actor or workspace changes", async () => {
  await render();
  await click("Conferir preparação");
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  m.user = "other";
  m.workspace = "other-workspace";
  m.get.mockResolvedValue(fixture());
  await render();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(m.get).toHaveBeenCalledTimes(3);
});
it("keeps read-only preparation fields disabled", async () => {
  m.readOnly = true;
  await render();
  await click("Conferir preparação");
  await click("Continuar");
  expect(host.querySelector("fieldset")?.disabled).toBe(true);
  expect(m.save).not.toHaveBeenCalled();
});
it("retries the exact preparation with the same request UUID after a lost response", async () => {
  m.get.mockResolvedValue({
    ...fixture(),
    data: {
      ...emptyRegularizationData(),
      hours: 170,
      businessDays: 20,
      startsOn: "2026-11-17",
      endsOn: "2026-12-15",
      sourceReference: "Agreed supplier source",
      payments: [{ id, basisPoints: 10000, expectedOn: "2026-12-21" }],
    },
  });
  m.save
    .mockRejectedValueOnce(Error("Response lost after commit"))
    .mockResolvedValueOnce({ ...fixture(), revision: 1 });
  await render();
  await click("Conferir preparação");
  await click("Continuar");
  await click("Continuar");
  const textarea = host.querySelector<HTMLTextAreaElement>("#regularization-reason")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      textarea,
      "Explicit agreed supplier conditions",
    );
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  });
  await click("Salvar preparação com pendências");
  expect(host.textContent).toContain("Response lost after commit");
  await click("Salvar preparação com pendências");
  expect(m.save).toHaveBeenCalledTimes(2);
  expect(m.save.mock.calls[1][0].data).toEqual(m.save.mock.calls[0][0].data);
  expect(host.textContent).toContain("Continue pelos registros próprios");
});
