import { describe, expect, it, vi } from "vitest";
import {
  beginScheduledJob,
  inlineProcessingAllowed,
  provenStorageRemove,
  provenStorageUpload,
  sha256Hex,
  sha256OfBytes,
  storageRefusal,
  UploadRefusedError,
  UploadReplayError,
  UploadUncertainError,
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

type Answer = { data: unknown; error: unknown };
/** Servidor fictício: banco (admissão/comprovante) e armazenamento com respostas programadas. */
function world(opts: {
  admit?: unknown;
  upload?: () => Promise<Answer> | Answer;
  remove?: () => Promise<Answer> | Answer;
  proof?: unknown;
  complete?: boolean;
}) {
  const order: string[] = [];
  const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>) => {
    order.push(name);
    if (name === "migration_p2_admit_server")
      return {
        data: opts.admit ?? { admitted: true, admission_id: "adm-1", version: 4 },
        error: null,
      };
    if (name === "migration_p2_upload_proof")
      return { data: opts.proof ?? { recorded: true, idempotent: false }, error: null };
    if (name === "migration_p2_complete") return { data: opts.complete ?? true, error: null };
    return { data: true, error: null };
  });
  const upload = vi.fn(async (_path: string, _body: ArrayBuffer, _o: unknown) => {
    order.push("storage.upload");
    return opts.upload ? opts.upload() : { data: null, error: null };
  });
  const remove = vi.fn(async (_paths: string[]) => {
    order.push("storage.remove");
    return opts.remove ? opts.remove() : { data: [], error: null };
  });
  const from = vi.fn((_bucket: string) => ({ upload, remove }));
  return { client: { rpc, storage: { from } }, rpc, upload, remove, from, order };
}
const bytes = new TextEncoder().encode("conteudo-ficticio").buffer as ArrayBuffer;
const PATH = "ws-ficticio/pasta/arquivo-secreto.pdf";
const REQ = "dddddddd-0000-4000-8000-000000000009";
const refusal = (status: number, code = "InvalidKey") =>
  Object.assign(new Error("mensagem com " + PATH), {
    __isStorageError: true,
    name: "StorageApiError",
    status,
    statusCode: code,
  });
const send = async (w: ReturnType<typeof world>, over: Record<string, unknown> = {}) =>
  provenStorageUpload(w.client, {
    writer: "media_signed_url",
    bucket: "media",
    path: PATH,
    requestId: REQ,
    bytes,
    contentType: "application/pdf",
    expectedSha256: await sha256OfBytes(bytes),
    ...over,
  });

