import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { assertSalesArea, assertSalesRecord } from "@/lib/access-control/sales-core.server";
import { apolloRawRequest } from "./apollo-gateway.server";
import { PermissionDeniedError } from "@/lib/access-control/enforce.server";
import {
  confirmedMobile,
  isITManager,
  matchesApolloIdentity,
  matchIdentity,
  MOBILE_PILOT_ATTEMPT_LIMIT,
  MOBILE_CREDIT_PER_REQUEST,
  staffFloor,
  type Identity,
} from "./apollo-mobile-5000";

const TABLE = "apollo_mobile_5000_attempts";
const CONTACTS = "id,job_title,company_id,linkedin_url,email,mobile_phone,updated_at";
const COMPANIES = "id,size,domain,website";
const PAGE = 500;
type Status = "reserved" | "pending" | "updated" | "skipped" | "uncertain";
type Attempt = {
  contact_id: string;
  status: Status;
  request_id: string | null;
  person_id: string | null;
};
type Contact = {
  id: string;
  job_title: string | null;
  company_id: string | null;
  linkedin_url: string | null;
  email: string | null;
  mobile_phone: string | null;
  updated_at: string;
};
type Company = { id: string; size: string | null; domain: string | null; website: string | null };
type Actor = { supabase: SupabaseClient; userId: string };
type Person = {
  id?: string;
  linkedin_url?: string;
  email?: string;
  phone_numbers?: Parameters<typeof confirmedMobile>[0];
};
type ApolloResult = {
  error_code?: string;
  retry_after_seconds?: number;
  request_id?: string;
  request_id_str?: string;
  request_type?: string;
  match_confidence?: string;
  phone_enrichment?: { status?: string };
  person?: Person;
  webhook_result?: { people?: Person[] };
};

export async function assertMobileCampaignAccess(
  actor: Actor,
  deps = { resolveActiveWorkspace, assertSalesArea, env: process.env },
) {
  const w = await deps.resolveActiveWorkspace(actor.userId);
  if (!w || w !== deps.env.APOLLO_MOBILE_5000_WORKSPACE_ID)
    throw new PermissionDeniedError(["Operação indisponível neste workspace."]);
  await deps.assertSalesArea(actor.supabase, "techsales.prospecting_enrichment", "manage");
  const { data: readonly, error } = await actor.supabase.rpc("is_read_only_view");
  if (error || readonly !== false)
    throw new PermissionDeniedError(["A operação exige uma sessão normal, com edição."]);
  return w;
}

const PIN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function singleTestPin(actorId: string) {
  const parts = process.env.APOLLO_MOBILE_5000_SINGLE_TEST?.trim().split(":");
  if (!parts || parts.length !== 2 || !parts.every((p) => PIN.test(p))) return null;
  return parts[0].toLowerCase() === actorId.toLowerCase() ? parts[1].toLowerCase() : null;
}

function campaignConnection() {
  if (
    process.env.APOLLO_MOBILE_5000_SINGLE_TEST !== undefined ||
    process.env.APOLLO_MOBILE_5000_VERIFIED_CONNECTION !== "techerp" ||
    process.env.APOLLO_MOBILE_5000_VERIFIED_UNIT_MAX !== String(MOBILE_CREDIT_PER_REQUEST)
  )
    return null;
  return process.env.APOLLO_API_KEY?.trim() || null;
}

function verifiedKey(actorId: string, contactId: string) {
  // The existing reservation RPC is atomic, globally unique per contact/identity
  // and never releases its slot, even after timeout. Thus a pinned pair cannot
  // dispatch twice, even with overlapping calls or across application restarts.
  const key =
    singleTestPin(actorId) === contactId.toLowerCase()
      ? process.env.APOLLO_API_KEY?.trim()
      : campaignConnection();
  if (!key)
    throw new Error(
      "Valide a conexão do TechERP e a tarifa Apollo antes de liberar consultas pagas.",
    );
  return key;
}

const ledger = () => supabaseAdmin as unknown as SupabaseClient;
const check = (error: unknown) => {
  if (error) throw new Error("Não foi possível consultar ou gravar a operação de celulares.");
};
const digest = (id: Identity) => createHash("sha256").update(JSON.stringify(id)).digest("hex");

function contacts(db: SupabaseClient, w: string) {
  return db
    .from("contacts")
    .select(CONTACTS)
    .eq("workspace_id", w)
    .eq("audience", "sales")
    .is("deleted_at", null)
    .is("mobile_phone", null);
}
function companies(db: SupabaseClient, w: string) {
  return db.from("companies").select(COMPANIES).eq("workspace_id", w).is("deleted_at", null);
}
function eligible(c: Contact, org: Company | undefined) {
  return org && isITManager(c.job_title) && (staffFloor(org.size) ?? 0) >= 100
    ? matchIdentity(c, org)
    : null;
}

