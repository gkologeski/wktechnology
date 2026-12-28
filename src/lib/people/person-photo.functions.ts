import { getActiveWorkspaceId } from "@/lib/access-control/enforce.server";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function requirePhotoScope(
  client: import("@supabase/supabase-js").SupabaseClient<
    import("@/integrations/supabase/types").Database
  >,
  table: "contacts" | "leads",
  id: string,
) {
  const result = await client.rpc("sales_record_access", { t: table, i: id, a: "update" });
  if (result.error || result.data !== true) throw Error("Edição de foto não autorizada");
}
const entitySchema = z.enum(["contact", "lead"]);

/** URLs assinadas das fotos dos registros visíveis ao usuário (RLS). */
export const getPersonPhotoUrls = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        contactIds: z.array(z.string().uuid()).max(500),
        leadIds: z.array(z.string().uuid()).max(500),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { PERSON_PHOTO_BUCKET } = await import("./person-photo");
    const workspace = await getActiveWorkspaceId(context.supabase, context.userId);
    const paths: Array<{ key: string; path: string }> = [];
    for (const [table, entity, ids] of [
      ["contacts", "contact", data.contactIds],
      ["leads", "lead", data.leadIds],
    ] as const) {
      if (!ids.length) continue;
      const { data: rows, error } = await context.supabase
        .from(table)
        .select("id, photo_url")
        .eq("workspace_id", workspace)
        .in("id", ids)
        .not("photo_url", "is", null);
      if (error) throw new Error(error.message);
      for (const r of rows ?? []) {
        if (r.photo_url?.startsWith(workspace + "/") && !r.photo_url.includes(".."))
          paths.push({ key: `${entity}:${r.id}`, path: r.photo_url });
      }
    }
    if (!paths.length) return {} as Record<string, string>;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: signed, error } = await supabaseAdmin.storage
      .from(PERSON_PHOTO_BUCKET)
      .createSignedUrls(
        paths.map((p) => p.path),
        3600,
      );
    if (error) throw new Error(error.message);
    const out: Record<string, string> = {};
    signed?.forEach((s, i) => {
      if (s.signedUrl) out[paths[i].key] = s.signedUrl;
    });
    return out;
  });

/** Envia (dataUrl) ou remove (null) a foto manual de um Contato/Lead. */
export const setPersonPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        entity: entitySchema,
        id: z.string().uuid(),
        dataUrl: z.string().max(3_000_000).nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { PERSON_PHOTO_BUCKET, PERSON_PHOTO_MAX_BYTES, isAcceptedPhotoType, photoPath } =
      await import("./person-photo");
    const table = data.entity === "contact" ? "contacts" : "leads";
    await requirePhotoScope(context.supabase, table, data.id);
    const { data: row, error } = await context.supabase
      .from(table)
      .select("id, workspace_id, photo_url")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row?.workspace_id) throw new Error("Registro não encontrado.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let path: string | null = null;
    if (data.dataUrl) {
      const m = /^data:([^;]+);base64,(.+)$/.exec(data.dataUrl);
      if (!m || !isAcceptedPhotoType(m[1])) throw new Error("Formato de imagem não suportado.");
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.byteLength > PERSON_PHOTO_MAX_BYTES) throw new Error("A imagem passa de 2 MB.");
      path = photoPath(row.workspace_id, data.entity, `${data.id}-${crypto.randomUUID()}`, "webp");
      // Valida a permissão de edição antes de gravar o arquivo (RLS: 0 linhas = negado).
      const probe = await context.supabase
        .from(table)
        .update({ photo_updated_at: new Date().toISOString() })
        .eq("id", data.id)
        .select("id");
      if (probe.error) throw new Error(probe.error.message);
      if (!probe.data?.length) throw new Error("Você não tem permissão para editar este registro.");
      const { trackedStorageUpload } = await import("@/lib/migration/write-barrier.server");
      const up = await trackedStorageUpload(
        supabaseAdmin,
        PERSON_PHOTO_BUCKET,
        path,
        bytes,
        Boolean(row.photo_url),
        (confirmedPath, payload) =>
          supabaseAdmin.storage
            .from(PERSON_PHOTO_BUCKET)
            .upload(confirmedPath, payload, { contentType: m[1], upsert: false }),
      );
      if (up.error) throw new Error(up.error.message);
    }

    const { data: updated, error: upErr } = await context.supabase
      .from(table)
      .update({
        photo_url: path,
        photo_source: path ? "manual" : null,
        photo_updated_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .select("id");
    if (upErr) throw new Error(upErr.message);
    if (!updated?.length) throw new Error("Você não tem permissão para editar este registro.");
    // Desvincular ou substituir preserva a versão anterior e fotos compartilhadas.
    return { ok: true, path };
  });
