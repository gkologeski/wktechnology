import {
  assertHrChildMutation,
  assertHrRecordAccess,
} from "@/lib/access-control/hr-records.server";
import { getActiveWorkspaceId } from "@/lib/access-control/enforce.server";
// Server functions para documentos de pessoas.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readUploadForm, SERVER_UPLOAD_MAX_BYTES } from "@/lib/upload-form";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireWorkspaceContext } from "@/lib/access-control/active-workspace.middleware";
import { deleteByIdGuarded } from "@/lib/db/delete-guarded";

export const PEOPLE_DOC_STATUSES = ["valid", "expiring", "expired", "missing"] as const;
export type PeopleDocStatus = (typeof PEOPLE_DOC_STATUSES)[number];

export type PeopleDocumentRow = {
  id: string;
  person_id: string;
  doc_type: string;
  doc_number: string | null;
  issued_at: string | null;
  expires_at: string | null;
  file_url: string | null;
  file_name: string | null;
  status: PeopleDocStatus;
  is_sensitive: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

const upsertSchema = z.object({
  id: z.string().uuid().nullable().optional(),
  person_id: z.string().uuid(),
  doc_type: z.string().min(1).max(60),
  doc_number: z.string().max(60).nullable().optional(),
  issued_at: z.string().nullable().optional(),
  expires_at: z.string().nullable().optional(),
  file_url: z.string().max(500).nullable().optional(),
  file_name: z.string().max(200).nullable().optional(),
  is_sensitive: z.boolean().default(true),
  notes: z.string().max(2000).nullable().optional(),
});

export const listPersonDocuments = createServerFn({ method: "POST" })
  // Leitura pelo cliente do usuário (RLS decide as linhas); exige membro ativo e workspace selecionado.
  .middleware([requireWorkspaceContext()])
  .inputValidator((i) => z.object({ person_id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("people_documents")
      .select(
        "id, person_id, doc_type, doc_number, issued_at, expires_at, file_url, file_name, status, is_sensitive, notes, created_at, updated_at",
      )
      .eq("person_id", data.person_id)
      .order("expires_at", { ascending: true, nullsFirst: false });
    if (error) throw new Error(error.message);
    return (rows ?? []) as PeopleDocumentRow[];
  });

export const upsertPersonDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => upsertSchema.parse(i))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const activeWorkspace = await getActiveWorkspaceId(supabase, userId);
    await assertHrChildMutation(supabase, "documents", data.id, data.person_id);

    // Deriva status conforme validade.
    let status: PeopleDocStatus = "valid";
    if (data.expires_at) {
      const exp = new Date(data.expires_at);
      const now = new Date();
      const in30 = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
      if (exp < now) status = "expired";
      else if (exp <= in30) status = "expiring";
    }

    const payload = {
      person_id: data.person_id,
      doc_type: data.doc_type,
      doc_number: data.doc_number ?? null,
      issued_at: data.issued_at || null,
      expires_at: data.expires_at || null,
      file_url: data.file_url && data.file_url !== "" ? data.file_url : null,
      file_name: data.file_name ?? null,
      is_sensitive: data.is_sensitive,
      notes: data.notes ?? null,
      status,
    };

    if (data.id) {
      const { data: saved, error } = await supabase
        .from("people_documents")
        .update(payload as never)
        .eq("id", data.id)
        .select("id")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!saved) throw new Error("Registro indisponível ou sem permissão para editar.");
      return { id: data.id };
    }

    // Buscar owner_id da pessoa (RLS admin-only exige o valor certo).
    const { data: person } = await supabase
      .from("people")
      .select("owner_id")
      .eq("id", data.person_id)
      .maybeSingle();
    if (!person) throw new Error("Pessoa não encontrada");
    const ownerId = (person as { owner_id: string }).owner_id;

    const { data: row, error } = await supabase
      .from("people_documents")
      .insert({
        ...payload,
        owner_id: ownerId,
        workspace_id: activeWorkspace,
        assigned_to: userId,
        created_by: userId,
      } as never)
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return { id: (row as { id: string }).id };
  });

export const deletePersonDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertHrRecordAccess(context.supabase, "documents", "delete", data.id);
    await deleteByIdGuarded(
      context.supabase,
      "people_documents",
      data.id,
      "Você não tem permissão para excluir este documento.",
    );
    return { ok: true };
  });

export const listPersonTimeline = createServerFn({ method: "POST" })
  // Leitura pelo cliente do usuário (RLS decide as linhas); exige membro ativo e workspace selecionado.
  .middleware([requireWorkspaceContext()])
  .inputValidator((i) =>
    z
      .object({ person_id: z.string().uuid(), limit: z.number().int().min(1).max(200).default(50) })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("people_events")
      .select("id, person_id, event_type, title, description, metadata, actor_id, created_at")
      .eq("person_id", data.person_id)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) throw new Error(error.message);
    return (rows ?? []) as Array<{
      id: string;
      person_id: string;
      event_type: string;
      title: string;
      description: string | null;
      metadata: Record<string, string | number | boolean | null>;
      actor_id: string | null;
      created_at: string;
    }>;
  });

