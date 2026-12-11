// Tipos do rascunho de proposta (compartilhados entre servidor e assistente).
import type { ProposalScopeBrief } from "./proposal-scope-forms";
import type { VisualDesign } from "./visual-design";
import type { ProposalServiceScope } from "./proposal-service-scope";
import type { ProposalTechnicalScopeReview } from "./proposal-technical-scope-types";

export type ProposalDraftSource = { quoteId?: string; dealId?: string; proposalId?: string };

export type ProposalDraftItem = {
  id: string;
  name: string;
  billing: string;
  discount?: string;
  total?: string;
  grossAmount?: number;
  discountAmount?: number;
  taxAmount?: number;
  totalAmount?: number;
  service_catalog_id: string | null;
  service_catalog_name?: string | null;
  service_catalog_code?: string | null;
};

export type ProposalDraft = {
  /** Null for a new proposal; the current version is required for an atomic edit. */
  version: number | null;
  title: string;
  body: string;
  design_json?: VisualDesign | null;
  total_amount: number | null;
  currency: string;
  expires_at: string | null;
  assigned_to: string | null;
  company_id: string | null;
  contact_id: string | null;
  deal_id: string | null;
  quote_id: string | null;
  quote_number: string | null;
  proposal_template_id: string | null;
  /** Sales catalogue IDs allowed by the user's RLS and the linked contract audience. */
  eligible_sales_template_ids?: string[];
  company_name: string | null;
  company_legal_name?: string | null;
  company_cnpj?: string | null;
  company_logo_url?: string | null;
  workspace_logo_url?: string | null;
  contact_name: string | null;
  deal_name: string | null;
  /** Signatário da contratante (TEXTO-CONSULTORIA). */
  signer?: { full_name: string; cpf: string; email: string };
  items: ProposalDraftItem[];
  items_origin: "quote" | "deal" | null;
  /** Condições contratuais copiadas para o contrato (DADOS-CONTRATO). */
  installments_count?: number | null;
  installments_due_day?: number | null;
  validity_days?: number | null;
  payment_method?: string | null;
  payment_notes?: string | null;
  /** Condições de pagamento (entrada + saldo) — CONDICOES-PAGAMENTO. */
  payment_terms?: import("@/integrations/supabase/types").Json;
  /** Empresa emissora (CNPJ) herdada da origem e empresas ativas do workspace — EMPRESA-PROPOSTA. */
  legal_entity_id?: string | null;
  legal_entity_options?: import("./proposal-legal-entity").LegalEntityOption[];
  /** Respostas estruturadas do Copiloto de Escopo por serviço (salvas em proposals.variables). */
  scope_brief?: ProposalScopeBrief | null;
  /** Technical scope per stable line-item ID; the original scope_brief remains untouched. */
  service_scope?: ProposalServiceScope | null;
  /** Private server-derived authorship; excluded from the customer's document. */
  technical_scope_review?: ProposalTechnicalScopeReview | null;
  /** Variáveis existentes da proposta preservadas ao gravar scope_brief. */
  variables?: import("@/integrations/supabase/types").Json | null;
};

export type ProposalDraftResult =
  | { reused: true; existingId: string }
  | { reused: false; draft: ProposalDraft };
