// Formulário de envio de arquivo ao servidor (seguro para o navegador).
// O navegador nunca recebe link de escrita no armazenamento: manda o arquivo
// para a função de servidor do fluxo, com um identificador único do envio e o
// SHA-256 do conteúdo para conferência de integridade.
import type { z } from "zod";

export const UPLOAD_MEGABYTE = 1024 * 1024;
/**
 * Maior arquivo aceito num envio pelo servidor. O servidor mantém o arquivo
 * inteiro em memória para conferir e repassar; acima disso o envio é recusado.
 */
export const SERVER_UPLOAD_MAX_BYTES = 20 * UPLOAD_MEGABYTE;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/i;

async function digestHex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Monta o envio: um identificador novo por tentativa, resumo do conteúdo e dados do fluxo. */
export async function buildUploadForm(file: File, meta: Record<string, unknown>) {
  const form = new FormData();
  form.set("upload_id", crypto.randomUUID());
  form.set("sha256", await digestHex(await file.arrayBuffer()));
  form.set("meta", JSON.stringify(meta));
  form.set("file", file, file.name);
  return form;
}

export type UploadFormInput<T> = { uploadId: string; sha256: string; file: File; meta: T };

/** Valida o envio recebido. O tamanho é o medido no arquivo, não o declarado. */
export function readUploadForm<T>(
  input: unknown,
  schema: z.ZodType<T>,
  maxBytes: number,
): UploadFormInput<T> {
  if (!(input instanceof FormData)) throw new Error("Envio de arquivo inválido.");
  const uploadId = input.get("upload_id");
  const sha256 = input.get("sha256");
  const rawMeta = input.get("meta");
  const file = input.get("file");
  if (typeof uploadId !== "string" || !UUID.test(uploadId))
    throw new Error("Identificador do envio inválido.");
  if (typeof sha256 !== "string" || !SHA256.test(sha256))
    throw new Error("Conferência de integridade ausente.");
  if (typeof rawMeta !== "string" || rawMeta.length > 4000)
    throw new Error("Envio de arquivo inválido.");
  if (!(file instanceof File)) throw new Error("Nenhum arquivo recebido.");
  const limit = Math.min(maxBytes, SERVER_UPLOAD_MAX_BYTES);
  if (file.size < 1) throw new Error("O arquivo está vazio.");
  if (file.size > limit)
    throw new Error(`Arquivo acima de ${Math.floor(limit / UPLOAD_MEGABYTE)} MB.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawMeta);
  } catch {
    throw new Error("Envio de arquivo inválido.");
  }
  return {
    uploadId: uploadId.toLowerCase(),
    sha256: sha256.toLowerCase(),
    file,
    meta: schema.parse(parsed),
  };
}
