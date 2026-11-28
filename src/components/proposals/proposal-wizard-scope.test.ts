// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProposalDraft } from "@/lib/proposals/proposal-draft-types";
import { buildInitialServiceScope } from "@/lib/proposals/proposal-service-scope";

const m = vi.hoisted(() => ({
  draft: null as ProposalDraft | null,
  save: vi.fn(),
  can: vi.fn(),
  readOnly: false,
  navigate: vi.fn(),
  close: vi.fn(),
  done: vi.fn(),
  invalidate: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) =>
    queryKey[0] === "proposal-draft"
      ? { data: { reused: false, draft: m.draft }, isLoading: false, isError: false }
      : { data: [], isLoading: false },
  useQueryClient: () => ({ invalidateQueries: m.invalidate }),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-start")>();
  return { ...actual, useServerFn: (fn: unknown) => fn };
});
vi.mock("@/lib/sales-flow.functions", () => ({ getProposalDraft: vi.fn() }));
vi.mock("@/lib/proposals/proposal-draft-save.functions", () => ({ saveProposalDraft: m.save }));
vi.mock("@/lib/proposals/proposal-scope-ai.functions", () => ({ generateProposalScope: vi.fn() }));
vi.mock("@/lib/access-control/use-permissions", () => ({ usePermissions: () => ({ can: m.can }) }));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => ({ readOnly: m.readOnly }) }));
vi.mock("@/hooks/use-workspace-members", () => {
  const members = { options: [], members: [], nameFor: () => "Pessoa" };
  return { useWorkspaceMembers: () => members };
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn(() => {
      throw new Error("Unexpected client write");
    }),
  },
}));
vi.mock("sonner", () => ({ toast: { error: m.error, success: m.success, info: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: PropsWithChildren) => createElement("div", null, children),
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
  DialogDescription: ({ children }: PropsWithChildren) => createElement("p", null, children),
  DialogFooter: ({ children }: PropsWithChildren) => createElement("footer", null, children),
}));
vi.mock("@/components/date-picker", () => ({ DatePicker: () => null }));
vi.mock("@/components/sales/payment-terms-editor", () => ({ PaymentTermsEditor: () => null }));
vi.mock("@/components/word-editor-lazy", () => ({
  WordEditor: ({ value }: { value: string }) =>
    createElement("div", { "data-testid": "raw-body" }, value),
}));
vi.mock("@/components/proposals/visual-editor/visual-proposal-editor", () => ({
  VisualProposalEditor: () => null,
}));
vi.mock("@/components/proposals/proposal-review-preview", () => ({
  ProposalReviewPreview: ({ body }: { body: string }) =>
    createElement("div", { "data-testid": "review-body" }, body),
}));

import { ProposalWizard, type ProposalSource } from "./proposal-wizard";

