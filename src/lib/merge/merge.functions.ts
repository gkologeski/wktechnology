import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MERGE_CONFIG, MERGE_ENTITIES, type MergeEntity } from "@/lib/merge/merge-config";

import {
  SAME_RECORD_MESSAGE,
  assertMergeAllowed,
  mergeErrorMessage,
  resolveMergeLabels,
} from "@/lib/merge/merge.server";
import { findDuplicatePairs, type SuggestionRow } from "@/lib/merge/merge-suggestions";
import { cleanDbError } from "@/lib/projects/time-entry.shared";

type MergeRow = Record<string, string | number | boolean | null>;

const entitySchema = z.enum(MERGE_ENTITIES as [MergeEntity, ...MergeEntity[]]);

/** Pode mesclar este cadastro no workspace ativo? (admin ativo ou chave techsales.<cadastro>.merge.workspace) */
export const canMergeRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ entity: entitySchema }).parse(i))
  .handler(async ({ data, context }) => {
    try {
      await assertMergeAllowed(context.supabase, context.userId, data.entity);
      return { allowed: true };
    } catch {
      return { allowed: false };
    }
  });

/** Busca registros do mesmo cadastro (RLS do usuário) para escolher o secundário. */
export const searchMergeCandidates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({ entity: entitySchema, excludeId: z.string().uuid(), q: z.string().trim().max(120) })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    await assertMergeAllowed(context.supabase, context.userId, data.entity);
    const cfg = MERGE_CONFIG[data.entity];
    const cols = Array.from(
      new Set(["id", "stage", ...cfg.searchColumns, ...cfg.fields.map((f) => f.key)]),
    )
      .filter((c) => data.entity === "deals" || c !== "stage")
      .join(",");
    let query = context.supabase
      .from(data.entity as never)
      .select(cols)
      .is("deleted_at", null)
      .neq("id", data.excludeId)
      .limit(20);
    const term = data.q.replace(/[%,()*]/g, " ").trim();
    if (term) query = query.or(cfg.searchColumns.map((c) => `${c}.ilike.%${term}%`).join(","));
    const { data: rows, error } = await query;
    if (error) throw new Error(cleanDbError(error.message));
    return { rows: (rows ?? []) as unknown as Array<MergeRow> };
  });

/** Carrega os dois registros e o que será movido do secundário para o principal. */
export const getMergeComparison = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        entity: entitySchema,
        primaryId: z.string().uuid(),
        secondaryId: z.string().uuid(),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    await assertMergeAllowed(context.supabase, context.userId, data.entity);
    const cfg = MERGE_CONFIG[data.entity];
    const cols = Array.from(
      new Set(["id", ...cfg.searchColumns, ...cfg.fields.map((f) => f.key)]),
    ).join(",");
    const { data: rows, error } = await context.supabase
      .from(data.entity as never)
      .select(cols)
      .in("id", [data.primaryId, data.secondaryId])
      .is("deleted_at", null);
    if (error) throw new Error(cleanDbError(error.message));
    const list = (rows ?? []) as unknown as Array<MergeRow>;
    const primary = list.find((r) => r["id"] === data.primaryId);
    const secondary = list.find((r) => r["id"] === data.secondaryId);
    if (!primary || !secondary) throw new Error("Registro não encontrado ou sem acesso.");
    const { data: refs, error: pErr } = await context.supabase.rpc(
      "record_merge_preview" as never,
      {
        p_entity: data.entity,
        p_primary: data.primaryId,
        p_secondary: data.secondaryId,
      } as never,
    );
    if (pErr) throw new Error(cleanDbError(pErr.message));
    const labels = await resolveMergeLabels(context.supabase, [primary, secondary]);
    return {
      primary,
      secondary,
      labels,
      refs: (refs ?? []) as unknown as Array<{ table: string; column: string; count: number }>,
    };
  });

/** Mescla o secundário no principal (transação única no banco, com registro para desfazer). */
export const mergeRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        entity: entitySchema,
        primaryId: z.string().uuid(),
        secondaryId: z.string().uuid(),
        fields: z.array(z.string().regex(/^[a-z_]+$/)).max(40),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    if (data.primaryId === data.secondaryId) throw new Error(SAME_RECORD_MESSAGE);
    const allowed = new Set(MERGE_CONFIG[data.entity].fields.map((f) => f.key));
    if (data.fields.some((f) => !allowed.has(f))) throw new Error("Campo não pode ser mesclado.");
    await assertMergeAllowed(context.supabase, context.userId, data.entity);
    const { data: id, error } = await context.supabase.rpc(
      "record_merge_apply" as never,
      {
        p_entity: data.entity,
        p_primary: data.primaryId,
        p_secondary: data.secondaryId,
        p_fields: data.fields,
      } as never,
    );
    if (error)
      throw new Error(mergeErrorMessage(error, cleanDbError) || "Não foi possível mesclar.");
    return { mergeId: id as unknown as string };
  });

