// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TechnicalScopeNotificationSetup } from "@/lib/deals/technical-scope-notification-types";
import type { TechnicalScopeQueueItem } from "@/lib/deals/technical-scope-types";
const m = vi.hoisted(() => ({
  read: vi.fn(),
  activate: vi.fn(),
  queue: vi.fn(),
  permissions: vi.fn(),
  auth: vi.fn(),
  viewAs: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    Link: ({ children, to, search }: { children: React.ReactNode; to: string; search?: unknown }) =>
      createElement(
        "a",
        { href: to, "data-search": search ? JSON.stringify(search) : undefined },
        children,
      ),
  };
});
vi.mock("@/lib/deals/technical-scope-notifications.functions", () => ({
  getTechnicalScopeNotificationSetup: m.read,
  activateTechnicalScopeNotifications: m.activate,
}));
vi.mock("@/lib/deals/technical-scope.functions", () => ({
  getTechnicalScopeQueue: m.queue,
  getTechnicalScopeHistory: vi.fn(),
}));
vi.mock("@/lib/access-control/use-permissions", () => ({ usePermissions: m.permissions }));
vi.mock("@/lib/auth", () => ({ useAuth: m.auth }));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: m.viewAs }));
import { TechnicalScopeNotificationSetup as SetupPanel } from "./technical-scope-notification-setup";
import { TechnicalScopeQueue } from "./technical-scope-queue";
import {
  TechnicalScopeDeadlineStatus,
  TechnicalScopeSubstitutionStatus,
  TechnicalScopeTaskStatus,
} from "./technical-scope-deadline-status";
import { useTechnicalScopeClock } from "@/hooks/use-technical-scope-clock";
import { technicalScopeDeadlines } from "@/lib/deals/technical-scope-deadlines";

const ACTOR = "10000000-0000-4000-8000-000000000001";
const readKeys = ["techsales.technical_scope.assign.workspace", "system.workflows.view.workspace"];
const allKeys = [
  ...readKeys,
  "system.workflows.create.workspace",
  "system.workflows.update.workspace",
  "system.workflows.manage.workspace",
];
const p = (keys = allKeys, patch: Record<string, unknown> = {}) => ({
  isLoading: false,
  isError: false,
  workspaceId: "workspace",
  can: (key: string) => keys.includes(key),
  ...patch,
});
const setup = (
  patch: Partial<TechnicalScopeNotificationSetup> = {},
): TechnicalScopeNotificationSetup => ({
  canManage: true,
  enabled: false,
  workflows: [],
  readiness: {
    email: { status: "disabled", reason: "Política de e-mail desativada." },
    whatsapp: { status: "disabled", reason: "Política de WhatsApp desativada." },
  },
  ...patch,
});
const item = (patch: Partial<TechnicalScopeQueueItem> = {}): TechnicalScopeQueueItem => ({
  id: "20000000-0000-4000-8000-000000000001",
  dealId: "30000000-0000-4000-8000-000000000001",
  quoteId: null,
  proposalId: null,
  title: "Preparar escopo do aplicativo",
  status: "requested",
  firstResponseDueAt: "2026-01-01T12:00:00Z",
  deliveryDueAt: "2026-01-02T12:00:00Z",
  firstRespondedAt: null,
  urgent: true,
  assigneeId: ACTOR,
  assigneeName: "Gestor técnico",
  capabilities: {
    canCreate: false,
    canManage: false,
    canRespondTechnical: true,
    canRespondCommercial: false,
    canApply: false,
    canConfigure: false,
  },
  task: {
    id: "40000000-0000-4000-8000-000000000001",
    status: "pending",
    dueAt: "2026-01-02T12:00:00Z",
    href: null,
    executeHref:
      "/deals/30000000-0000-4000-8000-000000000001/technical-scope?request=20000000-0000-4000-8000-000000000001",
  },
  ...patch,
});
let root: Root, host: HTMLDivElement, qc: QueryClient;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  m.permissions.mockReturnValue(p());
  m.auth.mockReturnValue({ user: { id: ACTOR } });
  m.viewAs.mockReturnValue(null);
  m.read.mockResolvedValue(setup());
  m.activate.mockResolvedValue(setup({ enabled: true }));
  m.queue.mockResolvedValue({ items: [item()], total: 1, offset: 0, limit: 100, hasMore: false });
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
  vi.useRealTimers();
  vi.clearAllMocks();
});
const panel = (onBusyChange?: (value: boolean) => void) =>
  createElement(SetupPanel, { disabled: false, onBusyChange });
async function render(component: React.ReactNode) {
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, component)));
  await settle();
}
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}
function button(label: string) {
  const el = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
    (node) => node.textContent === label,
  );
  if (!el) throw Error(`Missing button ${label}`);
  return el;
}

