import { assertSalesRecord, assertSalesArea } from "@/lib/access-control/sales-core.server";
// Engine de enriquecimento (Apollo / Lusha) — provê:
// - Provedores normalizados (apolloMatch, lushaMatch) → EnrichedPerson
// - runEnrichmentBatch(): aplica em massa com modes (fill_empty | overwrite),
//   suporte a dry-run e cascade de múltiplos provedores.
// É importado por server fns; não roda em código de cliente.
import type { SupabaseClient } from "@supabase/supabase-js";
import { apolloPhoneWebhookUrl } from "./apollo-enrich.server";
import { canAutoReplacePhoto } from "@/lib/people/person-photo";
import {
  enrichmentCompanyContext,
  loadEnrichmentCompanyContexts,
} from "./enrichment-company-context.server";

export type EnrichProvider = "apollo" | "lusha";
export type EnrichEntity = "lead" | "contact";
export type EnrichMode = "fill_empty" | "overwrite";

export type EnrichedPerson = {
  email?: string | null;
  phone?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  job_title?: string | null;
  company_name?: string | null;
  linkedin_url?: string | null;
  /** Id da pessoa na Apollo, usado para correlacionar o telefone entregue depois. */
  apollo_person_id?: string | null;
  /** A Apollo foi instruída a entregar o telefone via webhook. */
  phone_reveal_requested?: boolean;
  /** Foto de perfil (LinkedIn) devolvida pelo provedor. */
  photo_url?: string | null;
};

import { apolloRawRequest } from "./apollo-gateway.server";
import { sourcePhone } from "@/lib/phone/phone-boundary";
const LUSHA_BASE = "https://api.lusha.com";

type ApolloPerson = {
  id?: string | null;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  title?: string | null;
  linkedin_url?: string | null;
  photo_url?: string | null;
  phone_numbers?: { sanitized_number?: string; raw_number?: string }[];
  organization?: { name?: string | null; primary_domain?: string | null } | null;
};

export async function apolloMatch(input: {
  domain?: string | null;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  company_name?: string | null;
  linkedin_url?: string | null;
}): Promise<EnrichedPerson | null> {
  const key = process.env.APOLLO_API_KEY;
  if (!key) throw new Error("Apollo não conectado: configure APOLLO_API_KEY em Integrações.");

  const params: Record<string, unknown> = {
    reveal_personal_emails: true,
  };
  // `reveal_phone_number` exige `webhook_url` na Apollo; sem webhook válido o
  // match segue sem revelação de telefone em vez de falhar com erro 400.
  const phoneWebhook = apolloPhoneWebhookUrl();
  if (phoneWebhook) {
    params.reveal_phone_number = true;
    params.webhook_url = phoneWebhook;
  }

  if (input.linkedin_url) params.linkedin_url = input.linkedin_url;
  else if (input.email) params.email = input.email;
  else if (input.first_name && (input.company_name || input.domain)) {
    params.first_name = input.first_name;
    if (input.last_name) params.last_name = input.last_name;
    if (input.company_name) params.organization_name = input.company_name;
    if (input.domain) params.domain = input.domain;
  } else {
    return null;
  }

  const res = await apolloRawRequest("/api/v1/people/match", key, {
    method: "POST",
    body: params,
  });
  if (!res.ok) throw new Error(`Apollo erro [${res.status}]: ${res.text.slice(0, 300)}`);
  let body: { person?: ApolloPerson } = {};
  try {
    body = JSON.parse(res.text) as { person?: ApolloPerson };
  } catch {
    body = {};
  }
  const p = body.person;
  if (!p) return null;
  return {
    email: p.email ?? null,
    phone: sourcePhone(
      p.phone_numbers?.[0]?.sanitized_number ?? p.phone_numbers?.[0]?.raw_number ?? null,
    ),
    first_name: p.first_name ?? null,
    last_name: p.last_name ?? null,
    job_title: p.title ?? null,
    company_name: p.organization?.name ?? null,
    linkedin_url: p.linkedin_url ?? null,
    apollo_person_id: p.id ?? null,
    photo_url: p.photo_url ?? null,
    phone_reveal_requested: !!phoneWebhook,
  };
}

type LushaResp = {
  data?: {
    contact?: {
      emailAddresses?: { email?: string }[];
      phoneNumbers?: { number?: string }[];
      jobTitle?: string;
      firstName?: string;
      lastName?: string;
      linkedinUrl?: string;
    };
    company?: { name?: string };
  };
};

