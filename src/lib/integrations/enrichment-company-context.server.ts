import type { SupabaseClient } from "@supabase/supabase-js";

type CompanyContext = { company_name: string | null; domain: string | null };
type EnrichmentRow = Record<string, unknown> & { id: string };

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function domain(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

async function canReadCompanyContext(client: SupabaseClient): Promise<boolean> {
  const { error } = await client.rpc("sales_area_authorize", {
    r: "techsales.companies",
    a: "view",
    t: null,
    i: null,
  });
  if (error?.code === "42501") return false;
  if (error) throw new Error(error.message);
  return true;
}

/** Caller/RLS read, once per batch; context is never written back to the contact. */
export async function loadEnrichmentCompanyContexts(
  client: SupabaseClient,
  workspaceId: string,
  rows: EnrichmentRow[],
): Promise<Map<string, CompanyContext>> {
  const ids = [
    ...new Set(
      rows
        .filter((row) => !text(row["company_name"]))
        .map((row) => text(row["company_id"]))
        .filter((id): id is string => id !== null),
    ),
  ];
  const contexts = new Map<string, CompanyContext>();
  if (!ids.length) return contexts;
  // Missing company access must not block enrichment with the contact's own identifiers.
  if (!(await canReadCompanyContext(client))) return contexts;
  const { data, error } = await client
    .from("companies")
    .select("id, workspace_id, name, legal_name, domain, website")
    .eq("workspace_id", workspaceId)
    .in("id", ids);
  if (error) throw new Error(`Falha ao consultar empresas para enriquecimento: ${error.message}`);
  for (const company of data ?? []) {
    if (company.workspace_id !== workspaceId) continue;
    contexts.set(company.id, {
      company_name: text(company.legal_name) ?? text(company.name),
      domain: domain(company.domain) ?? domain(company.website),
    });
  }
  return contexts;
}

export function enrichmentCompanyContext(
  row: EnrichmentRow,
  contexts: Map<string, CompanyContext>,
): CompanyContext {
  const directName = text(row["company_name"]);
  if (directName) return { company_name: directName, domain: null };
  const id = text(row["company_id"]);
  return (id ? contexts.get(id) : undefined) ?? { company_name: null, domain: null };
}