it("technical notification setup requires workspace assignment and workflow read before querying", async () => {
  m.permissions.mockReturnValue(p(["system.workflows.view.workspace"]));
  await render(panel());
  expect(m.read).not.toHaveBeenCalled();
  expect(host.textContent).toBe("");
});
it("technical notification setup requires a current workspace and active-session effective keys", async () => {
  m.permissions.mockReturnValue(p([], { workspaceId: null }));
  m.auth.mockReturnValue({ user: null });
  await render(panel());
  expect(m.read).not.toHaveBeenCalled();
  expect(m.activate).not.toHaveBeenCalled();
});
it("technical notification setup hides writes for read-only role sessions", async () => {
  m.viewAs.mockReturnValue({ readOnly: true, mode: "role" });
  await render(panel());
  expect(m.read).not.toHaveBeenCalled();
  expect(m.activate).not.toHaveBeenCalled();
});
it("technical notification setup reads channel readiness without claiming that a message was sent", async () => {
  await render(panel());
  expect(m.read).toHaveBeenCalledWith({ data: { workspaceId: "workspace" } });
  expect(host.textContent).toContain("Política de e-mail desativada.");
  expect(host.textContent).toContain("Política de WhatsApp desativada.");
  expect(host.textContent).toContain("não confirma entrega");
  expect(host.textContent).not.toMatch(/E-mail enviado|WhatsApp enviado/);
  expect(button("Ativar avisos técnicos").disabled).toBe(false);
});
it("technical notification setup masks stale server manage capability after a local deny", async () => {
  m.permissions.mockReturnValue(p(readKeys));
  await render(panel());
  expect(m.read).toHaveBeenCalled();
  expect(host.textContent).not.toContain("Ativar avisos técnicos");
  expect(m.activate).not.toHaveBeenCalled();
});
it("technical notification setup honors a denied server capability even with all local keys", async () => {
  m.read.mockResolvedValue(setup({ canManage: false }));
  await render(panel());
  expect(host.textContent).not.toContain("Ativar avisos técnicos");
});
it("technical notification setup does not present a failed readiness query as disabled or ready", async () => {
  m.read.mockRejectedValue(new Error("denied"));
  await render(panel());
  expect(host.textContent).toContain("Não foi possível conferir");
  expect(host.textContent).not.toContain("Ativação pendente");
  expect(host.textContent).not.toContain("Configuração disponível");
});
it("technical notification setup keeps consent and edited-rule warnings visible", async () => {
  m.read.mockResolvedValue(
    setup({
      workflows: [
        {
          id: ACTOR,
          eventKey: "crm.technical_scope.requested",
          name: "Aviso de abertura",
          status: "published",
          enabled: false,
          version: 2,
          modified: true,
        },
      ],
      readiness: {
        email: { status: "configured", reason: null },
        whatsapp: { status: "consent_required", reason: "Destinatários precisam autorizar." },
      },
    }),
  );
  await render(panel());
  expect(host.textContent).toContain("Consentimento pendente");
  expect(host.textContent).toContain("Alteração preservada");
  expect(host.textContent).toContain("não confirma entrega");
});
it("technical notification activation reuses the operation id on an uncertain retry and reports only returned status", async () => {
  const onBusy = vi.fn();
  m.activate.mockRejectedValueOnce(new Error("Sem confirmação da ativação."));
  await render(panel(onBusy));
  await act(async () => button("Ativar avisos técnicos").click());
  await settle();
  const first = m.activate.mock.calls[0][0];
  expect(first.data.workspaceId).toBe("workspace");
  expect(first.data.operationId).toMatch(/^[0-9a-f-]{36}$/);
  m.activate.mockImplementationOnce(async () => {
    const enabled = setup({ enabled: true });
    m.read.mockResolvedValue(enabled);
    return enabled;
  });
  await act(async () => button("Ativar avisos técnicos").click());
  await settle();
  expect(m.activate.mock.calls[1][0]).toEqual(first);
  expect(host.textContent).toContain("Regras técnicas ativas");
  expect(host.textContent).not.toContain("Ativar avisos técnicos");
  expect(onBusy).toHaveBeenCalledWith(true);
  expect(onBusy).toHaveBeenCalledWith(false);
});
it("technical notification activation cannot publish a pending result into another user and workspace", async () => {
  let resolve!: (value: TechnicalScopeNotificationSetup) => void;
  m.activate.mockReturnValue(
    new Promise<TechnicalScopeNotificationSetup>((done) => {
      resolve = done;
    }),
  );
  await render(panel());
  await act(async () => button("Ativar avisos técnicos").click());
  m.permissions.mockReturnValue(p(allKeys, { workspaceId: "other-workspace" }));
  m.auth.mockReturnValue({ user: { id: "other-user" } });
  await render(panel());
  await act(async () => resolve(setup({ enabled: true })));
  await settle();
  expect(host.textContent).toContain("Ativação pendente");
  expect(host.textContent).not.toContain("Regras técnicas ativas");
  expect(
    qc.getQueryData(["technical-scope-notification-setup", "other-workspace", "other-user"]),
  ).toMatchObject({ enabled: false });
});
it("technical notification activation drops a pending success after current action keys are revoked", async () => {
  let resolve!: (value: TechnicalScopeNotificationSetup) => void;
  m.activate.mockReturnValue(
    new Promise<TechnicalScopeNotificationSetup>((done) => {
      resolve = done;
    }),
  );
  await render(panel());
  await act(async () => button("Ativar avisos técnicos").click());
  m.permissions.mockReturnValue(p(readKeys));
  await render(panel());
  await act(async () => resolve(setup({ enabled: true })));
  await settle();
  expect(host.textContent).not.toContain("Regras técnicas ativas");
  expect(host.textContent).not.toContain("Ativar avisos técnicos");
});
it("technical queue shows both deadlines, urgency and a safe task status without commercial actions", async () => {
  m.permissions.mockReturnValue(p(["techsales.technical_scope_reply.view.own"]));
  await render(createElement(TechnicalScopeQueue));
  expect(host.textContent).toContain("Prioridade alta");
  expect(host.textContent).toContain("Primeira resposta atrasada");
  expect(host.textContent).toContain("Entrega do escopo atrasada");
  expect(host.textContent).toContain("Tarefa de atendimento · Aguardando atendimento");
  expect(host.textContent).toContain("Ler ou adiar um aviso não registra");
  expect(host.textContent).not.toContain("R$");
  expect(
    Array.from(host.querySelectorAll("a")).some((a) =>
      a.getAttribute("href")?.startsWith("/tasks/"),
    ),
  ).toBe(false);
});
it("technical queue does not show active overdue badges on closed requests", async () => {
  m.permissions.mockReturnValue(p(["techsales.technical_scope_reply.view.own"]));
  m.queue.mockResolvedValue({
    items: [item({ status: "ready" }), item({ id: ACTOR, status: "cancelled" })],
    total: 2,
    offset: 0,
    limit: 100,
    hasMore: false,
  });
  await render(createElement(TechnicalScopeQueue));
  expect(host.textContent).not.toContain("resposta atrasada");
  expect(host.textContent).not.toContain("escopo atrasada");
  expect(host.textContent).toContain("Escopo concluído");
  expect(host.textContent).toContain("Solicitação cancelada");
});
it("technical clock updates due labels locally without executing a request or notification action", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-28T14:59:59Z"));
  function Clock() {
    const now = useTechnicalScopeClock(true);
    return createElement(TechnicalScopeDeadlineStatus, {
      deadline: technicalScopeDeadlines(
        {
          status: "requested",
          firstResponseDueAt: "2026-11-28T15:00:00Z",
          deliveryDueAt: "2026-11-30T15:00:00Z",
          firstRespondedAt: null,
        },
        now,
      ).first,
    });
  }
  await act(async () => root.render(createElement(Clock)));
  expect(host.textContent).toContain("Aguardando primeira resposta");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(host.textContent).toContain("Primeira resposta atrasada");
  expect(m.activate).not.toHaveBeenCalled();
  expect(m.queue).not.toHaveBeenCalled();
});
it("technical task status does not expose an unrelated generic task URL or mutation", async () => {
  await render(createElement(TechnicalScopeTaskStatus, { task: item().task }));
  expect(host.querySelector("a,button")).toBeNull();
  expect(host.textContent).toContain("Aguardando atendimento");
  expect(m.activate).not.toHaveBeenCalled();
});
it("technical substitution shows a registered handoff without inventing a delivery receipt", async () => {
  await render(
    createElement(TechnicalScopeSubstitutionStatus, {
      activeOverdue: true,
      substitution: { state: "delegated", label: "PRIVATE_SERVER_LABEL" },
    }),
  );
  expect(host.textContent).toContain("Encaminhamento ao substituto registrado");
  expect(host.textContent).toContain("não confirma que o aviso foi entregue");
  expect(host.textContent).not.toContain("PRIVATE_SERVER_LABEL");
});
it("technical substitution does not manufacture an unavailable state from a missing DTO", async () => {
  await render(
    createElement(TechnicalScopeSubstitutionStatus, {
      activeOverdue: true,
      substitution: undefined,
    }),
  );
  expect(host.textContent).toBe("");
});
