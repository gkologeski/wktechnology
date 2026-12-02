// Fraud / risk flags do ATS (Fase 3) — heurísticas simples + scan em lote.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Json } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertHrRecordAccess } from "@/lib/access-control/hr-records.server";
import { PermissionDeniedError } from "@/lib/access-control/enforce.server";
import {
  loadFraudAccess,
  requireFraudAction,
  fraudVisibleOwners,
  fraudFlagAllowed,
} from "./fraud-access.server";

type Flag = {
  candidate_id: string;
  kind: string;
  severity: "low" | "medium" | "high";
  details: NonNullable<Json>;
  owner_id: string;
  workspace_id: string;
};

export const scanCandidateFraud = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const access = await loadFraudAccess(context, "create");
    for (const action of ["view", "create", "delete"] as const)
      requireFraudAction(access, action, true);
    if (access.keys["techhire.candidates.view.workspace"] !== true) {
      throw new PermissionDeniedError(["techhire.candidates.view.workspace"]);
    }
    const workspaceId = access.workspace;
    const { data: cands, error } = await supabase
      .from("ats_candidates")
      .select("id, email, phone, cv_parsed, full_name")
      .eq("workspace_id", workspaceId)
      .limit(2000);
    if (error) throw new Error(error.message);

    const byEmail = new Map<string, string[]>();
    const byPhone = new Map<string, string[]>();
    const flags: Flag[] = [];

    for (const c of cands ?? []) {
      const e = (c.email ?? "").toLowerCase().trim();
      const p = (c.phone ?? "").replace(/\D/g, "");
      if (e) byEmail.set(e, [...(byEmail.get(e) ?? []), c.id]);
      if (p && p.length >= 8) byPhone.set(p, [...(byPhone.get(p) ?? []), c.id]);

      const cvText = JSON.stringify(c.cv_parsed ?? "").toLowerCase();
      const aiClues = ["proativo", "team player", "resultados", "comunicação", "dinâmico"].filter(
        (w) => cvText.includes(w),
      ).length;
      const hasDates = /\b(19|20)\d{2}\b/.test(cvText);
      if (cvText.length > 300 && aiClues >= 4 && !hasDates) {
        flags.push({
          owner_id: userId,
          workspace_id: workspaceId,
          candidate_id: c.id,
          kind: "ai_generated_cv",
          severity: "medium",
          details: { clues: aiClues } as NonNullable<Json>,
        });
      }
    }

    for (const [email, ids] of byEmail)
      if (ids.length > 1)
        for (const id of ids)
          flags.push({
            owner_id: userId,
            workspace_id: workspaceId,
            candidate_id: id,
            kind: "duplicate_email",
            severity: "high",
            details: { email, dup_ids: ids } as NonNullable<Json>,
          });
    for (const [phone, ids] of byPhone)
      if (ids.length > 1)
        for (const id of ids)
          flags.push({
            owner_id: userId,
            workspace_id: workspaceId,
            candidate_id: id,
            kind: "duplicate_phone",
            severity: "high",
            details: { phone, dup_ids: ids } as NonNullable<Json>,
          });

    // Recalcular flags automáticas: limpeza idempotente antes de regravar.
    // Não usa guarda de linhas afetadas porque 0 linhas é resultado válido
    // (nenhuma flag automática existente); flags manuais são preservadas.
    // RLS may narrow candidate visibility even with a workspace key. Only clean
    // flags for candidates actually recalculated, preserving unseen/unscanned rows.
    const candidateIds = (cands ?? []).map((candidate) => candidate.id);
    for (let offset = 0; offset < candidateIds.length; offset += 200) {
      const { error: deleteError } = await supabase
        .from("ats_candidate_flags")
        .delete()
        .eq("workspace_id", workspaceId)
        .in("candidate_id", candidateIds.slice(offset, offset + 200))
        .neq("kind", "manual");
      if (deleteError) throw new Error(deleteError.message);
    }
    if (flags.length > 0) {
      const { error: e2 } = await supabase.from("ats_candidate_flags").insert(flags);
      if (e2) throw new Error(e2.message);
    }
    return { flags_created: flags.length };
  });

export const listCandidateFlags = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await loadFraudAccess(context, "view");
    let query = context.supabase
      .from("ats_candidate_flags")
      .select("*, ats_candidates!inner(full_name, email)")
      .eq("workspace_id", access.workspace)
      .order("created_at", { ascending: false })
      .limit(500);
    const owners = fraudVisibleOwners(access);
    if (owners) query = query.in("owner_id", owners);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const resolveCandidateFlag = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const access = await loadFraudAccess(context, "update");
    const { data: flag, error: readError } = await context.supabase
      .from("ats_candidate_flags")
      .select("id,workspace_id,owner_id,candidate_id")
      .eq("workspace_id", access.workspace)
      .eq("id", data.id)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (
      !flag ||
      flag.workspace_id !== access.workspace ||
      !fraudFlagAllowed(access, "view", flag.owner_id) ||
      !fraudFlagAllowed(access, "update", flag.owner_id)
    ) {
      throw new PermissionDeniedError([
        "techhire.fraud_flags.update.own",
        "techhire.fraud_flags.update.team",
        "techhire.fraud_flags.update.workspace",
      ]);
    }
    await assertHrRecordAccess(context.supabase, "candidates", "view", flag.candidate_id);
    const { data: updated, error } = await context.supabase
      .from("ats_candidate_flags")
      .update({ resolved: true })
      .eq("workspace_id", access.workspace)
      .eq("id", flag.id)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error("Alerta indisponível ou sem permissão para resolver.");
    return { ok: true };
  });
