import { ContractAttachmentsCard } from "@/components/contracts/contract-attachments-card";
import { StandaloneEntryHistory } from "@/components/contracts/standalone-entry-history";
import { ContractAcceptanceCard } from "@/components/contracts/contract-acceptance-card";
import { serviceTypeLabel } from "@/lib/contracts/import-schemas";
import { ContractSignatureCard } from "@/components/hiring/contract-signature-card";
import { ContractLegacyPanel } from "@/components/contracts/legacy/contract-legacy-panel";
import { useContractLegacy } from "@/components/contracts/legacy/use-contract-legacy";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { WorkScreenAccess, WorkRecordAccess } from "@/components/work-access";
import { useWorkCapabilities } from "@/lib/access-control/use-work-capabilities";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Circle,
  Eye,
  FileText,
  Trash2,
  Save,
  GitBranch,
  MoreHorizontal,
} from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContractPaymentTermsCard } from "@/components/contracts/contract-payment-terms-card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CONTRACT_STAGES,
  contractNextStep,
  type ContractDetailTab,
  type NextStep,
  type NextStepAction,
} from "@/lib/contracts/contract-next-step";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { CurrencyCommitInput } from "@/components/ui/currency-commit-input";
import { WordEditor } from "@/components/word-editor-lazy";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ContractLaterAssociationsCard } from "@/components/contracts/contract-later-associations-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  getContract,
  updateContract,
  deleteContract,
  setContractLegalEntity,
} from "@/lib/contracts.functions";
import { ContractServices } from "@/components/services/contract-services";
import { ContractApprovalsPanel } from "@/components/contracts/contract-approvals-panel";
import { ContractParentLink } from "@/components/contracts/contract-parent-link";
import { PurchaseSalesPanel } from "@/components/contracts/purchase-sales-panel";
import { PurchaseProjectAllocationsCard } from "@/components/contracts/purchase-project-allocations-card";
import { OperationalScheduleCard } from "@/components/contracts/operational-schedule-card";
import { OperationalExecutionCard } from "@/components/contracts/operational-execution-card";
import { PurchaseRegularizationCard } from "@/components/contracts/purchase-regularization-card";
import {
  ContractAmendmentsPanel,
  type AmendmentRow,
} from "@/components/contracts/contract-amendments-panel";
import {
  MainContractPicker,
  type MainContractOption,
} from "@/components/contracts/main-contract-picker";
import { ContractLinksHistoryCard } from "@/components/contracts/contract-links-history-card";
import { AiLinkSuggestionsHistoryCard } from "@/components/contracts/ai-link-suggestions-history-card";

import { ContractFileViewerDialog } from "@/components/contracts/contract-file-viewer-dialog";
import { ContractBodyFromSourceButton } from "@/components/contracts/contract-body-from-source-button";
import { PurchaseTemplateFill } from "@/components/contracts/purchase-template-fill";
import { PurchasePayablesPanel } from "@/components/contracts/purchase-payables-panel";
import { formatCurrency, formatDateTime } from "@/lib/crm";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { DELETE_NOT_ALLOWED_TITLE } from "@/lib/access-control/use-can-delete";
import { DEFAULT_CONTRACTS_SEARCH } from "@/lib/contracts/list-search";
import { LinkedProjectsCard } from "@/components/projects/linked-projects-card";

