import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
// Apollo.io People Enrichment via direct API (POST /api/v1/people/match)
// Docs: https://docs.apollo.io/reference/people-enrichment
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { apolloRawRequest } from "./apollo-gateway.server";

import { sourcePhone } from "@/lib/phone/phone-boundary";
type ApolloPerson = {
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  title?: string | null;
  linkedin_url?: string | null;
  phone_numbers?: { sanitized_number?: string; raw_number?: string }[];
  organization?: {
    name?: string | null;
    website_url?: string | null;
    primary_domain?: string | null;
  } | null;
};

async function apolloMatch(payload: Record<string, unknown>) {
  const key = process.env.APOLLO_API_KEY;
  if (!key)
    throw new Error("Apollo não conectado: configure a APOLLO_API_KEY na tela de integrações.");
  const res = await apolloRawRequest("/api/v1/people/match", key, {
    method: "POST",
    body: payload,
  });
  if (!res.ok) throw new Error(`Apollo erro [${res.status}]: ${res.text.slice(0, 300)}`);
  try {
    return JSON.parse(res.text) as { person?: ApolloPerson };
  } catch {
    return {} as { person?: ApolloPerson };
  }
}

function mapApolloToLead(p: ApolloPerson) {
  return {
    email: p.email ?? null,
    // Fonte externa: E.164 quando inequívoco; sem país comprovado, nada é inventado.
    phone: sourcePhone(
      p.phone_numbers?.[0]?.sanitized_number ?? p.phone_numbers?.[0]?.raw_number ?? null,
    ),
    first_name: p.first_name ?? null,
    last_name: p.last_name ?? null,
    company_name: p.organization?.name ?? null,
    job_title: p.title ?? null,
    linkedin_url: p.linkedin_url ?? null,
  };
}

const TargetSchema = z.object({
  entity: z.enum(["lead", "contact"]),
  ids: z.array(z.string().uuid()).min(1).max(500),
});

export const enrichWithApollo = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.prospecting_enrichment", "manage")])
  .inputValidator((input: unknown) => TargetSchema.parse(input))
  .handler(async ({ context, data }) => {
    const { enrichmentCompanyContext, loadEnrichmentCompanyContexts } =
      await import("./enrichment-company-context.server");
    const { recordEnrichmentJobItem } = await import("./enrichment-engine.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const table = data.entity === "lead" ? "leads" : "contacts";

    const cols =
      data.entity === "lead"
        ? "id, first_name, last_name, email, phone, company_name, job_title, linkedin_url"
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
        provider: "apollo",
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
        try {
          const r = row;
          const params: Record<string, unknown> = {};
          const company = enrichmentCompanyContext(r, companyContexts);
          if (r.linkedin_url) params.linkedin_url = r.linkedin_url;
          else if (r.email) params.email = r.email;
          else if (r.first_name && (company.company_name || company.domain)) {
            params.first_name = r.first_name;
            if (r.last_name) params.last_name = r.last_name;
            if (company.company_name) params.organization_name = company.company_name;
            if (company.domain) params.domain = company.domain;
          } else {
            failed++;
            continue;
          }
          const result = await apolloMatch(params);
          const person = result.person;
          if (!person) {
            failed++;
            continue;
          }
          credits++;
          const mapped = mapApolloToLead(person);
          const update: Record<string, unknown> = {};
          if (!r.email && mapped.email) update.email = mapped.email;
          if (!r.phone && mapped.phone) update.phone = mapped.phone;
          if (!r.job_title && mapped.job_title) update.job_title = mapped.job_title;
          if (data.entity === "lead" && !r.company_name && mapped.company_name)
            update.company_name = mapped.company_name;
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
        provider: "apollo",
        job_id: job.id,
        delta: credits,
        reason: `Enriquecimento Apollo (${succeeded} sucessos)`,
      });
    }

    return { succeeded, failed, credits };
  });
