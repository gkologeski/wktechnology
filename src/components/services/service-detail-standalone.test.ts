// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STANDALONE_SERVICE_PERMISSIONS } from "@/lib/services/standalone-execution";

const m = vi.hoisted(() => ({
  user: "user-one",
  workspace: "workspace-one",
  grants: new Set<string>(),
  get: vi.fn(),
  update: vi.fn(),
  activate: vi.fn(),
  complete: vi.fn(),
  finance: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ id: "10000000-0000-4000-8000-000000000001" }),
  }),
  useNavigate: () => m.navigate,
  Link: ({ children }: PropsWithChildren) => createElement("span", null, children),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    permissions: m.grants,
    isLoading: false,
    isError: false,
    can: (key: string) => m.grants.has(key),
    canAny: (keys: string[]) => keys.some((key) => m.grants.has(key)),
  }),
}));
vi.mock("@/lib/access-control/use-work-capabilities", () => ({
  useWorkCapabilities: () => ({ for: () => ({ can_update: true, can_delete: false }) }),
}));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => null }));
vi.mock("@/lib/access-control/use-can-delete", () => ({
  DELETE_NOT_ALLOWED_TITLE: "Sem permissão de exclusão.",
}));
vi.mock("@/components/hr-access", () => ({
  HrScreenAccess: ({ children }: PropsWithChildren) => children,
}));
vi.mock("@/components/work-action", () => ({
  WorkAction: ({ children }: PropsWithChildren) => children,
}));
vi.mock("@/lib/services.functions", () => ({
  getService: m.get,
  updateService: m.update,
  activateService: m.activate,
  deleteService: vi.fn(),
  completeServiceExecution: m.complete,
}));
vi.mock("@/lib/services/standalone-execution.functions", () => ({
  startStandaloneServiceExecution: vi.fn(),
}));
vi.mock("@/lib/services/contract-association.functions", () => ({
  getServiceContractAssociation: vi
    .fn()
    .mockResolvedValue({ linked: false, association: null, canManage: false }),
  searchServiceAssociationContracts: vi.fn(),
  associateServiceContract: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: m.finance } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/iso-date-picker", () => ({
  IsoDatePicker: ({ ariaLabel, value, onChange, ...props }: any) =>
    createElement("input", {
      ...props,
      "aria-label": ariaLabel,
      value,
      onChange: (e: any) => onChange(e.target.value),
    }),
}));
import { Route } from "@/routes/_authenticated/services.$id";
const ID = "10000000-0000-4000-8000-000000000001";
function fixture() {
  return {
    id: ID,
    name: "Execução independente",
    description: "Escopo autorizado.",
    status: "pending",
    type: "one_time",
    role: "provider",
    contract_id: null,
    quantity: 18,
    unit: "horas",
    unit_price: 9999,
    cadence: "monthly",
    currency: "BRL",
    starts_at: "2026-11-20",
    ends_at: "2026-11-25",
    execution_completion: null,
    execution_context: {
      financialMode: "manual",
      entry: {
        requestId: ID,
        reason: "Atendimento autorizado antes da contratação.",
        actorId: "actor",
        actorName: "Responsável operacional",
        createdAt: "2026-11-20T12:00:00Z",
        role: "provider",
        originDealId: null,
      },
      start: null as null | {
        startedOn: string;
        reason: string;
        actorId: string;
        actorName: string;
        createdAt: string;
      },
    },
  };
}
let host: HTMLDivElement, root: Root, qc: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  m.user = "user-one";
  m.workspace = "workspace-one";
  m.grants = new Set([
    "techservice.services.view.own",
    "techservice.services.update.own",
    "techservice.service_execution.manage.workspace",
    STANDALONE_SERVICE_PERMISSIONS.start,
  ]);
  m.get.mockResolvedValue(fixture());
  m.update.mockResolvedValue(fixture());
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  query.order = () => query;
  query.limit = () => Promise.resolve({ data: [], error: null });
  m.finance.mockReturnValue(query);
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
async function render() {
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement((Route.options as any).component),
      ),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
