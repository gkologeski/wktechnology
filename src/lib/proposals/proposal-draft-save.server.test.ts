import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { proposalServiceScopeSchema } from "./proposal-service-scope";
import type { ProposalDraftSaveInput } from "./proposal-draft-save.types";
import { createBlankVisualDesign } from "./visual-design";

const mocks = vi.hoisted(() => ({ active: vi.fn(), draft: vi.fn(), entity: vi.fn() }));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: mocks.active }));
vi.mock("./proposal-draft.server", () => ({ buildProposalDraft: mocks.draft }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.entity },
}));
import { saveProposalDraftAtomic } from "./proposal-draft-save.server";

const W = "aaaaaaaa-0000-4000-8000-000000000001";
const U = "10000000-0000-4000-8000-000000000001";
const P = "20000000-0000-4000-8000-000000000001";
const D = "30000000-0000-4000-8000-000000000001";
const E = "40000000-0000-4000-8000-000000000001";
const Q = "50000000-0000-4000-8000-000000000001";
const STANDALONE_KEY = "techsales.proposals.create_without_quote.workspace";
const REASON = "Cliente solicitou a proposta diretamente.";
const scope = proposalServiceScopeSchema.parse({
  version: 2,
  general: { objective: "Escopo técnico" },
  services: [],
  archivedServices: [],
});
const legacy = { services: [{ billing: "R$ 900", answers: { rate_and_timesheet: "R$ 900/h" } }] };
const input = (): ProposalDraftSaveInput => ({
  source: { proposalId: P },
  expectedVersion: 7,
  title: "Proposta",
  body: "<p>Texto editável</p>",
  designJson: null,
  totalAmount: 900,
  currency: "BRL",
  expiresAt: null,
  assignedTo: U,
  proposalTemplateId: null,
  legalEntityId: E,
  installmentsCount: 1,
  installmentsDueDay: 10,
  validityDays: 90,
  paymentMethod: null,
  paymentNotes: null,
  paymentTerms: {},
  serviceScope: scope,
});
const rpc = vi.fn(),
  from = vi.fn(),
  update = vi.fn(),
  insert = vi.fn();
const eq = vi.fn(),
  select = vi.fn(),
  inList = vi.fn(),
  saved = vi.fn(),
  entityEq = vi.fn();
const client = { rpc, from } as unknown as SupabaseClient;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.active.mockResolvedValue(W);
  mocks.draft.mockResolvedValue({
    reused: false,
    draft: {
      version: 7,
      deal_id: D,
      quote_id: null,
      company_id: null,
      contact_id: null,
      variables: { scope_brief: legacy, unrelated: "preserve" },
      service_scope: null,
    },
  });
  rpc.mockImplementation(async (name: string) => ({
    data: ["sales_record_access", "user_has_permission"].includes(name) ? true : null,
    error: null,
  }));
  saved.mockResolvedValue({ data: { id: P, version: 8 }, error: null });
  const query = { update, insert, eq, in: inList, select, maybeSingle: saved, single: saved };
  from.mockReturnValue(query);
  for (const method of [update, insert, eq, select, inList]) method.mockReturnValue(query);
  const entityQuery = {
    select: vi.fn(),
    eq: entityEq,
    maybeSingle: vi.fn().mockResolvedValue({ data: { id: E }, error: null }),
  };
  entityQuery.select.mockReturnValue(entityQuery);
  entityEq.mockReturnValue(entityQuery);
  mocks.entity.mockReturnValue(entityQuery);
});