const ID = "10000000-0000-4000-8000-000000000001";
const ENTITY = "20000000-0000-4000-8000-000000000001";
const DEAL = "30000000-0000-4000-8000-000000000001";
const ITEM = "40000000-0000-4000-8000-000000000001";
function fixture(): ProposalDraft {
  return {
    version: 3,
    title: "Proposta técnica",
    body: "<p>Texto manual preservado</p>",
    total_amount: 1000,
    currency: "BRL",
    expires_at: null,
    assigned_to: null,
    company_id: null,
    contact_id: null,
    deal_id: DEAL,
    quote_id: null,
    quote_number: null,
    proposal_template_id: null,
    company_name: "Cliente",
    contact_name: null,
    deal_name: "Projeto",
    items: [
      {
        id: ITEM,
        name: "Consultoria Técnica",
        billing: "1 hora · R$ 1.000,00",
        service_catalog_id: null,
      },
    ],
    items_origin: "deal",
    legal_entity_id: ENTITY,
    legal_entity_options: [{ id: ENTITY, name: "Empresa emissora", cnpj: null }],
  };
}
let host: HTMLDivElement;
let root: Root;
const source: ProposalSource = { proposalId: ID };
beforeEach(() => {
  vi.clearAllMocks();
  m.draft = fixture();
  m.readOnly = false;
  m.can.mockReturnValue(true);
  m.save.mockResolvedValue({ id: ID, reused: false, version: 4 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function render(from: ProposalSource = source) {
  await act(async () =>
    root.render(
      createElement(ProposalWizard, { source: from, onOpenChange: m.close, onDone: m.done }),
    ),
  );
}
function button(label: string) {
  const node = Array.from(host.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === label,
  );
  if (!node) throw new Error(`Botão ausente: ${label}`);
  return node;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
async function content() {
  await click("Avançar");
  await click("Avançar");
}
async function input(id: string, value: string) {
  const field = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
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

it("salva o rascunho inteiro pelo endpoint canônico sem migrar o legado apenas por abrir", async () => {
  m.draft!.scope_brief = { general: { objective: "Objetivo anterior" }, services: [] };
  await render();
  await click("Salvar rascunho");
  expect(m.save).toHaveBeenCalledOnce();
  expect(m.save).toHaveBeenCalledWith({
    data: expect.objectContaining({
      source,
      expectedVersion: 3,
      title: "Proposta técnica",
      body: expect.stringContaining("Texto manual preservado"),
      legalEntityId: ENTITY,
    }),
  });
  expect(m.save.mock.calls[0]?.[0].data).not.toHaveProperty("serviceScope");
  expect(m.done).toHaveBeenCalledWith(ID);
});

it("projeta os campos editados na revisão sem substituir o corpo manual salvo", async () => {
  await render();
  await content();
  await input(`svc-${ITEM}-methodology`, "Diagnóstico informado no item");
  await click("Avançar");
  const preview = host.querySelector('[data-testid="review-body"]')?.textContent;
  expect(preview).toContain("Texto manual preservado");
  expect(preview).toContain("Diagnóstico informado no item");
  expect(preview).toContain("service-scope-v2:start");
  await click("Salvar proposta");
  const data = m.save.mock.calls[0]?.[0].data;
  expect(data.serviceScope.services[0].id).toBe(ITEM);
  expect(data.serviceScope.services[0].answers.methodology).toBe("Diagnóstico informado no item");
  expect(data.body).toContain("Texto manual preservado");
  expect(data.body).not.toContain("Diagnóstico informado no item");
  expect(data.body).not.toContain("service-scope-v2:start");
});

it("reabre o escopo v2 existente e o preserva em um salvamento sem mudanças", async () => {
  m.draft!.service_scope = buildInitialServiceScope(m.draft!.items);
  m.draft!.service_scope.services[0]!.answers.methodology = "Escopo salvo anteriormente";
  await render();
  await content();
  expect((document.getElementById(`svc-${ITEM}-methodology`) as HTMLTextAreaElement).value).toBe(
    "Escopo salvo anteriormente",
  );
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.serviceScope).toEqual(m.draft!.service_scope);
});

it("preserva a versão aberta e os campos locais diante de uma atualização em segundo plano", async () => {
  await render();
  await input("pw-title", "Título editado localmente");
  m.draft = { ...fixture(), title: "Título de outra edição", version: 4 };
  await render();
  expect((document.getElementById("pw-title") as HTMLInputElement).value).toBe(
    "Título editado localmente",
  );
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.expectedVersion).toBe(3);
  expect(m.save.mock.calls[0]?.[0].data.title).toBe("Título editado localmente");
});

it("mantém a edição e o escopo visíveis após uma rejeição do salvamento", async () => {
  m.save.mockRejectedValueOnce(new Error("A proposta mudou desde a abertura."));
  await render();
  await content();
  await input(`svc-${ITEM}-methodology`, "Meu escopo ainda está aqui");
  await click("Salvar rascunho");
  expect(m.error).toHaveBeenCalledWith("A proposta mudou desde a abertura.");
  expect((document.getElementById(`svc-${ITEM}-methodology`) as HTMLTextAreaElement).value).toBe(
    "Meu escopo ainda está aqui",
  );
  expect(m.close).not.toHaveBeenCalled();
});

it("usa permissão de criação em propostas novas e update em edições", async () => {
  m.can.mockImplementation((key: string) => key.includes(".create."));
  await render();
  expect(button("Salvar rascunho").disabled).toBe(true);
  await click("Salvar rascunho");
  expect(m.save).not.toHaveBeenCalled();
  m.draft = { ...fixture(), version: null };
  await render({ dealId: DEAL });
  expect(button("Salvar rascunho").disabled).toBe(false);
  await click("Salvar rascunho");
  expect(m.save).toHaveBeenCalledOnce();
  expect(m.save.mock.calls[0]?.[0].data).not.toHaveProperty("expectedVersion");
});

it("desabilita o salvamento e os campos do escopo em modo somente leitura", async () => {
  m.readOnly = true;
  await render();
  expect(button("Salvar rascunho").disabled).toBe(true);
  await content();
  expect((document.getElementById(`svc-${ITEM}-methodology`) as HTMLTextAreaElement).disabled).toBe(
    true,
  );
  expect((document.getElementById("scope-gen-objective") as HTMLTextAreaElement).disabled).toBe(
    true,
  );
  await click("Salvar rascunho");
  expect(m.save).not.toHaveBeenCalled();
});

it("disponibiliza respostas técnicas anteriores sem expor billing ou valor misturado", async () => {
  m.draft!.scope_brief = {
    general: { objective: "Objetivo anterior" },
    services: [
      {
        id: ITEM,
        name: "Alocação anterior",
        billing: "SENTINELA_BILLING",
        serviceType: "alocacao",
        modality: "hourly",
        answers: {
          profile_seniority: "Perfil técnico anterior",
          rate_and_timesheet: "SENTINELA_VALOR",
        },
        freeNotes: "Nota técnica anterior",
      },
    ],
  };
  await render();
  await content();
  expect(host.textContent).toContain("Respostas anteriores do escopo");
  expect(host.textContent).toContain("Perfil técnico anterior");
  expect(host.textContent).toContain("Nota técnica anterior");
  expect(host.textContent).not.toContain("SENTINELA_BILLING");
  expect(host.textContent).not.toContain("SENTINELA_VALOR");
});
