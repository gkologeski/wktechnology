// Barreira de escrita temporária da migração P2 (desligada por padrão).
// O servidor só pede admissão, faz ele mesmo a escrita no armazenamento e
// registra o desfecho com a resposta definitiva do armazenamento; ligar, desligar, selar e
// consultar ficam em funções privadas do banco, fora do alcance do aplicativo.
// Nada aqui grava ou registra caminho, nome de arquivo ou conteúdo: o objeto é
// identificado apenas pelo SHA-256 do caminho.

/**
 * Identificadores dos cinco escritores de envio no registro da barreira. Os
 * nomes vêm da revisão 0576 (quando eram links assinados); hoje todo envio
 * desses fluxos é feito pelo próprio servidor e nenhum link é emitido.
 */
export const UPLOAD_WRITERS = [
  "media_signed_url",
  "meetings_signed_url",
  "people_signed_url",
  "proposals_signed_url",
  "sdr_signed_url",
] as const;
export type UploadWriter = (typeof UPLOAD_WRITERS)[number];

/** Janela informativa de uma escrita feita pelo servidor; nunca conta como prova. */
const SERVER_WRITE_WINDOW_SECONDS = 15 * 60;

export const WRITE_BARRIER_MESSAGE =
  "Envio de arquivos temporariamente suspenso para manutenção. Tente novamente em alguns minutos.";

export class WriteBarrierClosedError extends Error {
  constructor() {
    super(WRITE_BARRIER_MESSAGE);
    this.name = "WriteBarrierClosedError";
  }
}

type RpcResult = { data: unknown; error: { message: string } | null };
/** Cliente de serviço; aceito de forma estrutural para não acoplar aos tipos gerados. */
export type BarrierRpcClient = { rpc: (...args: never[]) => unknown };

function call(client: BarrierRpcClient, fn: string, args?: Record<string, unknown>) {
  const rpc = client.rpc as unknown as (
    name: string,
    params?: Record<string, unknown>,
  ) => PromiseLike<RpcResult>;
  return rpc.call(client, fn, args);
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Recusa explícita do serviço de armazenamento ao pedido autenticado do
 * servidor: resposta HTTP 4xx (exceto 408). Erros de rede, tempo esgotado e
 * 5xx de intermediários não contam como comprovante.
 */
export function storageRefusal(error: unknown): { status: number; code: string } | null {
  if (typeof error !== "object" || error === null || !("__isStorageError" in error)) return null;
  const e = error as { name?: unknown; status?: unknown; statusCode?: unknown };
  if (e.name !== "StorageApiError" || typeof e.status !== "number") return null;
  if (!Number.isInteger(e.status) || e.status < 400 || e.status > 499 || e.status === 408)
    return null;
  const code = typeof e.statusCode === "string" ? e.statusCode.slice(0, 80) : "";
  return { status: e.status, code };
}

/** O mesmo identificador de envio já foi usado: nada é gravado de novo. */
export class UploadReplayError extends Error {
  constructor() {
    super("Este envio já foi recebido. Selecione o arquivo e envie novamente.");
    this.name = "UploadReplayError";
  }
}

/** Sem resposta definitiva do armazenamento: a admissão fica aberta e impede o selo. */
export class UploadUncertainError extends Error {
  constructor() {
    super("Não foi possível confirmar o envio do arquivo. Tente novamente em instantes.");
    this.name = "UploadUncertainError";
  }
}

/** O armazenamento recusou explicitamente a operação (nada foi gravado). */
export class UploadRefusedError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "UploadRefusedError";
    this.status = status;
  }
}

type StorageAnswer<T> = { data: T | null; error: unknown };
/** Cliente de serviço com armazenamento; estrutural, sem acoplar aos tipos gerados. */
export type BarrierStorageClient = BarrierRpcClient & {
  storage: { from: (bucket: string) => unknown };
};
type BucketApi = {
  upload: (
    path: string,
    body: ArrayBuffer,
    options: { contentType: string; upsert: false },
  ) => PromiseLike<StorageAnswer<{ id?: unknown; path?: unknown }>>;
  remove: (paths: string[]) => PromiseLike<StorageAnswer<Array<{ name?: unknown }>>>;
};

