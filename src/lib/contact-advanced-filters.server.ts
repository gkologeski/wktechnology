import type { SupabaseClient } from "@supabase/supabase-js";
import { assertSalesArea } from "./access-control/sales-core.server";
import { workRpc } from "./access-control/work-core.server";
import { loadServerFilterFields } from "./whatsapp/campaign-audience.server";
import { compileAudienceGroups } from "./whatsapp/campaign-audience-query";
import { toLabel } from "./entity-fields-meta";
import {
  CUSTOM_FIELD_PREFIX,
  distinctValues,
  isSuggestField,
  type AudienceBase,
} from "./whatsapp/campaign-audience";
import {
  CONTACT_ADVANCED_LIMIT,
  contactAdvancedSchema,
  validContactAdvanced,
  type ContactAdvancedFilters,
} from "./contact-advanced-filters";

/** Caller context only: no service client, no platform-admin membership bypass. */
export async function assertContactFilterAccess(
  client: SupabaseClient,
  actor: string,
  workspace: string,
) {
  const ctx = await workRpc<{ workspace?: string; actor?: string }>(
    client,
    "work_access_context",
    {},
  );
  if (!ctx.workspace || ctx.workspace !== workspace || ctx.actor !== actor)
    throw new Error("Membro ativo e workspace selecionado são obrigatórios.");
  await assertSalesArea(client, "techsales.contacts", "view");
  return ctx.workspace;
}

export async function contactFilterFields(
  client: SupabaseClient,
  actor: string,
  workspace: string,
) {
  await assertContactFilterAccess(client, actor, workspace);
  const fields = await loadServerFilterFields(client, workspace, actor);
  for (const entity of ["contacts", "companies", "leads", "deals"] as AudienceBase[]) {
    if (entity !== "contacts") {
      try {
        await assertSalesArea(client, `techsales.${entity}`, "view");
      } catch {
        fields[entity] = [];
        continue;
      }
    }
    fields[entity] = fields[entity].map((f) => ({
      ...f,
      label: f.label === f.column ? toLabel(f.column, entity) : f.label,
    }));
  }
  return fields;
}

export async function resolveContactFilterIds(
  client: SupabaseClient,
  actor: string,
  workspace: string,
  input: ContactAdvancedFilters,
): Promise<string[]> {
  const parsed = contactAdvancedSchema.parse(input);
  const fields = await contactFilterFields(client, actor, workspace);
  if (!parsed.groups.length || !validContactAdvanced(parsed, fields))
    throw new Error("Complete os filtros ou remova campos indisponíveis para seu acesso.");
  const ids = await workRpc<string[]>(client, "wa_campaign_audience_ids", {
    p_workspace: workspace,
    p_base: "contacts",
    p_groups: compileAudienceGroups("contacts", parsed.groups),
    p_groups_logic: parsed.groupsLogic,
    p_limit: CONTACT_ADVANCED_LIMIT + 1,
  });
  if (ids.length > CONTACT_ADVANCED_LIMIT)
    throw new Error(
      "Os filtros avançados encontraram mais de 5.000 contatos. Refine os critérios para continuar sem cortar resultados.",
    );
  return ids;
}

export async function contactFilterSuggestions(
  client: SupabaseClient,
  actor: string,
  workspace: string,
  input: { entity: AudienceBase; column: string; search?: string },
) {
  const fields = await contactFilterFields(client, actor, workspace);
  if (!isSuggestField(input.entity, input.column, fields)) throw new Error("Campo não permitido.");
  const custom = input.column.startsWith(CUSTOM_FIELD_PREFIX);
  const rows = await workRpc<unknown[]>(client, "whatsapp_campaign_filter_values", {
    p_entity: input.entity,
    p_workspace: workspace,
    p_column: custom ? "custom_fields" : input.column,
    p_custom_key: custom ? input.column.slice(CUSTOM_FIELD_PREFIX.length) : null,
    p_search: (input.search ?? "").replace(/[%_,()]/g, " ").trim() || null,
    p_limit: 200,
  });
  return distinctValues(rows.map((r) => (r && typeof r === "object" ? Object.values(r)[0] : r)));
}
