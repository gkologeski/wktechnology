import { assertSalesRecord } from "@/lib/access-control/sales-core.server";
import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";
import { workspaceOfSource } from "@/lib/workspace-source.server";
import { CANONICAL_APP_ORIGIN } from "@/lib/platform-domains";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isValidProposalToken } from "@/lib/proposals/proposal-pdf-rules";
import { deleteByIdGuarded } from "@/lib/db/delete-guarded";

type LineForTotals = {
  quantity: number | string | null;
  unit_price: number | string | null;
  discount_pct?: number | string | null;
  discount_amount?: number | string | null;
  discount_type?: string | null;
  tax_rate?: number | string | null;
  billing_model?: string | null;
  percent?: number | string | null;
  percent_base_amount?: number | string | null;
};

type PublicQuoteItem = {
  id: string;
  name: string;
  description: string | null;
  quantity: number;
  unit_price: number;
  discount_pct: number;
  discount_amount: number;
  discount_type: string;
  tax_rate: number;
  billing_model: string | null;
  percent: number | null;
  percent_base_amount: number | null;
  seniority: string | null;
  unit: string | null;
  service_name: string | null;
  preset_name: string | null;
};

function nn(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

// Mirror of frontend `lineGross` in lib/catalog/billing-model.ts: respects the
// billing model (fixed value, percent of a base, or quantity × unit price).
function lineGrossServer(li: LineForTotals) {
  const model = li.billing_model ?? "per_unit";
  if (model === "fixed") return nn(li.unit_price);
  if (model === "percent_of_base") {
    return nn(li.quantity) * nn(li.percent_base_amount) * (nn(li.percent) / 100);
  }
  return nn(li.quantity) * nn(li.unit_price);
}

// Mirror of frontend `lineDiscount` in components/deals/use-line-items.ts.
// When discount_type === 'amount', discount_amount is the discount for the
// whole line (not per unit), capped at the gross line total.
function lineDiscountServer(li: LineForTotals) {
  const gross = lineGrossServer(li);
  if ((li.discount_type ?? "pct") === "amount") {
    return Math.min(Math.max(nn(li.discount_amount), 0), gross);
  }
  return gross * (nn(li.discount_pct) / 100);
}

function recompute(items: LineForTotals[]) {
  let subtotal = 0,
    discount = 0,
    tax = 0,
    total = 0;
  for (const li of items) {
    const sub = lineGrossServer(li);
    const disc = lineDiscountServer(li);
    const base = sub - disc;
    const tx = base * (nn(li.tax_rate) / 100);
    subtotal += sub;
    discount += disc;
    tax += tx;
    total += base + tx;
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  return { subtotal: r(subtotal), discount_total: r(discount), tax_total: r(tax), total: r(total) };
}

// ============= AUTH =============

export const listQuotes = createServerFn({ method: "GET" })
  .middleware([requireSalesPermission("techsales.quotes", "view")])
  .handler(async ({ context }) => {
    const { supabase } = context;
    const { data, error } = await supabase
      .from("quotes")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    return data ?? [];
  });

export const listDealQuotes = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.quotes", "view")])
  .inputValidator((input) => z.object({ dealId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { data: rows, error } = await supabase
      .from("quotes")
      .select("*")
      .eq("deal_id", data.dealId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return rows ?? [];
  });

/** Internal preview: caller RLS, no token lookup and no public view counter mutation. */
export const getQuotePreview = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.quotes", "view")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertSalesRecord(context.supabase, "quotes", data.id, "view");
    const { data: quote, error } = await context.supabase
      .from("quotes")
      .select("*")
      .eq("id", data.id)
      .single();
    if (error) throw error;
    const { data: items, error: itemsError } = await context.supabase
      .from("quote_line_items")
      .select("*")
      .eq("quote_id", quote.id)
      .eq("workspace_id", quote.workspace_id)
      .order("position");
    if (itemsError) throw itemsError;
    return { quote, items: items ?? [] };
  });

export const createQuoteFromDeal = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.quotes", "create")])
  .inputValidator((input) =>
    z
      .object({
        dealId: z.string().uuid(),
        title: z.string().max(255).optional(),
        validUntil: z.string().optional(),
        notes: z.string().max(5000).optional(),
        terms: z.string().max(10000).optional(),
        templateId: z.string().uuid().nullable().optional(),
        legalEntityId: z.string().uuid().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: deal, error: dErr } = await supabase
      .from("deals")
      .select("id, name, currency, company_id, primary_contact_id, owner_id")
      .eq("id", data.dealId)
      .maybeSingle();
    if (dErr || !deal) throw new Error("Negócio não encontrado");
    const workspaceId = await workspaceOfSource(supabase, "deals", data.dealId);

    const { data: lines, error: lErr } = await supabase
      .from("deal_line_items")
      .select("*")
      .eq("deal_id", data.dealId)
      .eq("workspace_id", workspaceId)
      .order("position");
    if (lErr) throw lErr;
    if (!lines || lines.length === 0) throw new Error("Adicione itens ao negócio primeiro.");

    const totals = recompute(lines);
    const yearMonth = new Date().toISOString().slice(0, 7).replace("-", "");
    const num = `Q-${yearMonth}-${Math.floor(Math.random() * 9000 + 1000)}`;

    // Sem contato principal no negócio, usa o único contato associado quando houver exatamente um.
    let resolvedContactId: string | null = deal.primary_contact_id ?? null;
    if (!resolvedContactId) {
      const { data: linkedContacts } = await supabase
        .from("deal_contacts")
        .select("contact_id")
        .eq("deal_id", data.dealId)
        .limit(2);
      const ids = (linkedContacts ?? [])
        .map((r) => (r as { contact_id?: string | null }).contact_id)
        .filter((cid): cid is string => Boolean(cid));
      if (ids.length === 1) resolvedContactId = ids[0]!;
    }

    // Quando templateId não vier, usa o modelo padrão do workspace (se houver).
    let templateId: string | null = data.templateId ?? null;
    if (templateId === null && data.templateId === undefined) {
      const { data: def } = await supabase
        .from("quote_templates")
        .select("id")
        .eq("workspace_id", workspaceId)
        .eq("is_default", true)
        .maybeSingle();
      templateId = (def as { id?: string } | null)?.id ?? null;
    }

    const { data: quote, error: qErr } = await supabase
      .from("quotes")
      .insert({
        owner_id: userId,
        workspace_id: workspaceId,
        deal_id: data.dealId,
        contact_id: resolvedContactId,
        company_id: deal.company_id,
        number: num,
        title: data.title ?? deal.name,
        currency: deal.currency ?? "BRL",
        valid_until: data.validUntil || null,
        notes: data.notes || null,
        terms: data.terms || null,
        template_id: templateId,
        ...(data.legalEntityId ? { legal_entity_id: data.legalEntityId } : {}),
        ...totals,
      })
      .select("*")
      .single();
    if (qErr) throw qErr;

    const payload = lines.map((li, idx) => ({
      workspace_id: workspaceId,
      owner_id: userId,
      quote_id: quote.id,
      name: li.name,
      description: li.description,
      quantity: li.quantity,
      unit_price: li.unit_price,
      discount_pct: li.discount_pct,
      discount_amount: li.discount_amount ?? 0,
      discount_type: li.discount_type ?? "pct",
      tax_rate: li.tax_rate,
      position: idx,
      // Preset de contratação e derivados (cargo/senioridade/unidade) viajam
      // junto com o item para o snapshot da cotação.
      service_catalog_id: li.service_catalog_id ?? null,
      contracting_preset_id: li.contracting_preset_id ?? null,
      job_profile_id: li.job_profile_id ?? null,
      seniority: li.seniority ?? null,
      unit: li.unit ?? null,
    }));
    const { error: insErr } = await supabase.from("quote_line_items").insert(payload);
    if (insErr) throw insErr;

    return quote;
  });

export const updateQuote = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.quotes", "update")])
  .inputValidator((input) =>
    z
      .object({
        id: z.string().uuid(),
        patch: z.object({
          title: z.string().nullable().optional(),
          status: z
            .enum(["draft", "published", "sent", "accepted", "declined", "expired"])
            .optional(),
          valid_until: z.string().nullable().optional(),
          notes: z.string().nullable().optional(),
          terms: z.string().nullable().optional(),
          sent_at: z.string().nullable().optional(),
          template_id: z.string().uuid().nullable().optional(),
          legal_entity_id: z.string().uuid().optional(),
          contact_id: z.string().uuid().nullable().optional(),
          service_line: z
            .enum(["hunting", "outsourcing", "software_factory", "consulting"])
            .nullable()
            .optional(),
        }),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    if (data.id) await assertSalesRecord(context.supabase, "quotes", data.id, "update");

    const { supabase } = context;
    if (data.patch.contact_id) {
      const quoteWorkspace = await workspaceOfSource(supabase, "quotes", data.id);
      const contactWorkspace = await workspaceOfSource(supabase, "contacts", data.patch.contact_id);
      if (quoteWorkspace !== contactWorkspace) {
        throw new Error("Contato e cotação pertencem a empresas diferentes.");
      }
    }
    if (data.patch.legal_entity_id) {
      const { data: cur, error: curErr } = await supabase
        .from("quotes")
        .select("status, legal_entity_id")
        .eq("id", data.id)
        .maybeSingle();
      if (curErr) throw curErr;
      if (cur?.status === "accepted" && cur.legal_entity_id !== data.patch.legal_entity_id) {
        throw new Error("Cotação aceita não pode ter a empresa prestadora alterada.");
      }
    }
    const { error } = await supabase.from("quotes").update(data.patch).eq("id", data.id);
    if (error) throw error;
    return { ok: true };
  });

export const resyncQuoteLineItems = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.quotes", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: quote, error: qErr } = await supabase
      .from("quotes")
      .select("id, deal_id")
      .eq("id", data.id)
      .maybeSingle();
    if (qErr || !quote?.deal_id) throw new Error("Cotação não encontrada");
    const workspaceId = await workspaceOfSource(supabase, "quotes", data.id);
    const dealWorkspace = await workspaceOfSource(supabase, "deals", quote.deal_id);
    if (workspaceId !== dealWorkspace)
      throw new Error("Cotação e negócio pertencem a empresas diferentes.");
    const { data: lines, error: lErr } = await supabase
      .from("deal_line_items")
      .select("*")
      .eq("deal_id", quote.deal_id)
      .eq("workspace_id", workspaceId)
      .order("position");
    if (lErr) throw lErr;
    const items = lines ?? [];
    const totals = recompute(items);
    // Replace snapshot
    const { error: dErr } = await supabase
      .from("quote_line_items")
      .delete()
      .eq("quote_id", data.id);
    if (dErr) throw dErr;
    if (items.length) {
      const payload = items.map((li, idx) => ({
        workspace_id: workspaceId,
        owner_id: userId,
        quote_id: data.id,
        name: li.name,
        description: li.description,
        quantity: li.quantity,
        unit_price: li.unit_price,
        discount_pct: li.discount_pct,
        discount_amount: li.discount_amount ?? 0,
        discount_type: li.discount_type ?? "pct",
        tax_rate: li.tax_rate,
        position: idx,
        service_catalog_id: li.service_catalog_id ?? null,
        contracting_preset_id: li.contracting_preset_id ?? null,
        job_profile_id: li.job_profile_id ?? null,
        seniority: li.seniority ?? null,
        unit: li.unit ?? null,
      }));
      const { error: insErr } = await supabase.from("quote_line_items").insert(payload);
      if (insErr) throw insErr;
    }
    const { error: uErr } = await supabase.from("quotes").update(totals).eq("id", data.id);
    if (uErr) throw uErr;
    return { ok: true, totals };
  });

export const deleteQuote = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.quotes", "delete")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await deleteByIdGuarded(supabase, "quotes", data.id);
    return { ok: true };
  });

