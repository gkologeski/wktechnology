// Conversões comerciais: Cotação -> Proposta -> Contrato.
// Sempre com o cliente autenticado do usuário (RLS aplicada).
import { loadAcceptedProposalSource } from "@/lib/contracts/accepted-proposal.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { legacyInstallments, parsePaymentTerms } from "@/lib/sales/payment-terms";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { assertAnyPermission } from "@/lib/access-control/enforce.server";
import type { DealLineItemRow } from "@/lib/contracts/contract-create.server";
import { describeBilling } from "@/lib/catalog/billing-model";
import {
  SERVICE_LINE_PROPOSAL_SECTIONS,
  isServiceLine,
  serviceLineFromCatalog,
  serviceLineLabel,
  type ServiceLine,
} from "@/lib/sales/service-line";

const QUOTE_ITEM_COLUMNS =
  "id, name, description, quantity, unit_price, discount_pct, discount_amount, discount_type, tax_rate, unit, billing_model, percent, percent_base_amount, cadence, job_profile_id, seniority, service_catalog_id, contracting_preset_id, position";

type QuoteRow = {
  id: string;
  number: string | null;
  title: string | null;
  deal_id: string | null;
  contact_id: string | null;
  company_id: string | null;
  currency: string | null;
  total: number | null;
  terms: string | null;
  notes: string | null;
  valid_until: string | null;
  service_line: string | null;
  assigned_to: string | null;
  payment_terms?: unknown;
};

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(v: number, currency: string) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(v);
}

async function loadQuote(supabase: SupabaseClient, quoteId: string) {
  const { data: quote, error } = await supabase
    .from("quotes")
    .select(
      "id, number, title, deal_id, contact_id, company_id, currency, total, terms, notes, valid_until, service_line, assigned_to, payment_terms",
    )
    .eq("id", quoteId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!quote) throw new Error("Cotação não encontrada");
  const { data: items, error: iErr } = await supabase
    .from("quote_line_items")
    .select(QUOTE_ITEM_COLUMNS)
    .eq("quote_id", quoteId)
    .order("position");
  if (iErr) throw new Error(iErr.message);
  const rows = (items ?? []) as unknown as DealLineItemRow[];
  const catalog = await resolveCatalog(
    supabase,
    rows.map((li) => li.service_catalog_id),
  );
  const q = quote as unknown as QuoteRow;
  // A linha vem do Serviço do Catálogo; o campo antigo da cotação é só reserva.
  const line: ServiceLine | null =
    catalog.line ?? (isServiceLine(q.service_line) ? q.service_line : null);
  return { quote: q, items: rows, serviceIds: catalog.ids, line };
}

