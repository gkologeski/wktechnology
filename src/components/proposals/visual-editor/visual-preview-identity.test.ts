// @vitest-environment jsdom
// Client cache fixtures exercise the real modal and renderer, not JWT/RLS authorization.
import { act, createElement, type PropsWithChildren, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { createBlankVisualDesign, createDefaultElement } from "@/lib/proposals/visual-design";
import type { VisualRenderContext } from "@/lib/proposals/visual-renderer";

const m = vi.hoisted(() => ({
  workspaceId: "11111111-1111-4111-8111-111111111111" as string | null,
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as string | null,
  permissions: new Set<string>(),
  loading: false,
  list: vi.fn(),
  context: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: m.userId ? { id: m.userId } : null }),
}));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspaceId,
    can: (key: string) => m.permissions.has(key),
    isLoading: m.loading,
    isError: false,
  }),
}));
vi.mock("@/lib/proposals/proposal-assets.functions", () => ({
  listProposalsForPreview: m.list,
  loadProposalPreviewContext: m.context,
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open }: PropsWithChildren<{ open: boolean }>) => (open ? children : null),
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
  DialogDescription: ({ children }: PropsWithChildren) => createElement("p", null, children),
}));
vi.mock("@/components/ui/select", async () => {
  const React = await import("react");
  const Selection = React.createContext({ value: "", change: (_value: string) => {} });
  return {
    Select: ({
      children,
      value,
      onValueChange,
    }: PropsWithChildren<{ value: string; onValueChange: (value: string) => void }>) =>
      createElement(Selection.Provider, { value: { value, change: onValueChange } }, children),
    SelectTrigger: ({ children }: PropsWithChildren) => {
      const selection = React.useContext(Selection);
      return createElement("div", { "data-selected": selection.value }, children);
    },
    SelectValue: () => null,
    SelectContent: ({ children }: PropsWithChildren) => createElement("div", null, children),
    SelectItem: ({ children, value }: { children: ReactNode; value: string }) => {
      const selection = React.useContext(Selection);
      return createElement(
        "button",
        { "data-option": value, onClick: () => selection.change(value) },
        children,
      );
    },
  };
});

import { VisualPreviewModal } from "./visual-preview-modal";

const WA = "11111111-1111-4111-8111-111111111111";
const WB = "22222222-2222-4222-8222-222222222222";
const UA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PA = "33333333-3333-4333-8333-333333333333";
const PB = "44444444-4444-4444-8444-444444444444";
const identity = (workspace: string, user: string) => JSON.stringify([workspace, user]);
const row = (id: string, label: string) => ({
  id,
  title: label,
  status: "draft",
  total_amount: 10,
  currency: "BRL",
  company_name: label,
});
const contextA: VisualRenderContext = {
  companyName: "CLIENTE_RESTRITO_A",
  total: "VALOR_RESTRITO_A",
};
const contextB: VisualRenderContext = {
  companyName: "CLIENTE_AUTORIZADO_B",
  total: "VALOR_AUTORIZADO_B",
};

let host: HTMLDivElement;
let root: Root;
let qc: QueryClient;
let print: MockInstance<typeof window.open>;
const design = createBlankVisualDesign();
const text = createDefaultElement("text", 210, 297, 1, design.brandKit);
if (text.type === "text") text.props.text = "{{company.name}} — {{total}}";
design.pages[0]!.elements = [text];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function settle() {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 25));
  });
}
async function render(proposalDesign = design) {
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(VisualPreviewModal, {
          open: true,
          onOpenChange: vi.fn(),
          design: proposalDesign,
          signedUrls: {},
        }),
      ),
    ),
  );
  await settle();
}
async function select(id: string) {
  const option = host.querySelector<HTMLButtonElement>(`[data-option="${id}"]`);
  expect(option, `Proposal option ${id}`).not.toBeNull();
  await act(async () => option!.click());
  await settle();
}
function printButton() {
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === "Imprimir / PDF",
  );
  if (!button) throw Error("Print action missing");
  return button;
}
function cacheA() {
  qc.setQueryData(
    ["proposal-visual-preview-list", identity(WA, UA)],
    [row(PA, "CATALOGO_RESTRITO_A")],
  );
  qc.setQueryData(["proposal-visual-preview-ctx", identity(WA, UA), PA], contextA);
}

beforeEach(() => {
  vi.clearAllMocks();
  m.workspaceId = WA;
  m.userId = UA;
  m.loading = false;
  m.permissions = new Set(["techsales.proposal_templates.view.workspace"]);
  m.list.mockReset().mockResolvedValue([row(PA, "CATALOGO_RESTRITO_A")]);
  m.context
    .mockReset()
    .mockImplementation(async ({ data }: { data: { proposalId: string } }) =>
      data.proposalId === PA ? contextA : contextB,
    );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  print = vi.spyOn(window, "open").mockReturnValue(null);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  print.mockRestore();
  host.remove();
});

