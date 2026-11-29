import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  middleware: vi.fn(),
  registered: [] as unknown[],
  record: vi.fn(),
  rpc: vi.fn(),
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
vi.mock("@/lib/access-control/sales-core.server", () => ({ assertSalesRecord: m.record }));
import {
  getProposalTechnicalScopeReview,
  prepareProposalEmail,
} from "./proposal-technical-scope.functions";

const ID = "10000000-0000-4000-8000-000000000001";
const client = { rpc: m.rpc };
const invoke = async (data: unknown) =>
  (getProposalTechnicalScopeReview as unknown as (input: unknown) => Promise<unknown>)({
    data,
    context: { supabase: client },
  });
beforeEach(() => {
  m.record.mockReset();
  m.rpc.mockReset();
  m.rpc.mockResolvedValue({ data: { state: "commercial", actorName: "Editor" }, error: null });
});

it("registers the existing proposal-view action and uses only the caller's gated RPC", async () => {
  expect(m.middleware).toHaveBeenCalledWith("techsales.proposals", "view");
  await expect(invoke({ id: ID })).resolves.toEqual({ state: "commercial", actorName: "Editor" });
  expect(m.record).toHaveBeenCalledWith(client, "proposals", ID, "view");
  expect(m.rpc).toHaveBeenCalledWith("proposal_technical_scope_review", { p_proposal: ID });
  expect(m.rpc.mock.contexts[0]).toBe(client);
});

it("stops before provenance RPC when the current proposal record is denied", async () => {
  m.record.mockRejectedValue(new Error("Acesso à proposta negado"));
  await expect(invoke({ id: ID })).rejects.toThrow("Acesso à proposta negado");
  expect(m.rpc).not.toHaveBeenCalled();
});

it("rejects malformed IDs and injected workspace or authorship instead of accepting a broader projection", async () => {
  await expect(invoke({ id: "not-a-uuid" })).rejects.toThrow();
  await expect(invoke({ id: ID, workspaceId: ID })).rejects.toThrow();
  await expect(invoke({ id: ID, authorKind: "technical" })).rejects.toThrow();
  expect(m.record).not.toHaveBeenCalled();
  expect(m.rpc).not.toHaveBeenCalled();
});

it("does not hide a provenance RPC failure as a proposal without a review", async () => {
  m.rpc.mockResolvedValue({
    data: null,
    error: { message: "Revisão indisponível", code: "42501" },
  });
  await expect(invoke({ id: ID })).rejects.toThrow("Revisão indisponível");
});

it("email preparation uses the send action and the permission-checked atomic RPC on the caller", async () => {
  m.rpc.mockResolvedValue({ data: { ok: true }, error: null });
  expect(m.middleware).toHaveBeenCalledWith("techsales.proposal_send", "manage");
  await expect(
    (prepareProposalEmail as unknown as (input: unknown) => Promise<unknown>)({
      data: { id: ID },
      context: { supabase: client },
    }),
  ).resolves.toEqual({ ok: true });
  expect(m.rpc).toHaveBeenCalledWith("proposal_technical_scope_prepare_email", { p_proposal: ID });
  expect(m.rpc.mock.contexts[0]).toBe(client);
});

it("email preparation rejects client seal, workspace and author claims before calling the database", async () => {
  const prepare = async (data: unknown) =>
    (prepareProposalEmail as unknown as (input: unknown) => Promise<unknown>)({
      data,
      context: { supabase: client },
    });
  await expect(prepare({ id: ID, sealed: true })).rejects.toThrow();
  await expect(prepare({ id: ID, workspaceId: ID })).rejects.toThrow();
  await expect(prepare({ id: ID, actorId: ID })).rejects.toThrow();
  expect(m.rpc).not.toHaveBeenCalled();
});