it("allows atomic save for an authorized member", async () => {
  expect(await saveProposalDraftAtomic(client, U, input())).toEqual({
    id: P,
    reused: false,
    version: 8,
  });
  expect(update).toHaveBeenCalledTimes(1);
  expect(insert).not.toHaveBeenCalled();
  expect(update.mock.calls[0]![0]).toMatchObject({
    body: "<p>Texto editável</p>",
    design_json: null,
    variables: { scope_brief: legacy, unrelated: "preserve", service_scope: scope },
  });
  expect(eq).toHaveBeenCalledWith("workspace_id", W);
  expect(eq).toHaveBeenCalledWith("version", 7);
  expect(eq).toHaveBeenCalledWith("locked", false);
  expect(inList).toHaveBeenCalledWith("status", ["draft", "in_review", "approved"]);
});
it("rejects atomic save without permission", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Missing proposal update permission" } });
  await expect(saveProposalDraftAtomic(client, U, input())).rejects.toThrow("Missing proposal");
  expect(from).not.toHaveBeenCalled();
  expect(mocks.entity).not.toHaveBeenCalled();
});
it("rejects atomic save on explicit deny", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Explicit deny overrides grants" } });
  await expect(saveProposalDraftAtomic(client, U, input())).rejects.toThrow("Explicit deny");
  expect(update).not.toHaveBeenCalled();
  expect(mocks.draft).not.toHaveBeenCalled();
});
it("rejects atomic save for another workspace", async () => {
  rpc.mockImplementation(async (name: string) => ({
    data: name === "user_has_permission" ? true : name === "sales_record_access" ? false : null,
    error: null,
  }));
  await expect(saveProposalDraftAtomic(client, U, input())).rejects.toThrow(
    "Registro indisponível",
  );
  expect(mocks.draft).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
it("rejects atomic save for inactive membership", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Inactive membership cannot authorize" } });
  await expect(saveProposalDraftAtomic(client, U, input())).rejects.toThrow("Inactive membership");
  expect(mocks.active).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
});
it("rejects read-only atomic saves before privileged reads or writes", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Read-only session" } });
  await expect(saveProposalDraftAtomic(client, U, input())).rejects.toThrow("Read-only");
  expect(mocks.entity).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
it("rejects a hidden source in the same workspace before building a draft", async () => {
  rpc.mockImplementation(async (name: string) => ({
    data: name === "user_has_permission" ? true : name === "sales_record_access" ? false : null,
    error: null,
  }));
  await expect(
    saveProposalDraftAtomic(client, U, {
      ...input(),
      source: { dealId: D },
      standaloneReason: REASON,
    }),
  ).rejects.toThrow("Registro indisponível");
  expect(mocks.draft).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});
it("rejects stale draft versions without any partial write", async () => {
  await expect(
    saveProposalDraftAtomic(client, U, { ...input(), expectedVersion: 6 }),
  ).rejects.toThrow("Reabra o assistente");
  expect(update).not.toHaveBeenCalled();
});
it("detects a concurrent change between the draft read and the single update", async () => {
  saved.mockResolvedValue({ data: null, error: null });
  await expect(saveProposalDraftAtomic(client, U, input())).rejects.toThrow("Reabra o assistente");
  expect(update).toHaveBeenCalledTimes(1);
  expect(insert).not.toHaveBeenCalled();
});
it("creates the complete proposal in one insert from trusted source identity", async () => {
  const result = await saveProposalDraftAtomic(client, U, {
    ...input(),
    source: { dealId: D },
    standaloneReason: REASON,
    expectedVersion: undefined,
  });
  expect(result.id).toBe(P);
  expect(insert).toHaveBeenCalledTimes(1);
  expect(update).not.toHaveBeenCalled();
  expect(insert.mock.calls[0]![0]).toMatchObject({
    workspace_id: W,
    owner_id: U,
    deal_id: D,
    quote_id: null,
    variables: { service_scope: scope, __standalone_entry: { reason: REASON } },
  });
  expect(rpc).toHaveBeenCalledWith("sales_area_authorize", {
    r: "techsales.proposals",
    a: "create",
    t: null,
    i: null,
  });
  expect(rpc).toHaveBeenCalledWith("user_has_permission", {
    _user_id: U,
    _workspace_id: W,
    _permission_key: STANDALONE_KEY,
  });
});
it("requires a bounded explicit standalone reason before authorization or writes", async () => {
  for (const standaloneReason of [undefined, "curto", " ".repeat(15), "x".repeat(2001)]) {
    await expect(
      saveProposalDraftAtomic(client, U, { ...input(), source: { dealId: D }, standaloneReason }),
    ).rejects.toThrow();
  }
  expect(rpc).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});
it.each(["missing dedicated key", "explicit deny"])(
  "rejects standalone creation with %s despite normal create permission",
  async () => {
    rpc.mockImplementation(async (name: string) => ({
      data: name === "user_has_permission" ? false : name === "sales_record_access" ? true : null,
      error: null,
    }));
    await expect(
      saveProposalDraftAtomic(client, U, {
        ...input(),
        source: { dealId: D },
        standaloneReason: REASON,
      }),
    ).rejects.toThrow(STANDALONE_KEY);
    expect(mocks.draft).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  },
);
it("rejects a standalone source in another workspace even with the dedicated key", async () => {
  rpc.mockImplementation(async (name: string) => ({
    data: name === "user_has_permission" ? true : name === "sales_record_access" ? false : null,
    error: null,
  }));
  await expect(
    saveProposalDraftAtomic(client, U, {
      ...input(),
      source: { dealId: D },
      standaloneReason: REASON,
    }),
  ).rejects.toThrow("Registro indisponível");
  expect(mocks.draft).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});
it("rejects inactive standalone callers at the normal action boundary", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Inactive membership cannot authorize" } });
  await expect(
    saveProposalDraftAtomic(client, U, {
      ...input(),
      source: { dealId: D },
      standaloneReason: REASON,
    }),
  ).rejects.toThrow("Inactive membership");
  expect(mocks.active).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});
it("keeps quote conversion independent of the standalone key and reason", async () => {
  const current = await mocks.draft();
  mocks.draft.mockResolvedValue({ ...current, draft: { ...current.draft, quote_id: Q } });
  await saveProposalDraftAtomic(client, U, {
    ...input(),
    source: { quoteId: Q },
    expectedVersion: undefined,
  });
  expect(insert.mock.calls[0]![0].quote_id).toBe(Q);
  expect(insert.mock.calls[0]![0].variables).not.toHaveProperty("__standalone_entry");
  expect(rpc.mock.calls.some(([name]) => name === "user_has_permission")).toBe(false);
});
it("does not require a reason or standalone grant to edit a historical quote-less proposal", async () => {
  await saveProposalDraftAtomic(client, U, input());
  expect(update).toHaveBeenCalledOnce();
  expect(update.mock.calls[0]![0].variables).not.toHaveProperty("__standalone_entry");
  expect(rpc.mock.calls.some(([name]) => name === "user_has_permission")).toBe(false);
});
it("rejects rewriting creation provenance while editing or converting a quote", async () => {
  for (const source of [{ proposalId: P }, { quoteId: Q }]) {
    await expect(
      saveProposalDraftAtomic(client, U, { ...input(), source, standaloneReason: REASON }),
    ).rejects.toThrow("entrada avulsa");
  }
  expect(update).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});
it("preserves existing structured and legacy scope when the technical scope is omitted", async () => {
  mocks.draft.mockResolvedValue({
    reused: false,
    draft: {
      version: 7,
      deal_id: D,
      quote_id: null,
      company_id: null,
      contact_id: null,
      variables: { scope_brief: legacy, service_scope: scope },
      service_scope: scope,
    },
  });
  await saveProposalDraftAtomic(client, U, { ...input(), serviceScope: null });
  expect(update.mock.calls[0]![0].variables).toEqual({ scope_brief: legacy, service_scope: scope });
});
it("rejects inactive legal entities before writing", async () => {
  mocks.entity().maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(saveProposalDraftAtomic(client, U, input())).rejects.toThrow(
    "empresa emissora ativa",
  );
  expect(entityEq).toHaveBeenCalledWith("active", true);
  expect(update).not.toHaveBeenCalled();
});
it("rejects legal entities outside the active workspace before writing", async () => {
  mocks.entity().maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(saveProposalDraftAtomic(client, U, input())).rejects.toThrow("deste workspace");
  expect(entityEq).toHaveBeenCalledWith("workspace_id", W);
  expect(update).not.toHaveBeenCalled();
});
it("rejects caller-supplied arbitrary variables and lifecycle fields", async () => {
  await expect(
    saveProposalDraftAtomic(client, U, {
      ...input(),
      variables: { purchase: "forged" },
      status: "sent",
    } as never),
  ).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
it("validates composed byte limits before persisting the raw editable content", async () => {
  await expect(
    saveProposalDraftAtomic(client, U, { ...input(), body: "é".repeat(260_000) }),
  ).rejects.toThrow("500 KB");
  expect(update).not.toHaveBeenCalled();
});
it("rejects a visual draft whose composed scope would exceed forty pages", async () => {
  const design = createBlankVisualDesign();
  design.pages = Array.from({ length: 40 }, (_, index) => ({
    ...design.pages[0]!,
    id: `base-page-${index}`,
  }));
  await expect(
    saveProposalDraftAtomic(client, U, { ...input(), designJson: design }),
  ).rejects.toThrow("40 páginas");
  expect(update).not.toHaveBeenCalled();
});
it("rejects selecting a supplier purchasing template before any draft write", async () => {
  await expect(
    saveProposalDraftAtomic(client, U, { ...input(), proposalTemplateId: E }),
  ).rejects.toThrow("venda ao cliente");
  expect(update).not.toHaveBeenCalled();
  expect(mocks.entity).not.toHaveBeenCalled();
});
it("allows selecting an eligible sales template in the atomic write", async () => {
  const current = await mocks.draft();
  mocks.draft.mockResolvedValue({
    ...current,
    draft: { ...current.draft, proposal_template_id: null, eligible_sales_template_ids: [E] },
  });
  await saveProposalDraftAtomic(client, U, { ...input(), proposalTemplateId: E });
  expect(update.mock.calls[0]![0].proposal_template_id).toBe(E);
});
it("retains the existing provider template when it is absent from the visible catalogue", async () => {
  const current = await mocks.draft();
  mocks.draft.mockResolvedValue({
    ...current,
    draft: { ...current.draft, proposal_template_id: E, eligible_sales_template_ids: [E] },
  });
  await saveProposalDraftAtomic(client, U, { ...input(), proposalTemplateId: E });
  expect(update).toHaveBeenCalledTimes(1);
});
it("rejects converting a legacy supplier template into structured sales scope", async () => {
  const current = await mocks.draft();
  mocks.draft.mockResolvedValue({
    ...current,
    draft: { ...current.draft, proposal_template_id: E, eligible_sales_template_ids: [] },
  });
  await expect(
    saveProposalDraftAtomic(client, U, { ...input(), proposalTemplateId: E }),
  ).rejects.toThrow("contrato de compra");
  expect(update).not.toHaveBeenCalled();
});
it("preserves an unchanged legacy template pointer without a scope conversion", async () => {
  const current = await mocks.draft();
  mocks.draft.mockResolvedValue({
    ...current,
    draft: { ...current.draft, proposal_template_id: E, eligible_sales_template_ids: [] },
  });
  await saveProposalDraftAtomic(client, U, {
    ...input(),
    proposalTemplateId: E,
    serviceScope: null,
  });
  expect(update).toHaveBeenCalledTimes(1);
});
it("passes only a response reference to the database proof boundary without asserted technical authorship", async () => {
  await saveProposalDraftAtomic(client, U, {
    ...input(),
    technicalScopeReference: { requestId: E, responseVersion: 2 },
  });
  expect(update.mock.calls[0]![0].variables).toMatchObject({
    technical_scope_apply: { requestId: E, responseVersion: 2 },
  });
  expect(update.mock.calls[0]![0].variables).not.toHaveProperty("technical_scope_review");
});
it("records the explicit commercial reason in the same draft write as the selected response", async () => {
  await saveProposalDraftAtomic(client, U, {
    ...input(),
    technicalScopeReference: { requestId: E, responseVersion: 2 },
    technicalScopeCommercialCompletion: { reason: "Comercial conferiu e assumiu este escopo." },
  });
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0]![0].variables).toMatchObject({
    technical_scope_apply: { requestId: E, responseVersion: 2 },
    technical_scope_commercial_completion: { reason: "Comercial conferiu e assumiu este escopo." },
  });
});
it("rejects caller-asserted authorship before any draft or database write", async () => {
  await expect(
    saveProposalDraftAtomic(client, U, {
      ...input(),
      technicalScopeReference: { requestId: E, responseVersion: 2, authorKind: "technical" },
    } as unknown as ProposalDraftSaveInput),
  ).rejects.toThrow();
  expect(update).not.toHaveBeenCalled();
  expect(mocks.draft).not.toHaveBeenCalled();
});
