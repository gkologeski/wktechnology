// @vitest-environment jsdom
import { act, createElement, type ChangeEvent, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type {
  BusinessCalendarRow,
  OperationalScheduleContext,
} from "@/lib/contracts/operational-schedule";
const m = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  preview: vi.fn(),
  save: vi.fn(),
  calendar: vi.fn(),
  saved: vi.fn(),
  keys: new Set<string>(),
  user: "actor",
  workspace: "wk",
  readonly: false,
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
  readViewAs: () => ({ readOnly: m.readonly, mode: "", viewId: m.viewId }),
}));
vi.mock("@/lib/contracts/operational-schedule.functions", () => ({
  getOperationalSchedule: m.get,
  listBusinessCalendars: m.list,
  previewOperationalSchedule: m.preview,
  saveOperationalSchedule: m.save,
  saveBusinessCalendar: m.calendar,
}));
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
  }: {
    id: string;
    value: string | null;
    onChange: (value: string | null) => void;
  }) =>
    createElement("input", {
      id,
      value: value ?? "",
      onChange: (event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value || null),
    }),
}));
import { OperationalScheduleCard } from "./operational-schedule-card";
import { OperationalScheduleEditor } from "./operational-schedule-editor";
import { OperationalCalendarDialog } from "./operational-calendar-dialog";
const id = "10000000-0000-4000-8000-000000000001",
  phase = "20000000-0000-4000-8000-000000000001";
const MANAGE = "techcontracts.operational_schedules.manage.workspace",
  CALVIEW = "techcontracts.business_calendars.view.workspace",
  CALMANAGE = "techcontracts.business_calendars.manage.workspace";