export const regenerateQuoteToken = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.quote_share", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { workRpc } = await import("@/lib/access-control/work-core.server");
    const token = await workRpc<string>(context.supabase, "sales_public_token", {
      p_table: "quotes",
      p_id: data.id,
      p_rotate: true,
      p_purpose: "share",
    });
    return { token };
  });

// ============= STRIPE PAYMENT LINK =============

function siteOrigin() {
  return process.env.SITE_URL || process.env.LOVABLE_PROJECT_URL || CANONICAL_APP_ORIGIN;
}

export const createQuotePaymentLink = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.quote_send", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { data: quote, error } = await supabase
      .from("quotes")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (error || !quote) throw new Error("Cotação não encontrada");
    await assertSalesRecord(supabase, "quotes", quote.id, "update");
    const { workRpc } = await import("@/lib/access-control/work-core.server");
    const publicToken = await workRpc<string>(supabase, "sales_public_token", {
      p_table: "quotes",
      p_id: quote.id,
      p_rotate: false,
      p_purpose: "send",
    });
    if (quote.paid_at) throw new Error("Esta cotação já foi paga.");
    const total = Number(quote.total);
    if (!total || total <= 0) throw new Error("Cotação sem valor para pagamento.");

    const apiKey = process.env.STRIPE_LIVE_API_KEY || process.env.STRIPE_SANDBOX_API_KEY;
    if (!apiKey) throw new Error("Stripe ainda não está configurado.");

    const origin = siteOrigin();
    const cents = Math.round(total * 100);
    const currency = (quote.currency || "BRL").toLowerCase();

    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("success_url", `${origin}/quote/${publicToken}?paid=1`);
    params.set("cancel_url", `${origin}/quote/${publicToken}`);
    params.set("client_reference_id", quote.id);
    params.set("metadata[quote_id]", quote.id);
    params.set("metadata[quote_token]", publicToken);
    params.set("line_items[0][quantity]", "1");
    params.set("line_items[0][price_data][currency]", currency);
    params.set("line_items[0][price_data][unit_amount]", String(cents));
    params.set(
      "line_items[0][price_data][product_data][name]",
      quote.title ? `${quote.title} (${quote.number})` : `Cotação ${quote.number}`,
    );

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
    const session = await res.json();
    if (!res.ok) {
      throw new Error(session?.error?.message || "Falha ao criar checkout");
    }

    const patch: {
      payment_link_url: string;
      payment_session_id: string;
      status?: "published";
    } = {
      payment_link_url: session.url,
      payment_session_id: session.id,
    };
    if (quote.status === "draft") {
      patch.status = "published";
    }
    const { error: saveError } = await supabase.from("quotes").update(patch).eq("id", quote.id);
    if (saveError) throw new Error(saveError.message);

    return { url: session.url as string, session_id: session.id as string };
  });

