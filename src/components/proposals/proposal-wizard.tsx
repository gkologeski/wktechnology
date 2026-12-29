import { TechnicalFiles } from "./technical-files";
import { readTechnicalFiles, type TechnicalFile } from "@/lib/proposals/technical-files";
// Assistente da proposta (mesmo padrão do assistente de cotação):
// Identificação -> Itens e valores -> Conteúdo (modelo de proposta) -> Revisão.
// Nada é gravado até "Criar proposta"; ao concluir, abre o documento.
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { format, parseISO } from "date-fns";
import { Check, ChevronLeft, ChevronRight, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { standaloneReasonSchema, STANDALONE_ENTRY_PERMISSIONS } from "@/lib/sales/standalone-entry";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DatePicker } from "@/components/date-picker";
import { WordEditor } from "@/components/word-editor-lazy";
import { VisualProposalEditor } from "@/components/proposals/visual-editor/visual-proposal-editor";
import { ProposalReviewPreview } from "@/components/proposals/proposal-review-preview";
import { TechnicalScopeProposalSupport } from "@/components/deals/technical-scope-proposal-support";
import { ProposalScopeCopilot } from "@/components/proposals/proposal-scope-copilot";
import { ProposalScopeAuthorship } from "@/components/proposals/proposal-scope-authorship";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";
import { supabase } from "@/integrations/supabase/client";
import { formatCurrency } from "@/lib/crm";
import { tryParseVisualDesign, type VisualDesign } from "@/lib/proposals/visual-design";
import { proposalInvestmentSummary } from "@/lib/proposals/proposal-investment";
import {
  extractPlainSummaryFromDesign,
  type VisualRenderContext,
} from "@/lib/proposals/visual-renderer";
import { cn } from "@/lib/utils";
import { DEFAULT_VALIDITY_DAYS, clampInt } from "@/lib/contracts/contract-terms-defaults";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { renderQuoteTemplate } from "@/lib/quote-template-renderer";
import { resolveProviderLogoUrl } from "@/lib/sales/company-logo-token";
import {
  itemsTableHtml,
  normalizeProposalTemplateHtml,
} from "@/lib/proposals/proposal-template-html";
import { saveProposalDraft } from "@/lib/proposals/proposal-draft-save.functions";
import { readViewAs } from "@/lib/view-as-client";
import { generateProposalScope } from "@/lib/proposals/proposal-scope-ai.functions";
import {
  buildInitialServiceScope,
  type ProposalServiceScope,
} from "@/lib/proposals/proposal-service-scope";
import type { ProposalScopeBrief } from "@/lib/proposals/proposal-scope-forms";
import {
  changedTechnicalScopeFields,
  type ProposalTechnicalScopeReference,
  type ProposalTechnicalScopeReview,
} from "@/lib/proposals/proposal-technical-scope-types";
import { composeProposalServiceScope } from "@/lib/proposals/proposal-service-scope-renderer";
import {
  friendlyLegalEntityError,
  LEGAL_ENTITY_INACTIVE_HINT,
  LEGAL_ENTITY_REQUIRED_MESSAGE,
  pickInitialLegalEntity,
} from "@/lib/proposals/proposal-legal-entity";
import { getProposalDraft } from "@/lib/sales-flow.functions";
import type { ProposalDraft, ProposalDraftResult } from "@/lib/proposals/proposal-draft-types";
import {
  PAYMENT_METHOD_LABELS,
  PROPOSAL_PAYMENT_METHODS,
  type ProposalPaymentMethod,
  countPlaceholders,
  installmentValue,
  missingTerms,
  paymentMethodLabel,
  renderTermsBlock,
  upsertTermsBlock,
} from "@/lib/proposals/proposal-terms-block";
import { PaymentTermsEditor } from "@/components/sales/payment-terms-editor";
import {
  describePaymentTerms,
  legacyInstallments,
  parsePaymentTerms,
  suggestPaymentTerms,
  recurringTotal,
  validatePaymentTerms,
  type PaymentTerms,
} from "@/lib/sales/payment-terms";
import {
  firstUsableSalesTemplate,
  suggestSalesTemplate,
} from "@/lib/proposals/suggest-sales-template";

const STEPS = [
  { key: "basics", label: "Identificação" },
  { key: "items", label: "Itens e valores" },
  { key: "content", label: "Conteúdo" },
  { key: "review", label: "Revisão" },
] as const;

const NONE = "__none__";

export type ProposalSource = { quoteId: string } | { dealId: string } | { proposalId: string };

type Template = {
  id: string;
  name: string;
  description: string | null;
  html: string;
  services: string[];
  contract_template_id: string | null;
  layout_kind: "rich_text" | "visual";
  design_json: unknown;
};

type Props = {
  source: ProposalSource | null;
  technicalScopeRequestId?: string;
  /** Used once when opening a new proposal from the explicit standalone journey. */
  initialStandaloneReason?: string;
  onOpenChange: (open: boolean) => void;
  /** Chamado quando a proposta for criada/atualizada (ou já existir). */
  onDone?: (proposalId: string) => void;
};

