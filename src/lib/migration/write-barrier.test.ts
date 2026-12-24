import { describe, expect, it, vi } from "vitest";
import {
  admitSignedUpload,
  beginScheduledJob,
  inlineProcessingAllowed,
  sha256Hex,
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
    const c = client({ data: { admitted: true, admission_id: "adm-1" } });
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
      admitSignedUpload(client({ data: { admitted: true } }), "people_signed_url", "b", "p"),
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

  it("records a terminal failure when the link was not issued", async () => {
    const c = client({ data: { admitted: true, admission_id: "adm-2" } });
    const admission = await admitSignedUpload(c, "meetings_signed_url", "b", "p");
    await admission.fail();
    expect(c.rpc.mock.calls[1]).toEqual([
      "migration_p2_complete",
      { p_admission: "adm-2", p_state: "failed" },
    ]);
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