async function eligibleRecord(actor: Actor, w: string, id: string) {
  try {
    await assertSalesRecord(actor.supabase, "contacts", id, "update");
  } catch (error) {
    if (error instanceof PermissionDeniedError) return null;
    throw error;
  }
  const fields = await actor.supabase.rpc("shared_field_context");
  check(fields.error);
  if (fields.data?.workspace_id !== w) return null;
  const mode = fields.data?.rules?.["techsales.contacts"]?.mobile_phone;
  if (["readonly", "hidden", "masked"].includes(mode)) return null;
  const { data: contact, error } = await contacts(actor.supabase, w)
    .eq("id", id)
    .maybeSingle<Contact>();
  check(error);
  if (!contact?.company_id) return null;
  const cmp = await companies(actor.supabase, w)
    .eq("id", contact.company_id)
    .maybeSingle<Company>();
  check(cmp.error);
  const identity = eligible(contact, cmp.data ?? undefined);
  return identity ? { identity, updatedAt: contact.updated_at } : null;
}

export async function mobileCampaignPreview(actor: Actor) {
  const w = await assertMobileCampaignAccess(actor);
  const history = await ledger()
    .from(TABLE)
    .select("contact_id,status,identity_hash")
    .eq("workspace_id", w)
    .eq("actor_id", actor.userId);
  check(history.error);
  const all = await ledger().from(TABLE).select("slot", { count: "exact", head: true });
  check(all.error);
  const attempts = all.count;
  if (attempts === null) throw new Error("Não foi possível determinar o saldo da operação.");
  const remaining = Math.max(0, MOBILE_PILOT_ATTEMPT_LIMIT - attempts);
  const pinnedContact = singleTestPin(actor.userId);
  const singleTestEnabled = Boolean(pinnedContact && process.env.APOLLO_API_KEY?.trim());
  const past = new Set((history.data ?? []).map((r) => r.contact_id));
  const identities = new Set((history.data ?? []).map((r) => r.identity_hash));
  const candidateIds: string[] = [];
  let eligibleCount = 0;
  let cursor: string | undefined;
  for (;;) {
    let q = contacts(actor.supabase, w).not("company_id", "is", null).order("id").limit(PAGE);
    if (cursor) q = q.gt("id", cursor);
    const page = await q.returns<Contact[]>();
    check(page.error);
    const rows = page.data ?? [];
    if (!rows.length) break;
    const managers = rows.filter((r) => isITManager(r.job_title) && !past.has(r.id));
    if (managers.length) {
      const companyRows = await companies(actor.supabase, w)
        .in("id", [...new Set(managers.map((r) => r.company_id))])
        .returns<Company[]>();
      check(companyRows.error);
      const byId = new Map((companyRows.data ?? []).map((c) => [c.id, c]));
      for (const row of managers) {
        const identity = eligible(row, byId.get(row.company_id ?? ""));
        if (!identity) continue;
        const hash = digest(identity);
        if (identities.has(hash)) continue;
        identities.add(hash);
        eligibleCount++;
        if (candidateIds.length < remaining && (!pinnedContact || row.id === pinnedContact))
          candidateIds.push(row.id);
      }
    }
    cursor = rows.at(-1)?.id;
    if (rows.length < PAGE) break;
  }
  return {
    eligibleCount,
    candidateIds,
    reservedCredits: attempts * MOBILE_CREDIT_PER_REQUEST,
    singleTestEnabled,
    pendingIds: (history.data ?? [])
      .filter((a) => a.status === "pending" && (!pinnedContact || a.contact_id === pinnedContact))
      .map((a) => a.contact_id as string),
    updated: (history.data ?? []).filter((a) => a.status === "updated").length,
    uncertain: (history.data ?? []).filter(
      (a) => a.status === "uncertain" || a.status === "reserved",
    ).length,
    enabled: singleTestEnabled || campaignConnection() !== null,
  };
}

