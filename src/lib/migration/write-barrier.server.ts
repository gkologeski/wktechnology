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
  /** Registra que o link não chegou a ser emitido (desfecho terminal). */
  fail: () => Promise<void>;
};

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
  const { data, error } = await call(client, "migration_p2_admit", {
    p_writer: writer,
    p_operation: "create",
    p_bucket: bucket,
    p_object_hash: await sha256Hex(path),
    p_ttl_seconds: SIGNED_UPLOAD_TTL_SECONDS,
  });
  const row = (data ?? {}) as { admitted?: unknown; admission_id?: unknown; reason?: unknown };
  if (!error && row.admitted === false && row.reason === "barrier_active")
    throw new WriteBarrierClosedError();
  if (error || row.admitted !== true || typeof row.admission_id !== "string")
    throw new Error("Não foi possível preparar o envio agora. Tente novamente.");
  const id = row.admission_id;
  return {
    id,
    fail: async () => {
      try {
        await call(client, "migration_p2_complete", { p_admission: id, p_state: "failed" });
      } catch {
        // Sem desfecho registrado a admissão continua aberta e impede o selo.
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
