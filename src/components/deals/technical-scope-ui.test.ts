// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildInitialServiceScope,
  SERVICE_SCOPE_FIELDS,
  type ServiceFamily,
} from "@/lib/proposals/proposal-service-scope";
import type { DealTechnicalScopeContext } from "@/lib/deals/technical-scope-types";
const m = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(),
  manage: vi.fn(),
  configure: vi.fn(),
  members: vi.fn(),
  queue: vi.fn(),
  history: vi.fn(),
  confirm: vi.fn(),
  permissions: vi.fn(),
  viewAs: vi.fn(),
  auth: vi.fn(),
  notificationSetup: vi.fn(),
  activateNotifications: vi.fn(),
  dateFields: false,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    Link: ({ children }: { children: React.ReactNode }) => createElement("a", null, children),
  };
});
vi.mock("@/lib/deals/technical-scope.functions", () => ({
  getDealTechnicalScope: m.get,
  createDealTechnicalScopeRequest: m.create,
  manageDealTechnicalScopeRequest: m.manage,
  configureDealTechnicalScope: m.configure,
  getTechnicalScopeMembers: m.members,
  getTechnicalScopeQueue: m.queue,
  getTechnicalScopeHistory: m.history,
}));
vi.mock("@/lib/deals/technical-scope-notifications.functions", () => ({
  getTechnicalScopeNotificationSetup: m.notificationSetup,
  activateTechnicalScopeNotifications: m.activateNotifications,
}));
vi.mock("@/lib/access-control/use-permissions", () => ({ usePermissions: m.permissions }));
vi.mock("@/lib/auth", () => ({ useAuth: m.auth }));
vi.mock("@/components/ui/confirm-dialog", () => ({ confirmDialog: m.confirm }));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: m.viewAs }));
vi.mock("@/components/proposals/proposal-wizard", () => ({ ProposalWizard: () => null }));
vi.mock("@/components/ui/select", async () => {
  const { createElement, Fragment } = await import("react");
  return {
    Select: ({
      value,
      onValueChange,
      disabled,
      children,
    }: {
      value: string;
      onValueChange: (value: string) => void;
      disabled?: boolean;
      children: React.ReactNode;
    }) =>
      createElement(
        "select",
        {
          value,
          disabled,
          onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
            onValueChange(event.target.value),
        },
        children,
      ),
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) =>
      createElement(Fragment, null, children),
    SelectItem: ({
      value,
      disabled,
      children,
    }: {
      value: string;
      disabled?: boolean;
      children: React.ReactNode;
    }) => createElement("option", { value, disabled }, children),
  };
});
vi.mock("@/components/activity/activity-date-time-picker", () => ({
  ActivityDateTimePicker: ({
    ariaLabel,
    value,
    onChange,
    disabled,
  }: {
    ariaLabel: string;
    value: string | null;
    onChange: (value: string) => void;
    disabled: boolean;
  }) =>
    m.dateFields
      ? createElement("input", {
          "aria-label": ariaLabel,
          value: value ?? "",
          disabled,
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
        })
      : null,
}));
import { TechnicalScopeWorkspace } from "./technical-scope-workspace";
import { TechnicalScopeSettings } from "./technical-scope-forms";
import { TechnicalScopeHistory } from "./technical-scope-history";
import { TechnicalScopeQueue } from "./technical-scope-queue";
import { TechnicalScopeEditor } from "./technical-scope-editor";
import { TechnicalScopeProposalSupport } from "./technical-scope-proposal-support";

const DEAL = "10000000-0000-4000-8000-000000000001",
  ITEM = "10000000-0000-4000-8000-000000000002",
  ACTOR = "10000000-0000-4000-8000-000000000003";
