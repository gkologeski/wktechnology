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
  CONTACT_EXPORT_LIMIT,
  contactAdvancedSchema,
  validContactAdvanced,
  readContactIdBatches,
  type ContactAdvancedFilters,
} from "./contact-advanced-filters";
import { z } from "zod";

const CONTACT_EXPORT_COLUMNS =
  "id,first_name,last_name,email,phone,job_title,cargo_resumido,area_atuacao,nivel_hierarquico,lifecyclestage,created_at,updated_at";
const exportIdsSchema = z.array(z.string().uuid()).min(1).max(CONTACT_EXPORT_LIMIT);

/** Fixed projection, caller/RLS/masking, and each row's actual export scope. Never a service-client read. */
export async function contactExportRows(
  client: SupabaseClient,
  actor: string,
  workspace: string,
  inputIds: string[],
) {
  const ids = [...new Set(exportIdsSchema.parse(inputIds))];
  await assertContactFilterAccess(client, actor, workspace);
  await assertSalesArea(client, "techsales.contacts", "export");
  const capabilities = await readContactIdBatches(ids, (batch) =>
    workRpc<Array<{ id: string; can_view: boolean; can_export: boolean }>>(
      client,
      "sales_capabilities",
      { t: "contacts", ids: batch },
    ),
  );
  const allowed = new Set(
    capabilities.filter((row) => row.can_view && row.can_export).map((row) => row.id),
  );
  if (ids.some((id) => !allowed.has(id)))
    throw new Error("Registro indisponível ou sem permissão para exportar contatos.");
  const rows = await readContactIdBatches(ids, async (batch) => {
    const { data, error } = await client
      .from("contacts")
      .select(CONTACT_EXPORT_COLUMNS)
      .eq("workspace_id", workspace)
      .eq("audience", "sales")
      .in("id", batch);
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (byId.size !== ids.length || ids.some((id) => !byId.has(id)))
    throw new Error("Os contatos disponíveis mudaram. Atualize a lista antes de exportar.");
  return ids.map((id) => byId.get(id)!);
}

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

export async function searchContactsAdvancedPage(
  client: SupabaseClient,
  actor: string,
  workspace: string,
  input: ContactAdvancedFilters,
  options: { select?: string; from?: number; to?: number } = {},
): Promise<{ rows: Record<string, unknown>[]; count: number }> {
  const parsed = contactAdvancedSchema.parse(input);
  const fields = await contactFilterFields(client, actor, workspace);
  if (!parsed.groups.length || !validContactAdvanced(parsed, fields))
    throw new Error("Complete os filtros ou remova campos indisponíveis para seu acesso.");
  const from = options.from ?? 0;
  const to = options.to ?? from + 49;
  const { data, error, count } = await client
    .rpc(
      "contacts_advanced_search",
      {
        p_workspace: workspace,
        p_groups: compileAudienceGroups("contacts", parsed.groups),
        p_groups_logic: parsed.groupsLogic,
      },
      { count: "exact" },
    )
    .select(options.select ?? "id")
    .eq("audience", "sales")
    .range(from, to);
  if (error) throw new Error(error.message);
  return { rows: (data ?? []) as unknown as Record<string, unknown>[], count: count ?? 0 };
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
