import { beforeEach, expect, it, vi } from "vitest";
import { HISTORICAL_ATTEST_PERMISSION } from "./signature-attestation";

const m = vi.hoisted(() => ({
  workspace: vi.fn(),
  permission: vi.fn(),
  rpc: vi.fn(),
  readback: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: { parse: (input: unknown) => unknown };
    const chain = {
      middleware: () => chain,
      inputValidator: (value: typeof validator) => {
        validator = value;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => (args: { data: unknown; context: unknown }) =>
        fn({ ...args, data: validator.parse(args.data) }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: m.workspace,
  assertPermission: m.permission,
}));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: m.rpc }));
import { attestHistoricalEvidence } from "./signature-attestation.functions";

const actorId = "10000000-0000-4000-8000-000000000001";
const workspaceId = "10000000-0000-4000-8000-000000000002";
const contractId = "10000000-0000-4000-8000-000000000003";
const evidenceId = "10000000-0000-4000-8000-000000000004";
const attestationId = "10000000-0000-4000-8000-000000000005";
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: m.readback,
};
const client = { from: vi.fn() };
const context = { userId: actorId, supabase: client };
const input = {
  contractId,
  evidenceId,
  expectedCurrentFingerprint: "a".repeat(64),
  decision: "attested",
  confirmed: true,
  checklist: {
    pdf_reviewed: true,
    parties_match: true,
    values_and_payment_match: true,
    term_and_scope_match: true,
    no_material_changes: true,
  },
  justification: "Conferência explícita de todos os termos do documento de teste.",
};
const invoke = () =>
  (
    attestHistoricalEvidence as unknown as (args: {
      context: typeof context;
      data: typeof input;
    }) => Promise<unknown>
  )({ context, data: input });

beforeEach(() => {
  vi.clearAllMocks();
  m.workspace.mockResolvedValue(workspaceId);
  m.permission.mockResolvedValue(undefined);
  m.rpc.mockResolvedValue(attestationId);
  client.from.mockReturnValue(query);
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
});

function expectOneAuthorizedWrite() {
  expect(m.workspace).toHaveBeenCalledExactlyOnceWith(client, actorId);
  expect(m.permission.mock.calls).toEqual([
    [client, actorId, workspaceId, "techcontracts.signature_evidence.view.workspace"],
    [client, actorId, workspaceId, HISTORICAL_ATTEST_PERMISSION],
  ]);
  expect(m.rpc).toHaveBeenCalledExactlyOnceWith(client, "contract_attest_historical_evidence", {
    p_ws: workspaceId,
    p_contract: contractId,
    p_evidence: evidenceId,
    p_expected_current_fingerprint: input.expectedCurrentFingerprint,
    p_decision: "attested",
    p_checklist: input.checklist,
    p_justification: input.justification,
    p_confirmed: true,
  });
  expect(client.from).toHaveBeenCalledExactlyOnceWith("contract_signature_attestations");
  expect(query.select).toHaveBeenCalledExactlyOnceWith(
    "decision, approval_status, attestation_mode",
  );
  expect(query.eq.mock.calls).toEqual([
    ["id", attestationId],
    ["workspace_id", workspaceId],
  ]);
  expect(m.readback).toHaveBeenCalledTimes(1);
  expect(m.readback.mock.invocationCallOrder[0]).toBeGreaterThan(m.rpc.mock.invocationCallOrder[0]);
}

it.each([
  {
    label: "readback returns an authorization error",
    response: { data: null, error: { code: "42501", message: "Read denied" } },
  },
  { label: "readback returns no visible row", response: { data: null, error: null } },
])(
  "does not fabricate completion or repeat the successful RPC when $label",
  async ({ response }) => {
    m.readback.mockResolvedValue(response);
    expect(await invoke()).toEqual({
      attestationId,
      decision: "attested",
      approvalStatus: null,
      attestationMode: null,
    });
    expectOneAuthorizedWrite();
  },
);

it("reports completed joint approval only when the authenticated readback actually confirms it", async () => {
  m.readback.mockResolvedValue({
    data: { decision: "attested", approval_status: "completed", attestation_mode: "joint_signers" },
    error: null,
  });
  expect(await invoke()).toEqual({
    attestationId,
    decision: "attested",
    approvalStatus: "completed",
    attestationMode: "joint_signers",
  });
  expectOneAuthorizedWrite();
});