async function apollo(key: string, path: string, body?: unknown) {
  const res = await apolloRawRequest("/api/v1" + path, key, {
    method: body ? "POST" : "GET",
    body,
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  let json: ApolloResult | null = null;
  try {
    const value = JSON.parse(res.text);
    if (value && typeof value === "object" && !Array.isArray(value)) json = value as ApolloResult;
  } catch {
    /* Some provider errors return plain text; never echo it. */
  }
  return { ok: res.ok, status: res.status, json };
}

function safeProviderFailure(status: number) {
  if (status === 401 || status === 403) return "A conexão não autorizou a consulta.";
  if (status === 429) return "A Apollo limitou a frequência das consultas.";
  if (status === 402 || status === 422)
    return "A Apollo recusou a consulta; confira o plano e os créditos.";
  if (status === 400) return "A Apollo rejeitou os parâmetros da consulta.";
  return "O Apollo não confirmou uma consulta.";
}

export async function dispatchMobileCampaign(actor: Actor, contactId: string) {
  const w = await assertMobileCampaignAccess(actor);
  const key = verifiedKey(actor.userId, contactId);
  const record = await eligibleRecord(actor, w, contactId);
  if (!record) return "skipped" as const;
  const id = record.identity;
  const reserved = await ledger().rpc("reserve_apollo_mobile_5000", {
    w,
    c: contactId,
    u: actor.userId,
    identity: digest(id),
  });
  check(reserved.error);
  if (typeof reserved.data !== "number") return "skipped" as const;
  const save = (status: Status, fields = {}) =>
    ledger()
      .from(TABLE)
      .update({ status, ...fields })
      .eq("slot", reserved.data)
      .eq("status", "reserved");
  let failure = "O Apollo não confirmou uma consulta.";
  try {
    const r = await apollo(key, "/people/match", {
      ...id,
      reveal_phone_number: true,
      poll_only: true,
      reveal_personal_emails: false,
      run_waterfall_email: false,
      run_waterfall_phone: false,
    });
    if (!r.ok) {
      failure = safeProviderFailure(r.status);
      throw new Error(failure);
    }
    if (
      !r.json ||
      !["pending", "skipped", "not_attempted"].includes(r.json.phone_enrichment?.status ?? "")
    )
      throw new Error("Resposta sem status de enriquecimento reconhecido.");
    if (
      r.json.phone_enrichment?.status !== "pending" ||
      !r.json.person?.id ||
      r.json.match_confidence !== "high" ||
      !matchesApolloIdentity(id, r.json.person)
    ) {
      check((await save("skipped")).error);
      return "skipped" as const;
    }
    if (!/^-?\d{1,19}$/.test(r.json.request_id_str ?? "")) throw new Error("Protocolo incompleto.");
    check(
      (await save("pending", { request_id: r.json.request_id_str, person_id: r.json.person.id }))
        .error,
    );
    return "pending" as const;
  } catch {
    check((await save("uncertain")).error);
    throw new Error(
      `${failure} O crédito ficou reservado e a consulta não será repetida. Lote pausado.`,
    );
  }
}

export async function reconcileMobileCampaign(actor: Actor, contactId: string) {
  const w = await assertMobileCampaignAccess(actor);
  const key = verifiedKey(actor.userId, contactId);
  const state = await ledger()
    .from(TABLE)
    .select("contact_id,status,request_id,person_id")
    .eq("workspace_id", w)
    .eq("contact_id", contactId)
    .eq("actor_id", actor.userId)
    .maybeSingle<Attempt>();
  check(state.error);
  const attempt = state.data;
  if (attempt?.status !== "pending" || !attempt.request_id || !attempt.person_id)
    return "skipped" as const;
  const save = async (status: Status) => {
    check(
      (
        await ledger()
          .from(TABLE)
          .update({ status })
          .eq("workspace_id", w)
          .eq("contact_id", contactId)
          .eq("actor_id", actor.userId)
          .eq("status", "pending")
      ).error,
    );
  };
  const record = await eligibleRecord(actor, w, contactId);
  const original = await ledger()
    .from(TABLE)
    .select("identity_hash")
    .eq("workspace_id", w)
    .eq("contact_id", contactId)
    .eq("actor_id", actor.userId)
    .single<{ identity_hash: string }>();
  check(original.error);
  if (!record || original.data?.identity_hash !== digest(record.identity)) {
    await save("skipped");
    return "skipped" as const;
  }
  const reply = await apollo(key, "/webhook_result/" + encodeURIComponent(attempt.request_id));
  if (!reply.ok) {
    if (reply.status === 404 && reply.json?.error_code === "result_pending")
      return "pending" as const;
    if (
      ["request_id_unknown", "request_id_expired", "invalid_request_id"].includes(
        reply.json?.error_code ?? "",
      )
    ) {
      await save("uncertain");
      return "uncertain" as const;
    }
    throw new Error(
      "Ainda não foi possível recuperar a resposta. Nenhuma nova consulta paga foi aberta.",
    );
  }
  if (reply.json?.request_type !== "phone" || reply.json.request_id !== attempt.request_id)
    throw new Error("Resposta da Apollo não corresponde à consulta.");
  const matches = (reply.json.webhook_result?.people ?? []).filter(
    (p) => p.id === attempt.person_id,
  );
  const phone = matches.length === 1 ? confirmedMobile(matches[0].phone_numbers) : null;
  if (!phone) {
    await save("skipped");
    return "skipped" as const;
  }
  const patch = await actor.supabase.rpc("apply_apollo_mobile_5000", {
    w,
    c: contactId,
    seen_at: record.updatedAt,
    mobile: phone,
    expected_request: attempt.request_id,
  });
  check(patch.error);
  return patch.data === true ? ("updated" as const) : ("skipped" as const);
}
