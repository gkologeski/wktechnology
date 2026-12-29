import { verifyTechnicalFiles } from "./technical-files.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Json } from "@/integrations/supabase/types";
import {
  assertSalesArea,
  assertSalesRecord,
  assertSalesReferences,
} from "@/lib/access-control/sales-core.server";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { assertPermission } from "@/lib/access-control/enforce.server";
import { STANDALONE_ENTRY_PERMISSIONS } from "@/lib/sales/standalone-entry";
import { DEFAULT_VALIDITY_DAYS } from "@/lib/contracts/contract-terms-defaults";
import { buildProposalDraft } from "./proposal-draft.server";
import { parseVisualDesign } from "./visual-design";
import { composeProposalServiceScope } from "./proposal-service-scope-renderer";
import {
  proposalDraftSaveSchema,
  type ProposalDraftSaveInput,
  type ProposalDraftSaveResult,
} from "./proposal-draft-save.types";

const CONFLICT = "A proposta mudou desde a abertura. Reabra o assistente antes de salvar.";

function mergeScopeVariables(existing: unknown, data: ProposalDraftSaveInput): Json {
  const variables =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? { ...(existing as Record<string, Json | undefined>) }
      : {};
  if (data.serviceScope != null) variables.service_scope = data.serviceScope as Json;
  if (data.technicalFiles !== undefined) {
    if (data.technicalFiles.length) variables.technical_files = data.technicalFiles;
    else delete variables.technical_files;
  }
  verifyTechnicalFiles(variables);
  delete variables.__standalone_entry;
  // A one-use command, consumed by the database and never retained in the document.
  if (data.source.dealId && data.standaloneReason)
    variables.__standalone_entry = { reason: data.standaloneReason };
  // These are untrusted commands, consumed only after the database validates the
  // actual request, author, source and permissions. They never persist as provenance.
  if (data.technicalScopeReference) variables.technical_scope_apply = data.technicalScopeReference;
  if (data.technicalScopeCommercialCompletion)
    variables.technical_scope_commercial_completion = data.technicalScopeCommercialCompletion;
  return variables;
}

/** One user/RLS write stores the complete draft, including its structured scope. */
export async function saveProposalDraftAtomic(
  client: SupabaseClient,
  userId: string,
  input: ProposalDraftSaveInput,
): Promise<ProposalDraftSaveResult> {
  const data = proposalDraftSaveSchema.parse(input);
  const editing = !!data.source.proposalId;
  await assertSalesArea(client, "techsales.proposals", editing ? "update" : "create");
  const workspaceId = await resolveActiveWorkspace(userId);
  if (data.source.dealId)
    await assertPermission(client, userId, workspaceId, STANDALONE_ENTRY_PERMISSIONS.proposal);
  await assertSalesReferences(client, {
    proposals: data.source.proposalId,
    quotes: data.source.quoteId,
    deals: data.source.dealId,
  });
  if (data.source.proposalId)
    await assertSalesRecord(client, "proposals", data.source.proposalId, "update");

  const built = await buildProposalDraft(client, data.source);
  if (built.reused) {
    await assertSalesRecord(client, "proposals", built.existingId, "view");
    const { data: existing, error } = await client
      .from("proposals")
      .select("id,version")
      .eq("id", built.existingId)
      .eq("workspace_id", workspaceId)
      .single();
    if (error) throw new Error(error.message);
    return { id: existing.id, reused: true, version: existing.version };
  }
  const draft = built.draft;
  if (editing && draft.version !== data.expectedVersion) throw new Error(CONFLICT);
  const selectingTemplate = data.proposalTemplateId !== draft.proposal_template_id;
  const convertingScope =
    data.serviceScope != null &&
    JSON.stringify(data.serviceScope) !== JSON.stringify(draft.service_scope);
  if (
    data.proposalTemplateId &&
    (selectingTemplate || convertingScope) &&
    !draft.eligible_sales_template_ids?.includes(data.proposalTemplateId)
  ) {
    throw new Error(
      "Modelo indisponível para proposta de venda ao cliente. Use modelos de compra de fornecedora no contrato de compra.",
    );
  }
  // Sales users may choose only the active legal entities offered by the same
  // workspace picker. This limited privileged read follows the exact action gate.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: entity, error: entityError } = await supabaseAdmin
    .from("legal_entities")
    .select("id")
    .eq("id", data.legalEntityId)
    .eq("workspace_id", workspaceId)
    .eq("active", true)
    .maybeSingle();
  if (entityError) throw new Error(entityError.message);
  if (!entity) throw new Error("Escolha uma empresa emissora ativa deste workspace.");
  const design = data.designJson == null ? null : parseVisualDesign(data.designJson);
  const composed = composeProposalServiceScope(
    data.body,
    design,
    data.serviceScope ?? draft.service_scope,
  );
  if (new TextEncoder().encode(composed.body).length > 500_000)
    throw new Error("O conteúdo com o escopo ultrapassa o limite de 500 KB da proposta.");
  const patch = {
    title: data.title,
    body: data.body,
    design_json: design as unknown as Json | null,
    total_amount: data.totalAmount,
    currency: data.currency,
    expires_at: data.expiresAt,
    assigned_to: data.assignedTo,
    proposal_template_id: data.proposalTemplateId,
    legal_entity_id: data.legalEntityId,
    installments_count: data.installmentsCount,
    installments_due_day: data.installmentsDueDay,
    validity_days: data.validityDays ?? draft.validity_days ?? DEFAULT_VALIDITY_DAYS,
    payment_method: data.paymentMethod,
    payment_notes: data.paymentNotes?.trim() || null,
    payment_terms: (data.paymentTerms ?? {}) as Json,
    variables: mergeScopeVariables(draft.variables, data),
  };

  if (data.source.proposalId) {
    const { data: saved, error } = await client
      .from("proposals")
      .update(patch)
      .eq("id", data.source.proposalId)
      .eq("workspace_id", workspaceId)
      .eq("version", data.expectedVersion!)
      .eq("locked", false)
      .in("status", ["draft", "in_review", "approved"])
      .select("id,version")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!saved) throw new Error(CONFLICT);
    return { id: saved.id, reused: false, version: saved.version };
  }

  const { data: saved, error } = await client
    .from("proposals")
    .insert({
      ...patch,
      workspace_id: workspaceId,
      owner_id: userId,
      deal_id: draft.deal_id,
      quote_id: draft.quote_id,
      company_id: draft.company_id,
      contact_id: draft.contact_id,
    })
    .select("id,version")
    .single();
  if (error) throw new Error(error.message);
  return { id: saved.id, reused: false, version: saved.version };
}
