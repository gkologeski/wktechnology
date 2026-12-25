// Barreira de escrita temporária da migração P2 (desligada por padrão).
// O servidor só pede admissão e registra o desfecho; ligar, desligar, selar e
// consultar ficam em funções privadas do banco, fora do alcance do aplicativo.
// Nada aqui grava ou registra caminho, nome de arquivo ou conteúdo: o objeto é
// identificado apenas pelo SHA-256 do caminho.

/** Validade de um link assinado de envio no armazenamento (2 horas). */
export const SIGNED_UPLOAD_TTL_SECONDS = 2 * 60 * 60;

export const SIGNED_UPLOAD_WRITERS = [
  "media_signed_url",
  "meetings_signed_url",
  "people_signed_url",
  "proposals_signed_url",
  "sdr_signed_url",
] as const;
export type SignedUploadWriter = (typeof SIGNED_UPLOAD_WRITERS)[number];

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

export type WriteAdmission = {
  id: string;
  /**
   * O link não foi emitido. Só vira desfecho terminal quando o serviço de
   * armazenamento recusou explicitamente o pedido do servidor (comprovante);
   * queda de rede, tempo esgotado ou resposta ambígua não provam nada: a
   * admissão continua aberta e impede o selo. Devolve se o desfecho foi gravado.
   */
  fail: (error: unknown) => Promise<boolean>;
};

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

/**
 * Pede admissão antes de emitir um link assinado de envio. Falha fechada: sem
 * resposta válida do banco, o link não é emitido.
 */
export async function admitSignedUpload(
  client: BarrierRpcClient,
  writer: SignedUploadWriter,
  bucket: string,
  path: string,
): Promise<WriteAdmission> {
  const objectHash = await sha256Hex(path);
  const requestId = crypto.randomUUID();
  const { data, error } = await call(client, "migration_p2_admit", {
    p_writer: writer,
    p_operation: "create",
    p_bucket: bucket,
    p_object_hash: objectHash,
    p_ttl_seconds: SIGNED_UPLOAD_TTL_SECONDS,
  });
  const row = (data ?? {}) as {
    admitted?: unknown;
    admission_id?: unknown;
    reason?: unknown;
    version?: unknown;
  };
  if (!error && row.admitted === false && row.reason === "barrier_active")
    throw new WriteBarrierClosedError();
  if (
    error ||
    row.admitted !== true ||
    typeof row.admission_id !== "string" ||
    typeof row.version !== "number"
  )
    throw new Error("Não foi possível preparar o envio agora. Tente novamente.");
  const id = row.admission_id;
  const version = row.version;
  return {
    id,
    fail: async (cause) => {
      const refusal = storageRefusal(cause);
      if (!refusal) return false;
      try {
        // O comprovante guarda só o resumo da recusa (status e código), nunca a mensagem.
        const proof = await call(client, "migration_p2_upload_proof", {
          p_admission: id,
          p_request: requestId,
          p_writer: writer,
          p_operation: "create",
          p_bucket: bucket,
          p_object_hash: objectHash,
          p_barrier_version: version,
          p_outcome: "failed",
          p_receipt_sha256: await sha256Hex(`storage-refusal:v1|${refusal.status}|${refusal.code}`),
        });
        if (proof.error || (proof.data as { recorded?: unknown } | null)?.recorded !== true)
          return false;
        const done = await call(client, "migration_p2_complete", {
          p_admission: id,
          p_state: "failed",
        });
        return !done.error && done.data === true;
      } catch {
        // Sem comprovante gravado a admissão continua aberta e impede o selo.
        return false;
      }
    },
  };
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
 * Em caso de falha da consulta, segue como antes.
 */
export async function inlineProcessingAllowed(client: BarrierRpcClient): Promise<boolean> {
  try {
    const { data, error } = await call(client, "migration_p2_gate");
    return error ? true : data !== false;
  } catch {
    return true;
  }
}
