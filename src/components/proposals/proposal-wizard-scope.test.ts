// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProposalDraft } from "@/lib/proposals/proposal-draft-types";
import { buildInitialServiceScope } from "@/lib/proposals/proposal-service-scope";
import { createBlankVisualDesign } from "@/lib/proposals/visual-design";

const m = vi.hoisted(() => ({
  draft: null as ProposalDraft | null,
  reusedId: null as string | null,
  templatesLoading: false,
  templates: [] as Array<{
    id: string;
    name: string;
    description: string | null;
    html: string;
    services: string[];
    contract_template_id: string | null;
    layout_kind: "rich_text" | "visual";
    design_json: unknown;
  }>,
  save: vi.fn(),
  can: vi.fn(),
  readOnly: false,
  navigate: vi.fn(),
  close: vi.fn(),
  done: vi.fn(),
  invalidate: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  workspaceId: "workspace-one",
  userId: "user-one",
  applyResponse: null as null | {
    scope: ReturnType<typeof buildInitialServiceScope>;
    reference: { requestId: string; responseVersion: number };
    authorKind: "commercial" | "technical";
  },
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) =>
    queryKey[0] === "proposal-draft"
      ? {
          data:
            m.reusedId && !(queryKey[1] as { proposalId?: string } | null)?.proposalId
              ? { reused: true, existingId: m.reusedId }
              : { reused: false, draft: m.draft },
          isLoading: false,
          isError: false,
        }
      : { data: m.templates, isLoading: m.templatesLoading, isError: false },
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
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    can: m.can,
    workspaceId: m.workspaceId,
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.userId } }) }));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => ({ readOnly: m.readOnly }) }));
vi.mock("@/components/deals/technical-scope-proposal-support", () => ({
  TechnicalScopeProposalSupport: ({
    onApply,
  }: {
    onApply: (scope: unknown, reference: unknown, kind: string) => void;
  }) =>
    m.applyResponse
      ? createElement(
          "button",
          {
            onClick: () =>
              onApply(
                m.applyResponse!.scope,
                m.applyResponse!.reference,
                m.applyResponse!.authorKind,
              ),
          },
          "Usar resposta simulada",
        )
      : null,
}));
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
  WordEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) =>
    createElement(
      "div",
      null,
      createElement("div", { "data-testid": "raw-body" }, value),
      createElement("textarea", {
        id: "mock-proposal-body",
        value,
        onChange: (event: { target: { value: string } }) => onChange(event.target.value),
      }),
    ),
}));
vi.mock("@/components/proposals/visual-editor/visual-proposal-editor", () => ({
  VisualProposalEditor: ({ value }: { value: unknown }) =>
    createElement("div", { "data-testid": "raw-design" }, JSON.stringify(value)),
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
    eligible_sales_template_ids: [],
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
  m.reusedId = null;
  m.templates = [];
  m.templatesLoading = false;
  m.readOnly = false;
  m.workspaceId = "workspace-one";
  m.userId = "user-one";
  m.applyResponse = null;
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
async function render(
  from: ProposalSource = source,
  technicalScopeRequestId?: string,
  initialStandaloneReason?: string,
) {
  await act(async () =>
    root.render(
      createElement(ProposalWizard, {
        source: from,
        onOpenChange: m.close,
        onDone: m.done,
        technicalScopeRequestId,
        initialStandaloneReason,
      }),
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
  m.can.mockImplementation(
    (key: string) =>
      key.includes(".create.") || key === "techsales.proposals.create_without_quote.workspace",
  );
  await render();
  expect(button("Salvar rascunho").disabled).toBe(true);
  await click("Salvar rascunho");
  expect(m.save).not.toHaveBeenCalled();
  m.draft = { ...fixture(), version: null };
  await render({ dealId: DEAL }, undefined, "Cliente pediu uma proposta diretamente.");
  expect(button("Salvar rascunho").disabled).toBe(false);
  await click("Salvar rascunho");
  expect(m.save).toHaveBeenCalledOnce();
  expect(m.save.mock.calls[0]?.[0].data).not.toHaveProperty("expectedVersion");
});

it("exige o motivo explícito e mantém o motivo fora do conteúdo e escopo da proposta", async () => {
  await render({ dealId: DEAL });
  expect(button("Salvar rascunho").disabled).toBe(true);
  await input("pw-standalone-reason", "curto");
  expect(button("Salvar rascunho").disabled).toBe(true);
  const reason = "Cliente solicitou proposta sem cotação anterior.";
  await input("pw-standalone-reason", reason);
  expect(button("Salvar rascunho").disabled).toBe(false);
  await click("Salvar rascunho");
  const data = m.save.mock.calls[0]?.[0].data;
  expect(data.standaloneReason).toBe(reason);
  expect(data.body).not.toContain(reason);
  expect(JSON.stringify(data.serviceScope) ?? "").not.toContain(reason);
});

it("nega criação sem a chave específica mesmo com permissão normal de criar", async () => {
  m.can.mockImplementation(
    (key: string) => key !== "techsales.proposals.create_without_quote.workspace",
  );
  await render({ dealId: DEAL }, undefined, "Cliente solicitou proposta sem cotação anterior.");
  expect(host.textContent).toContain("Você não tem permissão para criar proposta sem cotação.");
  expect(button("Salvar rascunho").disabled).toBe(true);
  await click("Salvar rascunho");
  expect(m.save).not.toHaveBeenCalled();
});

it("não exige nova chave ou motivo na conversão da cotação nem na edição legada", async () => {
  m.can.mockImplementation(
    (key: string) => key !== "techsales.proposals.create_without_quote.workspace",
  );
  for (const from of [{ quoteId: ID }, source]) {
    await render(from);
    expect(host.querySelector("#pw-standalone-reason")).toBeNull();
    expect(button("Salvar rascunho").disabled).toBe(false);
    await click("Salvar rascunho");
    expect(m.save.mock.lastCall?.[0].data).not.toHaveProperty("standaloneReason");
  }
});

it("preserva motivo e edição locais diante de refetch e troca do motivo inicial", async () => {
  await render({ dealId: DEAL }, undefined, "Motivo inicial informado na jornada.");
  await input("pw-standalone-reason", "Motivo ajustado manualmente pelo vendedor.");
  await input("pw-title", "Título manual");
  m.draft = { ...fixture(), title: "Título do refetch" };
  await render({ dealId: DEAL }, undefined, "Outro motivo não deve apagar a edição.");
  expect((host.querySelector("#pw-standalone-reason") as HTMLTextAreaElement).value).toBe(
    "Motivo ajustado manualmente pelo vendedor.",
  );
  expect((host.querySelector("#pw-title") as HTMLInputElement).value).toBe("Título manual");
});

it("reinicializa o motivo ao trocar o usuário ou workspace do rascunho", async () => {
  await render({ dealId: DEAL });
  await input("pw-standalone-reason", "Motivo privado do primeiro workspace.");
  m.workspaceId = "outro-workspace";
  m.userId = "outro-usuario";
  await render({ dealId: DEAL });
  expect((host.querySelector("#pw-standalone-reason") as HTMLTextAreaElement).value).toBe("");
  expect(button("Salvar rascunho").disabled).toBe(true);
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

const SALE_MODEL = "50000000-0000-4000-8000-000000000001";
const PURCHASE_MODEL = "50000000-0000-4000-8000-000000000002";
const VISUAL_SALE_MODEL = "50000000-0000-4000-8000-000000000003";
const CONTRACT_MODEL = "60000000-0000-4000-8000-000000000001";
const CATALOG_SERVICE = "70000000-0000-4000-8000-000000000001";
function template(id: string, name: string, html: string, contractId: string | null = null) {
  return {
    id,
    name,
    description: null,
    html,
    services: [CATALOG_SERVICE],
    contract_template_id: contractId,
    layout_kind: "rich_text" as const,
    design_json: null,
  };
}

function visualTemplate(id: string, name: string) {
  const design = createBlankVisualDesign();
  design.pages[0]!.name = name;
  return { ...template(id, name, ""), layout_kind: "visual" as const, design_json: design };
}

it("sugere o visual elegível do serviço sem oferecer o visual de compra", async () => {
  m.draft!.body = "";
  m.draft!.items[0]!.service_catalog_id = CATALOG_SERVICE;
  m.draft!.eligible_sales_template_ids = [SALE_MODEL, VISUAL_SALE_MODEL];
  const sale = visualTemplate(VISUAL_SALE_MODEL, "Venda visual específica");
  m.templates = [
    template(SALE_MODEL, "Venda anterior em texto", "<p>VENDA_TEXTO</p>"),
    visualTemplate(PURCHASE_MODEL, "COMPRA_VISUAL_PRIVADA"),
    sale,
  ];
  await render({ dealId: DEAL }, undefined, "Cliente solicitou a proposta diretamente.");
  await content();
  expect(host.textContent).not.toContain("COMPRA_VISUAL_PRIVADA");
  expect(host.querySelector('[data-testid="raw-design"]')?.textContent).toContain(sale.name);
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBe(VISUAL_SALE_MODEL);
  expect(m.save.mock.calls[0]?.[0].data.designJson).toEqual(sale.design_json);
});

it("preserva a seleção salva ao reabrir mesmo quando um novo visual é sugerido", async () => {
  m.draft!.body = "";
  m.draft!.proposal_template_id = SALE_MODEL;
  m.draft!.items[0]!.service_catalog_id = CATALOG_SERVICE;
  m.draft!.eligible_sales_template_ids = [SALE_MODEL, VISUAL_SALE_MODEL];
  m.templates = [
    template(SALE_MODEL, "Modelo salvo", "<p>MODELO_NAO_REAPLICADO</p>"),
    visualTemplate(VISUAL_SALE_MODEL, "Novo visual sugerido"),
  ];
  await render();
  await content();
  expect(host.querySelector('[data-testid="raw-design"]')).toBeNull();
  expect(host.querySelector('[data-testid="raw-body"]')?.textContent).toBe("");
  expect(host.textContent).not.toContain("MODELO_NAO_REAPLICADO");
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBe(SALE_MODEL);
  expect(m.save.mock.calls[0]?.[0].data.designJson).toBeNull();
});

it("não substitui redação local ao voltar de etapa depois da chegada de um visual novo", async () => {
  m.draft!.items[0]!.service_catalog_id = CATALOG_SERVICE;
  m.draft!.eligible_sales_template_ids = [SALE_MODEL];
  m.templates = [template(SALE_MODEL, "Modelo anterior", "<p>MODELO_NAO_APLICADO</p>")];
  await render();
  await content();
  await input("mock-proposal-body", "<p>Redação local negociada</p>");
  await click("Voltar");
  m.draft!.eligible_sales_template_ids = [SALE_MODEL, VISUAL_SALE_MODEL];
  m.templates = [...m.templates, visualTemplate(VISUAL_SALE_MODEL, "Novo visual sugerido")];
  await render();
  await click("Avançar");
  expect(host.querySelector('[data-testid="raw-body"]')?.textContent).toBe(
    "<p>Redação local negociada</p>",
  );
  expect(host.querySelector('[data-testid="raw-design"]')).toBeNull();
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.body).toContain("Redação local negociada");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBeNull();
});

it("ignora visual inválido na sugestão e recusa sua seleção sem destruir conteúdo", async () => {
  m.draft!.body = "";
  m.draft!.items[0]!.service_catalog_id = CATALOG_SERVICE;
  m.draft!.eligible_sales_template_ids = [SALE_MODEL, VISUAL_SALE_MODEL];
  m.templates = [
    { ...visualTemplate(VISUAL_SALE_MODEL, "Visual inválido"), design_json: { pages: [] } },
    template(SALE_MODEL, "Texto de venda válido", "<p>CONTEUDO_PRESERVADO</p>"),
  ];
  await render();
  await content();
  const invalid = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find(
    (item) => item.textContent?.startsWith("Visual inválido"),
  );
  expect(invalid).toBeDefined();
  expect(invalid?.getAttribute("aria-checked")).toBe("false");
  expect(m.error).not.toHaveBeenCalled();
  await act(async () => invalid!.click());
  expect(m.error).toHaveBeenCalledWith(expect.stringContaining("Modelo visual inválido"));
  expect(host.querySelector('[data-testid="raw-body"]')?.textContent).toContain(
    "CONTEUDO_PRESERVADO",
  );
  expect(host.querySelector('[data-testid="raw-design"]')).toBeNull();
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBe(SALE_MODEL);
});

it("não seleciona um visual vazio quando todos os modelos disponíveis são inválidos", async () => {
  m.draft!.body = "";
  m.draft!.eligible_sales_template_ids = [VISUAL_SALE_MODEL];
  m.templates = [
    { ...visualTemplate(VISUAL_SALE_MODEL, "Visual inválido"), design_json: { pages: [] } },
  ];
  await render();
  await content();
  expect(host.querySelector('[data-testid="raw-body"]')?.textContent).toBe("");
  expect(host.querySelector('[data-testid="raw-design"]')).toBeNull();
  expect(m.error).not.toHaveBeenCalled();
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBeNull();
});

it("mostra e sugere somente modelos de venda elegíveis mesmo com compra no catálogo", async () => {
  m.draft!.body = "";
  m.draft!.eligible_sales_template_ids = [SALE_MODEL];
  m.draft!.items[0]!.service_catalog_id = CATALOG_SERVICE;
  m.templates = [
    template(PURCHASE_MODEL, "Modelo da prestadora", "<p>SENTINELA_COMPRA</p>", CONTRACT_MODEL),
    template(SALE_MODEL, "Modelo do cliente", "<p>ESCOPO_VENDA</p>"),
  ];
  await render();
  await content();
  expect(host.textContent).toContain("Modelo do cliente");
  expect(host.textContent).toContain("Sugerido");
  expect(host.textContent).not.toContain("Modelo da prestadora");
  expect(host.textContent).not.toContain("SENTINELA_COMPRA");
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBe(SALE_MODEL);
  expect(m.save.mock.calls[0]?.[0].data.body).toContain("ESCOPO_VENDA");
  expect(m.save.mock.calls[0]?.[0].data.body).not.toContain("SENTINELA_COMPRA");
});

it("não oferece ou aplica modelos sem a lista de elegibilidade do servidor", async () => {
  delete (m.draft as unknown as Record<string, unknown>).eligible_sales_template_ids;
  m.draft!.body = "";
  m.templates = [
    template(PURCHASE_MODEL, "Modelo da prestadora", "<p>SENTINELA_COMPRA</p>"),
    template(SALE_MODEL, "Modelo do cliente", "<p>ESCOPO_VENDA</p>"),
  ];
  await render();
  await content();
  expect(host.querySelector('[role="radiogroup"]')).toBeNull();
  expect(host.textContent).not.toContain("Modelo da prestadora");
  expect(host.textContent).not.toContain("Modelo do cliente");
  expect(host.querySelector('[data-testid="raw-body"]')?.textContent).toBe("");
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBeNull();
});

it("aceita modelo de venda elegível vinculado a contrato provider sem inferir pelo vínculo", async () => {
  m.draft!.body = "";
  m.draft!.eligible_sales_template_ids = [SALE_MODEL];
  m.draft!.items[0]!.service_catalog_id = CATALOG_SERVICE;
  m.templates = [
    template(SALE_MODEL, "Modelo de venda vinculado", "<p>VENDA_PROVIDER</p>", CONTRACT_MODEL),
  ];
  await render();
  await content();
  expect(host.textContent).toContain("Modelo de venda vinculado");
  expect(host.textContent).toContain("Sugerido");
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBe(SALE_MODEL);
});

it("preserva conteúdo com modelo anterior inelegível e exige remoção explícita antes de salvar", async () => {
  m.draft!.proposal_template_id = PURCHASE_MODEL;
  m.draft!.eligible_sales_template_ids = [SALE_MODEL];
  m.templates = [
    template(PURCHASE_MODEL, "Modelo da prestadora", "<p>Compra</p>", CONTRACT_MODEL),
    template(SALE_MODEL, "Modelo do cliente", "<p>Venda</p>"),
  ];
  await render();
  await content();
  expect(host.textContent).not.toContain("Modelo da prestadora");
  expect(host.textContent).toContain("O modelo vinculado não está disponível");
  expect(host.querySelector('[data-testid="raw-body"]')?.textContent).toContain(
    "Texto manual preservado",
  );
  expect(button("Salvar rascunho").disabled).toBe(true);
  await click("Salvar rascunho");
  expect(m.save).not.toHaveBeenCalled();
  await click("Remover vínculo do modelo");
  expect(button("Salvar rascunho").disabled).toBe(false);
  expect(host.querySelector('[data-testid="raw-body"]')?.textContent).toContain(
    "Texto manual preservado",
  );
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBeNull();
  expect(m.save.mock.calls[0]?.[0].data.body).toContain("Texto manual preservado");
});

it("preserva o vínculo atual de venda validado pelo servidor mesmo sem leitura do catálogo", async () => {
  m.draft!.proposal_template_id = SALE_MODEL;
  m.draft!.eligible_sales_template_ids = [SALE_MODEL];
  m.templates = [template(PURCHASE_MODEL, "Modelo da prestadora", "<p>Compra</p>", CONTRACT_MODEL)];
  await render();
  await content();
  expect(host.textContent).not.toContain("Modelo da prestadora");
  expect(host.textContent).not.toContain("O modelo vinculado não está disponível");
  expect(button("Salvar rascunho").disabled).toBe(false);
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBe(SALE_MODEL);
  expect(m.save.mock.calls[0]?.[0].data.body).toContain("Texto manual preservado");
});

it("aguarda o carregamento do catálogo sem aplicar um modelo do cache", async () => {
  m.draft!.body = "";
  m.draft!.eligible_sales_template_ids = [SALE_MODEL];
  m.templatesLoading = true;
  m.templates = [template(SALE_MODEL, "Modelo em cache", "<p>CONTEUDO_CACHE</p>")];
  await render();
  await content();
  expect(host.querySelector('[role="radiogroup"]')).toBeNull();
  expect(host.textContent).not.toContain("Modelo em cache");
  expect(host.textContent).not.toContain("CONTEUDO_CACHE");
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBeNull();
});

it("preserva o design manual ao remover explicitamente um vínculo inelegível", async () => {
  const design = createBlankVisualDesign();
  design.pages[0]!.name = "Arte manual preservada";
  m.draft!.design_json = design;
  m.draft!.proposal_template_id = PURCHASE_MODEL;
  m.draft!.eligible_sales_template_ids = [];
  m.templates = [template(PURCHASE_MODEL, "Modelo da prestadora", "<p>Compra</p>", CONTRACT_MODEL)];
  await render();
  await content();
  expect(host.querySelector('[data-testid="raw-design"]')?.textContent).toContain(
    "Arte manual preservada",
  );
  expect(button("Salvar rascunho").disabled).toBe(true);
  await click("Remover vínculo do modelo");
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data.designJson).toEqual(design);
  expect(m.save.mock.calls[0]?.[0].data.body).toContain("Texto manual preservado");
  expect(m.save.mock.calls[0]?.[0].data.proposalTemplateId).toBeNull();
});

it("não troca automaticamente o modelo histórico indisponível quando seu corpo está vazio", async () => {
  m.draft!.body = "";
  m.draft!.proposal_template_id = PURCHASE_MODEL;
  m.draft!.eligible_sales_template_ids = [SALE_MODEL];
  m.templates = [template(SALE_MODEL, "Novo modelo de venda", "<p>NOVO_CONTEUDO</p>")];
  await render();
  await content();
  expect(host.querySelector('[data-testid="raw-body"]')?.textContent).toBe("");
  expect(host.textContent).not.toContain("NOVO_CONTEUDO");
  expect(button("Salvar rascunho").disabled).toBe(true);
  expect(host.textContent).toContain("O modelo vinculado não está disponível");
});

it("technical scope continuation edits the existing proposal without creating a duplicate quotation proposal", async () => {
  m.reusedId = ID;
  await render(
    { quoteId: "40000000-0000-4000-8000-000000000001" },
    "50000000-0000-4000-8000-000000000001",
  );
  expect(m.navigate).not.toHaveBeenCalled();
  expect(m.close).not.toHaveBeenCalled();
  await click("Salvar rascunho");
  expect(m.save).toHaveBeenCalledWith({
    data: expect.objectContaining({ source: { proposalId: ID }, expectedVersion: 3 }),
  });
});
it("ordinary quotation reuse keeps the existing navigation behavior", async () => {
  m.reusedId = ID;
  await render({ quoteId: "40000000-0000-4000-8000-000000000001" });
  expect(m.navigate).toHaveBeenCalledWith({ to: "/proposals/$id", params: { id: ID } });
  expect(m.close).toHaveBeenCalledWith(false);
  expect(m.save).not.toHaveBeenCalled();
});

const REQUEST = "80000000-0000-4000-8000-000000000001";
function reviewedDraft() {
  const scope = buildInitialServiceScope(m.draft!.items);
  scope.services[0]!.answers.methodology = "Diagnóstico informado pela Área Técnica";
  m.draft!.service_scope = scope;
  m.draft!.technical_scope_review = {
    state: "technical",
    actorName: "Comercial que aplicou a resposta",
    authorKind: "technical",
    sourceActorName: "Gestor técnico que respondeu",
    requestId: REQUEST,
    responseVersion: 4,
    reviewedScope: structuredClone(scope),
    updatedAt: "2026-11-29T12:00:00Z",
    changedFields: [],
  };
  return scope;
}

it("mostra a contribuição técnica e o último editor real sem confundir os autores", async () => {
  reviewedDraft();
  await render();
  await content();
  const card = host.querySelector('[aria-label="Autoria e revisão do escopo"]');
  expect(card?.textContent).toContain("Contribuição da Área Técnica");
  expect(card?.textContent).toContain("Gestor técnico que respondeu");
  expect(card?.textContent).toContain("Última alteração por Comercial que aplicou a resposta");
  expect(card?.textContent).not.toContain("validado");
  expect(card?.textContent).not.toContain("SENTINELA_FINANCEIRA");
});

it("editar título comercial não exige nova revisão nem envia metadados de autoria pelo cliente", async () => {
  reviewedDraft();
  await render();
  await input("pw-title", "Redação comercial ajustada");
  await content();
  expect(host.textContent).not.toContain("Nova revisão técnica necessária");
  await click("Salvar rascunho");
  const data = m.save.mock.calls[0]?.[0].data;
  expect(data.title).toBe("Redação comercial ajustada");
  expect(data).not.toHaveProperty("technicalScopeReference");
  expect(data).not.toHaveProperty("technicalScopeCommercialCompletion");
  expect(data).not.toHaveProperty("technical_scope_review");
});

it("revisão técnica com baseline protegido não bloqueia uma edição comercial nem revela a referência", async () => {
  reviewedDraft();
  m.draft!.technical_scope_review = {
    ...m.draft!.technical_scope_review!,
    reviewedScope: null,
    requestId: null,
    sourceActorName: null,
    responseVersion: null,
  };
  await render();
  await input("pw-title", "Título ajustado sem acesso à solicitação técnica");
  await content();
  expect(host.textContent).not.toContain("Nova revisão técnica necessária");
  expect(host.textContent).not.toContain("Gestor técnico que respondeu");
  await input(`svc-${ITEM}-methodology`, "Mudança local detectável no escopo já visível");
  expect(host.textContent).toContain("Nova revisão técnica necessária");
  expect(host.textContent).not.toContain("Concluir este escopo pelo Comercial");
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data).not.toHaveProperty("technicalScopeReference");
});

it("mudança material sinaliza revisão pendente e salva o rascunho sem alegar nova resposta", async () => {
  reviewedDraft();
  await render();
  await content();
  await input(`svc-${ITEM}-methodology`, "Metodologia alterada pelo Comercial");
  expect(host.textContent).toContain("Nova revisão técnica necessária");
  expect(host.textContent).toContain("Detalhamento técnico dos serviços");
  expect(host.textContent).not.toContain("Revisão solicitada");
  await click("Salvar rascunho");
  const data = m.save.mock.calls[0]?.[0].data;
  expect(data.serviceScope.services[0].answers.methodology).toBe(
    "Metodologia alterada pelo Comercial",
  );
  expect(data).not.toHaveProperty("technicalScopeCommercialCompletion");
  expect(m.success).toHaveBeenCalledWith("Rascunho salvo com revisão técnica pendente.");
});

it("conclusão pelo Comercial exige ação e motivo explícitos, preservando a contribuição original", async () => {
  reviewedDraft();
  await render();
  await content();
  await input(`svc-${ITEM}-methodology`, "Metodologia alterada pelo Comercial");
  await click("Concluir este escopo pelo Comercial");
  await click("Salvar rascunho");
  expect(m.save).not.toHaveBeenCalled();
  expect(m.error).toHaveBeenCalledWith(expect.stringContaining("pelo menos 10 caracteres"));
  await input(
    "proposal-commercial-scope-reason",
    "Informações confirmadas diretamente pelo Comercial.",
  );
  await click("Salvar rascunho");
  const data = m.save.mock.calls[0]?.[0].data;
  expect(data.technicalScopeCommercialCompletion).toEqual({
    reason: "Informações confirmadas diretamente pelo Comercial.",
  });
  expect(data).not.toHaveProperty("authorKind");
  expect(data).not.toHaveProperty("actorName");
});

it("não oferece conclusão pelo Comercial sem a permissão específica de escopo", async () => {
  reviewedDraft();
  m.can.mockImplementation((key: string) => key.startsWith("techsales.proposals."));
  await render();
  await content();
  await input(`svc-${ITEM}-methodology`, "Método alterado sem permissão para concluir");
  expect(host.textContent).toContain("Nova revisão técnica necessária");
  expect(host.textContent).not.toContain("Concluir este escopo pelo Comercial");
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data).not.toHaveProperty("technicalScopeCommercialCompletion");
});

it("aplicar resposta e alterar antes do primeiro salvamento mantém referência e autoria para conferência atômica", async () => {
  const scope = buildInitialServiceScope(m.draft!.items);
  scope.services[0]!.answers.methodology = "Resposta técnica original";
  m.applyResponse = {
    scope,
    reference: { requestId: REQUEST, responseVersion: 4 },
    authorKind: "technical",
  };
  await render();
  await content();
  await click("Usar resposta simulada");
  expect(host.textContent).toContain("Resposta selecionada para o rascunho");
  await input(`svc-${ITEM}-methodology`, "Escopo ajustado antes de salvar");
  expect(host.textContent).toContain("Nova revisão técnica necessária");
  await click("Salvar rascunho");
  const data = m.save.mock.calls[0]?.[0].data;
  expect(data.technicalScopeReference).toEqual({ requestId: REQUEST, responseVersion: 4 });
  expect(data.serviceScope.services[0].answers.methodology).toBe("Escopo ajustado antes de salvar");
  expect(data.serviceScope).not.toHaveProperty("authorKind");
});

it("mudar de workspace descarta referência técnica e autoria carregadas na identidade anterior", async () => {
  const scope = buildInitialServiceScope(m.draft!.items);
  m.applyResponse = {
    scope,
    reference: { requestId: REQUEST, responseVersion: 4 },
    authorKind: "technical",
  };
  await render();
  await content();
  await click("Usar resposta simulada");
  expect(host.textContent).toContain("Resposta selecionada para o rascunho");
  m.workspaceId = "workspace-two";
  m.draft = fixture();
  await render();
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data).not.toHaveProperty("technicalScopeReference");
});

it("uma nova alteração técnica desfaz a intenção local de conclusão comercial anterior", async () => {
  reviewedDraft();
  await render();
  await content();
  await input(`svc-${ITEM}-methodology`, "Primeira alteração");
  await click("Concluir este escopo pelo Comercial");
  await input("proposal-commercial-scope-reason", "Confirmação válida para a primeira alteração.");
  await input(`svc-${ITEM}-methodology`, "Segunda alteração técnica ainda não assumida");
  expect(host.querySelector("#proposal-commercial-scope-reason")).toBeNull();
  await click("Salvar rascunho");
  expect(m.save.mock.calls[0]?.[0].data).not.toHaveProperty("technicalScopeCommercialCompletion");
});
