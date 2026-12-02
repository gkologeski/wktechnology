import type { SupabaseClient } from "@supabase/supabase-js";
import { assertSalesArea, assertSalesRecord } from "@/lib/access-control/sales-core.server";
import { getActiveWorkspaceId } from "@/lib/access-control/enforce.server";
import { workspaceOfSource } from "@/lib/workspace-source.server";
import { isStageOfPipeline, parseStages } from "@/lib/pipelines/stage-resolve";
import { computeQualificationScore, type ScoreQuestion } from "./score";

type Entity = "lead" | "contact";
const tables = { lead: "leads", contact: "contacts" } as const;
const resource = "techsales.prospecting_qualifications";
const unavailable = () => new Error("Referência de qualificação indisponível neste contexto.");

export async function assertQualificationEntity(
  client: SupabaseClient,
  userId: string,
  entity: Entity,
  entityId: string,
  action: "view" | "update" = "view",
) {
  await assertSalesRecord(client, tables[entity], entityId, action);
  const workspaceId = await getActiveWorkspaceId(client, userId);
  if ((await workspaceOfSource(client, tables[entity], entityId)) !== workspaceId)
    throw unavailable();
  return workspaceId;
}

export async function assertQualificationRead(
  client: SupabaseClient,
  userId: string,
  entity: Entity,
  entityId: string,
) {
  await assertSalesArea(client, resource, "view");
  return assertQualificationEntity(client, userId, entity, entityId);
}

export async function loadQualificationForAction(
  client: SupabaseClient,
  userId: string,
  id: string,
) {
  await assertSalesArea(client, resource, "update");
  await assertSalesRecord(client, "prospecting_qualifications", id, "update");
  const { data, error } = await client
    .from("prospecting_qualifications")
    .select("id, workspace_id, entity, entity_id, questionnaire_id")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || !["lead", "contact"].includes(data.entity)) throw unavailable();
  const workspaceId = await assertQualificationEntity(
    client,
    userId,
    data.entity as Entity,
    data.entity_id,
  );
  if (data.workspace_id !== workspaceId) throw unavailable();
  return data;
}

export type QualificationSaveInput = {
  id?: string;
  entity: Entity;
  entity_id: string;
  questionnaire_id: string;
  activity_id?: string | null;
};