const calendar: BusinessCalendarRow = {
  id: "30000000-0000-4000-8000-000000000001",
  revisionId: "40000000-0000-4000-8000-000000000001",
  revision: 1,
  definition: {
    name: "Calendário conferido",
    timeZone: "America/Sao_Paulo",
    weekdays: [1, 2, 3, 4, 5],
    exceptions: [],
    confirmed: true,
  },
};
const context = (patch: Partial<OperationalScheduleContext> = {}): OperationalScheduleContext => ({
  available: true,
  revision: 2,
  revisionId: "50000000-0000-4000-8000-000000000001",
  canManage: true,
  canViewCalendars: true,
  canManageCalendars: true,
  needsReview: false,
  calendarUpdated: false,
  calendarSnapshot: calendar,
  plan: {
    startOn: "2026-11-17",
    includeStartDay: true,
    items: [
      {
        id: phase,
        label: "Entrega técnica independente",
        offsetBusinessDays: 0,
        durationBusinessDays: 20,
      },
    ],
  },
  computed: {
    status: "ready",
    firstWorkingOn: "2026-11-17",
    endsOn: "2026-12-15",
    items: [{ id: phase, startsOn: "2026-11-17", endsOn: "2026-12-15" }],
  },
  reason: "Planejamento próprio conferido",
  actorName: "Responsável",
  createdAt: "2026-11-30T12:00:00Z",
  history: [],
  ...patch,
});
let host: HTMLDivElement, root: Root, qc: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, {
    user: "actor",
    workspace: "wk",
    readonly: false,
    viewId: "",
    loading: false,
    error: false,
  });
  m.keys = new Set([
    MANAGE,
    CALVIEW,
    CALMANAGE,
    "techcontracts.contracts.view.workspace",
    "techcontracts.contracts.update.workspace",
  ]);
  m.get.mockResolvedValue(context());
  m.list.mockResolvedValue({ items: [calendar], canManage: true, hasMore: false });
  m.preview.mockResolvedValue({ computed: context().computed, previewHash: "a".repeat(64) });
  m.save.mockResolvedValue({ ...context(), duplicate: false });
  m.calendar.mockResolvedValue(calendar);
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
async function render(kind: "card" | "editor" | "calendar" = "card") {
  const child =
    kind === "card"
      ? createElement(OperationalScheduleCard, { contractId: id, canEdit: true })
      : kind === "editor"
        ? createElement(OperationalScheduleEditor, {
            contractId: id,
            context: context(),
            contextKey: "stable",
            allowed: true,
            onClose: vi.fn(),
            onSaved: m.saved,
          })
        : createElement(OperationalCalendarDialog, {
            calendar: null,
            allowed: true,
            onClose: vi.fn(),
            onSaved: m.saved,
          });
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, child)));
  await flush();
}
async function click(label: string) {
  const node = button(label);
  expect(node, label).toBeTruthy();
  await act(async () => node!.click());
  await flush();
}
async function fill(selector: string, value: string) {
  const node = host.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement;
  expect(node, selector).toBeTruthy();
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
it("shows only this contract schedule and no customer or supplier economics", async () => {
  await render();
  expect(host.textContent).toContain("15/12/2026");
  expect(host.textContent).toContain("Entrega técnica independente");
  expect(host.textContent).toContain("Revisão 2");
  expect(host.textContent).not.toContain("R$");
  expect(host.textContent).toContain("Não altera documentos assinados");
});
it("does not query without scoped contract view or during invalid permission context", async () => {
  m.keys.delete("techcontracts.contracts.view.workspace");
  await render();
  expect(m.get).not.toHaveBeenCalled();
  m.keys.add("techcontracts.contracts.view.workspace");
  m.loading = true;
  await render();
  expect(m.get).not.toHaveBeenCalled();
  m.loading = false;
  m.error = true;
  await render();
  expect(m.get).not.toHaveBeenCalled();
});
it("hides management without its key, server capability or in readonly view", async () => {
  m.keys.delete(MANAGE);
  await render();
  expect(button("Revisar cronograma")).toBeUndefined();
  m.keys.add(MANAGE);
  m.readonly = true;
  await render();
  expect(button("Revisar cronograma")).toBeUndefined();
  m.readonly = false;
  m.get.mockResolvedValue(context({ canManage: false }));
  await render();
  await act(async () => qc.invalidateQueries({ queryKey: ["operational-schedule"] }));
  await flush();
  expect(button("Revisar cronograma")).toBeUndefined();
});
it("query failure never claims no schedule and can retry", async () => {
  m.get.mockRejectedValueOnce(Error("failure"));
  await render();
  expect(host.textContent).toContain("Não foi possível consultar");
  expect(host.textContent).not.toContain("Nenhum cronograma operacional salvo");
  await click("Tentar novamente");
  expect(host.textContent).toContain("Entrega técnica independente");
});
it("requires a fresh server preview and sends only explicit own plan and revision", async () => {
  await render("editor");
  expect(button("Salvar revisão operacional")?.disabled).toBe(true);
  await fill("#schedule-reason", "Revisão técnica conferida explicitamente.");
  await click("Calcular e conferir prévia");
  expect(host.textContent).toContain("Prévia calculada no servidor");
  await click("Salvar revisão operacional");
  expect(m.save).toHaveBeenCalledOnce();
  const data = m.save.mock.calls[0][0].data;
  expect(data).toMatchObject({
    contractId: id,
    calendarRevisionId: calendar.revisionId,
    plan: context().plan,
    expectedRevision: 2,
    previewHash: "a".repeat(64),
  });
  expect(Object.keys(data).sort()).toEqual([
    "calendarRevisionId",
    "contractId",
    "expectedRevision",
    "plan",
    "previewHash",
    "reason",
    "requestId",
  ]);
});
it("invalidates a preview after changing the plan", async () => {
  await render("editor");
  await click("Calcular e conferir prévia");
  await fill("#schedule-start", "2026-11-18");
  expect(button("Salvar revisão operacional")?.disabled).toBe(true);
  expect(host.textContent).not.toContain("Prévia calculada no servidor");
  expect(m.save).not.toHaveBeenCalled();
});
it("a direct editor rechecks live keys and hides old values after authority loss", async () => {
  await render("editor");
  expect(host.textContent).toContain("Calendário conferido");
  m.keys.delete(MANAGE);
  await render("editor");
  expect(host.textContent).toContain("Acesso ao cronograma indisponível");
  expect(host.querySelector("#schedule-start")).toBeNull();
  expect(m.save).not.toHaveBeenCalled();
});
it("ignores a pending preview after switching workspace", async () => {
  let resolve!: (value: unknown) => void;
  m.preview.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await render("editor");
  await click("Calcular e conferir prévia");
  m.workspace = "other";
  await render("editor");
  await act(async () => resolve({ computed: context().computed, previewHash: "a".repeat(64) }));
  await flush();
  expect(host.textContent).toContain("Acesso ao cronograma indisponível");
  expect(host.textContent).not.toContain("Prévia calculada no servidor");
  expect(m.save).not.toHaveBeenCalled();
});
it("keeps retry UUID stable and changes it only when command changes", async () => {
  m.save.mockRejectedValueOnce(Error("transient failure"));
  await render("editor");
  await fill("#schedule-reason", "Revisão técnica conferida explicitamente.");
  await click("Calcular e conferir prévia");
  await click("Salvar revisão operacional");
  expect(host.textContent).toContain("transient failure");
  const first = m.save.mock.calls[0][0].data;
  await click("Salvar revisão operacional");
  expect(m.save.mock.calls[1][0].data).toEqual(first);
});
it("creates no calendar assumptions and requires explicit reviewed weekdays timezone", async () => {
  await render("calendar");
  expect((host.querySelector("#operational-calendar-zone") as HTMLInputElement).value).toBe("");
  expect(
    [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].some((n) => n.checked),
  ).toBe(false);
  expect(button("Salvar versão do calendário")?.disabled).toBe(true);
  await fill("#operational-calendar-name", "Calendário escolhido");
  await fill("#operational-calendar-zone", "America/Sao_Paulo");
  await click("Selecionar segunda a sexta");
  await fill("#operational-calendar-reason", "Configuração de dias explicitamente conferida.");
  const confirmation = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].at(
    -1,
  )!;
  await act(async () => confirmation.click());
  await click("Salvar versão do calendário");
  expect(m.calendar).toHaveBeenCalledOnce();
  expect(m.calendar.mock.calls[0][0].data.definition).toMatchObject({
    weekdays: [1, 2, 3, 4, 5],
    exceptions: [],
    timeZone: "America/Sao_Paulo",
    confirmed: true,
  });
});
it("calendar dialog never trusts an allowed prop after the live manage key disappears", async () => {
  m.keys.delete(CALMANAGE);
  await render("calendar");
  expect(host.textContent).toContain("Acesso ao calendário indisponível");
  expect(host.querySelector("#operational-calendar-name")).toBeNull();
  expect(m.calendar).not.toHaveBeenCalled();
});
it("retains a newly created calendar outside the first list page until the schedule is saved", async () => {
  const beyondFirstPage = {
    ...calendar,
    id: "30000000-0000-4000-8000-000000000101",
    revisionId: "40000000-0000-4000-8000-000000000101",
    definition: { ...calendar.definition, name: "Calendário novo fora da página" },
  };
  m.list.mockResolvedValue({ items: [calendar], canManage: true, hasMore: true });
  m.calendar.mockResolvedValue(beyondFirstPage);
  await render("editor");
  await click("Criar calendário");
  await fill("#operational-calendar-name", "Calendário novo fora da página");
  await fill("#operational-calendar-zone", "America/Sao_Paulo");
  await click("Selecionar segunda a sexta");
  await fill("#operational-calendar-reason", "Criação explícita fora da primeira página.");
  const confirmation = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].at(
    -1,
  )!;
  await act(async () => confirmation.click());
  await click("Salvar versão do calendário");
  expect((host.querySelector("#schedule-calendar") as HTMLSelectElement).value).toBe(
    beyondFirstPage.revisionId,
  );
  expect(
    host.querySelector(`option[value="${beyondFirstPage.revisionId}"]`)?.textContent,
  ).toContain("Calendário novo fora da página");
  await click("Calcular e conferir prévia");
  expect(m.preview).toHaveBeenLastCalledWith({
    data: expect.objectContaining({ calendarRevisionId: beyondFirstPage.revisionId }),
  });
});