it("does not expose an actor A cached list or context after changing to actor B", async () => {
  cacheA();
  await render();
  await select(PA);
  expect(host.textContent).toContain("CLIENTE_RESTRITO_A");
  expect(host.textContent).toContain("VALOR_RESTRITO_A");
  const pending = deferred<ReturnType<typeof row>[]>();
  m.list.mockReturnValueOnce(pending.promise);
  m.userId = UB;
  await render();
  expect(host.querySelector("[data-selected]")?.getAttribute("data-selected")).toBe("__demo__");
  expect(host.textContent).not.toContain("CATALOGO_RESTRITO_A");
  expect(host.textContent).not.toContain("CLIENTE_RESTRITO_A");
  expect(host.textContent).not.toContain("VALOR_RESTRITO_A");
  expect(host.querySelector(`[data-option="${PA}"]`)).toBeNull();
  pending.resolve([row(PB, "CATALOGO_AUTORIZADO_B")]);
  await settle();
  await select(PB);
  expect(host.textContent).toContain("CLIENTE_AUTORIZADO_B");
  expect(m.context).toHaveBeenCalledWith({ data: { proposalId: PB } });
  expect(m.context).not.toHaveBeenCalledWith({ data: { proposalId: PA } });
});

it("discards the selected proposal on a workspace change without querying its A identifier under B", async () => {
  cacheA();
  await render();
  await select(PA);
  qc.setQueryData(
    ["proposal-visual-preview-list", identity(WB, UA)],
    [row(PB, "CATALOGO_WORKSPACE_B")],
  );
  qc.setQueryData(["proposal-visual-preview-ctx", identity(WB, UA), PB], contextB);
  m.context.mockClear();
  m.workspaceId = WB;
  await render();
  expect(host.querySelector("[data-selected]")?.getAttribute("data-selected")).toBe("__demo__");
  expect(host.textContent).toContain("CATALOGO_WORKSPACE_B");
  expect(host.textContent).not.toContain("CATALOGO_RESTRITO_A");
  expect(host.textContent).not.toContain("CLIENTE_RESTRITO_A");
  expect(m.context).not.toHaveBeenCalled();
  await select(PB);
  expect(host.textContent).toContain("CLIENTE_AUTORIZADO_B");
  expect(host.textContent).not.toContain("VALOR_RESTRITO_A");
});

it("hides already loaded real data and blocks printing immediately after read access is revoked", async () => {
  cacheA();
  await render();
  await select(PA);
  expect(host.textContent).toContain("CLIENTE_RESTRITO_A");
  expect(printButton().disabled).toBe(false);
  m.permissions.clear();
  await render();
  expect(host.textContent).not.toContain("CLIENTE_RESTRITO_A");
  expect(host.textContent).not.toContain("VALOR_RESTRITO_A");
  expect(host.textContent).not.toContain("CATALOGO_RESTRITO_A");
  expect(printButton().disabled).toBe(true);
  await act(async () => printButton().click());
  expect(print).not.toHaveBeenCalled();
});

it("does not render a late A context response after the actor switched to B", async () => {
  qc.setQueryData(
    ["proposal-visual-preview-list", identity(WA, UA)],
    [row(PA, "CATALOGO_RESTRITO_A")],
  );
  const pending = deferred<VisualRenderContext>();
  m.context.mockReturnValueOnce(pending.promise);
  await render();
  await select(PA);
  expect(host.textContent).toContain("Carregando dados da proposta");
  m.userId = UB;
  m.list.mockResolvedValue([row(PB, "CATALOGO_AUTORIZADO_B")]);
  await render();
  pending.resolve(contextA);
  await settle();
  expect(host.textContent).not.toContain("CLIENTE_RESTRITO_A");
  expect(host.textContent).not.toContain("VALOR_RESTRITO_A");
  expect(host.querySelector("[data-selected]")?.getAttribute("data-selected")).toBe("__demo__");
  await select(PB);
  expect(host.textContent).toContain("CLIENTE_AUTORIZADO_B");
  expect(m.context.mock.calls.filter(([input]) => input.data.proposalId === PA)).toHaveLength(1);
});

it("does not read cached real records while the actor identity is unresolved", async () => {
  cacheA();
  qc.setQueryData(["proposal-visual-preview-list"], [row(PA, "LEGACY_PRIVATE_CACHE_A")]);
  m.userId = null;
  m.loading = true;
  await render();
  expect(host.textContent).not.toContain("CATALOGO_RESTRITO_A");
  expect(host.textContent).not.toContain("LEGACY_PRIVATE_CACHE_A");
  expect(host.textContent).not.toContain("CLIENTE_RESTRITO_A");
  expect(m.list).not.toHaveBeenCalled();
  expect(m.context).not.toHaveBeenCalled();
});

it("shows a readable pagination failure and blocks print when a new flowing block exceeds 40 pages", async () => {
  const overflowing = createBlankVisualDesign();
  const flow = createDefaultElement("text", 210, 297, 1, overflowing.brandKit);
  if (flow.type !== "text") throw Error("Text fixture required");
  flow.x = 18;
  flow.y = 24;
  flow.w = 170;
  flow.h = 10;
  flow.props.paginateText = true;
  flow.props.text = "Condições completas da prestação de serviço.\n".repeat(100);
  overflowing.pages = Array.from({ length: 40 }, (_, index) => ({
    ...overflowing.pages[0]!,
    id: `page-${index + 1}`,
    elements: index === 0 ? [flow] : [],
  }));
  await render(overflowing);
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  expect(host.textContent).toContain("Não foi possível preparar a prévia");
  expect(host.textContent).toContain("limite de 40 páginas");
  expect(printButton().disabled).toBe(true);
  await act(async () => printButton().click());
  expect(print).not.toHaveBeenCalled();
});