export async function lushaMatch(input: {
  email?: string | null;
  linkedin_url?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  company_name?: string | null;
}): Promise<EnrichedPerson | null> {
  const key = process.env.LUSHA_API_KEY;
  if (!key) throw new Error("Lusha não conectado: configure LUSHA_API_KEY em Integrações.");

  const url = new URL(`${LUSHA_BASE}/v2/person`);
  if (input.linkedin_url) url.searchParams.set("linkedinUrl", input.linkedin_url);
  else if (input.email) url.searchParams.set("email", input.email);
  else if (input.first_name && input.company_name) {
    url.searchParams.set("firstName", input.first_name);
    if (input.last_name) url.searchParams.set("lastName", input.last_name);
    url.searchParams.set("companyName", input.company_name);
  } else {
    return null;
  }
  const res = await fetch(url, { headers: { api_key: key, accept: "application/json" } });
  const body = (await res.json().catch(() => ({}))) as LushaResp;
  if (!res.ok) throw new Error(`Lusha erro [${res.status}]: ${JSON.stringify(body).slice(0, 300)}`);
  const c = body.data?.contact;
  if (!c) return null;
  return {
    email: c.emailAddresses?.[0]?.email ?? null,
    phone: sourcePhone(c.phoneNumbers?.[0]?.number ?? null),
    first_name: c.firstName ?? null,
    last_name: c.lastName ?? null,
    job_title: c.jobTitle ?? null,
    company_name: body.data?.company?.name ?? null,
    linkedin_url: c.linkedinUrl ?? null,
  };
}

const PROVIDER_FN: Record<EnrichProvider, typeof apolloMatch> = {
  apollo: apolloMatch,
  lusha: lushaMatch,
};

// Campos atualizáveis por entidade.
const UPDATABLE_FIELDS: Record<EnrichEntity, (keyof EnrichedPerson)[]> = {
  lead: ["email", "phone", "first_name", "last_name", "company_name", "job_title", "linkedin_url"],
  contact: ["email", "phone", "first_name", "last_name", "job_title", "linkedin_url"],
};

function computeUpdate(
  before: Record<string, unknown>,
  enriched: EnrichedPerson,
  entity: EnrichEntity,
  mode: EnrichMode,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of UPDATABLE_FIELDS[entity]) {
    const newVal = enriched[f];
    if (newVal == null || newVal === "") continue;
    const oldVal = before[f as string];
    if (mode === "fill_empty" && oldVal) continue;
    if (oldVal === newVal) continue;
    out[f as string] = newVal;
  }
  return out;
}

export interface RunBatchOpts {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>;
  ownerId: string;
  workspaceId: string;
  providers: EnrichProvider[]; // ordem do cascade
  entity: EnrichEntity;
  ids: string[];
  mode: EnrichMode;
  dryRun: boolean;
}

export interface RunBatchResult {
  jobIds: string[];
  succeeded: number;
  failed: number;
  unchanged: number;
  creditsUsed: number;
  /** Telefones pedidos à Apollo que chegarão depois, em segundo plano. */
  phonePending: number;
  dryRun: boolean;
  preview?: Array<{
    entity_id: string;
    provider: EnrichProvider | null;
    update: Record<string, string | number | boolean | null>;
  }>;
}

export type EnrichmentJobItemPayload = {
  job_id: string;
  entity_id: string;
  status: "ok" | "error";
  before?: unknown;
  after?: unknown;
  error?: string | null;
};

/**
 * Grava um item de histórico de enriquecimento verificando tanto retorno `{ error }`
 * quanto exceções lançadas pelo cliente autenticado com mutações verificadas.
 * Nunca lança erro não tratado para não interromper o restante do lote.
 */
