import { assertSalesRecord } from "@/lib/access-control/sales-core.server";
import { recordUpdatePayload } from "@/lib/access-control/record-update-payload";
import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";
/**
 * Suíte de Prospecção — Qualificações.
 *
 * Registra as respostas do SDR/BDR ao questionário para um lead/contato,
 * calcula o score e permite decisão manual (qualificado/desqualificado/
 * nutrição/agendado) que sempre sobrepõe o score.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getActiveWorkspaceId } from "@/lib/access-control/enforce.server";
import { applyScoreContribution, getLeadIcpFit } from "@/lib/scoring/icp.server";
import { logQualificationActivity } from "@/lib/prospecting/qualification-activity.server";
import {
  computeQualificationScore,
  computeQualificationMaxScore,
  type ScoreQuestion as Question,
} from "@/lib/prospecting/score";
import { computeUnifiedLeadScore } from "@/lib/prospecting/lead-score";
import {
  assertQualificationRead,
  prepareQualificationSave,
  loadQualificationForAction,
  nurtureQualificationLead,
} from "./qualification-access.server";

const EntityEnum = z.enum(["lead", "contact"]);
const DecisionEnum = z.enum(["pending", "qualified", "disqualified", "nurture", "scheduled"]);

const QUESTION_COLUMNS = "id, type, weight, options, text_points, text_min_chars, scored";

const computeScore = computeQualificationScore;

const ENTITY_TABLE = { lead: "leads", contact: "contacts" } as const;

/**
 * Lança o score da qualificação como parcela do score do registro.
 * Idempotente por questionário: reeditar ajusta em vez de somar de novo.
 */
async function pushQualificationScore(
  supabase: Parameters<typeof applyScoreContribution>[0],
  args: {
    userId: string;
    entity: "lead" | "contact";
    entityId: string;
    questionnaireId: string;
    points: number;
    reason: string;
  },
): Promise<void> {
  try {
    await assertSalesRecord(supabase, ENTITY_TABLE[args.entity], args.entityId, "update");
    const workspaceId = await getActiveWorkspaceId(supabase, args.userId);
    await applyScoreContribution(supabase, {
      ownerId: args.userId,
      workspaceId,
      entity: ENTITY_TABLE[args.entity],
      entityId: args.entityId,
      source: "qualification",
      sourceKey: args.questionnaireId,
      points: args.points,
      reason: args.reason,
    });
  } catch (e) {
    console.error("[qualification] score contribution", e);
  }
}

/**
 * Compõe a nota unificada (0-85) do registro: questionário normalizado (até 50)
 * somado à aderência ao ICP normalizada (até 35). Falhas no ICP não bloqueiam
 * o salvamento — a parcela apenas fica zerada.
 */
async function buildUnifiedScore(
  supabase: Parameters<typeof getLeadIcpFit>[0],
  args: { entity: "lead" | "contact"; entityId: string; questions: Question[]; score: number },
) {
  const { max } = computeQualificationMaxScore(args.questions);
  let icpScore = 0;
  let icpMax = 0;
  if (args.entity === "lead") {
    try {
      const fit = await getLeadIcpFit(supabase, args.entityId);
      icpScore = Number(fit.points ?? 0);
      icpMax = Number(fit.max ?? 0);
    } catch (e) {
      console.error("[qualification] icp fit", e);
    }
  }
  return computeUnifiedLeadScore({
    questionnaireScore: args.score,
    questionnaireMax: max,
    icpScore,
    icpMax,
  });
}