describe("write barrier server helpers", () => {
  it("p2 server write admits durably before sending and closes with the storage service's definitive answer", async () => {
    const w = world({ upload: () => ({ data: { id: "obj-77", path: PATH }, error: null }) });
    const done = await send(w);
    expect(done).toEqual({
      sha256: await sha256OfBytes(bytes),
      size: bytes.byteLength,
      ledgerClosed: true,
    });
    expect(w.order).toEqual([
      "migration_p2_admit_server",
      "storage.upload",
      "migration_p2_upload_proof",
      "migration_p2_complete",
    ]);
    const hash = await sha256Hex(PATH);
    expect(w.rpc.mock.calls[0]![1]).toEqual({
      p_request: REQ,
      p_writer: "media_signed_url",
      p_operation: "create",
      p_bucket: "media",
      p_object_hash: hash,
      p_ttl_seconds: 900,
    });
    expect(w.upload).toHaveBeenCalledWith(PATH, bytes, {
      contentType: "application/pdf",
      upsert: false,
    });
    expect(w.rpc.mock.calls[1]![1]).toEqual({
      p_admission: "adm-1",
      p_request: REQ,
      p_writer: "media_signed_url",
      p_operation: "create",
      p_bucket: "media",
      p_object_hash: hash,
      p_barrier_version: 4,
      p_outcome: "completed",
      p_receipt_sha256: await sha256Hex(
        `storage-accept:v1|create|obj-77|${hash}|${done.sha256}|${bytes.byteLength}`,
      ),
    });
    expect(w.rpc.mock.calls[2]![1]).toEqual({ p_admission: "adm-1", p_state: "completed" });
    // Nothing sent to the database carries the path, the name or the content.
    expect(JSON.stringify(w.rpc.mock.calls)).not.toContain("arquivo-secreto");
    expect(JSON.stringify(w.rpc.mock.calls)).not.toContain("conteudo-ficticio");
  });

  it("p2 active barrier denies the server write before any storage call", async () => {
    const closed = world({ admit: { admitted: false, reason: "barrier_active" } });
    await expect(send(closed)).rejects.toBeInstanceOf(WriteBarrierClosedError);
    expect(closed.from).not.toHaveBeenCalled();
    expect(closed.upload).not.toHaveBeenCalled();
    expect(closed.order).toEqual(["migration_p2_admit_server"]);
  });

  it("p2 server write without a confirmed admission, or repeating a request id, writes nothing", async () => {
    const replay = world({
      admit: { admitted: false, reason: "duplicate_request", state: "completed" },
    });
    await expect(send(replay)).rejects.toBeInstanceOf(UploadReplayError);
    const unknown = world({ admit: { admitted: false, reason: "unknown_writer" } });
    await expect(send(unknown)).rejects.toThrow("Não foi possível preparar o envio");
    const partial = world({ admit: { admitted: true, version: 0 } });
    await expect(send(partial)).rejects.toThrow("Não foi possível preparar o envio");
    const down = world({});
    down.rpc.mockResolvedValueOnce({ data: null, error: { message: "down" } } as never);
    await expect(send(down)).rejects.toThrow("Não foi possível preparar o envio");
    for (const w of [replay, unknown, partial, down]) {
      expect(w.from).not.toHaveBeenCalled();
      expect(w.upload).not.toHaveBeenCalled();
    }
  });

  it("refuses altered bytes before any admission", async () => {
    const w = world({});
    await expect(send(w, { expectedSha256: "0".repeat(64) })).rejects.toThrow("chegou alterado");
    expect(w.rpc).not.toHaveBeenCalled();
    expect(w.upload).not.toHaveBeenCalled();
  });

  it("records a terminal failure only with the storage service's explicit refusal", async () => {
    const w = world({ upload: () => ({ data: null, error: refusal(413, "EntityTooLarge") }) });
    await expect(send(w)).rejects.toBeInstanceOf(UploadRefusedError);
    const [name, args] = w.rpc.mock.calls[1]!;
    expect(name).toBe("migration_p2_upload_proof");
    expect(args).toMatchObject({
      p_admission: "adm-1",
      p_request: REQ,
      p_outcome: "failed",
      p_receipt_sha256: await sha256Hex("storage-refusal:v1|413|EntityTooLarge"),
    });
    expect(w.rpc.mock.calls[2]).toEqual([
      "migration_p2_complete",
      { p_admission: "adm-1", p_state: "failed" },
    ]);
    expect(JSON.stringify(w.rpc.mock.calls)).not.toContain("arquivo-secreto");
  });

  it("keeps the admission open when the answer is missing or ambiguous, never inferring an outcome", async () => {
    const storageError = (name: string, status?: number) =>
      Object.assign(new Error("x"), { __isStorageError: true, name, status });
    const ambiguous: Array<() => Promise<Answer> | Answer> = [
      () => Promise.reject(new Error("timeout")),
      () => ({ data: null, error: new Error("network") }),
      () => ({ data: null, error: storageError("StorageUnknownError") }),
      () => ({ data: null, error: storageError("StorageApiError", 408) }),
      () => ({ data: null, error: storageError("StorageApiError", 504) }),
      () => ({ data: null, error: { name: "StorageApiError", status: 400 } }),
      () => ({ data: null, error: null }),
      () => ({ data: { id: "obj-1", path: "outro/caminho" }, error: null }),
      () => ({ data: { path: PATH }, error: null }),
    ];
    for (const upload of ambiguous) {
      const w = world({ upload });
      await expect(send(w)).rejects.toBeInstanceOf(UploadUncertainError);
      // Only the admission reached the database: no receipt, no terminal state.
      expect(w.order).toEqual(["migration_p2_admit_server", "storage.upload"]);
    }
    for (const cause of [
      null,
      undefined,
      new Error("timeout"),
      storageError("StorageApiError", 504),
    ])
      expect(storageRefusal(cause)).toBeNull();
  });

  it("p2 receipt the database refuses as bound to another admission never closes the write", async () => {
    // The file was stored but the receipt was refused: the user keeps the file
    // and the ledger stays open (the seal is refused).
    const unrecorded = world({
      upload: () => ({ data: { id: "obj-2", path: PATH }, error: null }),
      proof: { recorded: false, reason: "binding_mismatch" },
    });
    await expect(send(unrecorded)).rejects.toThrow("Não reenvie");
    expect(unrecorded.order).not.toContain("migration_p2_complete");
  });

  it("removes through the same ledger and never reports a removal the service did not confirm", async () => {
    const input = { writer: "sdr_signed_url" as const, bucket: "sdr-materials", path: PATH };
    const hash = await sha256Hex(PATH);
    const ok = world({ remove: () => ({ data: [{ name: PATH }], error: null }) });
    expect(await provenStorageRemove(ok.client, input)).toBe("deleted");
    expect(ok.rpc.mock.calls[0]![1]).toMatchObject({
      p_writer: "sdr_signed_url",
      p_operation: "delete",
      p_bucket: "sdr-materials",
      p_object_hash: hash,
    });
    expect(ok.rpc.mock.calls[1]![1]).toMatchObject({
      p_outcome: "deleted",
      p_request: ok.rpc.mock.calls[0]![1]!["p_request"],
      p_receipt_sha256: await sha256Hex(`storage-accept:v1|delete|${hash}|1`),
    });
    const absent = world({ remove: () => ({ data: [], error: null }) });
    expect(await provenStorageRemove(absent.client, input)).toBe("not_deleted");
    expect(absent.rpc.mock.calls[1]![1]).toMatchObject({ p_outcome: "failed" });
    const refused = world({ remove: () => ({ data: null, error: refusal(404, "NoSuchBucket") }) });
    expect(await provenStorageRemove(refused.client, input)).toBe("not_deleted");
    for (const remove of [
      () => Promise.reject(new Error("timeout")),
      () => ({ data: null, error: new Error("network") }),
      () => ({ data: null, error: null }),
    ]) {
      const w = world({ remove });
      expect(await provenStorageRemove(w.client, input)).toBe("uncertain");
      expect(w.order).toEqual(["migration_p2_admit_server", "storage.remove"]);
    }
    const closed = world({ admit: { admitted: false, reason: "barrier_active" } });
    await expect(provenStorageRemove(closed.client, input)).rejects.toBeInstanceOf(
      WriteBarrierClosedError,
    );
    expect(closed.remove).not.toHaveBeenCalled();
  });

  it("p2 scheduled jobs: admitted, blocked by the barrier, or legacy path on failure", async () => {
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

  it("inbound processing requires explicit permission", async () => {
    expect(await inlineProcessingAllowed(client({ data: false }))).toBe(false);
    expect(await inlineProcessingAllowed(client({ data: true }))).toBe(true);
    expect(await inlineProcessingAllowed(client({ error: { message: "down" } }))).toBe(false);
    for (const data of [null, "true", 1])
      expect(await inlineProcessingAllowed(client({ data }))).toBe(false);
    const unavailable = client({});
    unavailable.rpc.mockRejectedValueOnce(new Error("offline"));
    expect(await inlineProcessingAllowed(unavailable)).toBe(false);
  });
});

it.each(["media", "meetings", "people", "proposals", "sdr"])(
  "p2 pending receipt or completion for %s",
  async (prefix) => {
    for (const recorded of [false, true]) {
      const w = world({
        upload: () => ({ data: { id: "obj", path: PATH }, error: null }),
        proof: { recorded },
        complete: false,
      });
      await expect(send(w, { writer: prefix + "_signed_url" })).rejects.toThrow("Não reenvie");
      expect(w.upload).toHaveBeenCalledTimes(1);
      expect(w.remove).not.toHaveBeenCalled();
      expect(w.order.includes("migration_p2_complete")).toBe(recorded);
    }
  },
);