// ============= PUBLIC (via token) =============

export const getQuoteByToken = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ token: z.string().min(16).max(128) }).parse(input))
  .handler(async ({ data }) => {
    if (!isValidProposalToken(data.token)) throw new Error("Cotação indisponível.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resolveCompanyLogoUrl, resolveProviderLogoUrl } =
      await import("@/lib/sales/company-logo-token");
    const { resolveCompanyLegalName } = await import("@/lib/companies/company-legal-name");
    const { data: quote, error } = await supabaseAdmin
      .from("quotes")
      .select(
        "id,workspace_id,owner_id,company_id,contact_id,template_id,legal_entity_id,number,title,status,valid_until,currency,subtotal,discount_total,tax_total,total,notes,terms,view_count,created_at,accepted_at,declined_at,signature_name,payment_link_url,paid_at",
      )
      .eq("public_token", data.token)
      .maybeSingle();
    if (
      error ||
      !quote ||
      !["published", "sent", "accepted", "declined", "expired"].includes(quote.status)
    )
      throw new Error("Cotação indisponível.");

    await supabaseAdmin
      .from("quotes")
      .update({ view_count: (quote.view_count ?? 0) + 1 })
      .eq("id", quote.id);

    const { data: items } = await supabaseAdmin
      .from("quote_line_items")
      .select("*, service:service_catalog(name), preset:contracting_presets(name)")
      .eq("quote_id", quote.id)
      .eq("workspace_id", quote.workspace_id)
      .order("position");

    let company: {
      id: string;
      name: string | null;
      legal_name: string | null;
      website: string | null;
      logo: string | null;
    } | null = null;
    if (quote.company_id) {
      const r = await supabaseAdmin
        .from("companies")
        .select(
          "id, name, legal_name, trade_name, custom_fields, website, domain, logo_url, logo_source",
        )
        .eq("id", quote.company_id)
        .eq("workspace_id", quote.workspace_id)
        .maybeSingle();
      if (r.data) {
        company = {
          id: r.data.id,
          name: r.data.name,
          legal_name: resolveCompanyLegalName(r.data as Record<string, unknown>),
          website: r.data.website,
          logo: resolveCompanyLogoUrl(r.data),
        };
      }
    }
    const [entityRes, brandingRes] = await Promise.all([
      quote.legal_entity_id
        ? supabaseAdmin
            .from("legal_entities")
            .select("name, trade_name, logo_url")
            .eq("id", quote.legal_entity_id)
            .eq("workspace_id", quote.workspace_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      supabaseAdmin
        .from("workspace_branding")
        .select("brand_name, logo_url")
        .eq("workspace_id", quote.workspace_id)
        .maybeSingle(),
    ]);
    const entityRow = entityRes.data as {
      name?: string | null;
      trade_name?: string | null;
      logo_url?: string | null;
    } | null;
    const brandingRow = brandingRes.data as {
      brand_name?: string | null;
      logo_url?: string | null;
    } | null;
    const provider = {
      name: entityRow?.trade_name || entityRow?.name || brandingRow?.brand_name || null,
      logo: resolveProviderLogoUrl(entityRow?.logo_url, brandingRow?.logo_url),
    };
    let contact = null;
    if (quote.contact_id) {
      const r = await supabaseAdmin
        .from("contacts")
        .select("id, first_name, last_name, email")
        .eq("id", quote.contact_id)
        .eq("workspace_id", quote.workspace_id)
        .maybeSingle();
      contact = r.data;
    }
    let agent: { id: string; full_name: string | null; email: string | null } | null = null;
    {
      const r = await supabaseAdmin
        .from("profiles")
        .select("id, full_name")
        .eq("id", quote.owner_id)
        .maybeSingle();
      if (r.data) agent = { id: r.data.id, full_name: r.data.full_name, email: null };
    }
    let template: { id: string; name: string; html: string } | null = null;
    if (quote.template_id) {
      const r = await supabaseAdmin
        .from("quote_templates")
        .select("id, name, html")
        .eq("id", quote.template_id)
        .eq("workspace_id", quote.workspace_id)
        .maybeSingle();
      template = (r.data ?? null) as typeof template;
    }
    const enrichedItems = (
      (items ?? []) as unknown as Array<
        PublicQuoteItem & {
          service?: { name: string | null } | null;
          preset?: { name: string | null } | null;
        }
      >
    ).map((item) => ({
      ...item,
      service_name: item.service?.name ?? null,
      preset_name: item.preset?.name ?? null,
    }));
    return { quote, items: enrichedItems, company, provider, contact, agent, template };
  });

export const respondToQuote = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        token: z.string().min(16).max(128),
        action: z.enum(["accept", "decline"]),
        signature: z.string().max(255).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    if (!isValidProposalToken(data.token)) throw new Error("Cotação indisponível.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { workRpc } = await import("@/lib/access-control/work-core.server");
    return workRpc<{ ok: boolean }>(supabaseAdmin, "sales_public_decision", {
      p_kind: "quotes",
      p_token: data.token,
      p_action: data.action,
      p_signature: data.signature ?? null,
    });
  });
