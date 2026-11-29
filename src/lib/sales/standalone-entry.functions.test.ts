import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ sales: vi.fn(), work: vi.fn(), rpc: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let parse = (input: unknown): unknown => input;
    const builder = {
      middleware: () => builder,
      inputValidator: (
        validator: ((input: unknown) => unknown) | { parse: (input: unknown) => unknown },
      ) => {
        parse = (input) =>
          typeof validator === "function" ? validator(input) : validator.parse(input);
        return builder;
      },
      handler:
        (handler: (input: unknown) => unknown) => (input: { data: unknown; context: unknown }) =>
          handler({ ...input, data: parse(input.data) }),
    };
    return builder;
  },
}));
vi.mock("@/lib/access-control/sales-permission.middleware", () => ({
  requireSalesPermission: m.sales,
}));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: m.work,
}));
import {
  getStandaloneProposalEntry,
  getStandaloneDraftEntry,
  getStandaloneContractEntry,
  prepareStandaloneContractDraft,
  createContractFromStandaloneDraft,
} from "./standalone-entry.functions";
const ID = "10000000-0000-4000-8000-000000000001";
const REASON = "Necessário iniciar pelo documento solicitado.";
const client = { rpc: m.rpc };
const endpoints = [
  {
    name: "proposal history",
    fn: getStandaloneProposalEntry,
    data: { id: ID },
    rpc: "sales_document_entry_get",
    args: { p_kind: "proposal", p_document: ID },
  },
  {
    name: "draft history",
    fn: getStandaloneDraftEntry,
    data: { id: ID },
    rpc: "sales_document_entry_get",
    args: { p_kind: "draft", p_document: ID },
  },
  {
    name: "contract history",
    fn: getStandaloneContractEntry,
    data: { id: ID },
    rpc: "sales_document_entry_get",
    args: { p_kind: "contract", p_document: ID },
  },
  {
    name: "standalone draft prepare",
    fn: prepareStandaloneContractDraft,
    data: { dealId: ID, reason: REASON, title: "Minuta", body: "Texto" },
    rpc: "sales_standalone_draft_prepare",
    args: {
      p_deal: ID,
      p_reason: REASON,
      p_title: "Minuta",
      p_body: "Texto",
      p_legal_entity: null,
    },
  },
  {
    name: "contract from own draft",
    fn: createContractFromStandaloneDraft,
    data: { draftId: ID, reason: REASON, fields: { total_value: 100, currency: "BRL" } },
    rpc: "sales_standalone_contract_from_draft",
    args: { p_draft: ID, p_reason: REASON, p_fields: { total_value: 100, currency: "BRL" } },
  },
];
type Endpoint = (typeof endpoints)[number];
const invoke = async (entry: Endpoint, data: unknown = entry.data) =>
  (entry.fn as unknown as (input: unknown) => Promise<unknown>)({
    data,
    context: { supabase: client },
  });
beforeEach(() => {
  m.rpc.mockReset().mockResolvedValue({ data: { contract_id: "new", created: true }, error: null });
});

it("retains each document's ordinary action-specific middleware", () => {
  expect(m.sales).toHaveBeenCalledWith("techsales.proposals", "view");
  expect(m.work).toHaveBeenCalledWith("techcontracts.contract_drafts", "view");
  expect(m.work).toHaveBeenCalledWith("techcontracts.contracts", "view");
  expect(m.work).toHaveBeenCalledWith("techcontracts.contract_drafts", "create");
  expect(m.work).toHaveBeenCalledWith("techcontracts.contracts", "create");
});
for (const entry of endpoints) {
  it(`${entry.name}: delegates the fixed kind and IDs only through the caller's guarded RPC`, async () => {
    await invoke(entry);
    expect(m.rpc).toHaveBeenCalledWith(entry.rpc, entry.args);
    expect(m.rpc.mock.contexts[0]).toBe(client);
  });
  it.each([
    "missing permission",
    "explicit deny",
    "other workspace",
    "inactive member",
    "read-only session",
  ])(`${entry.name}: preserves the database's %s rejection without a fallback`, async (message) => {
    m.rpc.mockResolvedValue({ data: null, error: { message } });
    await expect(invoke(entry)).rejects.toThrow(message);
    expect(m.rpc).toHaveBeenCalledOnce();
  });
  it(`${entry.name}: rejects injected workspace, actor, origin kind, and approval claims before the RPC`, async () => {
    for (const claim of [
      { workspaceId: ID },
      { actorId: ID },
      { kind: "contract" },
      { status: "accepted" },
      { accepted: true },
    ])
      await expect(invoke(entry, { ...entry.data, ...claim })).rejects.toThrow();
    expect(m.rpc).not.toHaveBeenCalled();
  });
}
it("does not fabricate provenance for a historical document with no internal history", async () => {
  m.rpc.mockResolvedValue({ data: null, error: null });
  await expect(invoke(endpoints[0]!)).resolves.toBeNull();
});
it("validates the private creation reason on both standalone mutations", async () => {
  for (const entry of endpoints.slice(3))
    for (const reason of [undefined, "curto", " ".repeat(30), "x".repeat(2001)])
      await expect(invoke(entry, { ...entry.data, reason })).rejects.toThrow();
  expect(m.rpc).not.toHaveBeenCalled();
});