/** Desfaz uma mesclagem (até 30 dias, por quem mesclou ou admin). */
export const undoRecordMerge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ mergeId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { data: m } = await context.supabase
      .from("record_merges" as never)
      .select("entity")
      .eq("id", data.mergeId)
      .maybeSingle();
    const entity = (m as { entity?: string } | null)?.entity;
    if (!entity || !(MERGE_ENTITIES as readonly string[]).includes(entity))
      throw new Error("Mesclagem não encontrada.");
    await assertMergeAllowed(context.supabase, context.userId, entity as MergeEntity);
    const { error } = await context.supabase.rpc(
      "record_merge_undo" as never,
      {
        p_merge: data.mergeId,
      } as never,
    );
    if (error)
      throw new Error(mergeErrorMessage(error, cleanDbError) || "Não foi possível desfazer.");
    return { ok: true };
  });

/** Mesclagens recentes em que o registro é o principal (para o botão Desfazer). */
export const listRecordMerges = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ entity: entitySchema, primaryId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await assertMergeAllowed(context.supabase, context.userId, data.entity);
    const { data: rows, error } = await context.supabase
      .from("record_merges" as never)
      .select("id, secondary_id, merged_at, merged_by, undone_at")
      .eq("entity", data.entity)
      .eq("primary_id", data.primaryId)
      .is("undone_at", null)
      .order("merged_at", { ascending: false })
      .limit(10);
    if (error) throw new Error(cleanDbError(error.message));
    return {
      merges: (rows ?? []) as unknown as Array<{
        id: string;
        secondary_id: string;
        merged_at: string;
      }>,
    };
  });

/** Pares de prováveis duplicados do cadastro (leitura com RLS do usuário, registros mais recentes). */
export const listMergeSuggestions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ entity: entitySchema }).parse(i))
  .handler(async ({ data, context }) => {
    await assertMergeAllowed(context.supabase, context.userId, data.entity);
    const cfg = MERGE_CONFIG[data.entity];
    const extra =
      data.entity === "companies"
        ? ["website", "city", "state"]
        : data.entity === "deals"
          ? ["company_id", "stage", "value"]
          : [];
    const cols = Array.from(new Set(["id", "created_at", ...cfg.searchColumns, ...extra])).join(
      ",",
    );
    const PAGE = 1000;
    const MAX = 40000;
    const rows: SuggestionRow[] = [];
    for (let from = 0; from < MAX; from += PAGE) {
      let q = context.supabase
        .from(data.entity as never)
        .select(cols)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (data.entity === "companies") q = q.eq("audience" as never, "sales" as never);
      const { data: page, error } = await q;
      if (error) throw new Error(cleanDbError(error.message));
      const list = (page ?? []) as unknown as SuggestionRow[];
      rows.push(...list);
      if (list.length < PAGE) break;
    }
    const pairs = findDuplicatePairs(data.entity, rows).map((p) => ({
      a: p.a as unknown as MergeRow,
      b: p.b as unknown as MergeRow,
      reasons: p.reasons,
    }));
    return { pairs, scanned: rows.length, truncated: rows.length >= MAX };
  });

const pairSchema = z.object({
  entity: entitySchema,
  primaryId: z.string().uuid(),
  secondaryId: z.string().uuid(),
});

/** Move uma etapa de vínculos numerosos (ex.: milhares de atividades); 0 quando não resta nada. */
export const stageMergeChunk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    pairSchema.extend({ limit: z.number().int().min(1).max(1000) }).parse(i),
  )
  .handler(async ({ data, context }) => {
    if (data.primaryId === data.secondaryId) throw new Error(SAME_RECORD_MESSAGE);
    await assertMergeAllowed(context.supabase, context.userId, data.entity);
    const { data: moved, error } = await context.supabase.rpc(
      "record_merge_stage_chunk" as never,
      {
        p_entity: data.entity,
        p_primary: data.primaryId,
        p_secondary: data.secondaryId,
        p_limit: data.limit,
      } as never,
    );
    if (error) {
      const timeout = error.code === "57014" || /statement timeout/i.test(error.message);
      return { moved: 0, timeout, error: timeout ? null : mergeErrorMessage(error, cleanDbError) };
    }
    return { moved: Number(moved ?? 0), timeout: false, error: null };
  });

/** Devolve ao outro registro o que foi movido em etapas quando a mesclagem não termina. */
export const revertMergeStage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => pairSchema.parse(i))
  .handler(async ({ data, context }) => {
    await assertMergeAllowed(context.supabase, context.userId, data.entity);
    const { error } = await context.supabase.rpc(
      "record_merge_stage_revert" as never,
      { p_entity: data.entity, p_primary: data.primaryId, p_secondary: data.secondaryId } as never,
    );
    if (error) throw new Error(mergeErrorMessage(error, cleanDbError));
    return { ok: true };
  });