// --- Storage: envio pelo servidor e link assinado só para leitura ---------

const DocumentUploadMeta = z.object({
  person_id: z.string().uuid(),
  document_id: z.string().uuid().nullable().optional(),
  file_name: z.string().min(1).max(200),
});

/** Envia o arquivo do documento pelo servidor; o navegador não recebe link de escrita. */
export const createDocumentUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: FormData) => readUploadForm(i, DocumentUploadMeta, SERVER_UPLOAD_MAX_BYTES))
  .handler(async ({ data, context }) => {
    const { checkUploadWindow } = await import("@/lib/upload-window.server");
    checkUploadWindow();
    const meta = data.meta;
    if (meta.document_id) {
      await assertHrRecordAccess(context.supabase, "documents", "update", meta.document_id);
      const doc = await context.supabase
        .from("people_documents")
        .select("person_id")
        .eq("id", meta.document_id)
        .maybeSingle();
      if (doc.error) throw new Error(doc.error.message);
      if (!doc.data || doc.data.person_id !== meta.person_id)
        throw new Error("O documento não pertence à pessoa informada.");
    } else {
      await assertHrRecordAccess(context.supabase, "person_documents", "create", meta.person_id);
    }
    const { supabase } = context;
    const { data: person, error: perr } = await supabase
      .from("people")
      .select("owner_id")
      .eq("id", meta.person_id)
      .maybeSingle();
    if (perr) throw new Error(perr.message);
    if (!person) throw new Error("Pessoa não encontrada");
    const ownerId = (person as { owner_id: string }).owner_id;

    // Sanitiza filename.
    const safe = meta.file_name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-160);
    const key = `${ownerId}/${meta.person_id}/${data.uploadId}-${safe}`;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    checkUploadWindow();
    const { provenStorageUpload } = await import("@/lib/migration/write-barrier.server");
    await provenStorageUpload(supabaseAdmin, {
      writer: "people_signed_url",
      bucket: "people-documents",
      path: key,
      requestId: data.uploadId,
      bytes: await data.file.arrayBuffer(),
      contentType: data.file.type || "application/octet-stream",
      expectedSha256: data.sha256,
    });
    return { path: key };
  });

export const getDocumentDownloadUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertHrRecordAccess(context.supabase, "documents", "view", data.id);
    const { data: doc, error } = await context.supabase
      .from("people_documents")
      .select("file_url, owner_id, person_id")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const d = doc as { file_url: string | null; owner_id: string | null; person_id: string } | null;
    const path = d?.file_url;
    if (!d || !path) throw new Error("Documento sem arquivo");
    const { data: person } = await context.supabase
      .from("people")
      .select("owner_id")
      .eq("id", d.person_id)
      .maybeSingle();
    const owners = [d.owner_id, (person as { owner_id: string } | null)?.owner_id].filter(Boolean);
    const [seg1, seg2] = path.split("/");
    if (path.includes("..") || seg2 !== d.person_id || !owners.includes(seg1))
      throw new Error("Arquivo do documento inválido.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: signed, error: sErr } = await supabaseAdmin.storage
      .from("people-documents")
      .createSignedUrl(path, 300);
    if (sErr) throw new Error(sErr.message);
    // Força Content-Disposition: inline para permitir visualização no navegador
    // (arquivos podem ter sido enviados com disposition=attachment como metadado).
    const inlineUrl = signed.signedUrl.includes("response-content-disposition=")
      ? signed.signedUrl
      : signed.signedUrl +
        (signed.signedUrl.includes("?") ? "&" : "?") +
        "response-content-disposition=inline";
    return { url: inlineUrl };
  });

// --- Listagem global de documentos a vencer ---------------------------------

export type ExpiringDocumentRow = {
  id: string;
  owner_id: string;
  person_id: string;
  person_name: string;
  person_photo_url: string | null;
  doc_type: string;
  doc_number: string | null;
  expires_at: string | null;
  status: PeopleDocStatus;
  file_url: string | null;
  file_name: string | null;
  updated_at: string;
  days_left: number | null;
};

export const listExpiringDocuments = createServerFn({ method: "POST" })
  // Leitura pelo cliente do usuário (RLS decide as linhas); exige membro ativo e workspace selecionado.
  .middleware([requireWorkspaceContext()])
  .inputValidator((i) =>
    z
      .object({
        status: z.enum(["all", "expired", "expiring"]).default("all"),
        limit: z.number().int().min(1).max(500).default(200),
      })
      .parse(i ?? {}),
  )
  .handler(async ({ data, context }) => {
    let q = context.supabase
      .from("people_documents_expiring")
      .select(
        "id, owner_id, person_id, person_name, person_photo_url, doc_type, doc_number, expires_at, status, file_url, file_name, updated_at, days_left",
      )
      .order("expires_at", { ascending: true })
      .limit(data.limit);
    if (data.status !== "all") q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return (rows ?? []) as ExpiringDocumentRow[];
  });
