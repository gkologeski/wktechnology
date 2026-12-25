import { describe, expect, it, vi } from "vitest";
import {
  admitSignedUpload,
  beginScheduledJob,
  inlineProcessingAllowed,
  sha256Hex,
  storageRefusal,
  SIGNED_UPLOAD_TTL_SECONDS,
  WriteBarrierClosedError,
} from "./write-barrier.server";

// Dados fictícios; nenhum banco, armazenamento ou serviço real é chamado.
function client(result: { data?: unknown; error?: { message: string } | null }) {
  const rpc = vi.fn(async (_name: string, _args?: Record<string, unknown>) => ({
    data: result.data ?? null,
    error: result.error ?? null,
  }));
  return { rpc };
}

describe("write barrier server helpers", () => {
  it("admits a signed upload sending only the path hash, never the path", async () => {
    const c = client({ data: { admitted: true, admission_id: "adm-1", version: 0 } });
    const path = "ws-ficticio/pasta/arquivo-secreto.pdf";
    const admission = await admitSignedUpload(c, "media_signed_url", "media", path);
    expect(admission.id).toBe("adm-1");
    const [name, args] = c.rpc.mock.calls[0]!;
    expect(name).toBe("migration_p2_admit");
    expect(args).toEqual({
      p_writer: "media_signed_url",
      p_operation: "create",
      p_bucket: "media",
      p_object_hash: await sha256Hex(path),
      p_ttl_seconds: SIGNED_UPLOAD_TTL_SECONDS,
    });
    expect(JSON.stringify(args)).not.toContain("arquivo-secreto");
  });

  it("refuses to issue the link while the barrier is active", async () => {
    const c = client({ data: { admitted: false, reason: "barrier_active" } });
    await expect(admitSignedUpload(c, "sdr_signed_url", "b", "p")).rejects.toBeInstanceOf(
      WriteBarrierClosedError,
    );
  });

  it("fails closed when the admission cannot be confirmed", async () => {
    await expect(
      admitSignedUpload(client({ error: { message: "down" } }), "people_signed_url", "b", "p"),
    ).rejects.toThrow("Não foi possível preparar o envio");
    await expect(
      admitSignedUpload(
        client({ data: { admitted: true, version: 0 } }),
        "people_signed_url",
        "b",
        "p",
      ),
    ).rejects.toThrow("Não foi possível preparar o envio");
    await expect(
      admitSignedUpload(
        client({ data: { admitted: false, reason: "unknown_writer" } }),
        "people_signed_url",
        "b",
        "p",
      ),
    ).rejects.not.toBeInstanceOf(WriteBarrierClosedError);
  });

  it("records a terminal failure only with the storage service's explicit refusal", async () => {
    const c = client({ data: { admitted: true, admission_id: "adm-2", version: 3 } });
    const admission = await admitSignedUpload(c, "meetings_signed_url", "b", "pasta/segredo.mp4");
    c.rpc.mockResolvedValueOnce({ data: { recorded: true, idempotent: false }, error: null });
    c.rpc.mockResolvedValueOnce({ data: true, error: null });
    const refusal = Object.assign(new Error("mensagem com pasta/segredo.mp4"), {
      __isStorageError: true,
      name: "StorageApiError",
      status: 400,
      statusCode: "InvalidKey",
    });
    expect(await admission.fail(refusal)).toBe(true);
    const [name, args] = c.rpc.mock.calls[1]!;
    expect(name).toBe("migration_p2_upload_proof");
    expect(args).toMatchObject({
      p_admission: "adm-2",
      p_writer: "meetings_signed_url",
      p_operation: "create",
      p_bucket: "b",
      p_object_hash: await sha256Hex("pasta/segredo.mp4"),
      p_barrier_version: 3,
      p_outcome: "failed",
      p_receipt_sha256: await sha256Hex("storage-refusal:v1|400|InvalidKey"),
    });
    expect(String(args!["p_request"])).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(args)).not.toContain("segredo");
    expect(c.rpc.mock.calls[2]).toEqual([
      "migration_p2_complete",
      { p_admission: "adm-2", p_state: "failed" },
    ]);
  });

  it("leaves the admission open when there is no receipt or it is not stored", async () => {
    const storageError = (name: string, status?: number) =>
      Object.assign(new Error("x"), { __isStorageError: true, name, status });
    for (const cause of [
      null,
      undefined,
      new Error("timeout"),
      storageError("StorageUnknownError"),
      storageError("StorageApiError", 408),
      storageError("StorageApiError", 504),
      { name: "StorageApiError", status: 400 },
    ]) {
      expect(storageRefusal(cause)).toBeNull();
      const c = client({ data: { admitted: true, admission_id: "adm-3", version: 0 } });
      const admission = await admitSignedUpload(c, "media_signed_url", "b", "p");
      expect(await admission.fail(cause)).toBe(false);
      expect(c.rpc).toHaveBeenCalledTimes(1);
    }
    const c = client({ data: { admitted: true, admission_id: "adm-4", version: 0 } });
    const admission = await admitSignedUpload(c, "media_signed_url", "b", "p");
    c.rpc.mockResolvedValueOnce({
      data: { recorded: false, reason: "binding_mismatch" },
      error: null,
    });
    expect(await admission.fail(storageError("StorageApiError", 403))).toBe(false);
    expect(c.rpc).toHaveBeenCalledTimes(2);
  });

  it("scheduled jobs: admitted, blocked by the barrier, or legacy path on failure", async () => {
    expect(
      await beginScheduledJob(client({ data: { admitted: true, log_id: "log-1" } }), "demo-tick"),
    ).toEqual({ kind: "admitted", logId: "log-1" });
    expect(
      await beginScheduledJob(
        client({ data: { admitted: false, reason: "barrier_active" } }),
        "demo-tick",
      ),
    ).toEqual({ kind: "blocked" });
    expect(await beginScheduledJob(client({ error: { message: "down" } }), "demo-tick")).toEqual({
      kind: "unavailable",
    });
  });

  it("inbound processing pauses only on an explicit closed answer", async () => {
    expect(await inlineProcessingAllowed(client({ data: false }))).toBe(false);
    expect(await inlineProcessingAllowed(client({ data: true }))).toBe(true);
    expect(await inlineProcessingAllowed(client({ error: { message: "down" } }))).toBe(true);
  });
});