function button(label: string) {
  return Array.from(host.querySelectorAll("button")).find(
    (node) => node.textContent?.trim() === label,
  );
}
it("standalone detail offers operational start while hiding billable activation and monetary widgets", async () => {
  await render();
  expect(button("Iniciar execução")).toBeTruthy();
  expect(button("Ativar")).toBeUndefined();
  expect(host.textContent).toContain("Financeiro manual");
  expect(host.textContent).not.toContain("Preço unitário");
  expect(host.textContent).not.toContain("Valor por ciclo");
  expect(host.textContent).not.toContain("Próxima cobrança");
  expect(m.finance).not.toHaveBeenCalled();
  expect(m.activate).not.toHaveBeenCalled();
});
it("standalone detail saves operational edits without status price or billing fields", async () => {
  await render();
  await act(async () => button("Salvar")!.click());
  expect(m.update).toHaveBeenCalledWith({
    data: {
      id: ID,
      patch: {
        name: "Execução independente",
        description: "Escopo autorizado.",
        quantity: 18,
        unit: "horas",
        starts_at: "2026-11-20",
        ends_at: "2026-11-25",
      },
    },
  });
});
it("standalone detail preserves the audited real start during later edits", async () => {
  const row = fixture();
  row.status = "active";
  row.execution_context.start = {
    startedOn: "2026-11-20",
    reason: "Início efetivamente autorizado.",
    actorId: "starter",
    actorName: "Gestor da execução",
    createdAt: "2026-11-20T14:00:00Z",
  };
  m.get.mockResolvedValue(row);
  await render();
  expect((host.querySelector('input[aria-label="Início"]') as HTMLInputElement).disabled).toBe(
    true,
  );
  expect((host.querySelector('input[aria-label="Fim"]') as HTMLInputElement).disabled).toBe(true);
  expect(host.textContent).toContain("A data real de fim é registrada em Concluir execução.");
  await act(async () => button("Salvar")!.click());
  expect(m.update.mock.calls[0][0].data.patch).not.toHaveProperty("starts_at");
  expect(m.update.mock.calls[0][0].data.patch).not.toHaveProperty("ends_at");
  expect(m.update.mock.calls[0][0].data.patch).not.toHaveProperty("status");
});
it("standalone detail does not start when the authoritative execution context is missing", async () => {
  m.get.mockResolvedValue({ ...fixture(), execution_context: null });
  await render();
  expect(button("Iniciar execução")).toBeUndefined();
  expect(button("Ativar")).toBeUndefined();
  expect(host.textContent).toContain("Não foi possível confirmar o histórico operacional");
});
it("contracted services retain their existing financial activation path", async () => {
  m.grants = new Set([
    ...m.grants,
    "techservice.billing.manage.workspace",
    "techfinance.entries.view.own",
    "techfinance.entries.create.own",
  ]);
  m.get.mockResolvedValue({ ...fixture(), contract_id: "contract", execution_context: null });
  await render();
  expect(button("Ativar")).toBeTruthy();
  expect(button("Iniciar execução")).toBeUndefined();
  expect(host.textContent).toContain("Preço unitário");
  expect(m.finance).toHaveBeenCalledWith("financial_entries");
});
it("service detail does not reuse another workspace response after switching identity", async () => {
  let resolve!: (value: unknown) => void;
  m.get.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await render();
  m.user = "user-two";
  m.workspace = "workspace-two";
  m.get.mockResolvedValue({ ...fixture(), name: "Outro workspace" });
  await render();
  await act(async () => resolve({ ...fixture(), name: "Sigilo do workspace anterior" }));
  expect(host.textContent).toContain("Outro workspace");
  expect(host.textContent).not.toContain("Sigilo do workspace anterior");
});
it("service detail distinguishes a contract hidden by RLS from an origin without contract", async () => {
  m.get.mockResolvedValue({
    ...fixture(),
    contract_id: "contract-hidden",
    contracts: null,
    execution_context: null,
  });
  await render();
  expect(host.textContent).toContain("Contrato de origem indisponível");
  expect(host.textContent).not.toContain("Origem sem contrato");
  expect(host.textContent).not.toContain("Financeiro manual");
});
