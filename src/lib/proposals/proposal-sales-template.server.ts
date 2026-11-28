import type { SupabaseClient } from "@supabase/supabase-js";
import { assertSalesAnyArea, assertSalesRecord } from "@/lib/access-control/sales-core.server";

type TemplateLink = { id: string; contract_template_id: string | null };

/**
 * RLS supplies the selectable proposal catalogue. Contract audience is a bounded
 * metadata lookup; it never grants access to contract models or their contents.
 * A hidden current template may be retained only through its authorized proposal.
 */
export async function listEligibleSalesTemplateIds(
  client: SupabaseClient,
  workspaceId: string,
  currentProposalId?: string,
): Promise<string[]> {
  await assertSalesAnyArea(client, "techsales.proposals", ["create", "update"]);
  let currentTemplateId: string | null = null;
  if (currentProposalId) {
    await assertSalesRecord(client, "proposals", currentProposalId, "update");
    const { data: proposal, error } = await client
      .from("proposals")
      .select("proposal_template_id")
      .eq("id", currentProposalId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!proposal) throw new Error("Proposta indisponível neste workspace.");
    currentTemplateId = proposal.proposal_template_id;
  }
  const { data: visible, error } = await client
    .from("proposal_templates")
    .select("id,contract_template_id")
    .eq("workspace_id", workspaceId);
  // Catalogue access is optional for a manually authored proposal. An explicit
  // SQL read denial yields no new choices; transport/schema failures still fail.
  if (error && error.code !== "42501") throw new Error(error.message);
  const templates = [...(error ? [] : (visible ?? []))] as TemplateLink[];

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  if (currentTemplateId && !templates.some((template) => template.id === currentTemplateId)) {
    // This ID came from a proposal read under the user's RLS and update gate.
    const { data: current, error: currentError } = await supabaseAdmin
      .from("proposal_templates")
      .select("id,contract_template_id")
      .eq("id", currentTemplateId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (currentError) throw new Error(currentError.message);
    if (current) templates.push(current);
  }
  const linkedIds = [
    ...new Set(
      templates
        .map((template) => template.contract_template_id)
        .filter((id): id is string => id !== null),
    ),
  ];
  const providerIds = new Set<string>();
  if (linkedIds.length) {
    const { data: contracts, error: contractError } = await supabaseAdmin
      .from("contract_templates")
      .select("id,role")
      .eq("workspace_id", workspaceId)
      .in("id", linkedIds);
    if (contractError) throw new Error(contractError.message);
    for (const contract of contracts ?? []) {
      if (contract.role === "provider") providerIds.add(contract.id);
    }
  }
  return templates
    .filter(
      (template) =>
        template.contract_template_id === null || providerIds.has(template.contract_template_id),
    )
    .map((template) => template.id);
}
