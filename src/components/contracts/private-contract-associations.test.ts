// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SERVICE_CONTRACT_ASSOCIATION_PERMISSION } from "@/lib/services/contract-association";
import { FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION } from "@/lib/finance/contract-reconciliation";

const m = vi.hoisted(() => ({
  user: "user-one",
  workspace: "workspace-one",
  grants: new Set<string>(),
  deny: new Set<string>(),
  inactive: false,
  readOnly: false,
  serviceGet: vi.fn(),
  serviceSearch: vi.fn(),
  serviceAssociate: vi.fn(),
  financeGet: vi.fn(),
  financeSearch: vi.fn(),
  financeServices: vi.fn(),
  financeAssociate: vi.fn(),
  reverseServices: vi.fn(),
  reverseFinance: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  rawSearch: vi.fn(),
  rawConfirm: vi.fn(),
  rawDone: vi.fn(),
  companySearch: vi.fn(),
  updateCompany: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params, ...props }: any) =>
    createElement("a", { ...props, href: to.replace("$id", params.id) }, children),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    permissions: new Set([...m.grants].filter((key) => !m.deny.has(key))),
    isLoading: false,
    isError: m.inactive,
    can: (key: string) => m.grants.has(key) && !m.deny.has(key),
    canAny: (keys: string[]) => keys.some((key) => m.grants.has(key) && !m.deny.has(key)),
  }),
}));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => ({ readOnly: m.readOnly }) }));
vi.mock("@/lib/services/contract-association.functions", () => ({
  getServiceContractAssociation: m.serviceGet,
  searchServiceAssociationContracts: m.serviceSearch,
  associateServiceContract: m.serviceAssociate,
  getLaterServicesForContract: m.reverseServices,
}));
vi.mock("@/lib/finance/contract-reconciliation.functions", () => ({
  getFinancialContractReconciliation: m.financeGet,
  searchFinanceReconciliationContracts: m.financeSearch,
  listCompatibleServiceAssociations: m.financeServices,
  reconcileFinancialEntry: m.financeAssociate,
  getReconciledEntriesForContract: m.reverseFinance,
}));
vi.mock("@/lib/use-debounced-value", () => ({ useDebouncedValue: (value: unknown) => value }));
vi.mock("@/lib/workflow-refs.functions", () => ({ searchCompanies: m.companySearch }));
vi.mock("@/lib/finance.functions", () => ({ updateFinancialEntry: m.updateCompany }));
vi.mock("sonner", () => ({ toast: { success: m.success, error: m.error } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: PropsWithChildren<{ open: boolean }>) =>
    open ? createElement("div", null, children) : null,
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
  DialogDescription: ({ children }: PropsWithChildren) => createElement("p", null, children),
  DialogFooter: ({ children }: PropsWithChildren) => createElement("footer", null, children),
}));
import { ServiceContractAssociationCard } from "@/components/services/service-contract-association-card";
import { FinancialContractReconciliationCard } from "@/components/finance/financial-contract-reconciliation-card";
import { ContractLaterAssociationsCard } from "./contract-later-associations-card";
import { PrivateContractAssociationDialog } from "./private-contract-association-dialog";