import { IsoDatePicker } from "@/components/iso-date-picker";
import { LegalEntityField } from "@/components/finance/legal-entity-select";
import { EffectiveTermsCard } from "@/components/contracts/effective-terms-card";
export const Route = createFileRoute("/_authenticated/contracts/$id")({
  head: () => ({
    meta: [
      { title: "Ficha do contrato — TechContracts" },
      {
        name: "description",
        content:
          "Documento, partes, vínculos e trilha de regularização ou descarte de contratos no TechContracts.",
      },
      { property: "og:title", content: "Ficha do contrato — TechContracts" },
      {
        property: "og:description",
        content: "Consulta e gestão autorizada de contratos, originais e histórico no TechERP.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: WorkDetailAccess,
});

const STATUS_LABEL: Record<string, string> = {
  draft: "Rascunho",
  in_review: "Em revisão",
  in_negotiation: "Em negociação",
  awaiting_signature: "Aguardando assinatura",
  active: "Ativo",
  renewing: "Renovando",
  ended: "Encerrado",
  terminated: "Rescindido",
};

const STATUS_TONE: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  in_review: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  in_negotiation: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  awaiting_signature: "bg-purple-500/10 text-purple-700 dark:text-purple-400",
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  renewing: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-400",
  ended: "bg-muted text-muted-foreground",
  terminated: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
};

type Status = keyof typeof STATUS_LABEL;

function ContractStageStepper({ current }: { current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-2" aria-label="Etapas do contrato">
      {CONTRACT_STAGES.map((label, i) => {
        const done = i < current;
        const now = i === current;
        return (
          <li key={label} className="flex items-center gap-2">
            <span
              aria-current={now ? "step" : undefined}
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium",
                now && "border-primary bg-primary/10 text-primary",
                done && "border-border bg-muted text-foreground",
                !now && !done && "border-border text-muted-foreground",
              )}
            >
              {done ? (
                <Check className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <Circle className="h-3 w-3" aria-hidden />
              )}
              {label}
              {done && <span className="sr-only"> — concluída</span>}
            </span>
            {i < CONTRACT_STAGES.length - 1 && (
              <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function ContractNextStepCard({
  step,
  onAction,
}: {
  step: NextStep;
  onAction: (a: NextStepAction) => void;
}) {
  const btn = (a: NextStepAction, primary: boolean) => (
    <Button
      key={a.label}
      size="sm"
      variant={primary ? "default" : "outline"}
      disabled={!!a.disabledReason}
      title={a.disabledReason}
      onClick={() => onAction(a)}
    >
      {a.label}
    </Button>
  );
  return (
    <section
      aria-labelledby="contract-next-step"
      className="rounded-xl border border-primary/30 bg-primary/5 p-5 space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-primary">Próximo passo</p>
          <h2 id="contract-next-step" className="text-lg font-semibold text-foreground mt-1">
            {step.headline}
          </h2>
          <p className="text-sm text-muted-foreground mt-1">{step.explanation}</p>
          {step.primary?.disabledReason && (
            <p className="text-xs text-muted-foreground mt-1" role="note">
              {step.primary.disabledReason}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {step.secondary.map((a) => btn(a, false))}
          {step.primary && btn(step.primary, true)}
        </div>
      </div>
      {step.checklist.length > 0 && (
        <ul className="grid gap-1.5 sm:grid-cols-3 text-sm">
          {step.checklist.map((c) => (
            <li key={c.label} className="flex items-center gap-2">
              {c.done ? (
                <Check className="h-4 w-4 text-primary" aria-hidden />
              ) : (
                <AlertCircle className="h-4 w-4 text-destructive" aria-hidden />
              )}
              <span className={c.done ? "text-foreground" : "text-destructive"}>
                {c.label}
                <span className="sr-only">{c.done ? " — concluído" : " — pendente"}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ContractDetail() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const get = useServerFn(getContract);
  const upd = useServerFn(updateContract);
  const del = useServerFn(deleteContract);
  const setEntityFn = useServerFn(setContractLegalEntity);

  const { data: contract, isLoading } = useQuery({
    queryKey: ["contract", id],
    queryFn: () => get({ data: { id } }),
  });

  const legacy = useContractLegacy(id);
  const access = useWorkCapabilities("techcontracts.contracts", [id]);
  const canUpdateContract = access.for(id).can_update && legacy.gate !== "discarded";
  const { can } = usePermissions();
  const canTransition = can("techcontracts.contract_transition.manage.workspace");
  const canDelete = access.for(id).can_delete;

  const [title, setTitle] = useState("");
  const [role, setRole] = useState<"provider" | "client">("provider");
  const [status, setStatus] = useState<Status>("draft");
  const [documentKind, setDocumentKind] = useState<"main" | "amendment">("main");
  const [mainContract, setMainContract] = useState<MainContractOption | null>(null);
  const [totalValue, setTotalValue] = useState<number>(0);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [autoRenew, setAutoRenew] = useState(false);
  const [noticeDays, setNoticeDays] = useState<number>(30);
  const [bodyHtml, setBodyHtml] = useState("");
  const [legalEntityId, setLegalEntityId] = useState<string>("");
  const [entityChangedNotice, setEntityChangedNotice] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [tab, setTab] = useState<ContractDetailTab | "planning">("overview");

  useEffect(() => {
    if (!contract) return;
    setTitle(contract.title ?? "");
    setRole((contract.role as "provider" | "client") ?? "provider");
    setStatus((contract.status as Status) ?? "draft");
    const kind = (contract as { document_kind?: string }).document_kind === "amendment";
    setDocumentKind(kind ? "amendment" : "main");
    const parentAmendment = (contract as { amendmentOf?: AmendmentRow | null }).amendmentOf ?? null;
    setMainContract(
      parentAmendment
        ? {
            id: parentAmendment.id,
            number: parentAmendment.number,
            title: parentAmendment.title,
            status: parentAmendment.status,
            role: parentAmendment.role,
          }
        : null,
    );
    setTotalValue(Number(contract.total_value ?? 0));
    setStartsAt(contract.starts_at ? contract.starts_at.slice(0, 10) : "");
    setEndsAt(contract.ends_at ? contract.ends_at.slice(0, 10) : "");
    setAutoRenew(Boolean(contract.auto_renew));
    setNoticeDays(Number(contract.notice_days ?? 30));
    setBodyHtml(contract.body_html ?? "");
    const savedLe =
      contract.contracting_legal_entity_id ??
      (contract as { legal_entity_id?: string | null }).legal_entity_id ??
      "";
    setLegalEntityId(savedLe);
  }, [contract]);

  const savedLegalEntityId =
    contract?.contracting_legal_entity_id ??
    (contract as { legal_entity_id?: string | null } | null)?.legal_entity_id ??
    "";
  const acceptanceHasUnsavedChanges =
    !!contract &&
    (title.trim() !== (contract.title ?? "").trim() ||
      role !== contract.role ||
      status !== contract.status ||
      documentKind !==
        ((contract as { document_kind?: string }).document_kind === "amendment"
          ? "amendment"
          : "main") ||
      totalValue !== Number(contract.total_value ?? 0) ||
      startsAt !== (contract.starts_at?.slice(0, 10) ?? "") ||
      endsAt !== (contract.ends_at?.slice(0, 10) ?? "") ||
      autoRenew !== Boolean(contract.auto_renew) ||
      noticeDays !== Number(contract.notice_days ?? 30) ||
      bodyHtml !== (contract.body_html ?? "") ||
      legalEntityId !== savedLegalEntityId);
  const hasAcceptedDraft = Boolean(
    contract?.metadata &&
    typeof contract.metadata === "object" &&
    "accepted_contract_draft" in contract.metadata,
  );
  const canEditLegalEntity = Boolean(
    canUpdateContract &&
    legacy.gate !== "discarded" &&
    !hasAcceptedDraft &&
    !contract?.signed_at &&
    ["draft", "in_review", "in_negotiation"].includes(status),
  );
  const legalEntityReadOnlyReason = !canEditLegalEntity
    ? hasAcceptedDraft
      ? "Definida pela minuta aceita. Alterações exigem termo aditivo."
      : contract?.signed_at || !["draft", "in_review", "in_negotiation"].includes(status)
        ? "Após envio para assinatura ou ativação, altere a empresa prestadora por termo aditivo."
        : !canUpdateContract
          ? "Sem permissão para alterar este contrato."
          : null
    : null;

  const amendmentMissingParent = documentKind === "amendment" && !mainContract;

  async function changeDocumentKind(next: "main" | "amendment") {
    if (next === "main" && documentKind === "amendment" && mainContract) {
      const ok = await confirmDialog(
        "Mudar para Principal remove o vínculo de aditivo (contrato principal, número e vigência do aditivo). Continuar?",
      );
      if (!ok) return;
      setMainContract(null);
    }
    setDocumentKind(next);
  }

  async function save() {
    if (amendmentMissingParent) {
      toast.error("Selecione o contrato principal: um aditivo precisa estar vinculado.");
      return;
    }
    setSaving(true);
    try {
      let changedEntity = false;
      if (canEditLegalEntity && legalEntityId && legalEntityId !== savedLegalEntityId) {
        const res = await setEntityFn({ data: { contractId: id, legalEntityId } });
        changedEntity = Boolean(res.changed);
      }
      await upd({
        data: {
          id,
          patch: {
            title: title.trim(),
            role,
            status,
            document_kind: documentKind,
            amendment_of_id: documentKind === "amendment" ? (mainContract?.id ?? null) : null,
            total_value: totalValue,
            starts_at: startsAt || null,
            ends_at: endsAt || null,
            auto_renew: autoRenew,
            notice_days: noticeDays,
            body_html: bodyHtml || null,
          },
        },
      });

      if (changedEntity) {
        setEntityChangedNotice(true);
        toast.success(
          "Contrato e empresa prestadora atualizados. Revise o texto na aba Documento se já houver cláusulas preenchidas.",
        );
      } else {
        toast.success("Contrato atualizado.");
      }
      qc.invalidateQueries({ queryKey: ["contract", id] });
      qc.invalidateQueries({ queryKey: ["contract-link-events", id] });
      qc.invalidateQueries({ queryKey: ["contracts"] });
      qc.invalidateQueries({ queryKey: ["contract-acceptance"] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (legacy.gate !== "none") {
      toast.error(
        "Contratos legados preservam o original e a trilha. Use Descartar legado pendente no painel da ficha.",
      );
      return;
    }
    if (!canDelete) {
      toast.error(DELETE_NOT_ALLOWED_TITLE);
      return;
    }
    if (!(await confirmDialog("Excluir este contrato?"))) return;
    try {
      const res = await del({ data: { id } });
      if ("archived" in res && res.archived) {
        toast.success("Contrato encerrado: o histórico da preparação é preservado.");
        await qc.invalidateQueries({ queryKey: ["contract", id] });
        await qc.invalidateQueries({ queryKey: ["contracts"] });
        return;
      }
      toast.success("Contrato excluído.");
      qc.removeQueries({ queryKey: ["contract", id] });
      await qc.invalidateQueries({ queryKey: ["contracts"] });
      navigate({ to: "/contracts", search: DEFAULT_CONTRACTS_SEARCH });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const nextStep = contractNextStep({
    status,
    startsAt: startsAt || null,
    endsAt:
      (contract?.effective?.applied.length ? contract.effective.ends_at : null) ?? (endsAt || null),
    totalValue,
    hasBody: bodyHtml.trim().length > 0,
    canUpdate: canUpdateContract,
    canTransition,
    canActivate: can("techcontracts.contract_activation.manage.workspace"),
    today: new Date(),
    legacy: legacy.gate,
    legacyEligible: legacy.mode === "eligible",
  });

  const runNextStep = (action: NextStepAction) => {
    if (action.target.kind === "measurements") {
      void navigate({ to: "/contracts/$id/medicoes", params: { id } });
      return;
    }
    setTab(action.target.tab);
  };

  if (isLoading) {
    return <p className="p-6 text-sm text-muted-foreground">Carregando…</p>;
  }
  if (!contract) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">Contrato não encontrado.</p>
        <Button variant="outline" asChild className="mt-4">
          <Link to="/contracts" search={DEFAULT_CONTRACTS_SEARCH}>
            Voltar
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-5 max-w-5xl">
      <div className="bg-card rounded-2xl shadow-sm border border-border/60 p-6 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-5 min-w-0">
            <Button variant="ghost" size="icon" asChild className="rounded-full">
              <Link to="/contracts" search={DEFAULT_CONTRACTS_SEARCH}>
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
            <div className="w-14 h-14 shrink-0 rounded-full bg-gradient-to-tr from-primary to-purple-500 flex items-center justify-center text-white shadow-lg shadow-primary/20 border-4 border-card">
              <FileText className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-3 flex-wrap">
                <h1 className="text-2xl font-bold text-foreground truncate">{contract.title}</h1>
                <Badge variant="outline" className={STATUS_TONE[status] ?? ""}>
                  {legacy.gate === "discarded"
                    ? "Legado descartado"
                    : (STATUS_LABEL[status] ?? status)}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground mt-0.5 font-mono">
                {contract.number} ·{" "}
                {formatCurrency(Number(contract.total_value), contract.currency)}
                {contract.starts_at && (
                  <span> · Início {formatDateTime(contract.starts_at).split(" ")[0]}</span>
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <MoreHorizontal className="h-4 w-4 mr-1" aria-hidden="true" /> Mais ações
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link to="/contracts/$id/flow" params={{ id: contract.id }}>
                    <GitBranch className="h-4 w-4 mr-2" aria-hidden="true" /> Fluxo do contrato
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/contracts/$id/medicoes" params={{ id: contract.id }}>
                    Medições
                  </Link>
                </DropdownMenuItem>
                {contract.source_file_path ? (
                  <DropdownMenuItem onSelect={() => setViewerOpen(true)}>
                    <Eye className="h-4 w-4 mr-2" aria-hidden="true" /> Visualizar arquivo original
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={!canDelete || legacy.gate !== "none"}
                  title={
                    legacy.gate !== "none"
                      ? "Legados preservam a trilha; use o descarte na ficha."
                      : canDelete
                        ? undefined
                        : DELETE_NOT_ALLOWED_TITLE
                  }
                  onSelect={() => void remove()}
                  className="text-destructive"
                >
                  <Trash2 className="h-4 w-4 mr-2" aria-hidden="true" /> Excluir contrato…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              onClick={save}
              disabled={!canUpdateContract || saving || amendmentMissingParent}
              title={
                amendmentMissingParent
                  ? "Selecione o contrato principal do aditivo para salvar"
                  : undefined
              }
            >
              <Save className="h-4 w-4 mr-1" /> {saving ? "Salvando…" : "Salvar"}
            </Button>
          </div>
        </div>
      </div>

      <ContractStageStepper current={nextStep.stageIndex} />
      <ContractNextStepCard step={nextStep} onAction={runNextStep} />

      <Tabs value={tab} onValueChange={(v) => setTab(v as ContractDetailTab | "planning")}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="overview">Visão geral</TabsTrigger>
          <TabsTrigger value="document">Documento</TabsTrigger>
          <TabsTrigger value="approvals">Aprovações e assinatura</TabsTrigger>
          <TabsTrigger value="amendments">Aditivos e vínculos</TabsTrigger>
          <TabsTrigger value="planning">Planejamento e execução</TabsTrigger>
          <TabsTrigger value="history">Histórico</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-5 pt-3">
          <ContractLegacyPanel
            contract={contract}
            mode={legacy.mode}
            query={legacy.query}
            canUpdateContract={canUpdateContract}
            canDeleteContract={canDelete}
          />
          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Dados principais</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>Título</Label>
                  <Input
                    disabled={legacy.gate === "discarded"}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <LegalEntityField
                  id="contract-legal-entity"
                  value={legalEntityId}
                  onChange={(v) => setLegalEntityId(v)}
                  disabled={!canEditLegalEntity || saving}
                  readOnlyReason={legalEntityReadOnlyReason}
                  hint={
                    canEditLegalEntity &&
                    (legalEntityId !== savedLegalEntityId || entityChangedNotice)
                      ? "Ao alterar a empresa prestadora, revise e preencha novamente o texto na aba Documento."
                      : null
                  }
                />
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Tipo</Label>
                    <Select
                      disabled={legacy.gate === "discarded"}
                      value={role}
                      onValueChange={(v) => setRole(v as "provider" | "client")}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="provider">Prestação</SelectItem>
                        <SelectItem value="client">Compra</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Status</Label>
                    <Select
                      disabled={
                        !canUpdateContract ||
                        !canTransition ||
                        legacy.gate === "pending" ||
                        legacy.gate === "unknown"
                      }
                      value={status}
                      onValueChange={(v) => setStatus(v as Status)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(STATUS_LABEL).map(([k, v]) => (
                          <SelectItem
                            key={k}
                            value={k}
                            disabled={
                              k === "in_review" ||
                              k === "awaiting_signature" ||
                              (k === "active" &&
                                !can("techcontracts.contract_activation.manage.workspace"))
                            }
                          >
                            {v}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="document-kind">Tipo de documento</Label>
                  <Select
                    value={documentKind}
                    disabled={legacy.gate === "discarded"}
                    onValueChange={(v) => void changeDocumentKind(v as "main" | "amendment")}
                  >
                    <SelectTrigger id="document-kind">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="main">Principal</SelectItem>
                      <SelectItem value="amendment">Aditivo</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Aditivos aparecem aninhados sob o contrato principal na listagem.
                  </p>
                </div>
                {documentKind === "amendment" && (
                  <div className="space-y-2">
                    <Label>
                      Contrato principal <span className="text-destructive">*</span>
                    </Label>
                    <MainContractPicker
                      disabled={legacy.gate === "discarded"}
                      value={mainContract}
                      onChange={setMainContract}
                      excludeId={id}
                      triggerClassName="w-full"
                    />
                    {amendmentMissingParent && (
                      <p className="text-xs text-destructive" role="alert">
                        Obrigatório: um aditivo precisa estar vinculado a um contrato principal.
                      </p>
                    )}
                  </div>
                )}
                <div className="space-y-2">
                  <Label>Valor total</Label>
                  <CurrencyCommitInput
                    disabled={legacy.gate === "discarded"}
                    value={totalValue}
                    onCommit={(v) => setTotalValue(typeof v === "number" ? v : 0)}
                    currency={contract.currency ?? "BRL"}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Vigência</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Início</Label>
                    <IsoDatePicker
                      ariaLabel="Início"
                      disabled={legacy.gate === "discarded"}
                      value={startsAt}
                      onChange={(v) => setStartsAt(v ?? "")}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Fim</Label>
                    <IsoDatePicker
                      ariaLabel="Fim"
                      disabled={legacy.gate === "discarded"}
                      value={endsAt}
                      onChange={(v) => setEndsAt(v ?? "")}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Renovação automática</Label>
                    <Select
                      value={autoRenew ? "yes" : "no"}
                      disabled={legacy.gate === "discarded"}
                      onValueChange={(v) => setAutoRenew(v === "yes")}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="no">Não</SelectItem>
                        <SelectItem value="yes">Sim</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Aviso prévio (dias)</Label>
                    <Input
                      type="number"
                      disabled={legacy.gate === "discarded"}
                      min={0}
                      value={noticeDays}
                      onChange={(e) => setNoticeDays(Number(e.target.value) || 0)}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {contract.effective && contract.effective.applied.length > 0 ? (
            <EffectiveTermsCard
              effective={contract.effective}
              original={{
                starts_at: contract.starts_at,
                ends_at: contract.ends_at,
                total_value: Number(contract.total_value ?? 0),
              }}
              amendments={contract.amendments}
              currency={contract.currency ?? "BRL"}
            />
          ) : null}

          {legacy.gate !== "discarded" && (
            <ContractAcceptanceCard
              contractId={contract.id}
              role={contract.role}
              hasUnsavedChanges={acceptanceHasUnsavedChanges}
            />
          )}

          <ContractPaymentTermsCard
            raw={(contract as { payment_terms?: unknown }).payment_terms}
            total={Number(contract.total_value ?? 0)}
            currency={contract.currency ?? "BRL"}
            startsAt={contract.starts_at}
            signedAt={contract.signed_at}
            isPurchase={contract.role === "client"}
          />

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Serviços</CardTitle>
            </CardHeader>
            <CardContent>
              <ContractServices
                contractId={contract.id}
                currency={contract.currency ?? "BRL"}
                canLink={role === "provider" && legacy.gate !== "discarded"}
                parentContract={
                  (contract as { parent?: { id: string; title: string } | null }).parent ?? null
                }
              />
            </CardContent>
          </Card>

          <ContractLaterAssociationsCard contractId={contract.id} />

          {(() => {
            const source = (
              contract.metadata as {
                accepted_proposal?: {
                  proposal?: { id?: string; title?: string; version?: number };
                  decided_at?: string;
                };
              } | null
            )?.accepted_proposal;
            return source?.proposal ? (
              <Card>
                <CardHeader>
                  <CardTitle>Proposta Comercial vinculada</CardTitle>
                </CardHeader>
                <CardContent>
                  <p>
                    {source.proposal.title} — versão {source.proposal.version}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Aceita em {formatDateTime(source.decided_at ?? null)}. Versão preservada no
                    contrato.
                  </p>
                  <Link
                    to="/proposals/$id"
                    params={{ id: source.proposal.id ?? "" }}
                    className="text-sm text-primary underline"
                  >
                    Abrir Proposta Comercial
                  </Link>
                </CardContent>
              </Card>
            ) : null;
          })()}
          {contract.deal_id && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Origem</CardTitle>
              </CardHeader>
              <CardContent>
                <Link
                  to="/deals/$id"
                  params={{ id: contract.deal_id }}
                  className="text-primary hover:underline text-sm"
                >
                  Ver negócio de origem →
                </Link>
              </CardContent>
            </Card>
          )}
          <PurchasePayablesPanel contract={contract} />
        </TabsContent>
        <TabsContent value="document" className="space-y-5 pt-3">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Cláusulas / corpo do contrato</CardTitle>
            </CardHeader>
            <CardContent>
              <PurchaseTemplateFill
                contract={contract}
                canUpdate={canUpdateContract}
                onFilled={() => void qc.invalidateQueries({ queryKey: ["contract", id] })}
              />
              <ContractBodyFromSourceButton
                contract={contract}
                bodyHtml={bodyHtml}
                canUpdate={canUpdateContract}
                onLoaded={() => void qc.invalidateQueries({ queryKey: ["contract", id] })}
              />
              <WordEditor
                value={bodyHtml}
                onChange={setBodyHtml}
                placeholder="Escreva ou cole aqui o texto do contrato."
                minHeight={420}
                maxHeight="70vh"
                editable={canUpdateContract}
              />
            </CardContent>
          </Card>

          <ContractAttachmentsCard contractId={id} canEdit={canUpdateContract} />
          <ImportedFieldsCard contract={contract} />
        </TabsContent>
        <TabsContent value="approvals" className="space-y-5 pt-3">
          {legacy.gate === "none" && <ContractApprovalsPanel contractId={contract.id} />}
          {can("techcontracts.signature_evidence.view.workspace") && (
            <ContractSignatureCard
              contractId={contract.id}
              revisionKey={contract.updated_at ?? ""}
              legacy={legacy.gate}
            />
          )}
        </TabsContent>
        <TabsContent value="amendments" className="space-y-5 pt-3">
          <ContractParentLink
            contractId={contract.id}
            role={role}
            currency={contract.currency ?? "BRL"}
            totalValue={Number(contract.total_value ?? 0)}
            parent={
              (contract as { parent?: Parameters<typeof ContractParentLink>[0]["parent"] })
                .parent ?? null
            }
            canEdit={canUpdateContract}
            children={
              (contract as { children?: Parameters<typeof ContractParentLink>[0]["children"] })
                .children ?? []
            }
          />

          <PurchaseSalesPanel contractId={contract.id} role={role} canEdit={canUpdateContract} />

          <PurchaseProjectAllocationsCard
            purchaseId={contract.id}
            role={role}
            canEdit={canUpdateContract}
          />

          <ContractAmendmentsPanel
            contractId={contract.id}
            documentKind={(contract as { document_kind?: string }).document_kind ?? "main"}
            contractRole={role}
            amendmentOf={(contract as { amendmentOf?: AmendmentRow | null }).amendmentOf ?? null}
            amendments={(contract as { amendments?: AmendmentRow[] }).amendments ?? []}
            amendmentNumber={
              (contract as { amendment_number?: string | null }).amendment_number ?? null
            }
            amendmentEffectiveAt={
              (contract as { amendment_effective_at?: string | null }).amendment_effective_at ??
              null
            }
            canEdit={canUpdateContract}
          />

          <LinkedProjectsCard contractId={contract.id} />
        </TabsContent>
        <TabsContent value="planning" className="space-y-5 pt-3">
          <PurchaseRegularizationCard
            contractId={contract.id}
            role={role}
            canEdit={canUpdateContract}
            onSchedule={() =>
              document
                .getElementById("contract-operational-schedule")
                ?.scrollIntoView({ behavior: "smooth", block: "start" })
            }
          />
          <div id="contract-operational-schedule">
            <OperationalScheduleCard contractId={contract.id} canEdit={canUpdateContract} />
          </div>
          <OperationalExecutionCard contractId={contract.id} canEdit={canUpdateContract} />
        </TabsContent>
        <TabsContent value="history" className="space-y-5 pt-3">
          <StandaloneEntryHistory kind="contract" documentId={id} />
          <ContractLinksHistoryCard contractId={contract.id} />

          <AiLinkSuggestionsHistoryCard contractId={contract.id} />
        </TabsContent>
      </Tabs>

      <ContractFileViewerDialog
        open={viewerOpen}
        onOpenChange={setViewerOpen}
        contractId={contract.id}
        fileName={contract.source_file_path?.split("/").pop() ?? null}
      />
    </div>
  );
}

type ImportedFields = {
  imported_from?: string | null;
  import_confidence?: number | null;
  monthly_value?: number | null;
  hours_per_month?: number | null;
  payment_day?: number | null;
  payment_method?: string | null;
  late_fee_percent?: number | null;
  late_interest_monthly_percent?: number | null;
  expense_reimbursement_days?: number | null;
  penalty_percent?: number | null;
  cure_period_days?: number | null;
  trial_period_days?: number | null;
  unilateral_termination_notice_days?: number | null;
  service_type?: string | null;
  service_scope?: string | null;
  service_location?: string | null;
  governing_law?: string | null;
  jurisdiction?: string | null;
  confidentiality_term_months?: number | null;
  signature_provider?: string | null;
  signature_document_id?: string | null;
  signature_operation_id?: string | null;
  source_file_path?: string | null;
  currency?: string | null;
};

function ImportedFieldsCard({ contract }: { contract: ImportedFields }) {
  const rows: Array<[string, string | null]> = [
    ["Origem", contract.imported_from ? contract.imported_from.toUpperCase() : null],
    [
      "Confiança da extração",
      typeof contract.import_confidence === "number"
        ? `${(contract.import_confidence * 100).toFixed(0)}%`
        : null,
    ],
    [
      "Valor mensal",
      contract.monthly_value != null
        ? formatCurrency(Number(contract.monthly_value), contract.currency ?? "BRL")
        : null,
    ],
    ["Horas/mês", contract.hours_per_month != null ? String(contract.hours_per_month) : null],
    ["Dia de pagamento", contract.payment_day != null ? String(contract.payment_day) : null],
    ["Método de pagamento", contract.payment_method ?? null],
    ["Multa de mora", contract.late_fee_percent != null ? `${contract.late_fee_percent}%` : null],
    [
      "Juros ao mês",
      contract.late_interest_monthly_percent != null
        ? `${contract.late_interest_monthly_percent}%`
        : null,
    ],
    [
      "Reembolso de despesas (dias)",
      contract.expense_reimbursement_days != null
        ? String(contract.expense_reimbursement_days)
        : null,
    ],
    [
      "Multa compensatória",
      contract.penalty_percent != null ? `${contract.penalty_percent}%` : null,
    ],
    [
      "Prazo para sanar (dias)",
      contract.cure_period_days != null ? String(contract.cure_period_days) : null,
    ],
    [
      "Carência sem multa (dias)",
      contract.trial_period_days != null ? String(contract.trial_period_days) : null,
    ],
    [
      "Aviso resilição unilateral (dias)",
      contract.unilateral_termination_notice_days != null
        ? String(contract.unilateral_termination_notice_days)
        : null,
    ],
    ["Tipo de serviço", contract.service_type ? serviceTypeLabel(contract.service_type) : null],
    ["Local de execução", contract.service_location ?? null],
    ["Objeto / escopo", contract.service_scope ?? null],
    ["Lei aplicável", contract.governing_law ?? null],
    ["Foro", contract.jurisdiction ?? null],
    [
      "Sigilo (meses)",
      contract.confidentiality_term_months != null
        ? String(contract.confidentiality_term_months)
        : null,
    ],
    // Extraídos do arquivo: referência a conferir, nunca prova de assinatura.
    [
      "Provedor de assinatura (referência extraída, a conferir)",
      contract.signature_provider ?? null,
    ],
    ["ID do documento (referência extraída)", contract.signature_document_id ?? null],
    ["ID da operação (referência extraída)", contract.signature_operation_id ?? null],
    ["Arquivo original", contract.source_file_path ?? null],
  ];
  const filled = rows.filter(([, v]) => v != null && v !== "");
  if (filled.length === 0) return null;
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Detalhes extraídos</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-sm">
          {filled.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-border/40 py-1.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-right font-medium truncate max-w-[60%]">{v}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function WorkDetailAccess() {
  const { id } = Route.useParams();
  return (
    <WorkScreenAccess resources={["techcontracts.contracts"]}>
      <WorkRecordAccess resource="techcontracts.contracts" id={id}>
        <ContractDetail />
      </WorkRecordAccess>
    </WorkScreenAccess>
  );
}
