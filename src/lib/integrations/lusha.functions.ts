import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
// Lusha API v2 (https://docs.lusha.com/apis/openapi.md)
// GET /v2/person — single contact (by email/linkedinUrl/personId or name+company)
// POST /v2/person — bulk up to 100
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { sourcePhone } from "@/lib/phone/phone-boundary";
const LUSHA_BASE = "https://api.lusha.com";

async function lushaPerson(input: {
  email: unknown;
  linkedin_url: unknown;
  first_name: unknown;
  last_name: unknown;
  company_name: string | null;
}) {
  const key = process.env.LUSHA_API_KEY;
  if (!key)
    throw new Error("Lusha não conectado: configure a LUSHA_API_KEY na tela de integrações.");
  const url = new URL(`${LUSHA_BASE}/v2/person`);
  if (typeof input.linkedin_url === "string" && input.linkedin_url)
    url.searchParams.set("linkedinUrl", input.linkedin_url);
  else if (typeof input.email === "string" && input.email)
    url.searchParams.set("email", input.email);
  else if (typeof input.first_name === "string" && input.first_name && input.company_name) {
    url.searchParams.set("firstName", input.first_name);
    if (typeof input.last_name === "string" && input.last_name)
      url.searchParams.set("lastName", input.last_name);
    url.searchParams.set("companyName", input.company_name);
  } else return {};
  const res = await fetch(url, { headers: { api_key: key, accept: "application/json" } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Lusha erro [${res.status}]: ${JSON.stringify(data).slice(0, 300)}`);
  return data;
}

const Schema = z.object({
  entity: z.enum(["lead", "contact"]),
  ids: z.array(z.string().uuid()).min(1).max(500),
});

type LushaPerson = {
  data?: {
    contact?: {
      emailAddresses?: { email?: string }[];
      phoneNumbers?: { number?: string }[];
      jobTitle?: string;
      firstName?: string;
      lastName?: string;
    };
    company?: { name?: string; domain?: string };
  };
};

export const enrichWithLusha = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.prospecting_enrichment", "manage")])
  .inputValidator((input: unknown) => Schema.parse(input))
  .handler(async ({ context, data }) => {
    const { enrichmentCompanyContext, loadEnrichmentCompanyContexts } =
      await import("./enrichment-company-context.server");
    const { recordEnrichmentJobItem } = await import("./enrichment-engine.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const table = data.entity === "lead" ? "leads" : "contacts";

    const cols =
      data.entity === "lead"
        ? "id, first_name, last_name, email, phone, company_name, linkedin_url"
        : "id, first_name, last_name, email, phone, job_title, linkedin_url, company_name, company_id";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: rows, error } = await (supabase as any)
      .from(table)
      .select(cols)
      .eq("workspace_id", workspaceId)
      .in("id", data.ids);
    if (error) throw new Error(error.message);
    const rowList = (rows ?? []) as Array<Record<string, unknown> & { id: string }>;
    const companyContexts = await loadEnrichmentCompanyContexts(supabase, workspaceId, rowList);

    const { data: job, error: jobErr } = await supabase
      .from("enrichment_jobs")
      .insert({
        owner_id: userId,
        workspace_id: workspaceId,
        provider: "lusha",
        kind: "enrich",
        entity: data.entity,
        status: "running",
        total: rows?.length ?? 0,
        started_at: new Date().toISOString(),
        scope: { ids: data.ids } as never,
      })
      .select("id")
      .single();
    if (jobErr || !job) {
      throw new Error(jobErr?.message ?? "Falha ao iniciar o lote de enriquecimento.");
    }

    let succeeded = 0,
      failed = 0,
      credits = 0;
    try {
      for (const row of rowList) {
        const r = row;
        try {
          const company = enrichmentCompanyContext(r, companyContexts);
          if (!r.email && !r.linkedin_url && !(r.first_name && company.company_name)) {
            failed++;
            continue;
          }
          const result = (await lushaPerson({
            email: r.email,
            linkedin_url: r.linkedin_url,
            first_name: r.first_name,
            last_name: r.last_name,
            company_name: company.company_name,
          })) as LushaPerson;
          const c = result.data?.contact;
          if (!c) {
            failed++;
            continue;
          }
          credits++;
          const update: Record<string, unknown> = {};
          if (!r.phone && c.phoneNumbers?.[0]?.number)
            update.phone = sourcePhone(c.phoneNumbers[0].number);
          if (data.entity === "contact" && !r.job_title && c.jobTitle)
            update.job_title = c.jobTitle;
          if (data.entity === "lead" && !r.company_name && result.data?.company?.name)
            update.company_name = result.data.company.name;
          if (data.entity === "contact") update.enriched_at = new Date().toISOString();
          if (Object.keys(update).length > 0) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const { error: upErr } = await (supabase as any)
              .from(table)
              .update(update)
              .eq("id", row.id);
            if (upErr) throw new Error(upErr.message);
          }
          const itemRes = await recordEnrichmentJobItem(supabase, {
            job_id: job.id,
            entity_id: row.id,
            status: "ok",
            before: r,
            after: { ...r, ...update },
          });
          if (!itemRes.ok) {
            failed++;
          } else {
            succeeded++;
          }
        } catch (e) {
          failed++;
          await recordEnrichmentJobItem(supabase, {
            job_id: job.id,
            entity_id: row.id,
            status: "error",
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    } catch (fatalErr) {
      const msg = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
      try {
        await supabase
          .from("enrichment_jobs")
          .update({
            status: "failed",
            processed: succeeded + failed,
            succeeded,
            failed,
            credits_used: credits,
            error: msg.slice(0, 500),
            finished_at: new Date().toISOString(),
          })
          .eq("id", job.id);
      } catch {
        // Preserva o erro original ao finalizar o lote interrompido.
      }
      throw fatalErr;
    }

    await supabase
      .from("enrichment_jobs")
      .update({
        status: failed === 0 ? "done" : succeeded === 0 ? "failed" : "partial",
        processed: succeeded + failed,
        succeeded,
        failed,
        credits_used: credits,
        finished_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    if (credits > 0) {
      await supabase.from("credit_ledger").insert({
        owner_id: userId,
        workspace_id: workspaceId,
        provider: "lusha",
        job_id: job.id,
        delta: credits,
        reason: `Enriquecimento Lusha (${succeeded} sucessos)`,
      });
    }
    return { succeeded, failed, credits };
  });