export async function prepareQualificationSave(
  client: SupabaseClient,
  userId: string,
  input: QualificationSaveInput,
) {
  await assertSalesArea(client, resource, input.id ? "update" : "create");
  const workspaceId = await assertQualificationEntity(
    client,
    userId,
    input.entity,
    input.entity_id,
  );
  if (input.id) {
    const row = await loadQualificationForAction(client, userId, input.id);
    if (
      row.entity !== input.entity ||
      row.entity_id !== input.entity_id ||
      row.questionnaire_id !== input.questionnaire_id
    )
      throw unavailable();
  }
  await assertSalesRecord(client, "prospecting_questionnaires", input.questionnaire_id, "view");
  if (
    (await workspaceOfSource(client, "prospecting_questionnaires", input.questionnaire_id)) !==
    workspaceId
  )
    throw unavailable();
  if (input.activity_id) {
    await assertSalesRecord(client, "activities", input.activity_id, "update");
    const { data, error } = await client
      .from("activities")
      .select("workspace_id, type, related_lead_id, related_contact_id")
      .eq("id", input.activity_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const related = input.entity === "lead" ? data?.related_lead_id : data?.related_contact_id;
    if (
      !data ||
      data.workspace_id !== workspaceId ||
      data.type !== "survey" ||
      related !== input.entity_id
    )
      throw unavailable();
  }
  return workspaceId;
}

export type QualificationNurtureInput = {
  lead_id: string;
  questionnaire_id?: string | null;
  qualification_id?: string | null;
  queue_id?: string | null;
  stage_id?: string | null;
  pipeline_id?: string | null;
  answers: Record<string, unknown>;
  reason?: string | null;
};

/** Resolve and authorize every branch before the first write. RLS is retained
 * for the actual operations; this preflight prevents permission-driven partial
 * results across lead, qualification, queue and cadence actions. */
export async function nurtureQualificationLead(
  client: SupabaseClient,
  userId: string,
  input: QualificationNurtureInput,
) {
  await assertSalesArea(client, resource, "update");
  const workspaceId = await assertQualificationEntity(
    client,
    userId,
    "lead",
    input.lead_id,
    "update",
  );
  if (input.qualification_id && !input.questionnaire_id) throw unavailable();
  let questions: ScoreQuestion[] = [];
  if (input.questionnaire_id) {
    await prepareQualificationSave(client, userId, {
      id: input.qualification_id ?? undefined,
      entity: "lead",
      entity_id: input.lead_id,
      questionnaire_id: input.questionnaire_id,
    });
    const { data, error } = await client
      .from("prospecting_questions")
      .select("id, type, weight, options, text_points, text_min_chars, scored")
      .eq("questionnaire_id", input.questionnaire_id)
      .eq("workspace_id", workspaceId);
    if (error) throw new Error(error.message);
    questions = (data ?? []) as unknown as ScoreQuestion[];
  }
  if (input.stage_id || input.pipeline_id) {
    const { data: lead, error: leadError } = await client
      .from("leads")
      .select("pipeline_id")
      .eq("id", input.lead_id)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (leadError) throw new Error(leadError.message);
    const pipelineId = input.pipeline_id ?? lead?.pipeline_id;
    if (!pipelineId) throw unavailable();
    await assertSalesRecord(client, "pipelines", pipelineId, "view");
    const { data, error } = await client
      .from("pipelines")
      .select("workspace_id, entity, stages")
      .eq("id", pipelineId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (
      !data ||
      data.workspace_id !== workspaceId ||
      data.entity !== "lead" ||
      (input.stage_id && !isStageOfPipeline(parseStages(data.stages), input.stage_id))
    )
      throw unavailable();
  }
  let queue: { kind: string; item_ids: string[]; nurture_cadence_id: string | null } | null = null;
  if (input.queue_id) {
    await assertSalesRecord(client, "prospecting_queues", input.queue_id, "view");
    const { data, error } = await client
      .from("prospecting_queues")
      .select("workspace_id, entity, kind, item_ids, nurture_cadence_id")
      .eq("id", input.queue_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data || data.workspace_id !== workspaceId || data.entity !== "lead") throw unavailable();
    queue = {
      kind: data.kind,
      item_ids: Array.isArray(data.item_ids) ? data.item_ids : [],
      nurture_cadence_id: data.nurture_cadence_id ?? null,
    };
    if (queue?.kind === "manual" && queue.item_ids.includes(input.lead_id))
      await assertSalesRecord(client, "prospecting_queues", input.queue_id, "update");
  }
  let cadence: { id: string; name: string; enabled: boolean } | null = null;
  let enrolled = false;
  if (queue?.nurture_cadence_id) {
    await assertSalesRecord(client, "prospecting_cadences", queue.nurture_cadence_id, "view");
    const { data, error } = await client
      .from("prospecting_cadences")
      .select("id, workspace_id, name, enabled")
      .eq("id", queue.nurture_cadence_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data || data.workspace_id !== workspaceId) throw unavailable();
    cadence = data;
    if (cadence?.enabled) {
      const { data: exists, error: existsError } = await client
        .from("prospecting_enrollments")
        .select("id")
        .eq("workspace_id", workspaceId)
        .eq("cadence_id", cadence.id)
        .eq("entity", "lead")
        .eq("entity_id", input.lead_id)
        .eq("status", "active")
        .maybeSingle();
      if (existsError) throw new Error(existsError.message);
      enrolled = Boolean(exists);
      if (!enrolled) {
        try {
          await assertSalesRecord(client, "prospecting_cadences", cadence.id, "create");
        } catch {
          await assertSalesRecord(client, "prospecting_cadences", cadence.id, "update");
        }
      }
    }
  }
  const now = new Date().toISOString();
  const leadPatch = {
    status: "nurturing",
    nurture_started_at: now,
    ...(input.stage_id ? { stage_id: input.stage_id } : {}),
    ...(input.pipeline_id ? { pipeline_id: input.pipeline_id } : {}),
  };
  const { error: leadError } = await client
    .from("leads")
    .update(leadPatch as never)
    .eq("id", input.lead_id)
    .eq("workspace_id", workspaceId);
  if (leadError) throw new Error(leadError.message);
  if (input.questionnaire_id) {
    const patch = {
      questionnaire_id: input.questionnaire_id,
      entity: "lead",
      entity_id: input.lead_id,
      answers: input.answers,
      score: computeQualificationScore(questions, input.answers),
      decision: "nurture",
      decision_reason: input.reason ?? null,
      qualified_by: userId,
      qualified_at: now,
    };
    const result = input.qualification_id
      ? await client
          .from("prospecting_qualifications")
          .update(patch as never)
          .eq("id", input.qualification_id)
          .eq("workspace_id", workspaceId)
      : await client
          .from("prospecting_qualifications")
          .insert({ ...patch, owner_id: userId, workspace_id: workspaceId } as never);
    if (result.error) throw new Error(result.error.message);
  }
  if (input.queue_id && queue?.kind === "manual" && queue.item_ids.includes(input.lead_id)) {
    const { error } = await client
      .from("prospecting_queues")
      .update({ item_ids: queue.item_ids.filter((id) => id !== input.lead_id) } as never)
      .eq("id", input.queue_id)
      .eq("workspace_id", workspaceId);
    if (error) throw new Error(error.message);
  }
  if (cadence?.enabled && !enrolled) {
    const { error } = await client.from("prospecting_enrollments").insert({
      workspace_id: workspaceId,
      cadence_id: cadence.id,
      entity: "lead",
      entity_id: input.lead_id,
      owner_id: userId,
      status: "active",
      current_step: 1,
      next_run_at: now,
      started_at: now,
      started_by: userId,
    } as never);
    if (error) throw new Error(error.message);
    enrolled = true;
  }
  return { ok: true, enrolled, cadence_name: cadence?.enabled ? cadence.name : null };
}
