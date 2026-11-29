import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), defaults: vi.fn(), permission: vi.fn() }));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: mocks.rpc }));
vi.mock("@/lib/access-control/enforce.server", () => ({ assertPermission: mocks.permission }));
vi.mock("./contract-defaults.server", () => ({ loadContractDefaults: mocks.defaults }));
import { assertManualContractEntry, createContractShared } from "./contract-create.server";
import { STANDALONE_ENTRY_PERMISSIONS } from "@/lib/sales/standalone-entry";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.defaults.mockResolvedValue({ general: {}, byKind: {} });
  mocks.permission.mockResolvedValue(undefined);
  mocks.rpc.mockResolvedValue({ contract: { id: "new-contract" }, servicesCreated: 0 });
});

const client = { from: vi.fn() } as unknown as SupabaseClient;
const reason = "Serviço negociado sem documentos comerciais anteriores.";

it("requires the dedicated action before manual standalone creation", async () => {
  mocks.permission.mockRejectedValueOnce(new Error("PERMISSION_DENIED"));
  await expect(
    assertManualContractEntry(client, {
      workspaceId: "workspace",
      userId: "actor",
      kind: "provider",
      standaloneReason: reason,
    }),
  ).rejects.toThrow("PERMISSION_DENIED");
  expect(mocks.permission).toHaveBeenCalledWith(
    client,
    "actor",
    "workspace",
    STANDALONE_ENTRY_PERMISSIONS.contract,
  );
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("keeps the reason in the insert's private provenance marker and never in its document", async () => {
  const validated = await assertManualContractEntry(client, {
    workspaceId: "workspace",
    userId: "actor",
    kind: "provider",
    standaloneReason: reason,
  });
  await createContractShared(client, {
    workspaceId: "workspace",
    userId: "actor",
    kind: "provider",
    fields: { title: "Contrato avulso" },
    bodyHtml: "<p>Cláusulas próprias do contrato.</p>",
    standaloneReason: validated,
    metadata: { origin: "manual" },
  });
  const payload = mocks.rpc.mock.calls[0][2].p_contract;
  expect(payload.metadata).toEqual({ origin: "manual", __standalone_entry: { reason } });
  expect(payload.body_html).not.toContain(reason);
  expect(payload.status).toBe("draft");
  expect(payload.proposal_id).toBeUndefined();
  expect(payload.metadata.accepted_contract_draft).toBeUndefined();
});

it("rejects supplier sales inheritance before any source is read or insert attempted", async () => {
  const from = vi.fn();
  await expect(
    createContractShared({ from } as unknown as SupabaseClient, {
      workspaceId: "workspace",
      userId: "actor",
      kind: "client",
      dealId: "customer-deal",
      fields: { title: "Compra" },
    }),
  ).rejects.toThrow("prestadora");
  expect(from).not.toHaveBeenCalled();
  expect(mocks.defaults).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("does not demand the standalone action for an actual proposal or supplier purchase", async () => {
  await expect(
    assertManualContractEntry(client, {
      workspaceId: "workspace",
      userId: "actor",
      kind: "provider",
      proposalId: "accepted-proposal",
    }),
  ).resolves.toBeUndefined();
  await expect(
    assertManualContractEntry(client, {
      workspaceId: "workspace",
      userId: "actor",
      kind: "client",
    }),
  ).resolves.toBeUndefined();
  expect(mocks.permission).not.toHaveBeenCalled();
});
