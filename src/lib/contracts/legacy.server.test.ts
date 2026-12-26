import { withServerTransport } from "@/lib/restricted.server";
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({ headers: new Headers({ authorization: "Bearer synthetic" }) }),
}));
vi.mock("@/lib/access-control/user-data-context.server", () => ({
  requireRequestClient: () => ({
    auth: {
      getClaims: async (token: string) => ({
        data: {
          claims: { sub: token === "synthetic" ? "00000000-0000-4000-8000-000000000001" : null },
        },
      }),
    },
  }),
}));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: async () => "00000000-0000-4000-8000-000000000002",
}));
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const rpc = vi.fn();
vi.mock("@/lib/access-control/work-core.server", () => ({
  workRpc: (_db: unknown, name: string, args: unknown) => {
    calls.push(name);
    return rpc(name, args);
  },
}));
const attest = vi.fn();
vi.mock("./legacy-evidence.server", () => ({
  sha256Hex: async () => "a".repeat(64),
  storeAndAttestLegacyEvidence: (...a: unknown[]) => {
    calls.push("service_store_attest");
    return attest(...a);
  },
}));
const signed = vi.fn();
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    storage: {
      from: () => ({
        createSignedUrl: (p: string, s: number) => {
          calls.push("service_signed_url");
          return signed(p, s);
        },
      }),
    },
  },
}));
const {
  loadLegacyState,
  openLegacyEvidence,
  uploadLegacyEvidence: upload,
} = await import("./legacy.server");
const db = {} as never;
const pdf = btoa("%PDF-1.7 legado");
beforeEach(() => {
  calls.length = 0;
  rpc.mockReset();
  attest.mockReset();
  signed.mockReset();
});

describe("legacy server boundary", () => {
  it("permission denial is reported as denied, other failures throw", async () => {
    rpc
      .mockResolvedValueOnce({ status: "pending" })
      .mockRejectedValueOnce(new Error("Sem permissão para esta ação no contrato."));
    expect(await loadLegacyState(db, "w", "c")).toEqual({
      access: "denied",
      classification: "pending",
    });
    rpc.mockRejectedValueOnce(new Error("statement timeout"));
    await expect(loadLegacyState(db, "w", "c")).rejects.toThrow(/timeout/);
  });
  it("rejects DOCX before any reservation or privileged call", async () => {
    await expect(
      uploadLegacyEvidence(db, "u", "w", {
        contractId: "c",
        expectedRevision: 1,
        fileName: "x.pdf",
        base64: btoa("PK\u0003\u0004zz"),
        operationId: "o",
      }),
    ).rejects.toThrow(/PDF/);
    expect(calls).toEqual([]);
  });
  it("privileged store/attest only runs after an authorized user reservation", async () => {
    rpc.mockRejectedValueOnce(new Error("Sem permissão para esta ação no contrato."));
    await expect(
      uploadLegacyEvidence(
        db,
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002",
        {
          contractId: "00000000-0000-4000-8000-000000000003",
          expectedRevision: 1,
          fileName: "x.pdf",
          base64: pdf,
          operationId: "o",
        },
      ),
    ).rejects.toThrow(/Sem permissão/);
    expect(calls).toEqual(["contract_legacy_evidence_reserve"]);
  });
  it("uses only the reservation path and skips re-attesting on replay", async () => {
    rpc.mockImplementation(async (name: string) =>
      name === "contract_legacy_evidence_reserve"
        ? {
            evidence_id: "00000000-0000-4000-8000-000000000004",
            path: "legacy-contracts/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000004.pdf",
            replayed: false,
          }
        : { evidence: [{ id: "00000000-0000-4000-8000-000000000004", status: "pending_upload" }] },
    );
    await uploadLegacyEvidence(
      db,
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      {
        contractId: "00000000-0000-4000-8000-000000000003",
        expectedRevision: 1,
        fileName: "x.pdf",
        base64: pdf,
        operationId: "o",
      },
    );
    expect(attest.mock.calls[0][0]).toMatchObject({
      path: "legacy-contracts/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000004.pdf",
      actorId: "00000000-0000-4000-8000-000000000001",
      evidenceId: "00000000-0000-4000-8000-000000000004",
    });
    rpc.mockImplementation(async (name: string) =>
      name === "contract_legacy_evidence_reserve"
        ? {
            evidence_id: "00000000-0000-4000-8000-000000000004",
            path: "legacy-contracts/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000004.pdf",
            replayed: true,
          }
        : { evidence: [{ id: "00000000-0000-4000-8000-000000000004", status: "attested" }] },
    );
    calls.length = 0;
    await uploadLegacyEvidence(
      db,
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      {
        contractId: "00000000-0000-4000-8000-000000000003",
        expectedRevision: 1,
        fileName: "x.pdf",
        base64: pdf,
        operationId: "o",
      },
    );
    expect(calls).not.toContain("service_store_attest");
  });
  it("short download URL only after the user RPC authorizes", async () => {
    rpc.mockRejectedValueOnce(new Error("Sem permissão para esta ação no contrato."));
    await expect(openLegacyEvidence(db, "w", "c", "e")).rejects.toThrow();
    expect(calls).toEqual(["contract_legacy_evidence_open"]);
    rpc.mockResolvedValueOnce({
      path: "legacy-contracts/w/c/e.pdf",
      sha256: "a",
      file_name: "x.pdf",
    });
    signed.mockResolvedValueOnce({ data: { signedUrl: "https://x" }, error: null });
    await openLegacyEvidence(db, "w", "c", "e");
    expect(signed).toHaveBeenCalledWith("legacy-contracts/w/c/e.pdf", 60);
  });
});

it("ordinary classification cannot leak private evidence or reasons on denied legacy view", async () => {
  rpc
    .mockResolvedValueOnce({ status: "regularized" })
    .mockRejectedValueOnce(new Error("Sem permissão"));
  expect(await loadLegacyState(db, "w", "c")).toEqual({
    access: "denied",
    classification: "regularized",
  });
  expect(calls).toEqual(["contract_legacy_indicator", "contract_legacy_state"]);
});
it("legacy history projects the real reason without private raw event details", async () => {
  rpc.mockResolvedValueOnce({ status: "pending" }).mockResolvedValueOnce({
    contract_id: "c",
    record: null,
    eligible_problem: null,
    evidence: [],
    events: [
      {
        kind: "recognized",
        revision: 1,
        actor_id: "u",
        created_at: "now",
        details: { reason: "Conferido", path: "private", internal: "hidden" },
      },
    ],
  });
  const result = await loadLegacyState(db, "w", "c");
  expect(result.access).toBe("granted");
  if (result.access === "granted")
    expect(result.state.events).toEqual([
      { kind: "recognized", revision: 1, actor_id: "u", created_at: "now", reason: "Conferido" },
    ]);
});

function uploadLegacyEvidence(...args: Parameters<typeof upload>) {
  const fail = () => {
    throw Error("unexpected port call");
  };
  return withServerTransport(
    { RESTRICTED_RESERVATIONS: { issue: fail, read: fail, putOnce: fail, recover: fail } },
    () => upload(...args),
  );
}