export const listQualificationsForEntity = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.prospecting_qualifications", "view")])
  .inputValidator((i: unknown) =>
    z.object({ entity: EntityEnum, entity_id: z.string().uuid() }).parse(i),
  )
  .handler(async ({ context, data }) => {
    const workspaceId = await assertQualificationRead(
      context.supabase,
      context.userId,
      data.entity,
      data.entity_id,
    );
    const { data: rows, error } = await context.supabase
      .from("prospecting_qualifications")
      .select("*, questionnaire:prospecting_questionnaires(id, name, framework, pass_threshold)")
      .eq("entity", data.entity)
      .eq("entity_id", data.entity_id)
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const saveQualification = createServerFn({ method: "POST" })
  .middleware([
    requireSalesPermission("techsales.prospecting_qualifications", ["create", "update"]),
  ])
  .inputValidator((i: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        questionnaire_id: z.string().uuid(),
        entity: EntityEnum,
        entity_id: z.string().uuid(),
        answers: z.record(z.string(), z.unknown()).default({}),
        decision: DecisionEnum.optional(),
        decision_reason: z.string().max(1000).nullable().optional(),
        /** Atividade de pesquisa já existente (criada por workflow) a reaproveitar. */
        activity_id: z.string().uuid().nullable().optional(),
      })

      .parse(i),
  )
  .handler(async ({ context, data }) => {
    const workspaceId = await prepareQualificationSave(context.supabase, context.userId, data);

    const { data: qs, error: qsErr } = await context.supabase
      .from("prospecting_questions")
      .select(QUESTION_COLUMNS)
      .eq("questionnaire_id", data.questionnaire_id)
      .eq("workspace_id", workspaceId);
    if (qsErr) throw new Error(qsErr.message);
    const { data: qMeta } = await context.supabase
      .from("prospecting_questionnaires")
      .select("scoring_enabled")
      .eq("id", data.questionnaire_id)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    // Sem pontuação: score nulo e sem contribuição automática (decisão segue manual).
    const scoringOn = qMeta?.scoring_enabled !== false;
    const scoredQs = ((qs ?? []) as (Question & { scored?: boolean })[]).filter(
      (q) => scoringOn && q.scored !== false,
    ) as Question[];
    const rawScore = scoredQs.length ? computeScore(scoredQs, data.answers) : null;
    const score = rawScore ?? 0;
    const unified = await buildUnifiedScore(context.supabase, {
      entity: data.entity,
      entityId: data.entity_id,
      questions: scoredQs,
      score,
    });

    const patch = {
      owner_id: context.userId,
      workspace_id: workspaceId,
      questionnaire_id: data.questionnaire_id,
      entity: data.entity,
      entity_id: data.entity_id,
      answers: data.answers,
      score: rawScore,
      questionnaire_points: unified.questionnairePoints,
      icp_points: unified.icpPoints,
      total_score: unified.total,
      ...(data.decision
        ? {
            decision: data.decision,
            decision_reason: data.decision_reason ?? null,
            qualified_by: context.userId,
            qualified_at: new Date().toISOString(),
          }
        : {}),
    } as never;

    const decided = data.decision && data.decision !== "pending";
    // Qualificado/agendado somam o score; desqualificado/nutrição zeram a parcela.
    const contribution = data.decision === "qualified" || data.decision === "scheduled" ? score : 0;

    const afterDecision = async () => {
      if (!decided) return;
      await pushQualificationScore(context.supabase, {
        userId: context.userId,
        entity: data.entity,
        entityId: data.entity_id,
        questionnaireId: data.questionnaire_id,
        points: contribution,
        reason: "Qualificação",
      });
      let workspaceId: string | null = null;
      try {
        workspaceId = await getActiveWorkspaceId(context.supabase, context.userId);
      } catch {
        workspaceId = null;
      }
      await logQualificationActivity(context.supabase, {
        userId: context.userId,
        workspaceId,
        entity: data.entity,
        entityId: data.entity_id,
        questionnaireId: data.questionnaire_id,
        questions: (qs ?? []) as unknown as Question[],
        answers: data.answers,
        score,
        decision: data.decision as "qualified" | "disqualified" | "nurture" | "scheduled",
        decisionReason: data.decision_reason ?? null,
        activityId: data.activity_id ?? null,
      });
    };

    if (data.id) {
      const { error } = await context.supabase
        .from("prospecting_qualifications")
        .update(recordUpdatePayload(patch) as never)
        .eq("id", data.id)
        .eq("workspace_id", workspaceId);
      if (error) throw new Error(error.message);
      await afterDecision();
      return { id: data.id, score, unified };
    }
    const { data: row, error } = await context.supabase
      .from("prospecting_qualifications")
      .insert(patch)
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await afterDecision();
    return { id: row.id, score, unified };
  });

export const setDecision = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.prospecting_qualifications", "update")])
  .inputValidator((i: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        decision: DecisionEnum,
        decision_reason: z.string().max(1000).nullable().optional(),
      })
      .parse(i),
  )
  .handler(async ({ context, data }) => {
    const qualification = await loadQualificationForAction(
      context.supabase,
      context.userId,
      data.id,
    );

    const { error } = await context.supabase
      .from("prospecting_qualifications")
      .update({
        decision: data.decision,
        decision_reason: data.decision_reason ?? null,
        qualified_by: context.userId,
        qualified_at: new Date().toISOString(),
      } as never)
      .eq("id", data.id)
      .eq("workspace_id", qualification.workspace_id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Envia um lead para nutrição: marca o status, grava a decisão,
 * remove o lead da fila (se manual), e — quando houver — inscreve o lead
 * numa cadência de nutrição (definida na fila ou padrão do workspace).
 */
export const nurtureLead = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.prospecting_qualifications", "update")])
  .inputValidator((i: unknown) =>
    z
      .object({
        lead_id: z.string().uuid(),
        questionnaire_id: z.string().uuid().nullable().optional(),
        answers: z.record(z.string(), z.unknown()).default({}),
        reason: z.string().max(1000).nullable().optional(),
        queue_id: z.string().uuid().nullable().optional(),
        qualification_id: z.string().uuid().nullable().optional(),
        stage_id: z.string().nullable().optional(),
        pipeline_id: z.string().uuid().nullable().optional(),
      })
      .parse(i),
  )
  .handler(async ({ context, data }) =>
    nurtureQualificationLead(context.supabase, context.userId, data),
  );
