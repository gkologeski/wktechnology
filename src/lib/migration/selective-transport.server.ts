// Transporte seletivo da migração P2: servidor a servidor, para um único
// destino fixo, inativo até a configuração segura. Sem rota própria, sem
// seleção livre e sem dados em log, resposta ou arquivo.
//
// Contrato com o destino (techerp-prod):
//   POST <TECHERP_PROD_TRANSFER_URL> (https, sem redirecionamento)
//   cabeçalhos: x-techerp-transfer-id, x-techerp-issued-at, x-techerp-expires-at
//               (segundos Unix, validade de 5 min), x-techerp-body-sha256,
//               x-techerp-signature = "v1=" + HMAC-SHA256(chave,
//                 "v1.<id>.<emitido>.<expira>.<sha256 do corpo>"),
//               idempotency-key = resumo do manifesto
//   corpo: { version, transfer_id, manifest_digest, issued_at, expires_at,
//            rows: [{ table, id, sha256, row_text }] }
//          sha256 = SHA-256 de row_text (to_jsonb(linha)::text na origem)
//   resposta 200/201: { transfer_id, manifest_digest, accepted_rows, signature }
//          signature = "v1=" + HMAC-SHA256(chave,
//            "v1.receipt.<id>.<manifest_digest>.<accepted_rows>")
// A chave é exclusiva deste transporte; não é chave administrativa.
import { sha256Hex, type BarrierRpcClient } from "./write-barrier.server";

export const TRANSFER_EXPECTED_ROWS = 32;
const MAX_RECEIPT_BYTES = 4096;
const REQUEST_TIMEOUT_MS = 20_000;

export type TransferOutcome =
  | { status: "closed"; reason: string }
  | { status: "accepted" | "rejected" | "uncertain"; transferId: string };

type Env = Record<string, string | undefined>;
type RpcResult = { data: unknown; error: { message: string } | null };
export type TransferDeps = {
  env: Env;
  client: BarrierRpcClient;
  fetch: typeof fetch;
};

type TransferRow = { table: string; id: string; sha256: string; row_text: string };
type Claim = {
  claimed?: unknown;
  reason?: unknown;
  transfer_id?: unknown;
  manifest_digest?: unknown;
  issued_at?: unknown;
  expires_at?: unknown;
  rows?: unknown;
};

function call(client: BarrierRpcClient, fn: string, args?: Record<string, unknown>) {
  const rpc = client.rpc as unknown as (
    name: string,
    params?: Record<string, unknown>,
  ) => PromiseLike<RpcResult>;
  return rpc.call(client, fn, args);
}

/** Destino e chave válidos, ou null: sem os dois o adaptador permanece fechado. */
export function readTransferConfig(env: Env): { url: URL; key: string } | null {
  const rawUrl = env["TECHERP_PROD_TRANSFER_URL"];
  const key = env["TECHERP_PROD_TRANSFER_SIGNING_KEY"];
  if (!rawUrl || !key || key.length < 32) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^[\d.]+$/.test(host) ||
    host.includes(":")
  )
    return null;
  return { url, key };
}

async function hmacHex(key: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message));
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function signTransfer(
  key: string,
  transferId: string,
  issuedAt: number,
  expiresAt: number,
  bodySha256: string,
) {
  return hmacHex(key, `v1.${transferId}.${issuedAt}.${expiresAt}.${bodySha256}`);
}

export function signReceipt(
  key: string,
  transferId: string,
  manifestDigest: string,
  acceptedRows: number,
) {
  return hmacHex(key, `v1.receipt.${transferId}.${manifestDigest}.${acceptedRows}`);
}

async function validRows(value: unknown): Promise<TransferRow[] | null> {
  if (!Array.isArray(value) || value.length !== TRANSFER_EXPECTED_ROWS) return null;
  const rows: TransferRow[] = [];
  for (const item of value) {
    const row = item as Partial<TransferRow> | null;
    if (
      !row ||
      typeof row.table !== "string" ||
      typeof row.id !== "string" ||
      typeof row.sha256 !== "string" ||
      typeof row.row_text !== "string" ||
      (await sha256Hex(row.row_text)) !== row.sha256
    )
      return null;
    rows.push({ table: row.table, id: row.id, sha256: row.sha256, row_text: row.row_text });
  }
  return rows;
}

