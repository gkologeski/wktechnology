// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  STANDALONE_SERVICE_PERMISSIONS,
  type StandaloneServiceRow,
} from "@/lib/services/standalone-execution";

const m = vi.hoisted(() => ({
  user: "user-one",
  workspace: "workspace-one" as string | null,
  grants: new Set<string>(),
  deny: new Set<string>(),
  inactive: false,
  readOnly: false,
  create: vi.fn(),
  start: vi.fn(),
  created: vi.fn(),
  close: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params, ...props }: any) =>
    createElement("a", { ...props, href: `${to}/${params.id}` }, children),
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
vi.mock("@/lib/services/standalone-execution.functions", () => ({
  createStandaloneService: m.create,
  startStandaloneServiceExecution: m.start,
}));
vi.mock("sonner", () => ({ toast: { success: m.success, error: m.error } }));
vi.mock("@/components/iso-date-picker", () => ({
  IsoDatePicker: ({ ariaLabel, value, onChange, ...props }: any) =>
    createElement("input", {
      ...props,
      "aria-label": ariaLabel,
      value,
      onChange: (e: any) => onChange(e.target.value),
    }),
}));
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
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) =>
    createElement(
      "select",
      { value, onChange: (e: any) => onValueChange(e.target.value) },
      createElement("option", { value: "" }, "Selecionar"),
      children,
    ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: PropsWithChildren) => children,
  SelectItem: ({ value, children }: any) => createElement("option", { value }, children),
}));

import { StandaloneServiceDialog } from "./standalone-service-dialog";
import {
  StandaloneDealServices,
  StandaloneServiceStartButton,
  StandaloneServiceHistory,
  ServiceContractOrigin,
} from "./standalone-service-execution";
const ID = "10000000-0000-4000-8000-000000000001";
const REASON = "O atendimento foi autorizado antes da formalização do contrato.";
const NORMAL = [
  "techservice.services.create.own",
  "techservice.services.view.own",
  "techservice.services.update.own",
  "techservice.service_execution.manage.workspace",
];
let host: HTMLDivElement, root: Root, qc: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  m.user = "user-one";
  m.workspace = "workspace-one";
  m.deny = new Set();
  m.grants = new Set([...NORMAL, ...Object.values(STANDALONE_SERVICE_PERMISSIONS)]);
  m.inactive = false;
  m.readOnly = false;
  m.create.mockResolvedValue({ service: { id: ID }, created: true, duplicate: false });
  m.start.mockResolvedValue({ service: { id: ID }, created: true, duplicate: false });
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
async function renderCreate(dealId: string | null = ID) {
  await act(async () =>
    root.render(
      createElement(StandaloneServiceDialog, {
        key: `${m.user}:${m.workspace}:${dealId}`,
        dealId: dealId ?? undefined,
        onClose: m.close,
        onCreated: m.created,
      }),
    ),
  );
}
async function renderStart(status = "pending", canUpdate = true) {
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(StandaloneServiceStartButton, {
          key: `${m.user}:${m.workspace}`,
          serviceId: ID,
          status,
          canUpdate,
        }),
      ),
    ),
  );
}
function button(label: string) {
  return Array.from(host.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === label,
  );
}
async function click(label: string) {
  expect(button(label)).toBeTruthy();
  await act(async () => button(label)!.click());
}
async function fill(id: string, value: string) {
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
}
async function fillCreation() {
  await fill("standalone-service-name", "Entrega operacional de 18 horas");
  await fill("standalone-service-reason", REASON);
}
async function fillStart() {
  await fill("standalone-service-started-on", "2026-11-20");
  await fill("standalone-service-start-reason", REASON);
}