const scope = () => ({
  ...buildInitialServiceScope([]),
  services: [
    {
      id: ITEM,
      origin: "item" as const,
      service_catalog_id: null,
      name: "Aplicativo",
      serviceType: "fabrica_software" as const,
      modality: "fixed_price" as const,
      answers: { features: "Requisitos do aplicativo" },
      freeNotes: "",
      modalityNotes: "",
    },
  ],
});
const caps = () => ({
  canCreate: true,
  canManage: true,
  canRespondTechnical: true,
  canRespondCommercial: true,
  canApply: true,
  canConfigure: false,
});
function context(): DealTechnicalScopeContext {
  return {
    dealId: DEAL,
    dealLabel: "Escopo do aplicativo",
    quoteId: null,
    proposalId: null,
    initialScope: scope(),
    items: [
      {
        id: ITEM,
        name: "Aplicativo",
        quantity: 170,
        unit: "h",
        service_catalog_id: null,
        service_catalog_name: null,
        service_catalog_code: null,
      },
    ],
    assignees: [],
    settings: { manager: null, substitute: null },
    capabilities: caps(),
    requestPage: { offset: 0, limit: 10, total: 1, hasMore: false },
    requests: [
      {
        id: "20000000-0000-4000-8000-000000000001",
        dealId: DEAL,
        quoteId: null,
        proposalId: null,
        title: "Detalhar o aplicativo",
        question: "Descreva as funcionalidades e os marcos.",
        assigneeId: ACTOR,
        assigneeName: "Gestor técnico",
        requestedBy: ACTOR,
        requestedByName: "Comercial",
        firstResponseDueAt: "2026-11-29T12:00:00Z",
        deliveryDueAt: "2026-11-30T12:00:00Z",
        urgent: false,
        status: "requested",
        version: 1,
        createdAt: "2026-11-28T12:00:00Z",
        updatedAt: "2026-11-28T12:00:00Z",
        firstRespondedAt: null,
        respondedAt: null,
        respondedBy: null,
        responseAuthorKind: null,
        responseText: null,
        initialScope: scope(),
        responseScope: null,
        items: [],
        history: [],
        historyTotal: 0,
        capabilities: caps(),
      },
    ],
  };
}
let root: Root, host: HTMLDivElement, qc: QueryClient;
const permissions = (keys: string[], extra: Record<string, unknown> = {}) => ({
  isLoading: false,
  isError: false,
  workspaceId: "workspace",
  can: (key: string) => keys.includes(key),
  refetch: vi.fn(),
  ...extra,
});
const allKeys = [
  "techsales.technical_scope.view.workspace",
  "techsales.technical_scope.create.workspace",
  "techsales.technical_scope.update.workspace",
  "techsales.technical_scope_reply.view.own",
  "techsales.technical_scope_reply.update.own",
  "techsales.proposals.create.own",
];
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  m.permissions.mockReturnValue(permissions(allKeys));
  m.dateFields = false;
  m.auth.mockReturnValue({ user: { id: ACTOR } });
  m.viewAs.mockReturnValue(null);
  m.confirm.mockResolvedValue(false);
  m.get.mockResolvedValue(context());
  m.notificationSetup.mockResolvedValue({
    canManage: true,
    enabled: false,
    workflows: [],
    readiness: {
      email: { status: "disabled", reason: null },
      whatsapp: { status: "disabled", reason: null },
    },
  });
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
  vi.clearAllMocks();
});
async function render(component: React.ReactNode) {
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, component)));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}
const workspace = () => createElement(TechnicalScopeWorkspace, { source: { dealId: DEAL } });
async function deliverTechnicalScope() {
  const message = host.querySelector('textarea[id^="technical-message-"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      message,
      "Escopo concluído com critérios técnicos verificáveis.",
    );
    message.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    Array.from(host.querySelectorAll("button"))
      .find((button) => button.textContent === "Entregar escopo técnico")!
      .click(),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}