const SOURCE = "10000000-0000-4000-8000-000000000001";
const CONTRACT = "20000000-0000-4000-8000-000000000002";
const SERVICE = "30000000-0000-4000-8000-000000000003";
const COMPANY = "60000000-0000-4000-8000-000000000006";
const REASON = "Documento formalizado depois da prestação já registrada.";
const SALES = {
  id: CONTRACT,
  label: "Contrato de venda autorizado",
  role: "provider" as const,
  status: "awaiting_signature",
};
const PURCHASE = {
  id: "40000000-0000-4000-8000-000000000004",
  label: "Contrato de compra da prestadora",
  role: "client" as const,
  status: "active",
};
const NORMAL = [
  "techservice.services.view.own",
  "techservice.services.update.own",
  "techcontracts.contracts.view.own",
  "techfinance.entries.view.own",
  "techfinance.entries.update.own",
];
let host: HTMLDivElement, root: Root, qc: QueryClient;
beforeEach(() => {
  vi.resetAllMocks();
  m.user = "user-one";
  m.workspace = "workspace-one";
  m.inactive = false;
  m.readOnly = false;
  m.deny = new Set();
  m.grants = new Set([
    ...NORMAL,
    SERVICE_CONTRACT_ASSOCIATION_PERMISSION,
    FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION,
  ]);
  m.serviceGet.mockResolvedValue({ linked: false, association: null, canManage: true });
  m.financeGet.mockResolvedValue({ linked: false, association: null, canManage: true });
  m.serviceSearch.mockResolvedValue([SALES, PURCHASE]);
  m.financeSearch.mockResolvedValue([SALES, PURCHASE]);
  m.rawSearch.mockResolvedValue([SALES]);
  m.financeServices.mockResolvedValue([{ id: SERVICE, name: "Execução operacional existente" }]);
  m.serviceAssociate.mockResolvedValue({
    linked: true,
    association: null,
    canManage: false,
    duplicate: false,
  });
  m.financeAssociate.mockResolvedValue({
    linked: true,
    association: null,
    canManage: false,
    duplicate: false,
  });
  m.reverseServices.mockResolvedValue({
    available: true,
    rows: [{ id: SERVICE, name: "Execução posterior", status: "completed" }],
  });
  m.reverseFinance.mockResolvedValue({
    available: true,
    rows: [
      {
        id: SOURCE,
        description: "Título financeiro já existente",
        direction: "receivable",
        status: "paid",
      },
    ],
  });
  m.companySearch.mockResolvedValue([{ id: COMPANY, name: "Empresa autorizada" }]);
  m.updateCompany.mockResolvedValue({
    id: SOURCE,
    workspace_id: "workspace-one",
    counterparty_company_id: COMPANY,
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
async function flush() {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 15));
  });
}
async function render(element: ReturnType<typeof createElement>) {
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, element)));
  await flush();
}
async function service(role: "provider" | "client" = "provider") {
  await render(createElement(ServiceContractAssociationCard, { serviceId: SOURCE, role }));
}
async function finance(
  direction: "receivable" | "payable" = "receivable",
  extra: {
    disabled?: boolean;
    existingServiceId?: string;
    companyId?: string | null;
    companyLabel?: string | null;
  } = {},
) {
  await render(
    createElement(FinancialContractReconciliationCard, {
      entryId: SOURCE,
      direction,
      companyId: COMPANY,
      companyLabel: "Empresa já identificada",
      ...extra,
    }),
  );
}
function button(label: string) {
  return Array.from(host.querySelectorAll("button")).find(
    (node) => node.textContent?.trim() === label,
  );
}
async function click(label: string) {
  expect(button(label), `button ${label}`).toBeTruthy();
  await act(async () => button(label)!.click());
  await flush();
}
async function input(id: string, value: string) {
  const field = host.querySelector(`#${id}`) as HTMLInputElement | HTMLTextAreaElement;
  expect(field).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
}
async function pick(label: string) {
  const option = Array.from(host.querySelectorAll('[role="option"]')).find((node) =>
    node.textContent?.includes(label),
  );
  expect(option, `option ${label}`).toBeTruthy();
  await act(async () => (option as HTMLButtonElement).click());
  await flush();
}
async function chooseContract(label = SALES.label) {
  await input("later-contract-search", "Contrato");
  await pick(label);
}
async function review() {
  await click("Continuar");
  expect(button("Continuar")?.disabled).toBe(true);
  await input("later-association-reason", REASON);
  await click("Continuar");
}