/** Serviços do catálogo usados nos itens e a linha de serviço predominante. */
async function resolveCatalog(supabase: SupabaseClient, raw: Array<string | null | undefined>) {
  const ids = [...new Set(raw.filter((v): v is string => !!v))];
  if (!ids.length) return { ids, line: null as ServiceLine | null };
  const { data } = await supabase.from("service_catalog").select("id, code, name").in("id", ids);
  const counts = new Map<ServiceLine, number>();
  for (const s of (data ?? []) as Array<{ code: string | null; name: string | null }>) {
    const l = serviceLineFromCatalog(s);
    if (l) counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  let line: ServiceLine | null = null;
  let best = 0;
  for (const [l, n] of counts) if (n > best) [line, best] = [l, n];
  return { ids, line };
}

function proposalBodyFromQuote(
  quote: QuoteRow,
  items: DealLineItemRow[],
  line: ServiceLine | null,
): string {
  const currency = quote.currency ?? "BRL";
  const fmt = (v: number) => money(v, currency);
  const rows = items
    .map(
      (li) =>
        `<tr><td>${esc(li.name ?? "Item")}</td><td>${esc(describeBilling(li, fmt))}</td></tr>`,
    )
    .join("");
  const sections = line
    ? SERVICE_LINE_PROPOSAL_SECTIONS[line]
        .map((t) => `<h2>${esc(t.title)}</h2><p>${esc(t.text)}</p>`)
        .join("")
    : "<h2>Escopo</h2><p></p>";
  return [
    `<h1>${esc(quote.title || `Proposta — cotação ${quote.number ?? ""}`)}</h1>`,
    line ? `<p><strong>Linha de serviço:</strong> ${esc(serviceLineLabel(line) ?? "")}</p>` : "",
    `<h2>Itens e condições comerciais</h2><table><thead><tr><th>Item</th><th>Cobrança</th></tr></thead><tbody>${rows}</tbody></table>`,
    `<p><strong>Total:</strong> ${esc(fmt(Number(quote.total ?? 0)))}</p>`,
    sections,
    quote.terms ? `<h2>Termos</h2><p>${esc(quote.terms)}</p>` : "",
  ].join("");
}

export type ProposalOverrides = {
  title?: string;
  body?: string;
  design_json?: unknown;
  total_amount?: number | null;
  expires_at?: string | null;
  assigned_to?: string | null;
  proposal_template_id?: string | null;
  legal_entity_id?: string;
};

async function existingProposalId(supabase: SupabaseClient, quoteId: string) {
  const { data } = await supabase
    .from("proposals")
    .select("id")
    .eq("quote_id", quoteId)
    .neq("status", "canceled")
    .limit(1)
    .maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

export async function proposalFromQuote(
  supabase: SupabaseClient,
  userId: string,
  quoteId: string,
  overrides: ProposalOverrides = {},
) {
  const workspaceId = await resolveActiveWorkspace(userId);
  const existingId = await existingProposalId(supabase, quoteId);
  if (existingId) return { id: existingId, reused: true };
  const { quote, items, line } = await loadQuote(supabase, quoteId);
  let validatedDesign: unknown = null;
  if (overrides.design_json != null) {
    const { parseVisualDesign } = await import("@/lib/proposals/visual-design");
    validatedDesign = parseVisualDesign(overrides.design_json);
  }

  const { data: prop, error } = await supabase
    .from("proposals")
    .insert({
      owner_id: userId,
      workspace_id: workspaceId,
      title: overrides.title?.trim() || quote.title || `Proposta — ${quote.number ?? "cotação"}`,
      body: overrides.body ?? proposalBodyFromQuote(quote, items, line),
      design_json: validatedDesign,
      deal_id: quote.deal_id,
      contact_id: quote.contact_id,
      company_id: quote.company_id,
      total_amount:
        overrides.total_amount !== undefined
          ? overrides.total_amount
          : quote.total != null
            ? Number(quote.total)
            : null,
      currency: quote.currency ?? "BRL",
      expires_at: overrides.expires_at !== undefined ? overrides.expires_at : quote.valid_until,
      assigned_to: overrides.assigned_to !== undefined ? overrides.assigned_to : quote.assigned_to,
      quote_id: quote.id,
      proposal_template_id: overrides.proposal_template_id ?? null,
      ...(overrides.legal_entity_id ? { legal_entity_id: overrides.legal_entity_id } : {}),
      payment_terms: quote.payment_terms ?? {},
      ...legacyFromTerms(quote.payment_terms, quote.total),
      variables: {},
    } as never)
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return { id: (prop as { id: string }).id, reused: false };
}

/** Parcelas/dia equivalentes às condições, para modelos que ainda usam esses campos. */
function legacyFromTerms(raw: unknown, total: unknown) {
  const t = parsePaymentTerms(raw);
  if (!t) return {};
  const l = legacyInstallments(t, Number(total ?? 0));
  return { installments_count: l.installments, installments_due_day: l.dueDay };
}

type ProposalOrigin = {
  id: string;
  title: string;
  deal_id: string | null;
  company_id: string | null;
  total_amount: number | null;
  currency: string | null;
  quote_id: string | null;
  assigned_to: string | null;
};

async function loadProposal(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase
    .from("proposals")
    .select("id, title, deal_id, company_id, total_amount, currency, quote_id, assigned_to")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Proposta não encontrada");
  return data as unknown as ProposalOrigin;
}

/** Modelo de contrato vinculado aos serviços do catálogo (o publicado vence). */
async function findTemplateForServices(supabase: SupabaseClient, serviceIds: string[]) {
  if (!serviceIds.length) return null;
  const { data } = await supabase
    .from("contract_template_services")
    .select(
      "template:contract_templates(id, name, role, status, is_default, body_html, defaults, service_type)",
    )
    .in("service_catalog_id", serviceIds);
  type T = {
    id: string;
    role: string | null;
    status: string | null;
    is_default: boolean | null;
    body_html: string | null;
  } & Record<string, unknown>;
  const rank = (t: T) => (t.status === "published" ? 2 : 0) + (t.is_default ? 1 : 0);
  const list = ((data ?? []) as unknown as Array<{ template: T | null }>)
    .map((r) => r.template)
    .filter((t): t is T => !!t && t.status === "published" && (t.role ?? "provider") === "provider")
    .sort((x, y) => rank(y) - rank(x));
  return list[0] ?? null;
}

type ContractFromSalesInput = {
  contractingLegalEntityId?: string;
  proposalId?: string;
  quoteId?: string;
  /** Quando informado, gera um termo aditivo deste contrato principal. */
  mainContractId?: string | null;
  /** Preenchidos no assistente quando a proposta não traz parcelas/vencimento. */
  installmentsCount?: number;
  installmentsDueDay?: number;
};

export async function contractFromSales(
  supabase: SupabaseClient,
  userId: string,
  input: ContractFromSalesInput,
) {
  const workspaceId = await resolveActiveWorkspace(userId);
  await assertAnyPermission(supabase, userId, workspaceId, [
    "techcontracts.contracts.create.own",
    "techcontracts.contracts.create.workspace",
  ]);

  if (input.proposalId) {
    const { data: existing, error } = await supabase
      .from("contracts")
      .select("id")
      .eq("workspace_id", workspaceId)
      .eq("proposal_id", input.proposalId)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (existing) return { contract: existing as { id: string }, reused: true, servicesCreated: 0 };
  }
  const source = input.proposalId
    ? await loadAcceptedProposalSource(supabase, workspaceId, input.proposalId)
    : null;
  const proposal = source?.proposal ?? null;
  if (proposal && proposal.total_amount == null && !input.mainContractId)
    throw new Error(
      "A proposta aceita precisa ter valor estruturado. Obtenha novo aceite antes de preparar o contrato.",
    );
  // A minuta vigente aprovada pelo cliente é a fonte das cláusulas finais.
  // Não regenerar o texto a partir de um modelo que pode ter mudado após o aceite.
  let acceptedDraftBody: string | null = null;
  let acceptedDraftTerms: { number?: string; starts_at?: string; ends_at?: string | null } = {};
  let acceptedDraftEntityId: string | null = null;
  if (source && !input.mainContractId) {
    const { data: draft, error: draftError } = await (supabase as any)
      .from("contract_drafts")
      .select("body_html,client_decided_at,decided_at,prepared_terms,legal_entity_id")
      .eq("workspace_id", workspaceId)
      .eq("proposal_id", input.proposalId!)
      .eq("status", "accepted")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (draftError) throw new Error(draftError.message);
    if (!draft?.client_decided_at || !draft.decided_at)
      throw new Error("Aguarde a aprovação jurídica e o aceite da minuta pelo cliente.");
    acceptedDraftBody = draft.body_html;
    acceptedDraftEntityId = (draft.legal_entity_id as string | null) ?? null;
    acceptedDraftTerms = (draft.prepared_terms ?? {}) as {
      starts_at?: string;
      ends_at?: string | null;
    };
  }

  if (proposal && input.quoteId && input.quoteId !== proposal.quote_id)
    throw new Error("Cotação diferente da Proposta Comercial aceita.");
  const quoteId = input.quoteId ?? proposal?.quote_id ?? null;
  let loaded = quoteId ? await loadQuote(supabase, quoteId) : null;
  if (source) {
    const catalog = await resolveCatalog(
      supabase,
      source.items.map((i) => i.service_catalog_id),
    );
    loaded = {
      quote: loaded?.quote ?? {
        id: quoteId ?? "",
        number: null,
        title: proposal!.title,
        deal_id: proposal!.deal_id,
        company_id: proposal!.company_id,
        contact_id: null,
        currency: proposal!.currency,
        total: proposal!.total_amount,
        terms: null,
        notes: null,
        valid_until: null,
        service_line: null,
        assigned_to: proposal!.assigned_to,
      },
      items: source.items,
      serviceIds: catalog.ids,
      line: catalog.line,
    };
  }

  // Evita duplicar contrato/aditivo para a mesma origem.
  const origin = proposal
    ? supabase.from("contracts").select("id, number, title").eq("proposal_id", proposal.id)
    : supabase
        .from("contracts")
        .select("id, number, title")
        .eq("quote_id", quoteId as string);
  const { data: dup } = await origin.limit(1).maybeSingle();
  if (dup) return { contract: dup as { id: string }, reused: true, servicesCreated: 0 };

  const quote = loaded?.quote;
  const companyId = proposal?.company_id ?? quote?.company_id ?? null;
  const dealId = proposal?.deal_id ?? quote?.deal_id ?? null;
  const baseTitle = proposal?.title || quote?.title || quote?.number || "cotação";
  const common = {
    counterparty_company_id: companyId,
    total_value:
      proposal?.total_amount != null
        ? Number(proposal.total_amount)
        : quote?.total != null
          ? Number(quote.total)
          : null,
    currency: proposal?.currency ?? quote?.currency ?? null,
    assigned_to: proposal?.assigned_to ?? quote?.assigned_to ?? null,
    service_type: serviceLineLabel(loaded?.line) ?? null,
    contracting_legal_entity_id: acceptedDraftEntityId ?? input.contractingLegalEntityId ?? null,
    proposal_id: proposal?.id ?? null,
    quote_id: quoteId,
  };
  const { createContractShared } = await import("@/lib/contracts/contract-create.server");

  if (input.mainContractId) {
    const { data: main, error } = await supabase
      .from("contracts")
      .select("id, title, role, document_kind, counterparty_company_id")
      .eq("id", input.mainContractId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const m = main as {
      id: string;
      title: string | null;
      role: string | null;
      document_kind: string | null;
      counterparty_company_id: string | null;
    } | null;
    if (!m) throw new Error("Contrato principal não encontrado.");
    if (m.document_kind === "amendment") throw new Error("Escolha um contrato principal.");
    if (companyId && m.counterparty_company_id && m.counterparty_company_id !== companyId) {
      throw new Error("O contrato principal pertence a outra empresa.");
    }
    const { count } = await supabase
      .from("contracts")
      .select("id", { count: "exact", head: true })
      .eq("amendment_of_id", m.id);
    const n = (count ?? 0) + 1;
    const result = await createContractShared(supabase, {
      workspaceId,
      userId,
      kind: "amendment",
      role: m.role === "client" ? "client" : "provider",
      fields: {
        ...common,
        title: `Termo aditivo — ${baseTitle}`,
        amendment_of_id: m.id,
        amendment_number: String(n),
      },
      dealId,
      items: loaded ? loaded.items : null,
    });
    const annex = proposal
      ? await attachAcceptedProposal(supabase, result.contract.id, proposal.id)
      : null;
    return {
      contract: result.contract,
      reused: false,
      servicesCreated: 0,
      amendment: n,
      ...(annex ?? {}),
    };
  }

  // Contrato principal: usa o modelo vinculado ao serviço do catálogo.
  const template = await findTemplateForServices(supabase, loaded?.serviceIds ?? []);
  let bodyHtml: string | null = null;
  let mergedNumber: string | undefined;
  let entityId: string | null = acceptedDraftEntityId ?? input.contractingLegalEntityId ?? null;
  let startsAt: string | null = null;
  let endsAt: string | null = null;
  if (template) {
    const { buildMergeContext } = await import("@/lib/contracts/template-merge.server");
    const { mergeTemplateBody } = await import("@/lib/contracts/template-tokens");
    const { ctx, contract, entity } = await buildMergeContext(
      supabase,
      workspaceId,
      userId,
      {
        templateId: template.id,
        proposalId: proposal?.id,
        contractingLegalEntityId: acceptedDraftEntityId ?? input.contractingLegalEntityId,
        dealId: dealId ?? undefined,
        companyId: companyId ?? undefined,
        serviceCatalogId: loaded?.serviceIds[0],
        installmentsCount: input.installmentsCount,
        installmentsDueDay: input.installmentsDueDay,
      },
      template,
    );
    bodyHtml =
      acceptedDraftBody ?? mergeTemplateBody(template.body_html ?? "", ctx, { strict: !!source });
    mergedNumber = contract.number;
    startsAt = contract.starts_at ?? null;
    endsAt = contract.ends_at ?? null;
    entityId = entity?.id ?? null;
  }

  // CONDICOES-PAGAMENTO: condições da proposta (ou da cotação) seguem para o contrato.
  let paymentTerms: unknown = quote?.payment_terms ?? null;
  let paymentMethod: string | null = null;
  if (proposal) {
    const { data: pt } = await supabase
      .from("proposals")
      .select("payment_terms, payment_method")
      .eq("id", proposal.id)
      .maybeSingle();
    paymentMethod = (pt as { payment_method: string | null } | null)?.payment_method ?? null;
    const raw = (pt as { payment_terms: unknown } | null)?.payment_terms;
    if (raw && typeof raw === "object" && "plan" in raw) paymentTerms = raw;
  }
  const { parsePaymentTerms } = await import("@/lib/sales/payment-terms");
  const contractTerms = parsePaymentTerms(paymentTerms);

  if (!startsAt && proposal) {
    // Sem modelo: vigência vem da proposta (padrão 90 dias) a partir de hoje.
    const { data: terms } = await supabase
      .from("proposals")
      .select("validity_days")
      .eq("id", proposal.id)
      .maybeSingle();
    const days = Number((terms as { validity_days: number | null } | null)?.validity_days ?? 90);
    const start = new Date();
    startsAt = start.toISOString().slice(0, 10);
    const end = new Date(start.getTime() + days * 86_400_000);
    endsAt = end.toISOString().slice(0, 10);
  }

  const result = await createContractShared(supabase, {
    workspaceId,
    userId,
    kind: "provider",
    number: acceptedDraftTerms.number ?? mergedNumber,
    fields: {
      ...common,
      contracting_legal_entity_id: entityId,
      ...(paymentMethod ? { payment_method: paymentMethod } : {}),
      title: `Contrato — ${baseTitle}`,
      starts_at: acceptedDraftTerms.starts_at ?? startsAt,
      ends_at: acceptedDraftTerms.starts_at ? (acceptedDraftTerms.ends_at ?? null) : endsAt,
    },
    dealId,
    items: loaded ? loaded.items : null,
    bodyHtml: acceptedDraftBody ?? bodyHtml,
    ...(contractTerms ? { paymentTerms: contractTerms } : {}),
  });
  const annex = proposal
    ? await attachAcceptedProposal(supabase, result.contract.id, proposal.id)
    : null;
  return {
    contract: result.contract,
    reused: false,
    servicesCreated: result.servicesCreated,
    templateName: (template?.name as string | undefined) ?? null,
    ...(annex ?? {}),
  };
}

const PROPOSAL_ANNEX_WARNING =
  "Contrato criado, mas a proposta aceita não foi anexada automaticamente. Vincule-a no quadro Anexos do contrato antes de enviar para assinatura.";

/**
 * ANEXA-PROPOSTA: a proposta aceita que originou o contrato segue como anexo
 * destinado ao cliente, para entrar no pacote de assinatura. Usa a mesma ação
 * de vínculo da ficha (permissão de edição do contrato e acesso à proposta
 * validados no banco). Falha aqui não desfaz o contrato: devolve o aviso.
 */
export async function attachAcceptedProposal(
  supabase: SupabaseClient,
  contractId: string,
  proposalId: string,
): Promise<{ proposalAttached: boolean; warning?: string }> {
  const { error } = await supabase.rpc(
    "contract_attachment_manage" as never,
    {
      p_contract: contractId,
      p_action: "link",
      p_data: { kind: "proposal", source_id: proposalId },
    } as never,
  );
  if (!error) return { proposalAttached: true };
  console.error("[sales-flow] proposal annex link failed", { contractId, code: error.code });
  return { proposalAttached: false, warning: PROPOSAL_ANNEX_WARNING };
}

/** Contratos principais ativos da empresa da proposta/cotação. */
export async function activeContractsForSales(
  supabase: SupabaseClient,
  input: { proposalId?: string; quoteId?: string },
) {
  let companyId: string | null = null;
  if (input.proposalId) companyId = (await loadProposal(supabase, input.proposalId)).company_id;
  if (!companyId && input.quoteId) {
    const { data } = await supabase
      .from("quotes")
      .select("company_id")
      .eq("id", input.quoteId)
      .maybeSingle();
    companyId = (data as { company_id: string | null } | null)?.company_id ?? null;
  }
  if (!companyId) return [];
  const { data, error } = await supabase
    .from("contracts")
    .select("id, number, title, total_value, currency, starts_at, ends_at")
    .eq("counterparty_company_id", companyId)
    .eq("document_kind", "main")
    .eq("role", "provider")
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{
    id: string;
    number: string | null;
    title: string;
    total_value: number | null;
    currency: string | null;
    starts_at: string | null;
    ends_at: string | null;
  }>;
}

/** Propostas e cotações da mesma empresa ainda sem contrato, para gerar aditivo. */
export async function amendmentSourcesForContract(supabase: SupabaseClient, contractId: string) {
  const { data: c, error } = await supabase
    .from("contracts")
    .select("counterparty_company_id")
    .eq("id", contractId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const companyId = (c as { counterparty_company_id: string | null } | null)
    ?.counterparty_company_id;
  if (!companyId) return { proposals: [], quotes: [], hasCompany: false };

  const [props, quotes, used] = await Promise.all([
    supabase
      .from("proposals")
      .select("id, title, status, total_amount, currency, created_at")
      .eq("company_id", companyId)
      .not("status", "in", "(rejected,canceled,expired)")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("quotes")
      .select("id, number, title, status, total, currency, created_at")
      .eq("company_id", companyId)
      .not("status", "in", "(declined,expired)")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("contracts")
      .select("proposal_id, quote_id")
      .eq("counterparty_company_id", companyId),
  ]);
  if (props.error) throw new Error(props.error.message);
  if (quotes.error) throw new Error(quotes.error.message);
  const usedRows = (used.data ?? []) as Array<{
    proposal_id: string | null;
    quote_id: string | null;
  }>;
  const usedP = new Set(usedRows.map((r) => r.proposal_id).filter(Boolean));
  const usedQ = new Set(usedRows.map((r) => r.quote_id).filter(Boolean));
  type P = {
    id: string;
    title: string;
    status: string;
    total_amount: number | null;
    currency: string | null;
  };
  type Q = {
    id: string;
    number: string | null;
    title: string | null;
    status: string;
    total: number | null;
    currency: string | null;
  };
  return {
    hasCompany: true,
    proposals: ((props.data ?? []) as unknown as P[]).filter((p) => !usedP.has(p.id)),
    quotes: ((quotes.data ?? []) as unknown as Q[]).filter((q) => !usedQ.has(q.id)),
  };
}