it("technical scope UI denies missing permission before reading context", async () => {
  m.permissions.mockReturnValue(permissions([]));
  await render(workspace());
  expect(m.get).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Você não tem permissão");
});
it("technical scope UI fails closed when permissions fail", async () => {
  m.permissions.mockReturnValue(permissions(allKeys, { isError: true }));
  await render(workspace());
  expect(m.get).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Não foi possível verificar");
});
it("technical scope UI confirms an actual backup completion before the subsequent request access closes", async () => {
  const value = context();
  value.requests[0]!.assigneeId = "50000000-0000-4000-8000-000000000001";
  value.requests[0]!.question = "PRIVATE_CLOSED_REQUEST";
  const ready = { ...value.requests[0]!, status: "ready" as const, version: 2 };
  m.get.mockResolvedValue(value);
  m.manage.mockImplementationOnce(async () => {
    m.get.mockRejectedValue(new Error("permission denied"));
    return ready;
  });
  await render(workspace());
  await deliverTechnicalScope();
  expect(m.manage).toHaveBeenCalledWith({
    data: expect.objectContaining({ id: ready.id, action: "respond_technical" }),
  });
  expect(host.textContent).toContain("Encerramento registrado com sucesso.");
  expect(host.textContent).toContain("Voltar para solicitações técnicas");
  expect(host.textContent).not.toContain("PRIVATE_CLOSED_REQUEST");
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.textContent).not.toContain("Solicitações indisponíveis");
});
it("technical scope UI does not report terminal success for an unsuccessful write", async () => {
  m.manage.mockRejectedValueOnce(new Error("Resposta não registrada no servidor."));
  await render(workspace());
  await deliverTechnicalScope();
  expect(host.textContent).toContain("Resposta não registrada no servidor.");
  expect(host.textContent).not.toContain("Encerramento registrado com sucesso.");
  expect(m.get).toHaveBeenCalledTimes(1);
});
it("technical scope UI discards a late terminal confirmation after changing user and workspace", async () => {
  const value = context();
  let resolve!: (saved: DealTechnicalScopeContext["requests"][number]) => void;
  m.manage.mockReturnValueOnce(
    new Promise<DealTechnicalScopeContext["requests"][number]>((done) => {
      resolve = done;
    }),
  );
  await render(workspace());
  await deliverTechnicalScope();
  const next = context();
  next.requests[0]!.question = "CURRENT_USER_REQUEST";
  m.get.mockResolvedValue(next);
  m.auth.mockReturnValue({ user: { id: "70000000-0000-4000-8000-000000000001" } });
  m.permissions.mockReturnValue(permissions(allKeys, { workspaceId: "another-workspace" }));
  await render(workspace());
  await act(async () => resolve({ ...value.requests[0]!, status: "ready", version: 2 }));
  expect(host.textContent).toContain("CURRENT_USER_REQUEST");
  expect(host.textContent).not.toContain("Encerramento registrado com sucesso.");
  expect(m.get).toHaveBeenCalledTimes(2);
});
it("technical scope UI requires an active workspace and session", async () => {
  m.permissions.mockReturnValue(permissions(allKeys, { workspaceId: null }));
  m.auth.mockReturnValue({ user: null });
  await render(workspace());
  expect(m.get).not.toHaveBeenCalled();
  expect(host.querySelector("textarea")).toBeNull();
});
it("technical scope UI suppresses writes in read-only role sessions", async () => {
  m.viewAs.mockReturnValue({ readOnly: true, mode: "role" });
  await render(workspace());
  expect(m.get).toHaveBeenCalled();
  expect(host.textContent).not.toContain("Solicitar apoio técnico");
  expect(host.textContent).not.toContain("Entregar escopo técnico");
  expect(Array.from(host.querySelectorAll("textarea")).every((input) => input.disabled)).toBe(true);
  expect(m.manage).not.toHaveBeenCalled();
});
it("technical scope UI masks stale write capabilities after explicit deny", async () => {
  m.permissions.mockReturnValue(permissions(["techsales.technical_scope.view.workspace"]));
  await render(workspace());
  expect(host.textContent).toContain("Detalhar o aplicativo");
  expect(host.textContent).not.toContain("Entregar escopo técnico");
  expect(host.textContent).not.toContain("Concluir pelo Comercial");
  expect(host.textContent).not.toContain("Solicitar apoio técnico");
  expect(m.create).not.toHaveBeenCalled();
  expect(m.manage).not.toHaveBeenCalled();
});
it("technical scope UI never renders a failed context as an empty authorized list", async () => {
  m.get.mockRejectedValue(new Error("permission denied"));
  await render(workspace());
  expect(host.textContent).toContain("Solicitações indisponíveis ou sem acesso");
  expect(host.textContent).not.toContain("Nenhuma solicitação técnica registrada");
  expect(host.querySelector("textarea")).toBeNull();
});
it("technical scope UI shows quantities and scope without financial source fields", async () => {
  await render(workspace());
  expect(host.textContent).toContain("170 × h");
  expect(host.textContent).toContain("Funcionalidades e solução");
  expect(host.textContent).not.toContain("Valor total");
  expect(host.textContent).not.toContain("Condições de pagamento");
  expect(host.textContent).not.toContain("R$");
});
it("technical scope UI uses the shared catalogue unit label without exposing billing values", async () => {
  const value = context();
  value.items[0]!.unit = "hour";
  m.get.mockResolvedValue(value);
  await render(workspace());
  expect(host.textContent).toContain("170 × hora");
  expect(host.textContent).not.toContain("170 hour");
  expect(host.textContent).not.toContain("R$");
});
it("technical scope UI explains unavailable substitution only for an active overdue request", async () => {
  const value = context();
  value.requests[0]!.firstResponseDueAt = new Date(Date.now() - 3_600_000).toISOString();
  value.requests[0]!.deliveryDueAt = new Date(Date.now() - 1_800_000).toISOString();
  value.requests[0]!.substitution = { state: "unavailable", label: "PRIVATE_SERVER_LABEL" };
  m.get.mockResolvedValue(value);
  await render(workspace());
  expect(host.textContent).toContain(
    "Sem substituto ativo e autorizado; o responsável original permanece.",
  );
  expect(host.textContent).not.toContain("PRIVATE_SERVER_LABEL");
});
it("technical scope UI hides an old substitution warning when the request is completed", async () => {
  const value = context();
  value.requests[0]!.status = "ready";
  value.requests[0]!.firstResponseDueAt = new Date(Date.now() - 3_600_000).toISOString();
  value.requests[0]!.deliveryDueAt = new Date(Date.now() - 1_800_000).toISOString();
  value.requests[0]!.substitution = { state: "unavailable", label: "PRIVATE_SERVER_LABEL" };
  m.get.mockResolvedValue(value);
  await render(workspace());
  expect(host.textContent).not.toContain("Sem substituto ativo e autorizado");
  expect(host.textContent).not.toContain("PRIVATE_SERVER_LABEL");
  expect(host.textContent).not.toContain("Entrega do escopo atrasada");
});
for (const family of [
  "consultoria",
  "fabrica_software",
  "outsourcing",
  "squad",
  "hunting",
  "ia_governanca",
] as ServiceFamily[])
  it(`technical scope UI renders ${family} fields without changing item identity`, async () => {
    const value = scope();
    const item = { ...value.services[0]!, serviceType: family, answers: {} };
    const onChange = vi.fn();
    await render(
      createElement(TechnicalScopeEditor, {
        value: { ...value, services: [item] },
        canEdit: true,
        onChange,
      }),
    );
    for (const field of SERVICE_SCOPE_FIELDS[family])
      expect(host.textContent).toContain(field.label);
    expect(host.querySelector("select")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
it("technical scope UI revalidates ready response version before applying", async () => {
  const ready = context();
  ready.requests[0] = {
    ...ready.requests[0]!,
    status: "ready",
    responseScope: scope(),
    responseAuthorKind: "technical",
  };
  m.get
    .mockResolvedValueOnce(ready)
    .mockResolvedValueOnce({ ...ready, requests: [{ ...ready.requests[0]!, version: 2 }] });
  const onApply = vi.fn();
  await render(
    createElement(TechnicalScopeProposalSupport, {
      source: { dealId: DEAL },
      scope: scope(),
      canEdit: true,
      onApply,
    }),
  );
  const use = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Usar resposta no rascunho",
  );
  expect(use).toBeDefined();
  await act(async () => use!.click());
  expect(m.get).toHaveBeenCalledTimes(2);
  expect(m.get.mock.calls[1]?.[0].data.requestId).toBe(ready.requests[0]!.id);
  expect(onApply).not.toHaveBeenCalled();
  expect(host.textContent).toContain("A resposta foi atualizada");
});

it("technical response application passes only a source reference and real response category to the draft", async () => {
  const ready = context();
  ready.requests[0] = {
    ...ready.requests[0]!,
    status: "ready",
    responseScope: scope(),
    responseAuthorKind: "technical",
  };
  m.get.mockResolvedValue(ready);
  m.confirm.mockResolvedValue(true);
  const onApply = vi.fn();
  await render(
    createElement(TechnicalScopeProposalSupport, {
      source: { dealId: DEAL },
      scope: scope(),
      canEdit: true,
      onApply,
    }),
  );
  const use = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Usar resposta no rascunho",
  )!;
  await act(async () => use.click());
  expect(onApply).toHaveBeenCalledWith(
    scope(),
    {
      requestId: ready.requests[0]!.id,
      responseVersion: ready.requests[0]!.version,
    },
    "technical",
  );
  expect(onApply.mock.calls[0]![0]).not.toHaveProperty("actorName");
  expect(onApply.mock.calls[0]![1]).not.toHaveProperty("authorKind");
});

it("new technical revision keeps its parent, current scope and explicit deadlines in a separate request", async () => {
  const ready = context();
  const parent = ready.requests[0]!.id;
  ready.assignees = [{ id: ACTOR, name: "Gestor técnico", active: true, eligible: true }];
  ready.settings.manager = ready.assignees[0]!;
  ready.requests[0] = {
    ...ready.requests[0]!,
    status: "ready",
    responseScope: scope(),
    responseAuthorKind: "technical",
  };
  m.get.mockResolvedValue(ready);
  m.create.mockResolvedValue({
    ...ready.requests[0],
    id: "30000000-0000-4000-8000-000000000001",
    status: "requested",
    parentRequestId: parent,
  });
  m.dateFields = true;
  const changed = scope();
  changed.services[0]!.answers.features = "Funcionalidades alteradas para nova revisão";
  await render(
    createElement(TechnicalScopeProposalSupport, {
      source: { dealId: DEAL },
      scope: changed,
      canEdit: true,
      onApply: vi.fn(),
      revisionParentId: parent,
    }),
  );
  const revise = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Solicitar nova revisão técnica",
  )!;
  await act(async () => revise.click());
  expect(document.body.textContent).toContain("A resposta anterior permanece no histórico");
  const register = Array.from(document.querySelectorAll("button")).find(
    (button) => button.textContent === "Registrar solicitação",
  )!;
  await act(async () => register.click());
  expect(m.create).not.toHaveBeenCalled();
  for (const [label, value] of [
    ["Primeira resposta até", "2030-12-01T10:00:00Z"],
    ["Escopo pronto até", "2030-12-02T17:00:00Z"],
  ]) {
    const field = document.querySelector(`input[aria-label="${label}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await act(async () => register.click());
  expect(m.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      parentRequestId: parent,
      dealId: DEAL,
      initialScope: changed,
      firstResponseDueAt: "2030-12-01T10:00:00Z",
      deliveryDueAt: "2030-12-02T17:00:00Z",
    }),
  });
  expect(m.manage).not.toHaveBeenCalled();
});

it("technical scope history reads older pages with the opened version", async () => {
  const request = { ...context().requests[0]!, version: 25, historyTotal: 25 };
  m.history.mockResolvedValue({
    events: [],
    offset: 20,
    total: 25,
    limit: 20,
    hasMore: false,
    version: 25,
  });
  await render(createElement(TechnicalScopeHistory, { request }));
  expect(m.history).not.toHaveBeenCalled();
  const details = host.querySelector("details")!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  const older = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Mais antigas",
  )!;
  await act(async () => older.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  expect(m.history).toHaveBeenCalledWith({ data: { id: request.id, offset: 20, version: 25 } });
  expect(host.textContent).toContain("Página 2 de 2");
});
it("technical scope queue requests real pages instead of silently dropping old records", async () => {
  const request = context().requests[0]!;
  m.queue
    .mockResolvedValueOnce({ items: [request], offset: 0, total: 101, limit: 100, hasMore: true })
    .mockResolvedValueOnce({
      items: [
        { ...request, id: "60000000-0000-4000-8000-000000000001", title: "Solicitação antiga" },
      ],
      offset: 100,
      total: 101,
      limit: 100,
      hasMore: false,
    });
  await render(createElement(TechnicalScopeQueue));
  expect(host.textContent).toContain("101 solicitação(ões)");
  const next = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Próximas",
  )!;
  await act(async () => next.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  expect(m.queue).toHaveBeenNthCalledWith(2, { data: { offset: 100 } });
  expect(host.textContent).toContain("Solicitação antiga");
  expect(host.textContent).toContain("página 2");
});
it("technical scope UI removes previous-user answers while the new user context is loading", async () => {
  const previous = context();
  previous.requests[0]!.question = "PRIVATE_USER_A_SCOPE";
  m.get.mockResolvedValueOnce(previous);
  await render(workspace());
  expect(host.textContent).toContain("PRIVATE_USER_A_SCOPE");
  let release: (value: DealTechnicalScopeContext) => void = () => {};
  m.get.mockImplementationOnce(
    () =>
      new Promise<DealTechnicalScopeContext>((resolve) => {
        release = resolve;
      }),
  );
  m.auth.mockReturnValue({ user: { id: "70000000-0000-4000-8000-000000000001" } });
  await render(workspace());
  expect(host.textContent).not.toContain("PRIVATE_USER_A_SCOPE");
  expect(host.textContent).toContain("Carregando solicitações técnicas");
  await act(async () => release(context()));
});

it("technical scope UI preserves an unsaved response when navigation is cancelled and discards only on confirmation", async () => {
  const data = context();
  data.requestPage.total = 2;
  data.requests.push({
    ...data.requests[0]!,
    id: "80000000-0000-4000-8000-000000000001",
    title: "Detalhar outro serviço",
  });
  m.get.mockResolvedValue(data);
  await render(workspace());
  const field = host.querySelector('textarea[id$="-features"]') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      field,
      "Resposta local ainda não entregue",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const next = Array.from(
    host.querySelectorAll<HTMLButtonElement>('nav[aria-label="Solicitações deste negócio"] button'),
  ).find((button) => button.textContent?.includes("Detalhar outro serviço"))!;
  await act(async () => next.click());
  expect(m.confirm).toHaveBeenCalledTimes(1);
  expect((host.querySelector('textarea[id$="-features"]') as HTMLTextAreaElement).value).toBe(
    "Resposta local ainda não entregue",
  );
  m.confirm.mockResolvedValueOnce(true);
  await act(async () => next.click());
  expect(m.confirm).toHaveBeenCalledTimes(2);
  expect((host.querySelector('textarea[id$="-features"]') as HTMLTextAreaElement).value).toBe(
    "Requisitos do aplicativo",
  );
  expect(m.manage).not.toHaveBeenCalled();
});

it("technical scope UI preserves newer local scope edits while response revalidation is pending", async () => {
  const data = context();
  data.requests[0] = {
    ...data.requests[0]!,
    status: "ready",
    responseScope: scope(),
    responseAuthorKind: "technical",
  };
  let release: (value: DealTechnicalScopeContext) => void = () => {};
  m.get.mockResolvedValueOnce(data).mockImplementationOnce(
    () =>
      new Promise<DealTechnicalScopeContext>((resolve) => {
        release = resolve;
      }),
  );
  const onApply = vi.fn();
  const renderSupport = (value: ReturnType<typeof scope>) =>
    render(
      createElement(TechnicalScopeProposalSupport, {
        source: { dealId: DEAL },
        scope: value,
        canEdit: true,
        onApply,
      }),
    );
  await renderSupport(scope());
  const use = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Usar resposta no rascunho",
  )!;
  await act(async () => use.click());
  const edited = scope();
  edited.services[0]!.answers.features = "Nova redação local durante a consulta";
  await renderSupport(edited);
  await act(async () => release(data));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  expect(onApply).not.toHaveBeenCalled();
  expect(m.confirm).not.toHaveBeenCalled();
  expect(host.textContent).toContain("O escopo foi editado durante a conferência");
});

it("technical scope UI discards a pending apply after user and workspace identity changes", async () => {
  const ready = context();
  ready.requests[0] = {
    ...ready.requests[0]!,
    status: "ready",
    responseScope: scope(),
    responseAuthorKind: "technical",
  };
  let release: (value: DealTechnicalScopeContext) => void = () => {};
  m.get.mockResolvedValueOnce(ready).mockImplementationOnce(
    () =>
      new Promise<DealTechnicalScopeContext>((resolve) => {
        release = resolve;
      }),
  );
  const onApply = vi.fn();
  const element = () =>
    createElement(TechnicalScopeProposalSupport, {
      source: { dealId: DEAL },
      scope: scope(),
      canEdit: true,
      onApply,
    });
  await render(element());
  const use = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Usar resposta no rascunho",
  )!;
  await act(async () => use.click());
  m.auth.mockReturnValue({ user: { id: "90000000-0000-4000-8000-000000000001" } });
  m.permissions.mockReturnValue(permissions(allKeys, { workspaceId: "another-workspace" }));
  await render(element());
  await act(async () => release(ready));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  expect(onApply).not.toHaveBeenCalled();
  expect(m.confirm).not.toHaveBeenCalled();
});
it("technical scope settings retain only the selected manager while searching for a substitute", async () => {
  const manager = {
    id: "91000000-0000-4000-8000-000000000001",
    name: "Gestor teste",
    active: true,
    eligible: true,
  };
  const substitute = {
    id: "92000000-0000-4000-8000-000000000001",
    name: "Substituto teste",
    active: false,
    eligible: false,
  };
  const ctx = context();
  ctx.capabilities.canConfigure = true;
  m.permissions.mockReturnValue(
    permissions([...allKeys, "techsales.technical_scope.assign.workspace"]),
  );
  m.members.mockImplementation(({ data }: { data: { search: string } }) =>
    Promise.resolve(
      data.search === "gestor" ? [manager] : data.search === "substituto" ? [substitute] : [],
    ),
  );
  const save = vi.fn().mockResolvedValue(undefined);
  await render(createElement(TechnicalScopeSettings, { context: ctx, disabled: false, save }));
  await act(async () =>
    Array.from(host.querySelectorAll("button"))
      .find((button) => button.textContent === "Responsáveis técnicos")!
      .click(),
  );
  const search = document.getElementById("technical-member-search") as HTMLInputElement;
  async function searchFor(value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        value,
      );
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
  await searchFor("gestor");
  expect(document.body.querySelectorAll("select")[0]!.textContent).toContain(manager.name);
  await act(async () => {
    const select = document.body.querySelectorAll("select")[0]!;
    select.value = manager.id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await searchFor("substituto");
  const selectors = document.body.querySelectorAll("select");
  expect(selectors[0]!.selectedOptions[0]!.textContent).toContain(manager.name);
  await act(async () => {
    selectors[1]!.value = substitute.id;
    selectors[1]!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () =>
    Array.from(document.body.querySelectorAll("button"))
      .find((button) => button.textContent === "Salvar responsáveis")!
      .click(),
  );
  expect(save).toHaveBeenCalledWith({
    managerId: manager.id,
    substituteId: substitute.id,
    operationId: expect.any(String),
  });
});

it("technical scope settings keep activation separate and protect responsible edits while it is pending", async () => {
  const value = context();
  value.capabilities.canConfigure = true;
  const manager = { id: ACTOR, name: "Gestor técnico", active: true, eligible: true };
  value.settings.manager = manager;
  m.members.mockResolvedValue([manager]);
  m.permissions.mockReturnValue(
    permissions([
      ...allKeys,
      "techsales.technical_scope.assign.workspace",
      "system.workflows.view.workspace",
      "system.workflows.create.workspace",
      "system.workflows.update.workspace",
      "system.workflows.manage.workspace",
    ]),
  );
  let resolve!: (value: unknown) => void;
  m.activateNotifications.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const save = vi.fn();
  await render(createElement(TechnicalScopeSettings, { context: value, disabled: false, save }));
  await act(async () =>
    Array.from(host.querySelectorAll("button"))
      .find((button) => button.textContent === "Responsáveis técnicos")!
      .click(),
  );
  await act(async () => {
    await new Promise((done) => setTimeout(done, 25));
  });
  const activate = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent === "Ativar avisos técnicos",
  )!;
  const responsibleSave = Array.from(
    document.body.querySelectorAll<HTMLButtonElement>("button"),
  ).find((button) => button.textContent === "Salvar responsáveis")!;
  expect(responsibleSave.disabled).toBe(false);
  await act(async () => activate.click());
  expect(responsibleSave.disabled).toBe(true);
  expect(
    Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent === "Cancelar",
    )!.disabled,
  ).toBe(true);
  expect(save).not.toHaveBeenCalled();
  const enabled = {
    canManage: true,
    enabled: true,
    workflows: [],
    readiness: {
      email: { status: "disabled", reason: null },
      whatsapp: { status: "disabled", reason: null },
    },
  };
  m.notificationSetup.mockResolvedValue(enabled);
  await act(async () => resolve(enabled));
  await act(async () => {
    await new Promise((done) => setTimeout(done, 25));
  });
  expect(responsibleSave.disabled).toBe(false);
  expect(save).not.toHaveBeenCalled();
});