it("service association UI allows explicit confirmation without loading financial data", async () => {
  await service();
  await click("Associar contrato");
  await chooseContract();
  await review();
  expect(host.textContent).toContain("Nenhuma cobrança ou pagamento será gerado");
  expect(host.textContent).toContain("Confira o contrato e o motivo.");
  expect(host.textContent).toContain(
    "Depois de confirmada, esta associação não pode ser alterada nesta tela.",
  );
  expect(m.serviceAssociate).not.toHaveBeenCalled();
  await click("Confirmar associação");
  expect(m.serviceAssociate).toHaveBeenCalledWith({
    data: {
      serviceId: SOURCE,
      contractId: CONTRACT,
      requestId: expect.any(String),
      reason: REASON,
    },
  });
  expect(m.financeGet).not.toHaveBeenCalled();
  expect(m.financeSearch).not.toHaveBeenCalled();
  expect(m.financeAssociate).not.toHaveBeenCalled();
});
it("service association UI rejects missing key", async () => {
  m.grants.delete(SERVICE_CONTRACT_ASSOCIATION_PERMISSION);
  await service();
  expect(button("Associar contrato")).toBeUndefined();
  expect(m.serviceAssociate).not.toHaveBeenCalled();
});
it("service association UI respects explicit deny", async () => {
  m.deny.add(SERVICE_CONTRACT_ASSOCIATION_PERMISSION);
  await service();
  expect(button("Associar contrato")).toBeUndefined();
});
it("service association UI discards previous workspace response", async () => {
  let resolve!: (value: unknown) => void;
  m.serviceGet.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await service();
  m.workspace = "workspace-two";
  await service();
  await act(async () =>
    resolve({
      linked: true,
      association: {
        id: "old",
        contract: { ...SALES, label: "Documento privado do workspace anterior" },
        actorName: "Outro responsável",
        createdAt: "2026-11-29T12:00:00Z",
        reason: "Motivo privado anterior",
      },
      canManage: false,
    }),
  );
  expect(host.textContent).not.toContain("Documento privado do workspace anterior");
  expect(host.textContent).not.toContain("Motivo privado anterior");
});
it("service association UI blocks inactive members", async () => {
  m.inactive = true;
  await service();
  expect(host.textContent).toBe("");
  expect(m.serviceGet).not.toHaveBeenCalled();
  expect(m.serviceAssociate).not.toHaveBeenCalled();
});
it("service association UI requires both ordinary update and record authority", async () => {
  m.grants.delete("techservice.services.update.own");
  await service();
  expect(button("Associar contrato")).toBeUndefined();
  m.grants.add("techservice.services.update.own");
  m.serviceGet.mockResolvedValue({ linked: false, association: null, canManage: false });
  await service();
  expect(button("Associar contrato")).toBeUndefined();
});
it("read-only sessions retain permitted history but never offer association", async () => {
  m.readOnly = true;
  m.serviceGet.mockResolvedValue({
    linked: true,
    association: {
      id: "link",
      contract: SALES,
      actorName: "Responsável autorizado",
      createdAt: "2026-11-29T12:00:00Z",
      reason: REASON,
    },
    canManage: true,
  });
  await service();
  expect(host.textContent).toContain(SALES.label);
  expect(host.textContent).toContain("Responsável autorizado");
  expect(button("Associar contrato")).toBeUndefined();
});
it("restricted target hides association identifiers reasons and actor names", async () => {
  m.serviceGet.mockResolvedValue({ linked: true, association: null, canManage: false });
  await service();
  expect(host.textContent).toContain("Vínculo registrado");
  expect(host.textContent).not.toContain("Nenhum contrato");
  expect(host.querySelector("a")).toBeNull();
  expect(button("Associar contrato")).toBeUndefined();
});
it("service contract picker separates purchase and sale roles defensively", async () => {
  await service("client");
  await click("Associar contrato");
  await input("later-contract-search", "Contrato");
  expect(host.querySelector('[role="listbox"]')?.textContent).toContain(PURCHASE.label);
  expect(host.querySelector('[role="listbox"]')?.textContent).not.toContain(SALES.label);
  expect(host.textContent).not.toContain("Criar contrato");
  expect(m.serviceAssociate).not.toHaveBeenCalled();
});
it("association search failure has retry rather than a false empty result", async () => {
  m.serviceSearch.mockRejectedValueOnce(new Error("Falha de consulta"));
  await service();
  await click("Associar contrato");
  await input("later-contract-search", "Contrato");
  expect(host.textContent).toContain("Não foi possível buscar os contratos compatíveis");
  expect(host.textContent).not.toContain("Nenhum resultado");
  await click("Tentar novamente");
  expect(host.querySelector('[role="listbox"]')?.textContent).toContain(SALES.label);
});
it("cancellation and short reasons never save the selected contract", async () => {
  await service();
  await click("Associar contrato");
  await chooseContract();
  await click("Continuar");
  await input("later-association-reason", "curto");
  expect(button("Continuar")?.disabled).toBe(true);
  await click("Cancelar");
  expect(m.serviceAssociate).not.toHaveBeenCalled();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
it("denied confirmation preserves the draft and the retry request UUID", async () => {
  m.serviceAssociate.mockRejectedValueOnce(new Error("Permissão revogada na confirmação"));
  await service();
  await click("Associar contrato");
  await chooseContract();
  await review();
  await click("Confirmar associação");
  expect(host.textContent).toContain(REASON);
  expect(m.error).toHaveBeenCalledWith("Permissão revogada na confirmação");
  await click("Confirmar associação");
  expect(m.serviceAssociate.mock.calls[0][0].data.requestId).toBe(
    m.serviceAssociate.mock.calls[1][0].data.requestId,
  );
});
it("late association result cannot navigate or notify the next workspace", async () => {
  let resolve!: (value: unknown) => void;
  m.serviceAssociate.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await service();
  await click("Associar contrato");
  await chooseContract();
  await review();
  await click("Confirmar associação");
  m.workspace = "workspace-two";
  await service();
  await act(async () => resolve({ linked: true }));
  expect(m.success).not.toHaveBeenCalled();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
it("shared association dialog independently blocks a stale permissive parent", async () => {
  m.grants.delete(SERVICE_CONTRACT_ASSOCIATION_PERMISSION);
  await render(
    createElement(PrivateContractAssociationDialog, {
      mode: "service",
      contextKey: "source-one",
      allowed: true,
      expectedRole: "provider",
      searchContracts: m.rawSearch,
      onConfirm: m.rawConfirm,
      onDone: m.rawDone,
      onClose: vi.fn(),
    }),
  );
  expect((host.querySelector("#later-contract-search") as HTMLInputElement).disabled).toBe(true);
  expect(button("Continuar")?.disabled).toBe(true);
  expect(m.rawSearch).not.toHaveBeenCalled();
  expect(m.rawConfirm).not.toHaveBeenCalled();
});
it("shared dialog stops an open flow after a live deny without trusting its parent", async () => {
  const props = {
    mode: "service" as const,
    contextKey: "source-one",
    allowed: true,
    expectedRole: "provider" as const,
    searchContracts: m.rawSearch,
    onConfirm: m.rawConfirm,
    onDone: m.rawDone,
    onClose: vi.fn(),
  };
  await render(createElement(PrivateContractAssociationDialog, props));
  await chooseContract();
  await review();
  m.deny.add(SERVICE_CONTRACT_ASSOCIATION_PERMISSION);
  await render(createElement(PrivateContractAssociationDialog, props));
  expect(button("Confirmar associação")?.disabled).toBe(true);
  expect(host.textContent).not.toContain(REASON);
  await click("Confirmar associação");
  expect(m.rawConfirm).not.toHaveBeenCalled();
});
it("shared dialog refuses to retarget an existing draft to another actor or workspace", async () => {
  const props = {
    mode: "service" as const,
    contextKey: "same-parent-key",
    allowed: true,
    expectedRole: "provider" as const,
    searchContracts: m.rawSearch,
    onConfirm: m.rawConfirm,
    onDone: m.rawDone,
    onClose: vi.fn(),
  };
  await render(createElement(PrivateContractAssociationDialog, props));
  await chooseContract();
  await review();
  m.user = "user-two";
  m.workspace = "workspace-two";
  await render(createElement(PrivateContractAssociationDialog, props));
  expect(button("Confirmar associação")?.disabled).toBe(true);
  expect(host.textContent).not.toContain(REASON);
  await click("Confirmar associação");
  expect(m.rawConfirm).not.toHaveBeenCalled();
});

it("finance association UI allows explicit confirmation and explains automatic generation hold", async () => {
  await finance();
  await click("Associar ao contrato");
  await chooseContract();
  await review();
  expect(host.textContent).toContain("Zero novos lançamentos");
  expect(host.textContent).toContain(
    "Lançamentos deste contrato serão conciliados manualmente; gerações automáticas ficam bloqueadas para evitar duplicidade.",
  );
  await click("Confirmar associação");
  expect(m.financeAssociate).toHaveBeenCalledWith({
    data: {
      entryId: SOURCE,
      contractId: CONTRACT,
      serviceId: null,
      requestId: expect.any(String),
      reason: REASON,
    },
  });
  expect(m.serviceAssociate).not.toHaveBeenCalled();
});
it("finance association UI rejects missing key", async () => {
  m.grants.delete(FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION);
  await finance();
  expect(button("Associar ao contrato")).toBeUndefined();
  expect(m.financeAssociate).not.toHaveBeenCalled();
});
it("finance association UI respects explicit deny", async () => {
  m.deny.add(FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION);
  await finance();
  expect(button("Associar ao contrato")).toBeUndefined();
});
it("finance association UI discards previous workspace response", async () => {
  let resolve!: (value: unknown) => void;
  m.financeGet.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await finance();
  m.workspace = "workspace-two";
  await finance();
  await act(async () =>
    resolve({
      linked: true,
      association: {
        contract: { ...SALES, label: "Financeiro do workspace anterior" },
        service: null,
        actorName: "Pessoa anterior",
        createdAt: "2026-11-29T12:00:00Z",
        reason: "Conciliação privada anterior",
      },
      canManage: false,
    }),
  );
  expect(host.textContent).not.toContain("Financeiro do workspace anterior");
  expect(host.textContent).not.toContain("Conciliação privada anterior");
});
it("finance association UI blocks inactive members", async () => {
  m.inactive = true;
  await finance();
  expect(m.financeGet).not.toHaveBeenCalled();
  expect(m.financeAssociate).not.toHaveBeenCalled();
  expect(host.textContent).toBe("");
});
it("finance association respects read-only and revalidating record capability", async () => {
  await finance("receivable", { disabled: true });
  expect(button("Associar ao contrato")).toBeUndefined();
  m.readOnly = true;
  await finance();
  expect(button("Associar ao contrato")).toBeUndefined();
});
it("payable association never offers the customer sales contract", async () => {
  await finance("payable");
  await click("Associar ao contrato");
  await input("later-contract-search", "Contrato");
  expect(host.querySelector('[role="listbox"]')?.textContent).toContain(PURCHASE.label);
  expect(host.querySelector('[role="listbox"]')?.textContent).not.toContain(SALES.label);
});
it("finance can choose a service only from the selected contract authorized options", async () => {
  await finance();
  await click("Associar ao contrato");
  await chooseContract();
  await pick("Execução operacional existente");
  await review();
  await click("Confirmar associação");
  expect(m.financeServices).toHaveBeenCalledWith({
    data: { entryId: SOURCE, contractId: CONTRACT },
  });
  expect(m.financeAssociate.mock.calls[0][0].data.serviceId).toBe(SERVICE);
});
it("an existing service requires explicit confirmation without automatic selection", async () => {
  await finance("receivable", { existingServiceId: SERVICE });
  await click("Associar ao contrato");
  await chooseContract();
  expect(host.textContent).toContain("Confirme o serviço já vinculado ao lançamento");
  expect(button("Continuar")?.disabled).toBe(true);
  expect(m.financeAssociate).not.toHaveBeenCalled();
  await pick("Execução operacional existente");
  await review();
  await click("Confirmar associação");
  expect(m.financeAssociate.mock.calls[0][0].data.serviceId).toBe(SERVICE);
});
it("an existing service cannot be replaced by another compatible contract service", async () => {
  m.financeServices.mockResolvedValue([
    { id: "50000000-0000-4000-8000-000000000005", name: "Outra execução" },
  ]);
  await finance("receivable", { existingServiceId: SERVICE });
  await click("Associar ao contrato");
  await chooseContract();
  expect(host.querySelector('[role="listbox"]')?.textContent ?? "").not.toContain("Outra execução");
  expect(button("Continuar")?.disabled).toBe(true);
  expect(m.financeAssociate).not.toHaveBeenCalled();
});
it("optional service lookup failure does not force an unwanted service association", async () => {
  m.financeServices.mockRejectedValue(new Error("Sem leitura de serviços"));
  await finance();
  await click("Associar ao contrato");
  await chooseContract();
  await review();
  await click("Confirmar associação");
  expect(m.financeAssociate.mock.calls[0][0].data.serviceId).toBeNull();
});
it("reverse links respect Finance access independently without reporting false zero", async () => {
  m.grants.delete("techfinance.entries.view.own");
  await render(createElement(ContractLaterAssociationsCard, { contractId: CONTRACT }));
  expect(host.textContent).toContain("Execução posterior");
  expect(host.textContent).toContain("exige acesso próprio ao TechFinance");
  expect(host.textContent).not.toContain("Nenhum lançamento");
  expect(m.reverseFinance).not.toHaveBeenCalled();
});
it("reverse links ignore residual hidden rows and keep errors distinct from empty lists", async () => {
  m.reverseServices.mockResolvedValue({
    available: false,
    rows: [{ id: SERVICE, name: "Serviço restrito residual", status: "completed" }],
  });
  m.reverseFinance.mockRejectedValue(new Error("Falha de consulta"));
  await render(createElement(ContractLaterAssociationsCard, { contractId: CONTRACT }));
  expect(host.textContent).not.toContain("Serviço restrito residual");
  expect(host.textContent).toContain("Não foi possível consultar os vínculos financeiros");
  expect(host.textContent).not.toContain("Nenhum lançamento");
});
it("reverse links use exact record URLs without exposing monetary fields", async () => {
  await render(createElement(ContractLaterAssociationsCard, { contractId: CONTRACT }));
  expect(host.querySelector(`a[href="/services/${SERVICE}"]`)).toBeTruthy();
  expect(host.querySelector(`a[href="/finance/entries/${SOURCE}"]`)).toBeTruthy();
  expect(host.textContent).not.toContain("R$");
  expect(host.textContent).toContain("novas gerações automáticas ficam bloqueadas");
});
it("reverse links remove cached rows immediately when the domain read rights are revoked", async () => {
  await render(createElement(ContractLaterAssociationsCard, { contractId: CONTRACT }));
  expect(host.textContent).toContain("Execução posterior");
  expect(host.textContent).toContain("Título financeiro já existente");
  m.grants.delete("techservice.services.view.own");
  m.grants.delete("techfinance.entries.view.own");
  m.reverseServices.mockClear();
  m.reverseFinance.mockClear();
  await render(createElement(ContractLaterAssociationsCard, { contractId: CONTRACT }));
  expect(host.textContent).not.toContain("Execução posterior");
  expect(host.textContent).not.toContain("Título financeiro já existente");
  expect(m.reverseServices).not.toHaveBeenCalled();
  expect(m.reverseFinance).not.toHaveBeenCalled();
});
it("company identification requires a real readable selection and an explicit canonical save", async () => {
  m.grants.add("techsales.companies.view.own");
  await finance("receivable", { companyId: null });
  expect(button("Associar ao contrato")).toBeUndefined();
  await click("Identificar empresa do lançamento");
  await input("entry-company-search", "Empresa");
  expect(m.companySearch).toHaveBeenCalledWith({ data: { q: "Empresa" } });
  await pick("Empresa autorizada");
  expect(m.updateCompany).not.toHaveBeenCalled();
  await click("Salvar empresa do lançamento");
  expect(m.updateCompany).toHaveBeenCalledWith({
    data: { id: SOURCE, patch: { counterparty_company_id: COMPANY } },
  });
  expect(m.financeAssociate).not.toHaveBeenCalled();
  expect(m.serviceAssociate).not.toHaveBeenCalled();
});
it("company identification never treats typed text as a saved company", async () => {
  m.grants.add("techsales.companies.view.own");
  await finance("receivable", { companyId: null });
  await click("Identificar empresa do lançamento");
  await input("entry-company-search", "Empresa");
  expect(button("Salvar empresa do lançamento")?.disabled).toBe(true);
  await click("Cancelar identificação");
  expect(m.updateCompany).not.toHaveBeenCalled();
});
it("company identification requires ordinary Finance update and Companies read rights", async () => {
  await finance("receivable", { companyId: null });
  expect(button("Identificar empresa do lançamento")).toBeUndefined();
  expect(m.companySearch).not.toHaveBeenCalled();
  m.grants.add("techsales.companies.view.own");
  m.grants.delete("techfinance.entries.update.own");
  await finance("receivable", { companyId: null });
  expect(button("Identificar empresa do lançamento")).toBeUndefined();
  expect(m.updateCompany).not.toHaveBeenCalled();
});
it("company identification respects explicit deny without broadening association rights", async () => {
  m.grants.add("techsales.companies.view.own");
  m.deny.add("techsales.companies.view.own");
  await finance("receivable", { companyId: null });
  expect(button("Identificar empresa do lançamento")).toBeUndefined();
  expect(m.companySearch).not.toHaveBeenCalled();
});
it("company identification is a normal data edit independent from the special association permission", async () => {
  m.grants.add("techsales.companies.view.own");
  m.grants.delete(FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION);
  await finance("receivable", { companyId: null });
  await click("Identificar empresa do lançamento");
  await input("entry-company-search", "Empresa");
  await pick("Empresa autorizada");
  await click("Salvar empresa do lançamento");
  expect(m.updateCompany).toHaveBeenCalledOnce();
  expect(m.financeAssociate).not.toHaveBeenCalled();
});
it("company identification is blocked for read-only and already-associated entries", async () => {
  m.grants.add("techsales.companies.view.own");
  m.readOnly = true;
  await finance("receivable", { companyId: null });
  expect(button("Identificar empresa do lançamento")).toBeUndefined();
  m.readOnly = false;
  m.financeGet.mockResolvedValue({ linked: true, association: null, canManage: false });
  await finance();
  expect(button("Alterar empresa do lançamento")).toBeUndefined();
  expect(m.updateCompany).not.toHaveBeenCalled();
});
it("company identification keeps the draft after a denied canonical update", async () => {
  m.grants.add("techsales.companies.view.own");
  m.updateCompany.mockRejectedValueOnce(new Error("Empresa não disponível neste escopo"));
  await finance("receivable", { companyId: null });
  await click("Identificar empresa do lançamento");
  await input("entry-company-search", "Empresa");
  await pick("Empresa autorizada");
  await click("Salvar empresa do lançamento");
  expect(host.textContent).toContain("Selecionado:");
  expect(m.error).toHaveBeenCalledWith("Empresa não disponível neste escopo");
  expect(button("Salvar empresa do lançamento")?.disabled).toBe(false);
  expect(m.financeAssociate).not.toHaveBeenCalled();
});
it("company identification discards a previous workspace update response", async () => {
  m.grants.add("techsales.companies.view.own");
  let resolve!: (value: unknown) => void;
  m.updateCompany.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await finance("receivable", { companyId: null });
  await click("Identificar empresa do lançamento");
  await input("entry-company-search", "Empresa");
  await pick("Empresa autorizada");
  await click("Salvar empresa do lançamento");
  m.workspace = "workspace-two";
  await finance("receivable", { companyId: null });
  await act(async () =>
    resolve({ id: SOURCE, workspace_id: "workspace-one", counterparty_company_id: COMPANY }),
  );
  expect(m.success).not.toHaveBeenCalled();
  expect(host.querySelector("#entry-company-search")).toBeNull();
});
it("company editing must finish or cancel before the separate association flow", async () => {
  m.grants.add("techsales.companies.view.own");
  await finance();
  expect(button("Associar ao contrato")).toBeTruthy();
  await click("Alterar empresa do lançamento");
  expect(button("Associar ao contrato")).toBeUndefined();
  await click("Cancelar identificação");
  expect(button("Associar ao contrato")).toBeTruthy();
  expect(m.updateCompany).not.toHaveBeenCalled();
});
it("company lookup failure can be retried without pretending there are no companies", async () => {
  m.grants.add("techsales.companies.view.own");
  m.companySearch.mockRejectedValueOnce(new Error("Consulta indisponível"));
  await finance("receivable", { companyId: null });
  await click("Identificar empresa do lançamento");
  await input("entry-company-search", "Empresa");
  expect(host.textContent).toContain("Não foi possível buscar as empresas disponíveis");
  await click("Tentar novamente");
  expect(host.querySelector('[role="listbox"]')?.textContent).toContain("Empresa autorizada");
  expect(m.updateCompany).not.toHaveBeenCalled();
});
it("company identification blocks inactive members", async () => {
  m.grants.add("techsales.companies.view.own");
  m.inactive = true;
  await finance("receivable", { companyId: null });
  expect(host.textContent).toBe("");
  expect(m.companySearch).not.toHaveBeenCalled();
  expect(m.updateCompany).not.toHaveBeenCalled();
});
it("company identification is reread before enabling the separate private association", async () => {
  m.grants.add("techsales.companies.view.own");
  await finance("receivable", { companyId: null });
  await click("Identificar empresa do lançamento");
  await input("entry-company-search", "Empresa");
  await pick("Empresa autorizada");
  await click("Salvar empresa do lançamento");
  expect(button("Associar ao contrato")).toBeUndefined();
  expect(m.financeAssociate).not.toHaveBeenCalled();
  await finance("receivable", { companyId: COMPANY, companyLabel: "Empresa autorizada" });
  await click("Associar ao contrato");
  await chooseContract();
  await review();
  await click("Confirmar associação");
  expect(m.updateCompany).toHaveBeenCalledOnce();
  expect(m.financeAssociate).toHaveBeenCalledOnce();
  expect(m.financeAssociate.mock.calls[0][0].data).not.toHaveProperty("counterparty_company_id");
});