export function ProposalWizard({
  source,
  onOpenChange,
  onDone,
  technicalScopeRequestId,
  initialStandaloneReason,
}: Props) {
  const open = !!source;
  const permissions = usePermissions();
  const { can } = permissions;
  const { user } = useAuth();
  const identity = JSON.stringify([permissions.workspaceId, user?.id ?? null]);
  const [reusedTechnicalSource, setReusedTechnicalSource] = useState<{
    key: string;
    id: string;
  } | null>(null);
  const sourceKey = JSON.stringify([identity, source]);
  const effectiveSource =
    technicalScopeRequestId && reusedTechnicalSource?.key === sourceKey
      ? { proposalId: reusedTechnicalSource.id }
      : source;
  const editId =
    effectiveSource && "proposalId" in effectiveSource ? effectiveSource.proposalId : null;
  const creatingWithoutQuote = !!effectiveSource && "dealId" in effectiveSource;
  const draftIdentity = JSON.stringify([identity, effectiveSource]);
  const currentDraftIdentity = useRef(draftIdentity);
  currentDraftIdentity.current = draftIdentity;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const getDraft = useServerFn(getProposalDraft);
  const confirmingRef = useRef(false);
  const saveDraft = useServerFn(saveProposalDraft);
  const generateScope = useServerFn(generateProposalScope);
  const members = useWorkspaceMembers();

  const draftQ = useQuery({
    queryKey: ["proposal-draft", effectiveSource, identity],
    queryFn: () => getDraft({ data: effectiveSource! }) as Promise<ProposalDraftResult>,
    enabled:
      open && !!permissions.workspaceId && !!user && !permissions.isLoading && !permissions.isError,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const templatesQ = useQuery({
    queryKey: ["proposal-templates", identity],
    enabled:
      open && !!permissions.workspaceId && !!user && !permissions.isLoading && !permissions.isError,
    queryFn: async (): Promise<Template[]> => {
      const [t, s] = await Promise.all([
        supabase
          .from("proposal_templates")
          .select("id, name, description, html, contract_template_id, layout_kind, design_json")
          .order("name"),
        supabase.from("proposal_template_services").select("template_id, service_catalog_id"),
      ]);
      if (t.error) throw t.error;
      return (t.data ?? []).map((row) => ({
        ...row,
        layout_kind: row.layout_kind === "visual" ? ("visual" as const) : ("rich_text" as const),
        design_json: row.design_json ?? null,
        services: (s.data ?? [])
          .filter((x) => x.template_id === row.id)
          .map((x) => x.service_catalog_id),
      }));
    },
  });

  const [step, setStep] = useState(0);
  const [title, setTitle] = useState("");
  const [standaloneReason, setStandaloneReason] = useState("");
  const [body, setBody] = useState("");
  const [designJson, setDesignJson] = useState<VisualDesign | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [expires, setExpires] = useState<string | null>(null);
  const [assignee, setAssignee] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [writing, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const saving = writing || reading;
  const [files, setFiles] = useState<TechnicalFile[]>([]);
  const [installments, setInstallments] = useState<number | null>(null);
  const [dueDay, setDueDay] = useState<number | null>(null);
  const [validityDays, setValidityDays] = useState<number>(DEFAULT_VALIDITY_DAYS);
  const [paymentMethod, setPaymentMethod] = useState<ProposalPaymentMethod | null>(null);
  const [paymentNotes, setPaymentNotes] = useState<string>("");
  const [payTerms, setPayTerms] = useState<PaymentTerms | null>(null);
  const [entityId, setEntityId] = useState<string | null>(null);
  const [originInactive, setOriginInactive] = useState(false);
  const [scopeBrief, setScopeBrief] = useState<ProposalServiceScope>(() =>
    buildInitialServiceScope([]),
  );
  const [scopeDirty, setScopeDirty] = useState(false);
  const [openedVersion, setOpenedVersion] = useState<number | null>(null);
  const [openedScope, setOpenedScope] = useState<ProposalServiceScope | null>(null);
  const [openedLegacyScope, setOpenedLegacyScope] = useState<ProposalScopeBrief | null>(null);
  const [openedReview, setOpenedReview] = useState<ProposalTechnicalScopeReview | null>(null);
  const [technicalReference, setTechnicalReference] =
    useState<ProposalTechnicalScopeReference | null>(null);
  const [selectedScopeBaseline, setSelectedScopeBaseline] = useState<ProposalServiceScope | null>(
    null,
  );
  const [selectedAuthorKind, setSelectedAuthorKind] = useState<"commercial" | "technical" | null>(
    null,
  );
  const [commercialCompletionReason, setCommercialCompletionReason] = useState<string | null>(null);
  const initializedSource = useRef<string | null>(null);
  const viewAs = readViewAs();
  const canEditDraft =
    !permissions.isLoading &&
    !permissions.isError &&
    !!permissions.workspaceId &&
    !!user &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    (!creatingWithoutQuote || can(STANDALONE_ENTRY_PERMISSIONS.proposal)) &&
    ["own", "team", "workspace"].some((scope) =>
      can(`techsales.proposals.${editId ? "update" : "create"}.${scope}`),
    );
  const canEditTerms = canEditDraft;
  const canReadTechnicalRequests =
    !permissions.isLoading &&
    !permissions.isError &&
    ["own", "team", "workspace"].some((level) => can(`techsales.technical_scope.view.${level}`));
  useEffect(() => {
    if (!canReadTechnicalRequests) {
      setTechnicalReference(null);
      setSelectedScopeBaseline(null);
      setSelectedAuthorKind(null);
      setCommercialCompletionReason(null);
    }
  }, [canReadTechnicalRequests]);

  const res = draftQ.data;
  const draft: ProposalDraft | null = res && !res.reused ? res.draft : null;
  const eligibleTemplateIds = useMemo(
    () => new Set(draft?.eligible_sales_template_ids ?? []),
    [draft?.eligible_sales_template_ids],
  );
  const templatesReady =
    Array.isArray(draft?.eligible_sales_template_ids) &&
    !draftQ.isLoading &&
    !templatesQ.isLoading &&
    !templatesQ.isError;
  const templates = useMemo(
    () =>
      templatesReady
        ? (templatesQ.data ?? []).filter((template) => eligibleTemplateIds.has(template.id))
        : [],
    [eligibleTemplateIds, templatesQ.data, templatesReady],
  );
  const selectedTemplateUnavailable =
    !!templateId &&
    Array.isArray(draft?.eligible_sales_template_ids) &&
    !eligibleTemplateIds.has(templateId);
  const serviceIds = useMemo(
    () => (draft?.items ?? []).map((i) => i.service_catalog_id).filter((v): v is string => !!v),
    [draft],
  );
  const suggested = useMemo(
    () => suggestSalesTemplate(templates, serviceIds),
    [templates, serviceIds],
  );

  // Cotação que já tem proposta: abre o documento existente.
  useEffect(() => {
    if (res?.reused) {
      if (technicalScopeRequestId) {
        setReusedTechnicalSource({ key: sourceKey, id: res.existingId });
        return;
      }
      toast.info("Esta cotação já tem proposta.");
      onOpenChange(false);
      onDone?.(res.existingId);
      void navigate({ to: "/proposals/$id", params: { id: res.existingId } });
    }
  }, [res, navigate, onOpenChange, onDone, technicalScopeRequestId, sourceKey]);

  useEffect(() => {
    if (!open) initializedSource.current = null;
    if (!draft) return;
    const sourceKey = JSON.stringify([identity, effectiveSource]);
    if (initializedSource.current === sourceKey) return;
    initializedSource.current = sourceKey;
    setFiles(readTechnicalFiles(draft.variables));
    setOpenedVersion(draft.version);
    setOpenedScope(draft.service_scope ?? null);
    setOpenedLegacyScope(draft.scope_brief ?? null);
    setOpenedReview(draft.technical_scope_review ?? null);
    setTechnicalReference(null);
    setSelectedScopeBaseline(null);
    setSelectedAuthorKind(null);
    setCommercialCompletionReason(null);
    setSaving(false);
    setStep(0);
    setTitle(draft.title);
    setStandaloneReason(creatingWithoutQuote ? (initialStandaloneReason ?? "") : "");
    setBody(draft.body);
    setDesignJson(tryParseVisualDesign(draft.design_json));
    setAmount(draft.total_amount);
    setExpires(draft.expires_at ? draft.expires_at.slice(0, 10) : null);
    setAssignee(draft.assigned_to);
    setTemplateId(draft.proposal_template_id);
    setInstallments(draft.installments_count ?? null);
    setDueDay(draft.installments_due_day ?? null);
    setValidityDays(draft.validity_days ?? DEFAULT_VALIDITY_DAYS);
    setPaymentMethod(
      (PROPOSAL_PAYMENT_METHODS as readonly string[]).includes(draft.payment_method ?? "")
        ? (draft.payment_method as ProposalPaymentMethod)
        : null,
    );
    setPaymentNotes(draft.payment_notes ?? "");
    const pick = pickInitialLegalEntity(draft.legal_entity_id, draft.legal_entity_options ?? []);
    setEntityId(pick.id);
    setOriginInactive(pick.originInactive);
    setScopeBrief(buildInitialServiceScope(draft.items, draft.service_scope, draft.scope_brief));
    setScopeDirty(false);
    // Condições: as gravadas (da proposta ou da cotação) vencem; sem elas, parcelas antigas ou sugestão.
    const stored = parsePaymentTerms(draft.payment_terms);
    const suggested =
      stored ??
      suggestPaymentTerms(
        draft.items.map((i) => i.name),
        { installmentsCount: draft.installments_count, dueDay: draft.installments_due_day },
      );
    // PRAZO-MENSAL: na sugestão recorrente, o valor dos itens é a mensalidade.
    if (!stored && suggested.term && suggested.plan.kind === "monthly" && draft.total_amount) {
      suggested.monthlyAmount = draft.total_amount;
      setAmount(recurringTotal(draft.total_amount, suggested.plan.months));
    }
    setPayTerms(suggested);
  }, [draft, open, effectiveSource, identity, creatingWithoutQuote, initialStandaloneReason]);

  // Parcelas/dia continuam existindo para os modelos de contrato: derivados das condições.
  useEffect(() => {
    if (!payTerms) return;
    const l = legacyInstallments(payTerms, amount ?? 0);
    setInstallments(l.installments);
    if (l.dueDay != null) setDueDay(l.dueDay);
  }, [payTerms, amount]);

  const currency = draft?.currency ?? "BRL";
  const titleOk = title.trim().length > 0;
  const entityOptions = draft?.legal_entity_options ?? [];
  const entityOk = !!entityId;
  const standaloneReasonOk =
    !creatingWithoutQuote || standaloneReasonSchema.safeParse(standaloneReason).success;
  const step0Ok = titleOk && entityOk && standaloneReasonOk;
  const terms = useMemo(
    () => ({
      total: amount,
      currency,
      installments,
      dueDay,
      validityDays,
      paymentMethod,
      paymentNotes: paymentNotes || null,
      schedule: payTerms,
    }),
    [amount, currency, installments, dueDay, validityDays, paymentMethod, paymentNotes, payTerms],
  );
  // Mantém o bloco "Condições comerciais" do texto em sincronia com os campos.
  useEffect(() => {
    setBody((b) => (b ? upsertTermsBlock(b, terms) : b));
  }, [terms]);
  const pendingTerms = missingTerms(terms);
  const placeholders = countPlaceholders(body);

  function renderTemplate(t: Template): string {
    if (!draft) return normalizeProposalTemplateHtml(t.html);
    const html = normalizeProposalTemplateHtml(t.html).replace(
      /<p>\s*\{\{\{terms_block\}\}\}\s*<\/p>/g,
      "{{{terms_block}}}",
    );
    const selectedEntity = draft.legal_entity_options?.find((e) => e.id === entityId);
    return renderQuoteTemplate(html, {
      items_table: itemsTableHtml(draft.items),
      company: { name: draft.company_name ?? "", logo: draft.company_logo_url ?? null },
      provider: {
        name: selectedEntity?.name ?? "",
        logo: resolveProviderLogoUrl(selectedEntity?.logo_url, draft.workspace_logo_url),
      },
      contact: { name: draft.contact_name ?? "" },
      counterparty: { name: draft.company_name ?? "" },
      signer: draft.signer ?? {
        full_name: draft.contact_name ?? "",
        cpf: "",
        email: "",
      },
      deal: { name: draft.deal_name ?? "" },
      company_legal_name: draft.company_legal_name ?? draft.company_name ?? "",
      company_cnpj: draft.company_cnpj ?? "",
      // The selected workspace legal entity is WK; the deal company is the supplier in purchase models.
      contracting: {
        name: selectedEntity?.name ?? "",
        cnpj: selectedEntity?.cnpj ?? "",
      },
      payment_method: paymentMethodLabel(terms),
      installments_count: installments ?? "",
      installments_due_day: dueDay ?? "",
      installment_value: (() => {
        const v = installmentValue(amount, installments);
        return v != null ? formatCurrency(v, currency) : "";
      })(),
      validity_days: validityDays ?? "",
      terms_block: renderTermsBlock(terms),
      items: draft.items,
      total: amount != null ? formatCurrency(amount, currency) : "",
      ...proposalInvestmentSummary(draft?.items ?? [], currency),
      valid_until: expires ? format(parseISO(expires), "dd/MM/yyyy") : "",
    });
  }

  async function applyTemplate(t: Template) {
    if (!canEditDraft || !templates.some((template) => template.id === t.id)) return;
    const parsed = t.layout_kind === "visual" ? tryParseVisualDesign(t.design_json) : null;
    if (t.layout_kind === "visual" && !parsed) {
      toast.error(
        "Modelo visual inválido. Escolha outro modelo ou corrija-o em Modelos de proposta.",
      );
      return;
    }
    if ((body.trim() || designJson) && templateId !== t.id) {
      const { confirmDialog } = await import("@/components/ui/confirm-dialog");
      confirmingRef.current = true;
      const ok = await confirmDialog({
        title: "Trocar o conteúdo?",
        description: "O texto atual será substituído pelo do modelo escolhido.",
        confirmLabel: "Usar modelo",
      });
      // Mantém a trava até o foco voltar ao assistente.
      window.setTimeout(() => (confirmingRef.current = false), 300);
      if (!ok) return;
    }
    setTemplateId(t.id);
    if (parsed) {
      setDesignJson(structuredClone(parsed));
      setBody(extractPlainSummaryFromDesign(parsed));
    } else {
      setDesignJson(null);
      setBody(renderTemplate(t));
    }
  }

  function goNext() {
    // Ao entrar em Conteúdo sem texto, aplica o modelo sugerido.
    if (canEditDraft && step === 1 && !templateId && !body.trim() && !designJson) {
      const t = suggested ?? firstUsableSalesTemplate(templates);
      if (t) {
        if (t.layout_kind === "visual") {
          const parsed = tryParseVisualDesign(t.design_json);
          if (parsed) {
            setTemplateId(t.id);
            setDesignJson(structuredClone(parsed));
            setBody(extractPlainSummaryFromDesign(parsed));
          }
        } else {
          setTemplateId(t.id);
          setDesignJson(null);
          setBody(renderTemplate(t));
        }
      }
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  }

  const effectiveScope = scopeDirty || openedScope ? scopeBrief : null;
  const activeTechnicalReference = canReadTechnicalRequests ? technicalReference : null;
  const visibleReview =
    openedReview && !canReadTechnicalRequests
      ? {
          ...openedReview,
          requestId: null,
          responseVersion: null,
          sourceActorName: null,
          reviewedScope: null,
        }
      : openedReview;
  // A proposal viewer may receive a neutral review state without access to the
  // original request. Compare its already-visible draft, never a redacted null.
  const reviewBaseline = activeTechnicalReference
    ? selectedScopeBaseline
    : (visibleReview?.reviewedScope ?? openedScope);
  const technicalChanges = changedTechnicalScopeFields(reviewBaseline, effectiveScope);
  const hasTechnicalBaseline = activeTechnicalReference
    ? selectedAuthorKind === "technical"
    : visibleReview?.state === "technical" || visibleReview?.state === "requires_review";
  const requiresTechnicalReview =
    (!activeTechnicalReference && visibleReview?.state === "requires_review") ||
    (hasTechnicalBaseline && technicalChanges.length > 0);
  const canCompleteCommercial =
    canEditDraft &&
    !!(activeTechnicalReference?.requestId ?? visibleReview?.requestId) &&
    ["own", "team", "workspace"].some((level) => can(`techsales.technical_scope.update.${level}`));
  const scopeAuthorship = (
    <ProposalScopeAuthorship
      review={visibleReview}
      selectedReference={activeTechnicalReference}
      changedFields={
        requiresTechnicalReview
          ? [...new Set([...(openedReview?.changedFields ?? []), ...technicalChanges])]
          : []
      }
      requiresReview={requiresTechnicalReview}
      canCompleteCommercial={canCompleteCommercial}
      completionReason={commercialCompletionReason}
      onCompletionChange={setCommercialCompletionReason}
      disabled={!canEditDraft || saving}
    />
  );
  const composedPreview = useMemo(() => {
    try {
      return { ...composeProposalServiceScope(body, designJson, effectiveScope), error: null };
    } catch (cause) {
      return {
        body,
        design: designJson,
        error:
          cause instanceof Error ? cause.message : "Não foi possível preparar o escopo na prévia.",
      };
    }
  }, [body, designJson, effectiveScope]);

  async function afterSave(id: string) {
    void qc.invalidateQueries({ queryKey: ["deal-proposals"] });
    void qc.invalidateQueries({ queryKey: ["proposal", id] });
    void qc.invalidateQueries({ queryKey: ["proposal-doc", id] });
    void qc.invalidateQueries({ queryKey: ["proposal-scope-review"] });
    onOpenChange(false);
    onDone?.(id);
    void navigate({ to: "/proposals/$id", params: { id } });
  }

  async function submit(asDraft = false) {
    if (!effectiveSource || !draft || !canEditDraft || saving) return;
    if (!standaloneReasonOk)
      return void toast.error(
        "Informe o motivo para criar a proposta sem cotação, com 10 a 2.000 caracteres.",
      );
    if (composedPreview.error) return void toast.error(composedPreview.error);
    if (selectedTemplateUnavailable)
      return void toast.error(
        "Escolha um modelo de venda disponível ou remova o vínculo atual antes de salvar.",
      );
    if (!asDraft) {
      if (!payTerms) return void toast.error("Defina as condições de pagamento.");
      const termsErr = validatePaymentTerms(payTerms, amount ?? 0);
      if (termsErr.length) return void toast.error(termsErr.join(" "));
    }
    if (!entityId) return void toast.error(LEGAL_ENTITY_REQUIRED_MESSAGE);
    if (editId && openedVersion == null)
      return void toast.error("Reabra o assistente para carregar a versão atual da proposta.");
    if (
      commercialCompletionReason !== null &&
      requiresTechnicalReview &&
      (!canCompleteCommercial || commercialCompletionReason.trim().length < 10)
    )
      return void toast.error(
        "Informe o motivo da conclusão pelo Comercial com pelo menos 10 caracteres.",
      );
    setSaving(true);
    const savingIdentity = draftIdentity;
    try {
      const saved = await saveDraft({
        data: {
          source: effectiveSource,
          ...(creatingWithoutQuote ? { standaloneReason: standaloneReason.trim() } : {}),
          ...(editId && openedVersion != null ? { expectedVersion: openedVersion } : {}),
          title: title.trim(),
          body: designJson ? body.trim() || extractPlainSummaryFromDesign(designJson) : body,
          designJson,
          totalAmount: amount,
          currency,
          expiresAt: expires,
          assignedTo: assignee,
          proposalTemplateId: templateId,
          legalEntityId: entityId,
          installmentsCount: installments,
          installmentsDueDay: dueDay,
          validityDays,
          paymentMethod,
          paymentNotes: paymentNotes.trim() || null,
          paymentTerms: payTerms,
          technicalFiles: files,
          ...(effectiveScope ? { serviceScope: effectiveScope } : {}),
          ...(activeTechnicalReference
            ? { technicalScopeReference: activeTechnicalReference }
            : {}),
          ...(requiresTechnicalReview && commercialCompletionReason !== null
            ? { technicalScopeCommercialCompletion: { reason: commercialCompletionReason.trim() } }
            : {}),
        },
      });
      if (currentDraftIdentity.current !== savingIdentity) return;
      toast.success(
        saved.reused
          ? "Esta cotação já tem proposta."
          : requiresTechnicalReview && commercialCompletionReason === null
            ? "Rascunho salvo com revisão técnica pendente."
            : activeTechnicalReference || hasTechnicalBaseline
              ? "Proposta salva. Confira a autoria e a revisão do escopo antes do envio."
              : asDraft
                ? "Rascunho salvo."
                : editId
                  ? "Proposta atualizada."
                  : "Proposta criada.",
      );
      await afterSave(saved.id);
    } catch (cause) {
      if (currentDraftIdentity.current === savingIdentity)
        toast.error(friendlyLegalEntityError((cause as Error).message));
    } finally {
      if (currentDraftIdentity.current === savingIdentity) setSaving(false);
    }
  }

  const memberName = (id: string | null) => (id ? members.nameFor(id) : "Sem responsável");
  const chosen = templates.find((t) => t.id === templateId) ?? null;

  function handleScopeBriefChange(next: ProposalServiceScope) {
    if (!canEditDraft) return;
    setScopeBrief(next);
    setScopeDirty(true);
    setCommercialCompletionReason(null);
  }

  function handleTechnicalScopeApply(
    next: ProposalServiceScope,
    reference: ProposalTechnicalScopeReference,
    authorKind: "commercial" | "technical",
  ) {
    if (!canEditDraft) return;
    handleScopeBriefChange(next);
    setTechnicalReference(reference);
    setSelectedScopeBaseline(next);
    setSelectedAuthorKind(authorKind);
  }

  async function handleGenerateScope(brief: ProposalServiceScope) {
    if (!canEditDraft) throw new Error("Sem permissão para editar este escopo.");
    const selectedEntity = draft?.legal_entity_options?.find((entity) => entity.id === entityId);
    return generateScope({
      data: {
        ...(editId ? { proposalId: editId } : {}),
        ...(draft?.quote_id ? { quoteId: draft.quote_id } : {}),
        ...(draft?.deal_id ? { dealId: draft.deal_id } : {}),
        brief,
        context: {
          title: title.trim() || draft?.title || "",
          companyName: draft?.company_name ?? null,
          providerName: selectedEntity?.name ?? null,
        },
      },
    });
  }

  const reviewVisualContext: VisualRenderContext = useMemo(() => {
    const selectedEntity = draft?.legal_entity_options?.find((e) => e.id === entityId);
    const instVal = installmentValue(amount, installments);
    const instValFormatted = instVal != null ? formatCurrency(instVal, currency) : "";
    const pmLabel = paymentMethodLabel(terms);
    const termsSummary = payTerms ? describePaymentTerms(payTerms) : "";
    const installmentsSummary =
      termsSummary ||
      (installments && instValFormatted
        ? `${installments}x de ${instValFormatted}${pmLabel ? ` via ${pmLabel}` : ""}`
        : pmLabel || "Condições conforme proposta");
    return {
      proposalTitle: title,
      companyName: draft?.company_name ?? null,
      clientLogoUrl: draft?.company_logo_url ?? null,
      counterpartyName: draft?.company_name ?? null,
      companyLegalName: draft?.company_legal_name ?? draft?.company_name ?? null,
      companyCnpj: draft?.company_cnpj ?? "",
      contactName: draft?.contact_name ?? null,
      signerFullName: draft?.signer?.full_name || draft?.contact_name || null,
      contactEmail: draft?.signer?.email || null,
      dealName: draft?.deal_name ?? title,
      total: amount != null ? formatCurrency(amount, currency) : "",
      validUntil: expires ? format(parseISO(expires), "dd/MM/yyyy") : "",
      validityDays: validityDays ?? "",
      date: format(new Date(), "dd/MM/yyyy"),
      contractingName: selectedEntity?.name ?? "",
      contractingCnpj: selectedEntity?.cnpj ?? "",
      contractingLogoUrl: selectedEntity?.logo_url ?? null,
      workspaceLogoUrl: draft?.workspace_logo_url ?? null,
      agentName: assignee ? members.nameFor(assignee) : null,
      paymentMethod: pmLabel,
      installmentsCount: installments ?? "",
      installmentValue: instValFormatted,
      installmentsSummary,
      paymentTermsSummary: termsSummary || installmentsSummary,
      items: draft?.items ?? [],
    };
  }, [
    amount,
    assignee,
    currency,
    draft,
    entityId,
    expires,
    installments,
    members,
    payTerms,
    terms,
    title,
    validityDays,
  ]);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => (saving || (!v && confirmingRef.current) ? undefined : onOpenChange(v))}
    >
      <DialogContent
        className={cn(
          "max-h-[92vh] overflow-y-auto",
          step === 2 && designJson
            ? "max-w-[96vw]"
            : step === 3 && designJson
              ? "max-w-4xl"
              : "max-w-3xl",
        )}
        // A confirmação "Trocar o conteúdo?" abre por cima; clicar nela não fecha o assistente.
        onInteractOutside={(e) => {
          if (confirmingRef.current) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {editId ? "Editar proposta" : "Nova proposta"}
            {draft?.quote_number ? (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                a partir da cotação {draft.quote_number}
              </span>
            ) : null}
          </DialogTitle>
          <DialogDescription>
            {editId
              ? "Revise cada passo. As alterações só são gravadas no último passo."
              : "Revise cada passo. A proposta só é criada no último passo."}
          </DialogDescription>
        </DialogHeader>

        <ol className="mb-2 grid grid-cols-4 gap-2" aria-label="Etapas">
          {STEPS.map((s, i) => {
            const done = i < step;
            const active = i === step;
            return (
              <li key={s.key} aria-current={active ? "step" : undefined}>
                <div
                  className={cn(
                    "flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs",
                    active && "border-primary bg-primary/5 text-primary",
                    done && "border-primary/40 text-foreground",
                    !active && !done && "text-muted-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px]",
                      (active || done) && "border-primary bg-primary text-primary-foreground",
                    )}
                  >
                    {done ? <Check className="h-3 w-3" /> : i + 1}
                  </span>
                  <span className="truncate">{s.label}</span>
                </div>
              </li>
            );
          })}
        </ol>

        {selectedTemplateUnavailable && (
          <p
            role="status"
            className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
          >
            O modelo vinculado não está disponível para esta proposta. Na etapa Conteúdo, escolha um
            modelo de venda disponível ou remova o vínculo para salvar. O texto e o conteúdo visual
            existentes estão preservados.
          </p>
        )}

        {draftQ.isLoading || res?.reused ? (
          <div className="space-y-2" aria-busy="true">
            <div className="h-9 animate-pulse rounded-md bg-muted" />
            <div className="h-9 animate-pulse rounded-md bg-muted" />
            <div className="h-32 animate-pulse rounded-md bg-muted" />
          </div>
        ) : draftQ.isError ? (
          <div className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm">
            <p className="text-destructive">
              {(draftQ.error as Error)?.message || "Não foi possível carregar os dados."}
            </p>
            <Button size="sm" variant="outline" onClick={() => void draftQ.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : draft ? (
          <>
            {step === 0 && (
              <div className="space-y-4">
                {creatingWithoutQuote && (
                  <div className="space-y-1.5">
                    <Label htmlFor="pw-standalone-reason">
                      Por que criar a proposta sem cotação? *
                    </Label>
                    <Textarea
                      id="pw-standalone-reason"
                      value={standaloneReason}
                      disabled={!canEditDraft}
                      maxLength={2000}
                      onChange={(event) => setStandaloneReason(event.target.value)}
                      aria-invalid={!standaloneReasonOk}
                    />
                    <p className="text-xs text-muted-foreground">
                      O motivo fica no histórico interno. A cotação não será criada nem marcada como
                      aceita; as aprovações da proposta continuam valendo.
                    </p>
                    {!standaloneReasonOk && (
                      <p className="text-xs text-destructive">Informe de 10 a 2.000 caracteres.</p>
                    )}
                    {!can(STANDALONE_ENTRY_PERMISSIONS.proposal) && (
                      <p role="alert" className="text-xs text-destructive">
                        Você não tem permissão para criar proposta sem cotação.
                      </p>
                    )}
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="pw-title">Título *</Label>
                  <Input
                    id="pw-title"
                    disabled={!canEditDraft}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                  {!titleOk && <p className="text-xs text-destructive">Informe o título.</p>}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pw-entity">Empresa emissora (CNPJ) *</Label>
                  <Select
                    value={entityId ?? undefined}
                    onValueChange={(v) => setEntityId(v)}
                    disabled={!canEditDraft || entityOptions.length === 0}
                  >
                    <SelectTrigger id="pw-entity" aria-invalid={!entityOk}>
                      <SelectValue
                        placeholder={
                          entityOptions.length ? "Selecione a empresa" : "Nenhuma empresa ativa"
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {entityOptions.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.name}
                          {o.cnpj ? ` — ${o.cnpj}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!entityOk && (
                    <p className="text-xs text-destructive" role="alert">
                      {entityOptions.length === 0
                        ? "Não há empresa (CNPJ) ativa no workspace. Cadastre uma em Configurações › Empresas (CNPJs)."
                        : originInactive
                          ? LEGAL_ENTITY_INACTIVE_HINT
                          : LEGAL_ENTITY_REQUIRED_MESSAGE}
                    </p>
                  )}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="pw-assignee">Responsável</Label>
                    <Select
                      disabled={!canEditDraft}
                      value={assignee ?? NONE}
                      onValueChange={(v) => setAssignee(v === NONE ? null : v)}
                    >
                      <SelectTrigger id="pw-assignee">
                        <SelectValue placeholder="Selecione" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Sem responsável</SelectItem>
                        {(members.data ?? []).map((m) => (
                          <SelectItem key={m.user_id} value={m.user_id}>
                            {m.full_name || m.user_id.slice(0, 8)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label>Validade</Label>
                    <DatePicker
                      value={expires ? parseISO(expires) : undefined}
                      onChange={(d) => setExpires(format(d, "yyyy-MM-dd"))}
                      onClear={() => setExpires(null)}
                      placeholder="Sem validade"
                      ariaLabel="Validade da proposta"
                      align="start"
                      side="bottom"
                      className="w-full justify-start"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="pw-validity">Vigência do contrato (dias)</Label>
                    <Input
                      id="pw-validity"
                      disabled={!canEditTerms}
                      type="number"
                      min={1}
                      max={3650}
                      value={validityDays}
                      onChange={(e) =>
                        setValidityDays(clampInt(e.target.value, 1, 3650) ?? DEFAULT_VALIDITY_DAYS)
                      }
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="pw-payment-method">Forma de pagamento</Label>
                    <Select
                      value={paymentMethod ?? NONE}
                      onValueChange={(v) =>
                        setPaymentMethod(v === NONE ? null : (v as ProposalPaymentMethod))
                      }
                      disabled={!canEditTerms}
                    >
                      <SelectTrigger id="pw-payment-method">
                        <SelectValue placeholder="Selecione" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Não informada</SelectItem>
                        {PROPOSAL_PAYMENT_METHODS.map((m) => (
                          <SelectItem key={m} value={m}>
                            {PAYMENT_METHOD_LABELS[m]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="pw-payment-notes">Observação do pagamento</Label>
                    <Input
                      id="pw-payment-notes"
                      disabled={!canEditTerms}
                      maxLength={500}
                      placeholder="Ex.: chave PIX no CNPJ"
                      value={paymentNotes}
                      onChange={(e) => setPaymentNotes(e.target.value)}
                    />
                  </div>
                </div>
                {payTerms && (
                  <fieldset disabled={!canEditTerms} className="min-w-0">
                    <legend className="sr-only">Condições de pagamento</legend>
                    <PaymentTermsEditor
                      terms={payTerms}
                      onChange={setPayTerms}
                      total={amount ?? 0}
                      currency={currency}
                      description="Vêm da cotação; ajuste se a negociação mudou."
                      onTotalChange={setAmount}
                    />
                  </fieldset>
                )}
                <p className="text-xs text-muted-foreground">
                  {[draft.company_name, draft.contact_name, draft.deal_name]
                    .filter(Boolean)
                    .join(" · ") || "Sem empresa, contato ou negócio vinculados."}
                </p>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4">
                {draft.items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {draft.quote_id || draft.deal_id
                      ? "A origem não tem itens de linha."
                      : "Sem itens vinculados."}
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground">
                      Itens {draft.items_origin === "quote" ? "da cotação" : "do negócio"}
                    </p>
                    <ul className="divide-y rounded-md border">
                      {draft.items.map((it) => (
                        <li key={it.id} className="p-2">
                          <div className="text-sm font-medium">{it.name}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">
                            {it.billing}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs text-muted-foreground">
                      Para mudar os itens, edite{" "}
                      {draft.items_origin === "quote"
                        ? "a cotação"
                        : "os itens de linha do negócio"}
                      .
                    </p>
                  </>
                )}
                <div className="space-y-1.5 sm:max-w-xs">
                  <Label htmlFor="pw-amount">Valor total da proposta</Label>
                  <CurrencyInput
                    id="pw-amount"
                    disabled={!canEditDraft}
                    value={amount}
                    onValueChange={setAmount}
                    currency={currency}
                  />
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">Modelo de proposta</p>
                  {templateId && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!canEditDraft}
                      onClick={() => setTemplateId(null)}
                    >
                      Remover vínculo do modelo
                    </Button>
                  )}
                  {!templatesReady ? (
                    <div className="h-16 animate-pulse rounded-md bg-muted" />
                  ) : templates.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Nenhum modelo de venda disponível. Você pode continuar com o conteúdo da
                      proposta.
                    </p>
                  ) : (
                    <div
                      role="radiogroup"
                      aria-label="Modelo de proposta"
                      className="grid gap-2 sm:grid-cols-2"
                    >
                      {templates.map((t) => {
                        const active = t.id === templateId;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            disabled={!canEditDraft}
                            onClick={() => void applyTemplate(t)}
                            className={cn(
                              "rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              active ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                            )}
                          >
                            <div className="flex items-center gap-2 text-sm font-medium">
                              {t.name}
                              {t.layout_kind === "visual" && (
                                <span className="inline-flex items-center rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                  Visual
                                </span>
                              )}
                              {suggested?.id === t.id && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-primary/40 px-1.5 py-0.5 text-[10px] text-primary">
                                  <Sparkles className="h-3 w-3" aria-hidden="true" /> Sugerido
                                </span>
                              )}
                            </div>
                            {t.description && (
                              <p className="mt-1 text-xs text-muted-foreground">{t.description}</p>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {suggested && (
                    <p className="text-xs text-muted-foreground">
                      Sugestão baseada nos serviços do catálogo dos itens de linha.
                    </p>
                  )}
                </div>
                <TechnicalFiles
                  files={files}
                  change={canEditDraft ? setFiles : undefined}
                  busy={saving}
                  setBusy={setReading}
                />
                {draft.deal_id && (
                  <TechnicalScopeProposalSupport
                    source={{ dealId: draft.deal_id, quoteId: draft.quote_id, proposalId: editId }}
                    requestId={technicalScopeRequestId}
                    scope={scopeBrief}
                    canEdit={canEditDraft}
                    onApply={handleTechnicalScopeApply}
                    revisionParentId={
                      activeTechnicalReference?.requestId ?? visibleReview?.requestId
                    }
                    onConfirmingChange={(confirming) => {
                      confirmingRef.current = confirming;
                    }}
                  />
                )}
                {scopeAuthorship}
                <ProposalScopeCopilot
                  brief={scopeBrief}
                  canEdit={canEditDraft}
                  action={editId ? "update" : "create"}
                  persistedScope={openedScope}
                  legacyScope={openedLegacyScope}
                  onConfirmingChange={(confirming) => {
                    confirmingRef.current = confirming;
                  }}
                  hasSourceItems={draft.items.length > 0}
                  hasLegacyScope={!!openedLegacyScope && !openedScope}
                  onChange={handleScopeBriefChange}
                  onGenerate={handleGenerateScope}
                  defaultOpen
                />
                {composedPreview.error && (
                  <p role="alert" className="text-xs text-destructive">
                    {composedPreview.error}
                  </p>
                )}
                {designJson ? (
                  <VisualProposalEditor
                    value={designJson}
                    editable={canEditDraft}
                    onChange={setDesignJson}
                    previewContext={reviewVisualContext}
                    previewLabel={title.trim() || "Proposta atual"}
                  />
                ) : (
                  <WordEditor
                    value={body}
                    onChange={setBody}
                    editable={canEditDraft}
                    minHeight={300}
                  />
                )}
              </div>
            )}

            {step === 3 && (
              <div className="space-y-3 text-sm">
                <TechnicalFiles files={files} />
                {scopeAuthorship}
                {composedPreview.error && (
                  <p role="alert" className="text-destructive">
                    {composedPreview.error}
                  </p>
                )}
                <dl className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">Título</dt>
                    <dd className="font-medium">{title}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Responsável</dt>
                    <dd>{memberName(assignee)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Valor total</dt>
                    <dd className="tabular-nums">
                      {amount != null ? formatCurrency(amount, currency) : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Validade</dt>
                    <dd>{expires ? format(parseISO(expires), "dd/MM/yyyy") : "Sem validade"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Condições de pagamento</dt>
                    <dd>
                      {payTerms
                        ? describePaymentTerms(payTerms)
                        : installments
                          ? `${installments}x${dueDay ? ` · vence dia ${dueDay}` : ""}`
                          : "Não informado"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Forma de pagamento</dt>
                    <dd>{paymentMethodLabel(terms) || "Não informada"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Vigência</dt>
                    <dd>{validityDays} dias</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Modelo</dt>
                    <dd>{chosen?.name ?? (templateId ? "Modelo vinculado" : "Nenhum")}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Itens</dt>
                    <dd>{draft.items.length}</dd>
                  </div>
                </dl>
                {(pendingTerms.length > 0 || placeholders > 0) && (
                  <div
                    role="status"
                    className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
                  >
                    {pendingTerms.length > 0 && (
                      <p>Condições para o contrato ainda vazias: {pendingTerms.join(", ")}.</p>
                    )}
                    {placeholders > 0 && (
                      <p>
                        O texto ainda tem {placeholders} trecho(s) "[Escreva aqui ...]" para
                        completar.
                      </p>
                    )}
                  </div>
                )}
                <ProposalReviewPreview
                  design={composedPreview.design}
                  body={composedPreview.body}
                  context={reviewVisualContext}
                  workspaceLogoUrl={draft.workspace_logo_url ?? null}
                  draftLabel={title.trim() || "Proposta atual"}
                />
              </div>
            )}
          </>
        ) : null}

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <div className="flex items-center gap-2">
            {step > 0 && (
              <Button variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={saving}>
                <ChevronLeft className="mr-1 h-4 w-4" /> Voltar
              </Button>
            )}
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
          </div>
          <div className="flex items-center gap-2">
            {step < STEPS.length - 1 && (
              <Button
                variant="outline"
                onClick={() => void submit(true)}
                disabled={
                  saving ||
                  !draft ||
                  !step0Ok ||
                  !canEditDraft ||
                  selectedTemplateUnavailable ||
                  !!composedPreview.error
                }
              >
                {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                Salvar rascunho
              </Button>
            )}
            {step < STEPS.length - 1 ? (
              <Button onClick={goNext} disabled={!draft || !step0Ok}>
                Avançar <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            ) : (
              <Button
                onClick={() => void submit()}
                disabled={
                  saving ||
                  !step0Ok ||
                  !canEditDraft ||
                  selectedTemplateUnavailable ||
                  !!composedPreview.error
                }
              >
                {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                {editId ? "Salvar proposta" : "Criar proposta"}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