export async function sha256OfBytes(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

type Admitted = {
  id: string;
  version: number;
  requestId: string;
  writer: UploadWriter | "server_upload_12";
  operation: "create" | "replace" | "delete";
  bucket: string;
  objectHash: string;
};

/**
 * Admissão durável no banco antes de qualquer byte ser enviado. Falha fechada:
 * sem resposta válida, barreira ativa ou identificador repetido, nada é escrito.
 */
async function admitServerWrite(
  client: BarrierRpcClient,
  requestId: string,
  writer: UploadWriter | "server_upload_12",
  operation: "create" | "replace" | "delete",
  bucket: string,
  path: string,
): Promise<Admitted> {
  const objectHash = await sha256Hex(path);
  const { data, error } = await call(client, "migration_p2_admit_server", {
    p_request: requestId,
    p_writer: writer,
    p_operation: operation,
    p_bucket: bucket,
    p_object_hash: objectHash,
    p_ttl_seconds: SERVER_WRITE_WINDOW_SECONDS,
  });
  const row = (data ?? {}) as {
    admitted?: unknown;
    admission_id?: unknown;
    reason?: unknown;
    version?: unknown;
  };
  if (!error && row.admitted === false && row.reason === "barrier_active")
    throw new WriteBarrierClosedError();
  if (!error && row.admitted === false && row.reason === "duplicate_request")
    throw new UploadReplayError();
  if (
    error ||
    row.admitted !== true ||
    typeof row.admission_id !== "string" ||
    typeof row.version !== "number"
  )
    throw new Error("Não foi possível preparar o envio agora. Tente novamente.");
  return {
    id: row.admission_id,
    version: row.version,
    requestId,
    writer,
    operation,
    bucket,
    objectHash,
  };
}

/**
 * Grava o comprovante terminal (resumo da resposta definitiva do armazenamento
 * ao pedido do próprio servidor) e encerra a admissão. Devolve se o registro
 * ficou encerrado; sem comprovante gravado a admissão continua aberta.
 */
async function settleServerWrite(
  client: BarrierRpcClient,
  adm: Admitted,
  outcome: "completed" | "replaced" | "deleted" | "failed",
  receipt: string,
): Promise<boolean> {
  try {
    const proof = await call(client, "migration_p2_upload_proof", {
      p_admission: adm.id,
      p_request: adm.requestId,
      p_writer: adm.writer,
      p_operation: adm.operation,
      p_bucket: adm.bucket,
      p_object_hash: adm.objectHash,
      p_barrier_version: adm.version,
      p_outcome: outcome,
      p_receipt_sha256: await sha256Hex(receipt),
    });
    if (proof.error || (proof.data as { recorded?: unknown } | null)?.recorded !== true)
      return false;
    const done = await call(client, "migration_p2_complete", {
      p_admission: adm.id,
      p_state: outcome,
    });
    return !done.error && done.data === true;
  } catch {
    return false;
  }
}

function bucketApi(client: BarrierStorageClient, bucket: string): BucketApi {
  return client.storage.from(bucket) as BucketApi;
}

export type ProvenUpload = {
  /** SHA-256 dos bytes recebidos e gravados. */
  sha256: string;
  size: number;
  /** O comprovante terminal ficou gravado e a admissão encerrada. */
  ledgerClosed: boolean;
};

/**
 * Envia um arquivo ao armazenamento pelo servidor, sem link de escrita para o
 * navegador. Ordem: conferência de integridade → admissão durável → envio →
 * comprovante com a resposta definitiva do armazenamento. Resposta ausente ou
 * ambígua (rede, tempo esgotado, 5xx) nunca vira desfecho: a admissão fica
 * aberta. Nada de caminho, nome ou conteúdo é registrado.
 */
export async function provenStorageUpload(
  client: BarrierStorageClient,
  input: {
    writer: UploadWriter;
    bucket: string;
    path: string;
    /** Identificador único do envio, gerado por quem pediu; idempotente. */
    requestId: string;
    bytes: ArrayBuffer;
    contentType: string;
    /** SHA-256 declarado por quem enviou; divergência recusa antes de admitir. */
    expectedSha256: string;
  },
): Promise<ProvenUpload> {
  const sha256 = await sha256OfBytes(input.bytes);
  if (sha256 !== input.expectedSha256.toLowerCase())
    throw new Error("O arquivo chegou alterado no envio. Selecione o arquivo e envie novamente.");
  const adm = await admitServerWrite(
    client,
    input.requestId,
    input.writer,
    "create",
    input.bucket,
    input.path,
  );
  let answer: StorageAnswer<{ id?: unknown; path?: unknown }>;
  try {
    answer = await bucketApi(client, input.bucket).upload(input.path, input.bytes, {
      contentType: input.contentType,
      upsert: false,
    });
  } catch {
    throw new UploadUncertainError();
  }
  if (answer.error) {
    const refusal = storageRefusal(answer.error);
    if (!refusal) throw new UploadUncertainError();
    await settleServerWrite(
      client,
      adm,
      "failed",
      `storage-refusal:v1|${refusal.status}|${refusal.code}`,
    );
    const message = (answer.error as { message?: unknown }).message;
    throw new UploadRefusedError(
      refusal.status,
      typeof message === "string" && message ? message : "O armazenamento recusou o arquivo.",
    );
  }
  const stored = answer.data;
  if (!stored || stored.path !== input.path || typeof stored.id !== "string" || !stored.id)
    throw new UploadUncertainError();
  const ledgerClosed = await settleServerWrite(
    client,
    adm,
    "completed",
    `storage-accept:v1|create|${stored.id}|${adm.objectHash}|${sha256}|${input.bytes.byteLength}`,
  );
  if (!ledgerClosed)
    throw new Error("Arquivo armazenado com confirmação pendente. Não reenvie o arquivo.");
  return { sha256, size: input.bytes.byteLength, ledgerClosed };
}

export type ProvenRemoval = "deleted" | "not_deleted" | "uncertain";

/**
 * Exclui um objeto pelo servidor com admissão e comprovante. Barreira ativa ou
 * admissão não confirmada interrompem antes de excluir. "uncertain" significa
 * que o armazenamento não deu resposta definitiva: a admissão fica aberta.
 */
export async function provenStorageRemove(
  client: BarrierStorageClient,
  input: { writer: UploadWriter; bucket: string; path: string },
): Promise<ProvenRemoval> {
  const adm = await admitServerWrite(
    client,
    crypto.randomUUID(),
    input.writer,
    "delete",
    input.bucket,
    input.path,
  );
  let answer: StorageAnswer<Array<{ name?: unknown }>>;
  try {
    answer = await bucketApi(client, input.bucket).remove([input.path]);
  } catch {
    return "uncertain";
  }
  if (answer.error) {
    const refusal = storageRefusal(answer.error);
    if (!refusal) return "uncertain";
    await settleServerWrite(
      client,
      adm,
      "failed",
      `storage-refusal:v1|${refusal.status}|${refusal.code}`,
    );
    return "not_deleted";
  }
  if (!Array.isArray(answer.data)) return "uncertain";
  if (answer.data.some((o) => o.name === input.path)) {
    await settleServerWrite(client, adm, "deleted", `storage-accept:v1|delete|${adm.objectHash}|1`);
    return "deleted";
  }
  // Resposta definitiva de que nada foi excluído (o objeto não estava lá).
  await settleServerWrite(client, adm, "failed", `storage-accept:v1|delete|${adm.objectHash}|0`);
  return "not_deleted";
}

export type JobAdmission =
  | { kind: "admitted"; logId: string }
  | { kind: "blocked" }
  | { kind: "unavailable" };

/**
 * Abre o registro de execução de uma tarefa agendada dentro da mesma trava da
 * barreira. "unavailable" mantém o caminho anterior (barreira desligada é o
 * estado normal e uma falha transitória não deve parar as tarefas).
 */
export async function beginScheduledJob(
  client: BarrierRpcClient,
  jobName: string,
): Promise<JobAdmission> {
  try {
    const { data, error } = await call(client, "migration_p2_job_begin", { p_job: jobName });
    const row = (data ?? {}) as { admitted?: unknown; log_id?: unknown; reason?: unknown };
    if (error) return { kind: "unavailable" };
    if (row.admitted === true && typeof row.log_id === "string")
      return { kind: "admitted", logId: row.log_id };
    if (row.admitted === false && row.reason === "barrier_active") return { kind: "blocked" };
    return { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

/**
 * Para recebimentos externos que precisam continuar gravando a entrada com
 * deduplicação: informa se o processamento (automações) pode seguir agora.
 * Sem confirmação, conserva o evento pendente.
 */
export async function inlineProcessingAllowed(client: BarrierRpcClient): Promise<boolean> {
  try {
    const { data, error } = await call(client, "migration_p2_gate");
    return error === null && data === true;
  } catch {
    return false;
  }
}

// Admissão pontual. Não comprova conclusão nem impede chamadas Auth externas.
// A revogação local de sessão permanece disponível por segurança.
export async function requireAuthAdminWrite(client: BarrierRpcClient): Promise<void> {
  try {
    const result = await call(client, "migration_p2_gate");
    if (result?.error === null && result.data === true) return;
  } catch {
    // Não propagar dados internos do provedor.
  }
  throw new Error("Operação administrativa de autenticação temporariamente indisponível.");
}

// Keep the caller's original Storage session and options, including metadata.
// The control connection only records admission and the terminal response.
export async function trackedStorageUpload<
  T extends { data: { id?: string; path?: string } | null; error: { message: string } | null },
>(
  control: BarrierRpcClient,
  bucket: string,
  path: string,
  body: ArrayBuffer | ArrayBufferView | Blob,
  replace: boolean,
  dispatch: (confirmedPath: string, payload: ArrayBuffer) => PromiseLike<T>,
  requestId: string = crypto.randomUUID(),
): Promise<T> {
  const bytes =
    body instanceof Blob
      ? await body.arrayBuffer()
      : ArrayBuffer.isView(body)
        ? new Uint8Array(new Uint8Array(body.buffer, body.byteOffset, body.byteLength)).buffer
        : body.slice(0);
  const digest = await sha256OfBytes(bytes);
  const adm = await admitServerWrite(
    control,
    requestId,
    "server_upload_12",
    replace ? "replace" : "create",
    bucket,
    path,
  );
  let result: T;
  try {
    result = await dispatch(path, bytes);
  } catch {
    throw new UploadUncertainError();
  }
  const refusal = storageRefusal(result.error);
  if (result.error && (!refusal || result.data)) throw new UploadUncertainError();
  if (!refusal && (!result.data?.id || result.data.path !== path)) throw new UploadUncertainError();
  const outcome = refusal ? "failed" : replace ? "replaced" : "completed";
  const receipt = JSON.stringify([
    adm.id,
    adm.requestId,
    adm.objectHash,
    adm.operation,
    digest,
    bytes.byteLength,
    outcome,
    refusal ?? result.data?.id,
  ]);
  if (!(await settleServerWrite(control, adm, outcome, receipt))) throw new UploadUncertainError();
  return result;
}