export async function recordEnrichmentJobItem(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  payload: EnrichmentJobItemPayload,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { error } = await supabase.from("enrichment_job_items").insert(payload as never);
    if (error) {
      return { ok: false, error: error.message || "Falha ao registrar item do enriquecimento." };
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function runEnrichmentBatch(opts: RunBatchOpts): Promise<RunBatchResult> {
  const { supabase, ownerId, workspaceId, providers, entity, ids, mode, dryRun } = opts;
  if (!workspaceId) throw new Error("Enriquecimento sem empresa de origem.");
  const table = entity === "lead" ? "leads" : "contacts";

  const cols =
    entity === "lead"
      ? "id, workspace_id, first_name, last_name, email, phone, company_name, job_title, linkedin_url, photo_url, photo_source"
      : "id, workspace_id, first_name, last_name, email, phone, job_title, linkedin_url, company_name, company_id, photo_url, photo_source";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: rows, error } = await (supabase as any)
    .from(table)
    .select(cols)
    .eq("workspace_id", workspaceId)
    .in("id", ids);
  if (error) throw new Error(error.message);
  const rowList = (rows ?? []) as Array<Record<string, unknown> & { id: string }>;
  const companyContexts = await loadEnrichmentCompanyContexts(supabase, workspaceId, rowList);

  // 1 job por provider (mantém histórico segmentado)
  const jobIds: string[] = [];
  const jobByProvider: Record<string, string> = {};
  if (!dryRun) {
    for (const p of providers) {
      const { data: job, error: jobErr } = await supabase
        .from("enrichment_jobs")
        .insert({
          owner_id: ownerId,
          workspace_id: workspaceId,
          provider: p,
          kind: "enrich",
          entity,
          status: "running",
          total: rowList.length,
          started_at: new Date().toISOString(),
          scope: { ids, mode } as never,
        })
        .select("id")
        .single();
      if (jobErr || !job) {
        throw new Error(jobErr?.message ?? "Falha ao iniciar o lote de enriquecimento.");
      }
      if (job) {
        jobIds.push(job.id);
        jobByProvider[p] = job.id;
      }
    }
  }

  let succeeded = 0,
    failed = 0,
    unchanged = 0,
    credits = 0,
    phonePending = 0;
  const perJobCounts: Record<string, { ok: number; ko: number; cr: number }> = {};
  const preview: RunBatchResult["preview"] = [];

  try {
    for (const row of rowList) {
      let matchedProvider: EnrichProvider | null = null;
      let finalUpdate: Record<string, unknown> = {};
      let lastError: string | null = null;
      let currentBefore: Record<string, unknown> = { ...row };
      let remotePhoto: string | null = null;

      for (const provider of providers) {
        try {
          await assertSalesArea(supabase, "techsales.prospecting_enrichment", "manage");
          await assertSalesRecord(supabase, table, row.id, dryRun ? "view" : "update");
          const fn = PROVIDER_FN[provider];
          const enriched = await fn({
            ...enrichmentCompanyContext({ ...currentBefore, id: row.id }, companyContexts),
            email: currentBefore.email as string | null,
            first_name: currentBefore.first_name as string | null,
            last_name: currentBefore.last_name as string | null,
            linkedin_url: currentBefore.linkedin_url as string | null,
          });
          if (!enriched) {
            perJobCounts[jobByProvider[provider]] ??= { ok: 0, ko: 0, cr: 0 };
            perJobCounts[jobByProvider[provider]].ko++;
            continue;
          }
          const update = computeUpdate(currentBefore, enriched, entity, mode);
          if (!remotePhoto && enriched.photo_url) remotePhoto = enriched.photo_url;
          // Telefone pedido à Apollo chega depois via webhook: registra o destino
          // para o número ser gravado no contato/lead quando for entregue.
          if (
            !dryRun &&
            provider === "apollo" &&
            enriched.phone_reveal_requested &&
            !currentBefore.phone &&
            !update.phone &&
            typeof row.workspace_id === "string"
          ) {
            const { registerApolloPhoneReveals } = await import("./apollo-phone-reveal.server");
            phonePending += await registerApolloPhoneReveals(
              [{ workspaceId: row.workspace_id, entityType: entity, entityId: row.id }],
              {
                apolloPersonId: enriched.apollo_person_id,
                linkedinUrl: enriched.linkedin_url ?? (currentBefore.linkedin_url as string | null),
                email: enriched.email ?? (currentBefore.email as string | null),
                signal: "bulk_enrich",
              },
            );
          }
          const j = jobByProvider[provider];
          perJobCounts[j] ??= { ok: 0, ko: 0, cr: 0 };
          if (Object.keys(update).length === 0) {
            matchedProvider ??= provider;
            perJobCounts[j].ok++;
            perJobCounts[j].cr++;
            credits++;
            continue;
          }
          // merge para cascade: campos novos disponíveis para o próximo provider
          finalUpdate = { ...finalUpdate, ...update };
          currentBefore = { ...currentBefore, ...update };
          matchedProvider = provider;
          perJobCounts[j].cr++;
          credits++;
          if (!dryRun && j) {
            const itemRes = await recordEnrichmentJobItem(supabase, {
              job_id: j,
              entity_id: row.id,
              status: "ok",
              before: row,
              after: { ...row, ...update },
            });
            if (!itemRes.ok) {
              lastError = itemRes.error;
              perJobCounts[j].ko++;
            } else {
              perJobCounts[j].ok++;
            }
          } else {
            perJobCounts[j].ok++;
          }
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
          const j = jobByProvider[provider];
          if (j && !dryRun) {
            await recordEnrichmentJobItem(supabase, {
              job_id: j,
              entity_id: row.id,
              status: "error",
              error: lastError,
            });
          }
          perJobCounts[j] ??= { ok: 0, ko: 0, cr: 0 };
          perJobCounts[j].ko++;
        }
      }

      // Foto do LinkedIn: só preenche quando não houver foto manual (nunca a substitui).
      if (
        remotePhoto &&
        canAutoReplacePhoto(row.photo_source as string | null) &&
        (mode === "overwrite" || !row.photo_url)
      ) {
        if (dryRun) {
          finalUpdate.photo_url = remotePhoto;
        } else if (typeof row.workspace_id === "string") {
          const { applyLinkedinPhoto } = await import("@/lib/people/person-photo.server");
          await applyLinkedinPhoto(supabase, row.workspace_id, entity, row.id, remotePhoto);
        }
      }

      if (Object.keys(finalUpdate).length > 0) {
        if (!dryRun) {
          let updateError: string | null = null;
          const rowPatch =
            entity === "contact"
              ? { ...finalUpdate, enriched_at: new Date().toISOString() }
              : finalUpdate;
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const { error: rowUpdateErr } = await (supabase as any)
              .from(table)
              .update(rowPatch)
              .eq("id", row.id);
            if (rowUpdateErr) updateError = rowUpdateErr.message;
          } catch (e) {
            updateError = e instanceof Error ? e.message : String(e);
          }
          if (updateError) {
            failed++;
            const j = matchedProvider ? jobByProvider[matchedProvider] : jobIds[0];
            if (j) {
              perJobCounts[j] ??= { ok: 0, ko: 0, cr: 0 };
              if (perJobCounts[j].ok > 0) perJobCounts[j].ok--;
              perJobCounts[j].ko++;
              await recordEnrichmentJobItem(supabase, {
                job_id: j,
                entity_id: row.id,
                status: "error",
                error: updateError,
              });
            }
          } else {
            succeeded++;
          }
        } else {
          succeeded++;
        }
      } else if (matchedProvider) {
        if (!dryRun && entity === "contact") {
          let stampError: string | null = null;
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const { error: rowUpdateErr } = await (supabase as any)
              .from(table)
              .update({ enriched_at: new Date().toISOString() })
              .eq("id", row.id);
            if (rowUpdateErr) stampError = rowUpdateErr.message;
          } catch (e) {
            stampError = e instanceof Error ? e.message : String(e);
          }
          if (stampError) {
            failed++;
            const j = jobByProvider[matchedProvider] ?? jobIds[0];
            if (j) {
              perJobCounts[j] ??= { ok: 0, ko: 0, cr: 0 };
              if (perJobCounts[j].ok > 0) perJobCounts[j].ok--;
              perJobCounts[j].ko++;
              await recordEnrichmentJobItem(supabase, {
                job_id: j,
                entity_id: row.id,
                status: "error",
                error: stampError,
              });
            }
          } else {
            unchanged++;
          }
        } else {
          unchanged++;
        }
      } else if (lastError) {
        failed++;
      } else {
        failed++;
      }
      preview.push({
        entity_id: row.id,
        provider: matchedProvider,
        update: finalUpdate as Record<string, string | number | boolean | null>,
      });
    }
  } catch (fatalErr) {
    if (!dryRun) {
      const msg = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
      for (const jobId of Object.values(jobByProvider)) {
        const c = perJobCounts[jobId] ?? { ok: 0, ko: 0, cr: 0 };
        try {
          await supabase
            .from("enrichment_jobs")
            .update({
              status: "failed",
              processed: c.ok + c.ko,
              succeeded: c.ok,
              failed: c.ko,
              credits_used: c.cr,
              error: msg.slice(0, 500),
              finished_at: new Date().toISOString(),
            })
            .eq("id", jobId);
        } catch {
          // Preserva o erro original ao finalizar o lote interrompido.
        }
      }
    }
    throw fatalErr;
  }

  if (!dryRun) {
    for (const [provider, jobId] of Object.entries(jobByProvider)) {
      const c = perJobCounts[jobId] ?? { ok: 0, ko: 0, cr: 0 };
      await supabase
        .from("enrichment_jobs")
        .update({
          status: c.ko === 0 ? "done" : c.ok === 0 ? "failed" : "partial",
          processed: c.ok + c.ko,
          succeeded: c.ok,
          failed: c.ko,
          credits_used: c.cr,
          finished_at: new Date().toISOString(),
        })
        .eq("id", jobId);
      if (c.cr > 0) {
        await supabase.from("credit_ledger").insert({
          owner_id: ownerId,
          workspace_id: workspaceId,
          provider,
          job_id: jobId,
          delta: c.cr,
          reason: `Enriquecimento ${provider} (${c.ok} sucessos)`,
        });
      }
    }
  }

  return {
    jobIds,
    succeeded,
    failed,
    unchanged,
    creditsUsed: credits,
    phonePending,
    dryRun,
    preview: dryRun ? preview : undefined,
  };
}