it("standalone service creation requires the dedicated permission", async () => {
  m.grants.delete(STANDALONE_SERVICE_PERMISSIONS.create);
  await renderCreate();
  await fillCreation();
  expect(button("Criar serviço pendente")?.disabled).toBe(true);
  await click("Criar serviço pendente");
  expect(m.create).not.toHaveBeenCalled();
});
it("standalone service creation respects explicit deny", async () => {
  m.deny.add(STANDALONE_SERVICE_PERMISSIONS.create);
  await renderCreate();
  await fillCreation();
  expect(button("Criar serviço pendente")?.disabled).toBe(true);
  expect(m.create).not.toHaveBeenCalled();
});
it("standalone service creation requires ordinary create and view rights", async () => {
  m.grants.delete("techservice.services.create.own");
  await renderCreate();
  await fillCreation();
  expect(button("Criar serviço pendente")?.disabled).toBe(true);
  m.grants.add("techservice.services.create.own");
  m.grants.delete("techservice.services.view.own");
  await renderCreate();
  expect(button("Criar serviço pendente")?.disabled).toBe(true);
});
it("standalone service creation blocks inactive and read-only sessions", async () => {
  m.inactive = true;
  await renderCreate();
  expect(host.querySelector("fieldset")?.disabled).toBe(true);
  m.inactive = false;
  m.readOnly = true;
  await renderCreate();
  expect(host.querySelector("fieldset")?.disabled).toBe(true);
});
it("standalone service creation submits only operational fields for the sales deal", async () => {
  await renderCreate();
  await fillCreation();
  await fill("standalone-service-quantity", "0");
  await click("Criar serviço pendente");
  expect(m.create).toHaveBeenCalledOnce();
  const data = m.create.mock.calls[0][0].data;
  expect(data).toEqual({
    requestId: expect.any(String),
    fields: {
      name: "Entrega operacional de 18 horas",
      description: null,
      type: "one_time",
      quantity: 0,
      unit: null,
      starts_at: null,
      ends_at: null,
      role: "provider",
      deal_id: ID,
    },
    reason: REASON,
  });
  expect(host.textContent).not.toContain("Preço unitário");
  expect(m.created).toHaveBeenCalledWith(ID);
});
it("standalone service creation requires an explicit purchase or sale role globally", async () => {
  await renderCreate(null);
  await fillCreation();
  expect(button("Criar serviço pendente")?.disabled).toBe(true);
  const select = host.querySelector("select")!;
  await act(async () => {
    select.value = "client";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("Criar serviço pendente");
  expect(m.create.mock.calls[0][0].data.fields).toMatchObject({ role: "client", deal_id: null });
});
it("standalone service creation keeps its request key and inputs across a denied retry", async () => {
  m.create.mockRejectedValueOnce(new Error("A permissão mudou antes da gravação."));
  await renderCreate();
  await fillCreation();
  await click("Criar serviço pendente");
  expect((host.querySelector("#standalone-service-reason") as HTMLTextAreaElement).value).toBe(
    REASON,
  );
  expect(m.created).not.toHaveBeenCalled();
  await click("Criar serviço pendente");
  expect(m.create.mock.calls[0][0].data.requestId).toBe(m.create.mock.calls[1][0].data.requestId);
  expect(m.created).toHaveBeenCalledOnce();
});
it("standalone service creation ignores a result from the previous workspace", async () => {
  let resolve!: (value: unknown) => void;
  m.create.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await renderCreate();
  await fillCreation();
  await click("Criar serviço pendente");
  m.workspace = "workspace-two";
  await renderCreate();
  await act(async () => resolve({ service: { id: ID } }));
  expect(m.created).not.toHaveBeenCalled();
  expect(m.success).not.toHaveBeenCalled();
  expect((host.querySelector("#standalone-service-name") as HTMLInputElement).value).toBe("");
});
it("standalone service creation rejects invalid quantities and reversed planned dates", async () => {
  await renderCreate();
  await fillCreation();
  await fill("standalone-service-quantity", "-1");
  expect(button("Criar serviço pendente")?.disabled).toBe(true);
  await fill("standalone-service-quantity", "18");
  await fill("standalone-service-starts", "2026-11-24");
  await fill("standalone-service-ends", "2026-11-20");
  expect(button("Criar serviço pendente")?.disabled).toBe(true);
  expect(m.create).not.toHaveBeenCalled();
});
it("standalone service start requires the dedicated permission", async () => {
  m.grants.delete(STANDALONE_SERVICE_PERMISSIONS.start);
  await renderStart();
  expect(button("Iniciar execução")).toBeUndefined();
});
it("standalone service start respects explicit deny", async () => {
  m.deny.add(STANDALONE_SERVICE_PERMISSIONS.start);
  await renderStart();
  expect(button("Iniciar execução")).toBeUndefined();
});
it("standalone service start requires record update and execution management", async () => {
  await renderStart("pending", false);
  expect(button("Iniciar execução")).toBeUndefined();
  m.grants.delete("techservice.service_execution.manage.workspace");
  await renderStart();
  expect(button("Iniciar execução")).toBeUndefined();
  m.grants.add("techservice.service_execution.manage.workspace");
  m.grants.delete("techservice.services.update.own");
  await renderStart();
  expect(button("Iniciar execução")).toBeUndefined();
});
it("standalone service start blocks inactive members and read-only sessions", async () => {
  m.inactive = true;
  await renderStart();
  expect(button("Iniciar execução")).toBeUndefined();
  m.inactive = false;
  m.readOnly = true;
  await renderStart();
  expect(button("Iniciar execução")).toBeUndefined();
});
it("standalone service start records an explicit real date without finance permissions", async () => {
  await renderStart();
  await click("Iniciar execução");
  expect(button("Confirmar início da execução")?.disabled).toBe(true);
  await fillStart();
  await click("Confirmar início da execução");
  expect(m.start).toHaveBeenCalledWith({
    data: { serviceId: ID, startsOn: "2026-11-20", reason: REASON },
  });
  expect([...m.grants].some((key) => key.startsWith("techfinance."))).toBe(false);
});
it("standalone service start refuses future dates and repeated starts", async () => {
  await renderStart();
  await click("Iniciar execução");
  await fillStart();
  await fill("standalone-service-started-on", "9999-12-31");
  expect(button("Confirmar início da execução")?.disabled).toBe(true);
  expect(m.start).not.toHaveBeenCalled();
  await renderStart("active");
  expect(button("Iniciar execução")).toBeUndefined();
});
it("standalone service start ignores completion after workspace or permission changes", async () => {
  let resolve!: (value: unknown) => void;
  m.start.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await renderStart();
  await click("Iniciar execução");
  await fillStart();
  await click("Confirmar início da execução");
  m.deny.add(STANDALONE_SERVICE_PERMISSIONS.start);
  await renderStart();
  await act(async () => resolve({ service: { id: ID } }));
  expect(m.success).not.toHaveBeenCalled();
  m.workspace = "workspace-two";
  await renderStart();
  expect(button("Iniciar execução")).toBeUndefined();
});
it("sales service summary never exposes the supplier side or marks documents signed", async () => {
  const base: StandaloneServiceRow = {
    id: ID,
    name: "Serviço do cliente",
    status: "completed",
    type: "one_time",
    quantity: 261,
    unit: "horas",
    starts_at: null,
    ends_at: null,
    role: "provider",
    contract_id: null,
  };
  await act(async () =>
    root.render(
      createElement(StandaloneDealServices, {
        rows: [
          base,
          {
            ...base,
            id: "supplier",
            name: "Custo confidencial da prestadora",
            role: "client",
            quantity: 170,
          },
        ],
      }),
    ),
  );
  expect(host.textContent).toContain("261 horas");
  expect(host.textContent).not.toContain("170");
  expect(host.textContent).not.toContain("Custo confidencial");
  expect(host.textContent).toContain("Financeiro manual");
  expect(host.textContent).toContain("Concluído");
  expect(host.textContent).toContain("não gera cobrança, pagamento, aceite ou assinatura");
});
it("service history shows the actual actors and distinguishes entry from the real start", async () => {
  await act(async () =>
    root.render(
      createElement(StandaloneServiceHistory, {
        context: {
          financialMode: "manual",
          entry: {
            requestId: ID,
            reason: REASON,
            actorId: "actor-one",
            actorName: "Responsável pela entrada",
            createdAt: "2026-11-20T15:00:00Z",
            role: "provider",
            originDealId: ID,
          },
          start: {
            startedOn: "2026-11-21",
            reason: "Execução autorizada para atendimento emergencial.",
            actorId: "actor-two",
            actorName: "Responsável pelo início",
            createdAt: "2026-11-21T16:00:00Z",
          },
        },
      }),
    ),
  );
  expect(host.textContent).toContain("Entrada registrada por Responsável pela entrada");
  expect(host.textContent).toContain("Início registrado por Responsável pelo início");
  expect(host.textContent).toContain("Execução iniciada em");
  expect(host.textContent).not.toContain("actor-one");
});
it("service origin with a hidden contract never claims there is no contract or adds manual Finance", async () => {
  await act(async () =>
    root.render(
      createElement(ServiceContractOrigin, {
        contractId: ID,
        contract: null,
        showManualBadge: true,
      }),
    ),
  );
  expect(host.textContent).toBe("Contrato de origem indisponível");
  expect(host.textContent).not.toContain("Financeiro manual");
  expect(host.querySelector("a")).toBeNull();
});
it("service origin shows manual Finance only when the actual foreign key is null", async () => {
  await act(async () =>
    root.render(
      createElement(ServiceContractOrigin, {
        contractId: null,
        contract: null,
        showManualBadge: true,
      }),
    ),
  );
  expect(host.textContent).toContain("Origem sem contrato");
  expect(host.textContent).toContain("Financeiro manual");
  await act(async () =>
    root.render(
      createElement(ServiceContractOrigin, {
        contractId: undefined,
        contract: null,
        showManualBadge: true,
      }),
    ),
  );
  expect(host.textContent).toBe("Contrato de origem indisponível");
});
it("service origin links only its readable native contract without rewriting later links", async () => {
  await act(async () =>
    root.render(
      createElement(ServiceContractOrigin, {
        contractId: ID,
        contract: { id: ID, number: "C-123", title: "Contrato de origem" },
        showManualBadge: true,
      }),
    ),
  );
  expect(host.textContent).toBe("Contrato de origem C-123");
  expect(host.querySelector("a")).toBeTruthy();
  expect(host.textContent).not.toContain("Financeiro manual");
});
