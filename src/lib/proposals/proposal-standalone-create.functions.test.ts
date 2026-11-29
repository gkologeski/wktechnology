import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  middleware: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  registered: [] as unknown[],
  audit: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let parse = (input: unknown): unknown => input;
    const builder = {
      middleware: (chain: unknown[]) => {
        m.registered.push(...chain);
        return builder;
      },
      inputValidator: (validate: typeof parse) => {
        parse = validate;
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
  requireSalesPermission: m.middleware,
}));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: m.active }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/workspace-source.server", () => ({ workspaceOfSource: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: m.audit } }));

import { createProposal } from "../proposals.functions";
import { createProposalWithEntity } from "./proposal-entity.functions";

const W = "10000000-0000-4000-8000-000000000001";
const U = "20000000-0000-4000-8000-000000000001";
const D = "30000000-0000-4000-8000-000000000001";
const E = "40000000-0000-4000-8000-000000000001";
const REASON = "Cliente solicitou a proposta diretamente.";
const KEY = "techsales.proposals.create_without_quote.workspace";
type Invoke = (input: unknown) => Promise<unknown>;
const client = { rpc: m.rpc, from: m.from };
const entries = [
  { name: "generic creation and DOCX import", fn: createProposal, extra: {} },
  {
    name: "legacy entity-aware creation",
    fn: createProposalWithEntity,
    extra: { legalEntityId: E },
  },
];
const invoke = async (entry: (typeof entries)[number], patch: Record<string, unknown> = {}) =>
  (entry.fn as unknown as Invoke)({
    data: {
      title: "Proposta avulsa",
      dealId: D,
      standaloneReason: REASON,
      ...entry.extra,
      ...patch,
    },
    context: { supabase: client, userId: U },
  });

beforeEach(() => {
  m.active.mockReset().mockResolvedValue(W);
  m.rpc.mockReset().mockImplementation(async (name: string) => ({
    data: ["user_has_permission", "sales_record_access"].includes(name),
    error: null,
  }));
  m.insert.mockReset();
  m.from.mockReset();
  const query = {
    insert: m.insert,
    select: vi.fn(),
    single: vi.fn().mockResolvedValue({ data: { id: D }, error: null }),
  };
  query.select.mockReturnValue(query);
  m.insert.mockReturnValue(query);
  m.from.mockReturnValue(query);
  m.audit.mockReturnValue({ insert: vi.fn() });
});

for (const entry of entries) {
  it(`${entry.name}: requires normal create and the exact workspace standalone key before caller/RLS insertion`, async () => {
    expect(m.middleware).toHaveBeenCalledWith("techsales.proposals", "create");
    await invoke(entry);
    expect(m.rpc).toHaveBeenCalledWith("user_has_permission", {
      _user_id: U,
      _workspace_id: W,
      _permission_key: KEY,
    });
    expect(m.insert).toHaveBeenCalledOnce();
    expect(m.insert.mock.calls[0]![0]).toMatchObject({
      workspace_id: W,
      owner_id: U,
      deal_id: D,
      variables: { __standalone_entry: { reason: REASON } },
    });
    expect(m.insert.mock.calls[0]![0].variables.__standalone_entry).toEqual({ reason: REASON });
    expect(m.from.mock.contexts[0]).toBe(client);
  });
  it(`${entry.name}: rejects a missing standalone key`, async () => {
    m.rpc.mockResolvedValue({ data: false, error: null });
    await expect(invoke(entry)).rejects.toThrow(KEY);
    expect(m.insert).not.toHaveBeenCalled();
  });
  it(`${entry.name}: propagates explicit deny before any write`, async () => {
    m.rpc.mockResolvedValue({ data: false, error: { message: "Explicit deny overrides grants" } });
    await expect(invoke(entry)).rejects.toThrow("Explicit deny");
    expect(m.insert).not.toHaveBeenCalled();
  });
  it(`${entry.name}: rejects source records outside the active workspace`, async () => {
    m.rpc.mockImplementation(async (name: string) => ({
      data: name === "user_has_permission",
      error: null,
    }));
    await expect(invoke(entry)).rejects.toThrow("Registro indisponível");
    expect(m.insert).not.toHaveBeenCalled();
  });
  it(`${entry.name}: rejects inactive membership before permission lookup or writes`, async () => {
    m.active.mockRejectedValue(new Error("Membership inativo"));
    await expect(invoke(entry)).rejects.toThrow("inativo");
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.insert).not.toHaveBeenCalled();
  });
  it(`${entry.name}: validates reason bounds and rejects forged actor and workspace`, async () => {
    for (const standaloneReason of [undefined, "curto", " ".repeat(20), "x".repeat(2001)])
      await expect(invoke(entry, { standaloneReason })).rejects.toThrow();
    await expect(invoke(entry, { actorId: E, workspaceId: E })).rejects.toThrow();
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.insert).not.toHaveBeenCalled();
  });
}

it("does not accept the caller's reserved provenance marker via generic variables", async () => {
  await expect(
    invoke(entries[0]!, {
      variables: { __standalone_entry: { reason: REASON, actorId: E, created_at: "2000-01-01" } },
    }),
  ).rejects.toThrow("origem da proposta");
  expect(m.insert).not.toHaveBeenCalled();
});

it("retains imported document fields while keeping the reason in a separate transient command", async () => {
  const fields = { scope: { label: "Escopo", value: "Conteúdo fornecido" } };
  await invoke(entries[0]!, { variables: fields, body: "<p>Proposta importada</p>" });
  expect(m.insert.mock.calls[0]![0].variables).toEqual({
    ...fields,
    __standalone_entry: { reason: REASON },
  });
  expect(m.insert.mock.calls[0]![0].body).not.toContain(REASON);
});