async function readReceipt(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RECEIPT_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * Executa no máximo uma tentativa, e só quando: destino e chave estão
 * configurados, o manifesto está selado, o controle foi armado no banco e
 * todas as linhas ainda conferem com o manifesto. Devolve apenas o desfecho.
 */
export async function runArmedSelectiveTransfer(deps: TransferDeps): Promise<TransferOutcome> {
  const config = readTransferConfig(deps.env);
  if (!config) return { status: "closed", reason: "not_configured" };

  const claimed = await call(deps.client, "migration_p2_transfer_claim");
  if (claimed.error) return { status: "closed", reason: "claim_unavailable" };
  const claim = (claimed.data ?? {}) as Claim;
  if (claim.claimed !== true)
    return { status: "closed", reason: typeof claim.reason === "string" ? claim.reason : "closed" };

  const transferId = String(claim.transfer_id);
  const record = async (
    state: "accepted" | "rejected" | "uncertain",
    http: number | null,
    receiptDigest: string | null,
  ): Promise<TransferOutcome> => {
    try {
      await call(deps.client, "migration_p2_transfer_receipt", {
        p_transfer: transferId,
        p_state: state,
        p_http_status: http,
        p_receipt_digest: receiptDigest,
      });
    } catch {
      // Sem recibo gravado a tentativa fica aberta e bloqueia novas tentativas.
    }
    return { status: state, transferId };
  };

  const manifestDigest = claim.manifest_digest;
  const issuedAt = Number(claim.issued_at);
  const expiresAt = Number(claim.expires_at);
  const rows = await validRows(claim.rows);
  if (
    !rows ||
    typeof manifestDigest !== "string" ||
    !Number.isInteger(issuedAt) ||
    !Number.isInteger(expiresAt) ||
    expiresAt <= issuedAt
  )
    return record("rejected", null, null);

  const body = JSON.stringify({
    version: 1,
    transfer_id: transferId,
    manifest_digest: manifestDigest,
    issued_at: issuedAt,
    expires_at: expiresAt,
    rows,
  });
  const bodySha256 = await sha256Hex(body);
  const signature = await signTransfer(config.key, transferId, issuedAt, expiresAt, bodySha256);

  let response: Response;
  try {
    response = await deps.fetch(config.url.toString(), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "idempotency-key": manifestDigest,
        "x-techerp-transfer-id": transferId,
        "x-techerp-issued-at": String(issuedAt),
        "x-techerp-expires-at": String(expiresAt),
        "x-techerp-body-sha256": bodySha256,
        "x-techerp-signature": `v1=${signature}`,
      },
      body,
    });
  } catch {
    // Sem resposta não há como saber se o destino recebeu.
    return record("uncertain", null, null);
  }

  const http = response.status;
  if (response.type === "opaqueredirect" || (http >= 300 && http < 400))
    return record("rejected", http || null, null);
  if (http >= 400 && http < 500) return record("rejected", http, null);
  if (http !== 200 && http !== 201) return record("uncertain", http, null);

  const text = await readReceipt(response).catch(() => null);
  if (!text) return record("uncertain", http, null);
  let receipt: {
    transfer_id?: unknown;
    manifest_digest?: unknown;
    accepted_rows?: unknown;
    signature?: unknown;
  };
  try {
    receipt = JSON.parse(text) as typeof receipt;
  } catch {
    return record("uncertain", http, null);
  }
  const expected = `v1=${await signReceipt(config.key, transferId, manifestDigest, TRANSFER_EXPECTED_ROWS)}`;
  const ok =
    receipt.transfer_id === transferId &&
    receipt.manifest_digest === manifestDigest &&
    receipt.accepted_rows === TRANSFER_EXPECTED_ROWS &&
    typeof receipt.signature === "string" &&
    sameText(receipt.signature, expected);
  return record(ok ? "accepted" : "uncertain", http, await sha256Hex(text));
}

/** Ponto de entrada do ciclo agendado existente: nunca lança e nada devolve. */
export async function tickSelectiveTransfer(client: BarrierRpcClient): Promise<void> {
  try {
    const env = process.env as Env;
    if (!readTransferConfig(env)) return;
    const outcome = await runArmedSelectiveTransfer({ env, client, fetch });
    if (outcome.status !== "closed") console.log("[migration-p2] transfer", outcome.status);
  } catch {
    console.warn("[migration-p2] transfer attempt could not be completed");
  }
}
