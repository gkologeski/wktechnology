import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildUploadForm } from "@/lib/upload-form";
import { z } from "zod";

const limits = {
  "whatsapp-media": 16,
  "contract-imports": 15,
  "contract-attachments": 20,
  "ats-cvs": 20,
  "user-files": 100,
  "email-attachments": 25,
  "chat-attachments": 20,
  "bug-reports": 100,
} as const;
const schema = z
  .object({
    bucket: z.enum([
      "whatsapp-media",
      "contract-imports",
      "contract-attachments",
      "ats-cvs",
      "user-files",
      "email-attachments",
      "chat-attachments",
      "bug-reports",
    ]),
    path: z
      .string()
      .min(1)
      .max(1024)
      .refine(
        (path) =>
          !/[\\?#%]/.test(path) &&
          !Array.from(path).some((character) => character.charCodeAt(0) < 32) &&
          path.split("/").every((p) => p && p !== "." && p !== ".."),
      ),
    contentType: z
      .string()
      .max(200)
      .regex(/^[^\r\n]*$/),
  })
  .strict();

async function requireUploadScope(
  client: import("@supabase/supabase-js").SupabaseClient<
    import("@/integrations/supabase/types").Database
  >,
  bucket: string,
  path: string,
) {
  const session = await client.rpc("shared_storage_session_access", { a: "create" });
  if (session.error || session.data !== true) throw Error("Sessão sem autorização de escrita");
  const access =
    bucket === "contract-attachments"
      ? await client.rpc("contract_attachment_storage_allowed", { p_path: path, p_write: true })
      : await client.rpc("shared_storage_object_access", { b: bucket, p: path, a: "create" });
  if (access.error || access.data !== true) throw Error("Envio sem autorização");
}
const postFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((form: FormData) => {
    const raw = form.get("meta"),
      file = form.get("file");
    if (typeof raw !== "string" || raw.length > 4000 || !(file instanceof File))
      throw Error("Arquivo inválido");
    const meta = schema.parse(JSON.parse(raw));
    if (!file.size || file.size > limits[meta.bucket] * 1048576) throw Error("Tamanho inválido");
    return {
      file,
      meta,
      id: z.string().uuid().parse(form.get("upload_id")),
      hash: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(form.get("sha256")),
    };
  })
  .handler(async ({ data, context }) => {
    const { bucket, path, contentType } = data.meta;
    if (
      [
        "ats-cvs",
        "whatsapp-media",
        "contract-imports",
        "user-files",
        "email-attachments",
        "bug-reports",
      ].includes(bucket) &&
      !path.startsWith(context.userId + "/")
    )
      throw Error("Caminho inválido");
    await requireUploadScope(context.supabase, bucket, path);
    const { trackedStorageUpload, sha256OfBytes } = await import("./write-barrier.server");
    const bytes = await data.file.arrayBuffer();
    if ((await sha256OfBytes(bytes)) !== data.hash) throw Error("Conteúdo divergente");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Only the authenticated caller can create the object. No admin fallback.
    const answer = await trackedStorageUpload(
      supabaseAdmin,
      bucket,
      path,
      bytes,
      false,
      (key, payload) =>
        context.supabase.storage.from(bucket).upload(key, payload, {
          upsert: false,
          contentType: contentType || "application/octet-stream",
        }),
      data.id,
    );
    return { error: answer.error ? { message: answer.error.message } : null };
  });
export async function uploadViaSession(
  bucket: string,
  path: string,
  body: Blob,
  options: { contentType?: string; upsert: false },
) {
  const file = body instanceof File ? body : new File([body], "upload", { type: body.type });
  const data = await buildUploadForm(file, {
    bucket,
    path,
    contentType: options.contentType || body.type,
  });
  return postFile({ data });
}
