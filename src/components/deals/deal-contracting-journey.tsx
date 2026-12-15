import { ContractHandoffs } from "@/components/contracts/contract-handoffs";
import { ContractAcceptanceCard } from "@/components/contracts/contract-acceptance-card";
import { getContractAcceptance } from "@/lib/contracts/acceptance.functions";
import { listServices } from "@/lib/services.functions";
import { journeyExecutionState } from "@/lib/deals/contracting-execution";
import { journeySignatureReason } from "@/lib/deals/journey-signature";
import { PurchaseFromSaleButton } from "@/components/contracts/purchase-from-sale-dialog";
import { lazy, Suspense, useState } from "react";
import { useAuth } from "@/lib/auth";
import { StandaloneDocumentEntryDialog } from "./standalone-document-entry-dialog";
import {
  StandaloneEntryHistory,
  useStandaloneEntry,
} from "@/components/contracts/standalone-entry-history";
import { STANDALONE_ENTRY_PERMISSIONS, standaloneReasonSchema } from "@/lib/sales/standalone-entry";
import { createContractFromStandaloneDraft } from "@/lib/sales/standalone-entry.functions";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Check, FileText, Loader2, LockKeyhole, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import {
  getDealContractingJourney,
  prepareDealContractDraft,
} from "@/lib/deals/contracting-journey.functions";
import { JOURNEY_STEPS, journeyOrigins, selectJourney } from "@/lib/deals/contracting-journey";
import {
  CONTRACT_DRAFT_STATUS_LABEL,
  type ContractDraftStatus,
} from "@/lib/contracts/contract-draft-status";
import { getContractSignature } from "@/lib/hiring/signature.functions";
import { getContractForsign } from "@/lib/integrations/forsign/forsign.functions";
import { activeForsignProgress } from "@/lib/integrations/forsign/forsign-core";
import { SignatureStatusIcon } from "@/components/contracts/signature-status-indicator";
import { createContractFromSales } from "@/lib/sales-flow.functions";
import { formatCurrency, formatDateTime, formatDateOnly } from "@/lib/crm";
import { cn } from "@/lib/utils";
import { PROPOSAL_STATUS_LABEL } from "@/lib/proposals/proposal-document-types";
import { CONTRACT_FIELD_OPTIONS } from "@/lib/contracts/workflow-field-meta";
import { DealQuotes } from "./deal-quotes";
import { DealProposals } from "./deal-proposals";
import { DealContracts } from "@/components/contracts/deal-contracts";
import { QuoteInternalPreview } from "./quote-internal-preview";
import { ContractWizard, type ContractWizardSource } from "@/components/contracts/contract-wizard";
import { listStandaloneServicesForDeal } from "@/lib/services/standalone-execution.functions";
import { STANDALONE_SERVICE_PERMISSIONS } from "@/lib/services/standalone-execution";
import { StandaloneServiceDialog } from "@/components/services/standalone-service-dialog";
import { StandaloneDealServices } from "@/components/services/standalone-service-execution";

const QuoteWizard = lazy(() => import("./quote-wizard").then((m) => ({ default: m.QuoteWizard })));
const ProposalWizard = lazy(() =>
  import("@/components/proposals/proposal-wizard").then((m) => ({ default: m.ProposalWizard })),
);
const DraftReview = lazy(() =>
  import("@/components/contracts/contract-draft-review-page").then((m) => ({
    default: m.ContractDraftReviewPage,
  })),
);
const SignatureCard = lazy(() =>
  import("@/components/hiring/contract-signature-card").then((m) => ({
    default: m.ContractSignatureCard,
  })),
);
const ApprovalsPanel = lazy(() =>
  import("@/components/contracts/contract-approvals-panel").then((m) => ({
    default: m.ContractApprovalsPanel,
  })),
);
const ContractServices = lazy(() =>
  import("@/components/services/contract-services").then((m) => ({ default: m.ContractServices })),
);
const DeliveryPanel = lazy(() =>
  import("./deal-delivery-panel").then((m) => ({ default: m.DealDeliveryPanel })),
);
const quoteStatusLabel: Record<string, string> = {
  draft: "Rascunho",
  published: "Publicada",
  sent: "Enviada",
  accepted: "Aceita",
  declined: "Recusada",
  expired: "Expirada",
  canceled: "Cancelada",
};
const loading = (
  <p role="status" className="p-4 text-sm text-muted-foreground">
    Carregando…
  </p>
);
const scopeKeys = (r: string, a: string) =>
  ["own", "team", "workspace"].map((s) => `${r}.${a}.${s}`);

function useJourney(dealId: string, origin: string | null) {
  const permissions = usePermissions();
  const { user } = useAuth();
  const permissionFingerprint = Array.from(permissions.permissions ?? [])
    .sort()
    .join("|");
  const get = useServerFn(getDealContractingJourney);
  const q = useQuery({
    queryKey: [
      "deal-contracting-journey",
      user?.id,
      permissions.workspaceId,
      permissionFingerprint,
      dealId,
    ],
    queryFn: () => get({ data: { dealId } }),
    enabled:
      !!user?.id && !!permissions.workspaceId && !permissions.isLoading && !permissions.isError,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
  const j = q.data ? selectJourney(q.data, origin) : null;
  const signatureFn = useServerFn(getContractSignature);
  const signature = useQuery({
    queryKey: [
      "contract-signature",
      user?.id,
      permissions.workspaceId,
      permissionFingerprint,
      j?.contract?.id,
      "journey",
      j?.contract?.updated_at,
    ],
    queryFn: () => {
      const contractId = j?.contract?.id;
      if (!contractId) throw new Error("Selecione o contrato da jornada.");
      return signatureFn({ data: { contractId } });
    },
    enabled:
      !!j?.contract &&
      !j.ambiguous &&
      permissions.can("techcontracts.signature_evidence.view.workspace"),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const listServiceRecords = useServerFn(listServices);
  const permissionScope = Array.from(permissions.permissions ?? [])
    .sort()
    .join("|");
  const canReadServices =
    !!user?.id &&
    !!j?.contract &&
    !j.ambiguous &&
    !!permissions.workspaceId &&
    !permissions.isLoading &&
    !permissions.isError &&
    permissions.canAny(scopeKeys("techservice.services", "view"));
  const services = useQuery({
    queryKey: [
      "journey-services",
      user?.id,
      permissions.workspaceId,
      j?.contract?.id,
      permissionScope,
    ],
    queryFn: () => listServiceRecords({ data: { contractId: j!.contract!.id, limit: 500 } }),
    enabled: canReadServices,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const listStandalone = useServerFn(listStandaloneServicesForDeal);
  const canReadStandalone =
    !!user?.id &&
    !!permissions.workspaceId &&
    !permissions.isLoading &&
    !permissions.isError &&
    permissions.canAny(scopeKeys("techservice.services", "view")) &&
    permissions.canAny(scopeKeys("techsales.deals", "view"));
  const standaloneServices = useQuery({
    queryKey: [
      "standalone-deal-services",
      user?.id,
      permissions.workspaceId,
      permissionScope,
      dealId,
    ],
    queryFn: () => listStandalone({ data: { dealId } }),
    enabled: canReadStandalone,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const getAcceptance = useServerFn(getContractAcceptance);
  const canReadAcceptance =
    !!user?.id &&
    !!j?.contract &&
    !j.ambiguous &&
    !!permissions.workspaceId &&
    !permissions.isLoading &&
    !permissions.isError &&
    permissions.canAny(scopeKeys("techcontracts.contracts", "view"));
  const acceptance = useQuery({
    queryKey: ["contract-acceptance", permissions.workspaceId, j?.contract?.id, permissionScope],
    queryFn: () => getAcceptance({ data: { contractId: j!.contract!.id } }),
    enabled: canReadAcceptance,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  return {
    q,
    j,
    permissions,
    signature,
    services,
    standaloneServices,
    acceptance,
    canReadServices,
    canReadStandalone,
    canReadAcceptance,
  };
}
const titles = [
  "Apresente os valores ao cliente",
  "Formalize as condições comerciais",
  "Minuta para avaliação das cláusulas",
  "Contrato e assinaturas",
  "Execução do serviço",
];
const explanations = [
  "Envie a cotação para o cliente conhecer o escopo e o investimento. Após a concordância, prepare a proposta.",
  "A assinatura da proposta confirma as condições comerciais. Contrato e execução mantêm seus próprios registros e liberações.",
  "A revisão jurídica acontece antes do envio. O cliente aprova as cláusulas ou solicita ajustes; esse aceite não é a assinatura do contrato.",
  "Após o aceite da minuta, o Financeiro confere a versão final e conduz as assinaturas de cliente e WK.",
  "Acompanhe a execução, o aceite comercial e a assinatura separadamente. É possível concluir um serviço entregue com a assinatura pendente. O faturamento depende da liberação financeira pelo aceite ou pela assinatura e das regras de medição aplicáveis.",
];
type Props = {
  dealId: string;
  companyId?: string | null;
  origin: string | null;
  onOriginChange: (v: string) => void;
};

export function DealContractingJourney(props: Props) {
  const { user } = useAuth();
  const p = usePermissions();
  return (
    <DealContractingJourneyContent
      key={`${user?.id}:${p.workspaceId}:${props.dealId}`}
      {...props}
    />
  );
}

function DealContractingJourneyContent({ dealId, companyId, origin, onOriginChange }: Props) {
  const {
    q,
    j,
    permissions: p,
    signature,
    services,
    standaloneServices,
    acceptance,
    canReadServices,
    canReadStandalone,
    canReadAcceptance,
  } = useJourney(dealId, origin);
  const execution = journeyExecutionState(
    canReadServices && services.isSuccess ? services.data : null,
  );
  const hasStandaloneServices =
    canReadStandalone &&
    standaloneServices.isSuccess &&
    standaloneServices.data.some((row) => row.role === "provider" && row.contract_id == null);
  const qc = useQueryClient();
  const prepare = useServerFn(prepareDealContractDraft),
    create = useServerFn(createContractFromSales);
  const createFromDraft = useServerFn(createContractFromStandaloneDraft);
  const { user } = useAuth();
  const [entryOpen, setEntryOpen] = useState(false);
  const [serviceEntryOpen, setServiceEntryOpen] = useState(false);
  const [entryReason, setEntryReason] = useState("");
  const [contractValue, setContractValue] = useState("");
  const [contractReason, setContractReason] = useState("");
  const entryKind = j?.contract ? "contract" : j?.draft ? "draft" : "proposal";
  const entryId = j?.contract?.id ?? j?.draft?.id ?? j?.proposal?.id ?? null;
  const proposalEntry = useStandaloneEntry("proposal", j?.proposal?.id ?? null);
  const draftEntry = useStandaloneEntry("draft", j?.draft?.id ?? null);
  const contractEntry = useStandaloneEntry("contract", j?.contract?.id ?? null);
  const entry = contractEntry.data ? contractEntry : draftEntry.data ? draftEntry : proposalEntry;
  const skippedSteps = Array.from(
    new Set(
      [proposalEntry.data, draftEntry.data, contractEntry.data].flatMap(
        (value) => value?.skipped_steps ?? [],
      ),
    ),
  );
  const [viewed, setViewed] = useState<number | null>(null),
    [tab, setTab] = useState("journey"),
    [sheet, setSheet] = useState<
      "quote" | "draft" | "contract" | "prepare-contract" | "other" | null
    >(null);
  const [quoteOpen, setQuoteOpen] = useState(false),
    [proposalSource, setProposalSource] = useState<
      import("@/components/proposals/proposal-wizard").ProposalSource | null
    >(null),
    [quotePreview, setQuotePreview] = useState<string | null>(null),
    [wizard, setWizard] = useState<ContractWizardSource | null>(null),
    [openedContractId, setOpenedContractId] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  const writable =
    !readViewAs()?.readOnly && readViewAs()?.mode !== "role" && !p.isLoading && !p.isError;
  const canStartStandalone =
    (writable &&
      (
        Object.keys(STANDALONE_ENTRY_PERMISSIONS) as (keyof typeof STANDALONE_ENTRY_PERMISSIONS)[]
      ).some((kind) => {
        const resource =
          kind === "proposal"
            ? "techsales.proposals"
            : kind === "draft"
              ? "techcontracts.contract_drafts"
              : "techcontracts.contracts";
        return (
          p.can(STANDALONE_ENTRY_PERMISSIONS[kind]) &&
          p.canAny(scopeKeys(resource, "create")) &&
          p.canAny(scopeKeys(resource, "view"))
        );
      })) ||
    (writable &&
      !!user?.id &&
      !!p.workspaceId &&
      p.can(STANDALONE_SERVICE_PERMISSIONS.create) &&
      p.canAny(scopeKeys("techservice.services", "create")) &&
      p.canAny(scopeKeys("techservice.services", "view")));
  const canCreateContract =
    writable &&
    p.canAny(scopeKeys("techcontracts.contracts", "create")) &&
    p.canAny(scopeKeys("techcontracts.contracts", "view"));
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["deal-contracting-journey"] });
    void qc.invalidateQueries({ queryKey: ["deal-contracts", dealId] });
  };
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível concluir a operação.");
    } finally {
      setBusy(false);
    }
  };
  const ready =
    !!j?.contract &&
    !j.ambiguous &&
    p.can("techcontracts.signature_evidence.view.workspace") &&
    signature.isSuccess &&
    journeySignatureReason(signature.data) === null;
  const stage = j ? (ready ? 4 : j.stage) : 0;
  const viewedStage = viewed ?? stage;
  if (p.isError || q.isError)
    return (
      <Card>
        <CardContent className="space-y-3 p-5" role="alert">
          <p>Não foi possível carregar a jornada comercial.</p>
          <Button
            variant="outline"
            onClick={() => {
              p.refetch();
              void q.refetch();
            }}
          >
            Tentar novamente
          </Button>
        </CardContent>
      </Card>
    );
  if (!q.data || !j)
    return (
      <Card>
        <CardContent className="p-5" aria-busy="true">
          Carregando jornada comercial…
        </CardContent>
      </Card>
    );
  const d = q.data,
    origins = journeyOrigins(d);
  const restricted = Object.values(d.access).some((a) => !a);
  const changeOrigin = (v: string) => {
    onOriginChange(v);
    setContractReason("");
    setContractValue("");
    setViewed(null);
    setSheet(null);
    setOpenedContractId(null);
  };
  const openDraft = () => setSheet("draft");
  const createDraft = () =>
    void run(async () => {
      await prepare({ data: { proposalId: j.proposal!.id } });
      await q.refetch();
      setSheet("draft");
      toast.success("Minuta preparada para revisão jurídica.");
    });
  const effectiveEntityId = j.draft?.legal_entity_id ?? j.proposal?.legal_entity_id ?? null;
  const finalContract = () =>
    void run(async () => {
      const r =
        !j.proposal && j.draft
          ? await createFromDraft({
              data: {
                draftId: j.draft.id,
                reason: contractReason,
                fields: { total_value: Number(contractValue), currency: "BRL" },
              },
            })
          : await create({
              data: {
                proposalId: j.proposal!.id,
                ...(effectiveEntityId ? { contractingLegalEntityId: effectiveEntityId } : {}),
              },
            });
      setOpenedContractId(r.contract.id);
      if (!j.proposal) onOriginChange(`contract:${r.contract.id}`);
      await q.refetch();
      setSheet("contract");
      toast.success(
        ("reused" in r ? r.reused : !r.created)
          ? "Contrato existente carregado; nada foi duplicado."
          : "Contrato preparado a partir da minuta aceita.",
      );
      if ("warning" in r && typeof r.warning === "string") toast.warning(r.warning);
    });
  const doc = j.contract ?? j.draft ?? j.proposal ?? j.quote;
  const heading =
    stage === 3 && !j.contract
      ? "Tudo pronto para o Financeiro"
      : stage === 2 && j.draft
        ? ({
            pending_legal: "Minuta aguardando revisão jurídica",
            approved: "Minuta pronta para enviar ao cliente",
            sent: "Minuta em avaliação pelo cliente",
            changes_requested: "O cliente solicitou ajustes",
            accepted: "Tudo pronto para o Financeiro",
            rejected: "Minuta recusada pelo Jurídico",
            canceled: "Minuta cancelada",
          }[j.draft.status] ?? titles[stage])
        : titles[stage];
  const currentAction = () => {
    if (stage === 0)
      return (
        <div className="flex flex-wrap gap-2">
          {j.quote ? (
            <Button onClick={() => setSheet("quote")}>Gerenciar cotação e envio</Button>
          ) : writable && p.canAny(scopeKeys("techsales.quotes", "create")) ? (
            <Button onClick={() => setQuoteOpen(true)}>Preparar cotação</Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              Solicite ao Comercial a preparação da cotação.
            </p>
          )}
        </div>
      );
    if (stage === 1)
      return (
        <div className="flex flex-wrap gap-2">
          {j.proposal ? (
            <Button asChild>
              <Link to="/proposals/$id" params={{ id: j.proposal.id }}>
                Acompanhar proposta
              </Link>
            </Button>
          ) : writable && p.canAny(scopeKeys("techsales.proposals", "create")) ? (
            <Button
              onClick={() => setProposalSource(j.quote ? { quoteId: j.quote.id } : { dealId })}
            >
              Preparar proposta
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              Solicite acesso para preparar a proposta.
            </p>
          )}
        </div>
      );
    if (stage === 2)
      return (
        <div className="flex flex-wrap gap-2">
          {j.draft ? (
            <Button onClick={openDraft}>
              {j.draft.status === "accepted"
                ? "Conferir minuta aprovada"
                : ["changes_requested", "pending_legal"].includes(j.draft.status)
                  ? "Conferir revisão da minuta"
                  : "Acompanhar minuta e retorno"}
            </Button>
          ) : writable &&
            d.access.drafts &&
            p.can("techcontracts.contract_drafts.create.workspace") ? (
            <Button disabled={busy} onClick={createDraft}>
              {busy && <Loader2 className="mr-2 size-4 animate-spin" />}Preparar minuta para revisão
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              A minuta aguarda preparação pelo workflow ou por quem tem “Preparar minuta de proposta
              aceita”.
            </p>
          )}
          {j.clausesApproved && canCreateContract && (
            <Button onClick={() => setSheet("prepare-contract")}>
              Conferir e preparar contrato
            </Button>
          )}
        </div>
      );
    if (stage === 3 && !j.contract)
      return canCreateContract ? (
        <Button onClick={() => setSheet("prepare-contract")}>Conferir e preparar contrato</Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          Minuta aceita. O Financeiro precisa de acesso para preparar o contrato.
        </p>
      );
    if (stage === 3)
      return (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setSheet("contract")}>Conferir aprovações e assinaturas</Button>
          {j.contract && p.canAny(scopeKeys("techservice.services", "view")) && (
            <Button variant="outline" onClick={() => setTab("delivery")}>
              Acompanhar execução
            </Button>
          )}
          {j.contract && (
            <Button asChild variant="outline">
              <Link to="/contracts/$id/flow" params={{ id: j.contract.id }}>
                Ver fluxo do contrato
              </Link>
            </Button>
          )}
          {j.contract && j.contract.document_kind !== "amendment" && canCreateContract && (
            <PurchaseFromSaleButton saleContractId={j.contract.id} />
          )}
        </div>
      );
    return (
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setTab("delivery")}>Organizar início e entrega</Button>
        {j.contract && (
          <Button asChild variant="outline">
            <Link to="/contracts/$id/flow" params={{ id: j.contract.id }}>
              Consultar fluxo do contrato
            </Link>
          </Button>
        )}
        {j.contract && j.contract.document_kind !== "amendment" && canCreateContract && (
          <PurchaseFromSaleButton saleContractId={j.contract.id} />
        )}
      </div>
    );
  };
  return (
    <>
      <Card className="overflow-hidden" aria-label="Jornada comercial e contratação">
        <CardHeader className="gap-3 border-b">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">Jornada comercial e contratação</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Da ciência dos valores à liberação do serviço.
              </p>
            </div>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Atualizar jornada"
              onClick={() => {
                void q.refetch();
                if (j.contract && p.can("techcontracts.signature_evidence.view.workspace"))
                  void signature.refetch();
                if (j.contract && p.canAny(scopeKeys("techservice.services", "view")))
                  void services.refetch();
                if (canReadStandalone) void standaloneServices.refetch();
                if (j.contract && p.canAny(scopeKeys("techcontracts.contracts", "view")))
                  void acceptance.refetch();
              }}
            >
              <RefreshCw className={cn("size-4", q.isFetching && "animate-spin")} />
            </Button>
          </div>
          {canStartStandalone && (
            <Button variant="outline" size="sm" onClick={() => setEntryOpen(true)}>
              Começar por outra etapa
            </Button>
          )}
          {origins.length > 1 && (
            <div className="space-y-1">
              <Label htmlFor="journey-origin" className="text-xs">
                Origem desta jornada
              </Label>
              <Select value={j.chosen ?? undefined} onValueChange={changeOrigin}>
                <SelectTrigger id="journey-origin">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {origins.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Cada origem mantém seus próprios documentos e aprovações.
              </p>
            </div>
          )}
        </CardHeader>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="grid h-auto w-full grid-cols-[repeat(auto-fit,minmax(90px,1fr))] gap-1 rounded-none border-b bg-transparent px-3 py-2">
            <TabsTrigger value="journey">Jornada</TabsTrigger>
            <TabsTrigger value="documents">Documentos</TabsTrigger>
            <TabsTrigger value="activity">Histórico</TabsTrigger>
            {((j.contract && p.canAny(scopeKeys("techservice.services", "view"))) ||
              canReadStandalone ||
              p.canAny(scopeKeys("techprojects.projects", "view"))) && (
              <TabsTrigger value="delivery">Entrega</TabsTrigger>
            )}
          </TabsList>
          <TabsContent value="journey" className="m-0 p-5">
            {hasStandaloneServices && (
              <div className="mb-4 space-y-1">
                <h3 className="text-sm font-semibold">Documentação comercial</h3>
                <p className="text-xs text-muted-foreground">
                  Os passos mostram os registros desta origem. A execução sem contrato é acompanhada
                  no card próprio e não comprova aceite ou assinatura.
                </p>
              </div>
            )}
            <ol
              className="mb-6 grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-x-2 gap-y-4 border-b pb-5"
              aria-label="Etapas da contratação"
            >
              {JOURNEY_STEPS.map((name, i) => {
                const skipped = skippedSteps.includes(
                  ["quote", "proposal", "draft", "contract", "service"][i],
                );
                const done =
                  !skipped &&
                  [
                    j.quote?.status === "accepted",
                    j.proposalSigned,
                    j.clausesApproved,
                    ready,
                    execution.complete,
                  ][i];
                return (
                  <li key={name} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setViewed(i)}
                      aria-current={i === stage ? "step" : undefined}
                      aria-pressed={viewedStage === i}
                      className={cn(
                        "w-full space-y-2 text-left text-xs",
                        viewedStage === i && "font-semibold text-primary",
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-7 items-center justify-center rounded-full border bg-muted text-muted-foreground",
                          done && "border-primary/30 bg-primary/10 text-primary",
                          i === stage && "border-primary bg-primary text-primary-foreground",
                          viewedStage === i &&
                            i !== stage &&
                            "border-[3px] border-primary bg-card text-primary",
                          viewedStage === i &&
                            i === stage &&
                            "ring-2 ring-primary ring-offset-2 ring-offset-background",
                        )}
                      >
                        {done ? <Check className="size-3.5" /> : skipped ? "–" : i + 1}
                      </span>
                      <span className="block">{name}</span>
                      <span className="block text-[10px] text-muted-foreground">
                        {skipped
                          ? "Não utilizada"
                          : done
                            ? "Concluída"
                            : i === stage
                              ? "Etapa atual"
                              : i < stage
                                ? "Origem anterior"
                                : "A seguir"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            {canReadStandalone &&
              standaloneServices.isSuccess &&
              standaloneServices.data.length > 0 && (
                <div className="mb-5 rounded-md bg-muted/40 p-3">
                  <StandaloneDealServices rows={standaloneServices.data} />
                </div>
              )}
            {canReadStandalone && standaloneServices.isError && (
              <p role="alert" className="mb-5 text-xs text-muted-foreground">
                Não foi possível consultar os serviços sem contrato. Atualize a jornada para tentar
                novamente.
              </p>
            )}
            {entryId && (
              <div className="mb-5">
                <StandaloneEntryHistory
                  kind={entry.data?.kind ?? entryKind}
                  documentId={entry.data?.document_id ?? entryId}
                />
              </div>
            )}
            {j.contract && (
              <section
                className="mb-5 space-y-2 rounded-md bg-muted/40 p-3 text-xs"
                aria-label="Execução, aceite e assinatura"
              >
                <p className="font-medium">
                  {services.isError
                    ? "Não foi possível consultar a execução dos serviços."
                    : execution.label}
                </p>
                <p>
                  {canReadAcceptance && acceptance.isSuccess
                    ? `${acceptance.data.accepted ? "Contrato aceito comercialmente" : "Aceite comercial pendente"} · ${acceptance.data.signaturePending ? "Assinatura pendente" : "Assinatura registrada"}`
                    : "Aceite e assinatura devem ser conferidos no contrato."}
                </p>
                {execution.held > 0 && (
                  <p>
                    Cobrança retida em {execution.held} serviço(s). Confira a liberação financeira
                    no contrato.
                  </p>
                )}
                <p className="text-muted-foreground">
                  Resumo dos serviços disponíveis ao seu acesso. Concluir a execução não registra
                  assinatura ou pagamento.
                </p>
                {p.canAny(scopeKeys("techservice.services", "view")) && (
                  <Button
                    size="sm"
                    variant="link"
                    className="h-auto p-0"
                    onClick={() => setTab("delivery")}
                  >
                    Acompanhar execução dos serviços
                  </Button>
                )}
              </section>
            )}
            {restricted && (
              <div className="mb-4 rounded-md border bg-muted/50 p-3 text-xs text-muted-foreground">
                <LockKeyhole className="mr-1 inline size-3.5" />
                Alguns documentos não são consultáveis com seu acesso. A ausência na lista não
                confirma que não existam.
              </div>
            )}
            {d.truncated && (
              <p role="alert" className="mb-4 text-sm text-destructive">
                Há mais de 100 documentos em uma categoria. Consulte a listagem completa antes de
                escolher a origem.
              </p>
            )}
            {j.ambiguous && (
              <p role="alert" className="mb-4 rounded-md border p-3 text-sm">
                Há mais de um contrato vinculado a esta origem. Abra Documentos para conferir cada
                vínculo; a jornada não presume qual assinatura libera a operação.
              </p>
            )}
            {viewedStage !== stage ? (
              <div className="space-y-4">
                <Badge variant="outline">
                  {viewedStage > stage ? "Próxima etapa" : "Etapa anterior"}
                </Badge>
                <h3 className="text-xl font-semibold">{titles[viewedStage]}</h3>
                <p className="text-sm text-muted-foreground">{explanations[viewedStage]}</p>
                <p className="text-sm">
                  {viewedStage === 4 && j.contract
                    ? "A execução e a entrega são acompanhadas separadamente das pendências de assinatura. Abra a aba Entrega para conferir os serviços."
                    : viewedStage > stage
                      ? `Conclua ${JOURNEY_STEPS[stage].toLowerCase()} antes de avançar. As etapas não são alteradas por este indicador.`
                      : "Consulte os documentos e seus estados registrados. Nenhum aceite ausente é reconstruído automaticamente."}
                </p>
                <Button onClick={() => setViewed(null)}>Voltar à etapa atual</Button>
              </div>
            ) : (
              <div className="space-y-5">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                  Etapa {stage + 1} de 5 ·{" "}
                  {stage === 3
                    ? "Financeiro"
                    : stage === 4
                      ? "Operações"
                      : stage === 2
                        ? "Comercial + Jurídico"
                        : "Comercial"}
                </p>
                <div>
                  <Badge variant="secondary">
                    {ready
                      ? "Assinatura válida para a versão atual"
                      : j.draft && stage === 2
                        ? (CONTRACT_DRAFT_STATUS_LABEL[j.draft.status as ContractDraftStatus] ??
                          j.draft.status)
                        : doc?.status === "draft"
                          ? "Em preparação"
                          : "Acompanhamento"}
                  </Badge>
                  <h3 className="mt-3 text-xl font-semibold tracking-tight">{heading}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {explanations[stage]}
                  </p>
                </div>
                {j.historical && !entry.data && (
                  <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                    Contrato de origem histórica ou com proposta restrita. As etapas comerciais
                    anteriores não foram presumidas como aprovadas.
                  </p>
                )}
                {j.draft?.client_note && (
                  <div className="rounded-md border bg-muted/40 p-3 text-sm">
                    <strong>Retorno do cliente</strong>
                    <p className="mt-1 whitespace-pre-wrap">{j.draft.client_note}</p>
                  </div>
                )}
                {doc && (
                  <div className="flex items-center gap-3 rounded-md border bg-muted/30 p-4">
                    <FileText className="size-8 shrink-0 text-primary" />
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium">
                        {doc.title || "Documento da jornada"}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {j.contract
                          ? j.contract.number
                          : j.draft
                            ? `Revisão ${j.draft.revision}`
                            : j.proposal
                              ? `Versão ${j.proposal.version}`
                              : j.quote?.number}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        if (j.contract) setSheet("contract");
                        else if (j.draft) openDraft();
                        else if (j.proposal) setTab("documents");
                        else if (j.quote) setQuotePreview(j.quote.id);
                      }}
                    >
                      Visualizar
                    </Button>
                  </div>
                )}
                {j.contract &&
                  p.can("techcontracts.signature_evidence.view.workspace") &&
                  signature.isError && (
                    <div role="alert" className="space-y-2 text-sm">
                      <p>
                        Não foi possível conferir a evidência da assinatura. O serviço não será
                        considerado liberado.
                      </p>
                      <Button size="sm" variant="outline" onClick={() => void signature.refetch()}>
                        Tentar novamente
                      </Button>
                    </div>
                  )}
                {j.contract && !p.can("techcontracts.signature_evidence.view.workspace") && (
                  <p className="text-sm text-muted-foreground">
                    A consulta da assinatura exige acesso às evidências. Status “Ativo” isoladamente
                    não comprova assinatura.
                  </p>
                )}
                {p.can("techcontracts.signature_evidence.view.workspace") &&
                  signature.data &&
                  journeySignatureReason(signature.data) && (
                    <p className="rounded-md border p-3 text-sm">
                      {journeySignatureReason(signature.data)}
                    </p>
                  )}
                {currentAction()}
                <p className="text-xs text-muted-foreground">
                  {stage === 3
                    ? "Responsável pelo envio: Financeiro. Cada ação depende das permissões e alçadas configuradas."
                    : stage === 2
                      ? "Somente os aprovadores jurídicos configurados podem revisar e liberar o envio da minuta."
                      : "Os próximos passos respeitam as permissões e os vínculos desta origem."}
                </p>
                {stage < 4 && (
                  <div className="flex gap-3 border-t pt-4">
                    <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground" />
                    <div>
                      <p className="text-sm font-medium">Depois desta etapa</p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {
                          [
                            "Com os valores aceitos, prepare a proposta para assinatura.",
                            "Com a proposta aceita, prepare a minuta para revisão jurídica e avaliação das cláusulas.",
                            "Com a minuta aceita pelo cliente, o Financeiro prepara o contrato definitivo.",
                            "Após a assinatura verificável e as aprovações, Operações organiza o início do serviço.",
                          ][stage]
                        }
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}
            <details className="mt-6 border-t pt-4">
              <summary className="cursor-pointer text-xs font-medium">
                Documentos e operações anteriores
              </summary>
              <div className="mt-3 space-y-3">
                <p className="text-xs text-muted-foreground">
                  Consulte as versões e os vínculos originais na aba Documentos.
                </p>
                <Button variant="outline" size="sm" onClick={() => setTab("documents")}>
                  Consultar documentos
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSheet("other")}>
                  Outras operações: aditivo, renovação e avulso
                </Button>
              </div>
            </details>
          </TabsContent>
          <TabsContent value="documents" className="m-0 space-y-6 p-5">
            <p className="text-sm text-muted-foreground">
              Documentos do negócio, com os vínculos e permissões originais. Use a seleção de origem
              da jornada para acompanhá-los sem misturar versões.
            </p>
            {d.access.quotes && (
              <section className="space-y-3">
                <h3 className="font-semibold">Cotações · ciência dos valores</h3>
                <DealQuotes dealId={dealId} />
              </section>
            )}
            {d.access.proposals && (
              <section className="space-y-3 border-t pt-5">
                <h3 className="font-semibold">Propostas · aceite comercial</h3>
                <DealProposals dealId={dealId} companyId={companyId} />
              </section>
            )}
            {d.access.drafts && (
              <section className="space-y-3 border-t pt-5">
                <h3 className="font-semibold">Minutas · avaliação das cláusulas</h3>
                {d.drafts.length ? (
                  d.drafts.map((x) => (
                    <div
                      key={x.id}
                      className="flex items-center justify-between gap-3 rounded-md border p-3"
                    >
                      <div>
                        <p className="text-sm font-medium">{x.title}</p>
                        <p className="text-xs text-muted-foreground">
                          Revisão {x.revision} ·{" "}
                          {CONTRACT_DRAFT_STATUS_LABEL[x.status as ContractDraftStatus] ?? x.status}
                        </p>
                      </div>
                      <Button size="sm" asChild variant="outline">
                        <Link to="/contracts/drafts/$id" params={{ id: x.id }}>
                          Abrir
                        </Link>
                      </Button>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">Nenhuma minuta visível.</p>
                )}
              </section>
            )}
            {d.access.contracts && (
              <section className="space-y-3 border-t pt-5">
                <h3 className="font-semibold">Contratos · formalização</h3>
                <DealContracts dealId={dealId} companyId={companyId} />
              </section>
            )}
          </TabsContent>
          <TabsContent value="activity" className="m-0 space-y-4 p-5">
            <h3 className="font-semibold">Marcos registrados nesta origem</h3>
            <ul className="space-y-4 border-l pl-4 text-sm">
              {j.quote && (
                <li>
                  Cotação: {j.quote.title || j.quote.number} ·{" "}
                  {quoteStatusLabel[j.quote.status] ?? "Consultar cotação"}
                </li>
              )}
              {j.proposal && (
                <li>
                  Proposta v{j.proposal.version}:{" "}
                  {j.proposalSigned
                    ? `Aceita em ${formatDateTime(j.proposal.decided_at!)}`
                    : (PROPOSAL_STATUS_LABEL[j.proposal.status] ?? "Consultar proposta")}
                </li>
              )}
              {j.draft && (
                <li>
                  Minuta, revisão {j.draft.revision}:{" "}
                  {CONTRACT_DRAFT_STATUS_LABEL[j.draft.status as ContractDraftStatus]}
                  {j.draft.client_decided_at &&
                    ` · Resposta em ${formatDateTime(j.draft.client_decided_at)}`}
                  <Button size="sm" variant="link" onClick={openDraft}>
                    Ver eventos e versões da minuta
                  </Button>
                </li>
              )}
              {j.contract && (
                <li>
                  Contrato {j.contract.number}:{" "}
                  {CONTRACT_FIELD_OPTIONS.status.find((x) => x.value === j.contract!.status)
                    ?.label ?? "Consultar contrato"}
                  {ready
                    ? " · Evidência válida da versão atual"
                    : " · Conferir assinatura e aprovações"}
                </li>
              )}
            </ul>
            <p className="text-xs text-muted-foreground">
              O histórico completo de atividades e comunicações continua abaixo, na timeline do
              negócio.
            </p>
          </TabsContent>
          {((j.contract && p.canAny(scopeKeys("techservice.services", "view"))) ||
            canReadStandalone ||
            p.canAny(scopeKeys("techprojects.projects", "view"))) && (
            <TabsContent value="delivery" className="m-0 p-4">
              <Suspense fallback={loading}>
                {canReadStandalone && standaloneServices.isSuccess && (
                  <div className="mb-6">
                    <StandaloneDealServices rows={standaloneServices.data} />
                  </div>
                )}
                {j.contract && p.canAny(scopeKeys("techservice.services", "view")) && (
                  <section className="mb-6 space-y-3">
                    <h3 className="font-semibold">Execução dos serviços do contrato</h3>
                    <p className="text-sm text-muted-foreground">
                      Confira cada serviço e sua data de início antes de ativar. A ativação usa as
                      validações financeiras existentes. A execução pode ser concluída mantendo
                      assinatura pendente e cobrança retida.
                    </p>
                    <ContractServices contractId={j.contract.id} />
                  </section>
                )}
                <DeliveryPanel dealId={dealId} />
              </Suspense>
            </TabsContent>
          )}
        </Tabs>
      </Card>
      <Sheet
        open={sheet !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSheet(null);
            setOpenedContractId(null);
            refresh();
          }
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>
              {sheet === "quote"
                ? "Cotação e envio"
                : sheet === "draft"
                  ? "Minuta: revisão e avaliação"
                  : sheet === "prepare-contract"
                    ? "Conferência do Financeiro"
                    : sheet === "other"
                      ? "Outras operações"
                      : "Contrato e assinaturas"}
            </SheetTitle>
            <SheetDescription>
              {sheet === "prepare-contract"
                ? "Confira as condições. As cláusulas finais serão as da minuta aceita pelo cliente."
                : "As ações usam os documentos reais e as permissões atuais do TechERP."}
            </SheetDescription>
          </SheetHeader>
          <div className="mt-6 space-y-5">
            <Suspense fallback={loading}>
              {sheet === "quote" && d.access.quotes && <DealQuotes dealId={dealId} />}
              {sheet === "draft" && j.draft && <DraftReview id={j.draft.id} embedded />}
              {sheet === "prepare-contract" && (
                <>
                  <div className="rounded-md border bg-muted/30 p-4">
                    <p className="font-medium">{j.proposal?.title ?? j.draft?.title}</p>
                    <p className="mt-2 text-sm">
                      {j.proposal
                        ? `Proposta v${j.proposal.version} · `
                        : "Minuta iniciada sem proposta · "}{" "}
                      {j.proposal?.total_amount != null
                        ? formatCurrency(
                            Number(j.proposal.total_amount),
                            j.proposal.currency ?? "BRL",
                          )
                        : "Informe o valor do contrato para revisão financeira"}
                    </p>
                    <p className="mt-2 text-sm">Minuta aceita · revisão {j.draft?.revision}</p>
                    {j.draft?.prepared_terms?.starts_at && (
                      <p className="mt-2 text-sm">
                        Vigência conferida: {formatDateOnly(j.draft.prepared_terms.starts_at)} a{" "}
                        {formatDateOnly(j.draft.prepared_terms.ends_at)}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">
                      As condições pertencem a esta venda. Nenhum preço da prestadora é copiado.
                      Signatários e aprovações serão conferidos antes do envio para assinatura.
                    </p>
                  </div>
                  {!j.proposal && j.draft && (
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <Label htmlFor="standalone-final-value">Valor total do contrato (R$)</Label>
                        <Input
                          id="standalone-final-value"
                          type="number"
                          min="0"
                          step="0.01"
                          value={contractValue}
                          onChange={(event) => setContractValue(event.target.value)}
                        />
                        <p className="text-xs text-muted-foreground">
                          Informe o valor desta venda. O Financeiro conferirá as condições antes da
                          aprovação.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="standalone-final-reason">
                          Motivo da criação sem proposta *
                        </Label>
                        <Textarea
                          id="standalone-final-reason"
                          minLength={10}
                          maxLength={2000}
                          value={contractReason}
                          onChange={(event) => setContractReason(event.target.value)}
                        />
                        <p className="text-xs text-muted-foreground">
                          Histórico interno. A minuta aceita continua sendo a origem das cláusulas.
                        </p>
                      </div>
                      {!p.can(STANDALONE_ENTRY_PERMISSIONS.contract) && (
                        <p role="alert">
                          Solicite a permissão específica para criar contrato sem proposta.
                        </p>
                      )}
                    </div>
                  )}
                  {!effectiveEntityId && (
                    <p role="alert" className="text-sm text-destructive">
                      Defina a empresa prestadora WK na proposta ou na minuta antes de preparar o
                      contrato.
                    </p>
                  )}
                  <Button
                    disabled={
                      busy ||
                      !j.clausesApproved ||
                      !canCreateContract ||
                      !effectiveEntityId ||
                      (j.proposal
                        ? j.proposal.total_amount == null
                        : !j.draft ||
                          !p.can(STANDALONE_ENTRY_PERMISSIONS.contract) ||
                          !standaloneReasonSchema.safeParse(contractReason).success ||
                          !contractValue.trim() ||
                          !Number.isFinite(Number(contractValue)) ||
                          Number(contractValue) < 0)
                    }
                    onClick={finalContract}
                  >
                    {busy && <Loader2 className="mr-2 size-4 animate-spin" />}Preparar contrato da
                    minuta aceita
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Não envia automaticamente. Aprovações e assinaturas são conferidas no próximo
                    passo.
                  </p>
                </>
              )}
              {sheet === "contract" &&
                (j.contract ? (
                  <>
                    <Button asChild variant="outline">
                      <Link to="/contracts/$id" params={{ id: j.contract.id }}>
                        Abrir ficha completa do contrato
                      </Link>
                    </Button>
                    <ApprovalsPanel contractId={j.contract.id} />
                    <ContractAcceptanceCard contractId={j.contract.id} role="provider" />
                    {p.can("techcontracts.signature_evidence.view.workspace") && (
                      <SignatureCard
                        contractId={j.contract.id}
                        revisionKey={j.contract.updated_at ?? j.contract.created_at}
                      />
                    )}
                  </>
                ) : (
                  <div role="status" className="space-y-3 rounded-md border bg-muted/30 p-4">
                    <p className="text-sm">
                      {openedContractId
                        ? "O contrato desta origem já existe, mas não está visível neste resumo no momento."
                        : "Nenhum contrato carregado para esta origem no momento."}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {openedContractId && (
                        <Button asChild variant="outline">
                          <Link to="/contracts/$id" params={{ id: openedContractId }}>
                            Abrir ficha completa do contrato
                          </Link>
                        </Button>
                      )}
                      <Button variant="outline" onClick={() => void q.refetch()}>
                        Tentar novamente
                      </Button>
                    </div>
                  </div>
                ))}
              {sheet === "other" && (
                <>
                  <p className="text-sm text-muted-foreground">
                    Aditivos e renovações começam pelo contrato existente. Não substituem o aceite
                    de uma nova contratação.
                  </p>
                  {(() => {
                    const mainContracts = d.contracts.filter(
                      (c) => c.document_kind !== "amendment",
                    );
                    return mainContracts.length > 0 ? (
                      mainContracts.map((c) => (
                        <div key={c.id} className="space-y-3 rounded-md border p-4">
                          <p className="font-medium">{c.title || c.number}</p>
                          <div className="flex flex-wrap gap-2">
                            {canCreateContract && (
                              <Button
                                size="sm"
                                onClick={() =>
                                  setWizard({ dealId, companyId, mainContractId: c.id })
                                }
                              >
                                Preparar aditivo
                              </Button>
                            )}
                            <Button size="sm" variant="outline" asChild>
                              <Link to="/contracts/$id" params={{ id: c.id }}>
                                Renovação e condições do contrato
                              </Link>
                            </Button>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-sm">
                        Nenhum contrato principal visível para aditivo ou renovação.
                      </p>
                    );
                  })()}
                  <Button asChild variant="outline">
                    <Link to="/contracts" search={{} as never}>
                      Contratos avulsos no TechContracts
                    </Link>
                  </Button>
                </>
              )}
            </Suspense>
          </div>
        </SheetContent>
      </Sheet>
      {entryOpen && (
        <StandaloneDocumentEntryDialog
          key={`${user?.id}:${p.workspaceId}:${dealId}`}
          dealId={dealId}
          onClose={() => setEntryOpen(false)}
          onProposal={(reason) => {
            setEntryOpen(false);
            setEntryReason(reason);
            setProposalSource({ dealId });
          }}
          onContract={(reason) => {
            setEntryOpen(false);
            setWizard({ dealId, companyId, salesOnly: true, initialStandaloneReason: reason });
          }}
          onDraft={(id) => {
            setEntryOpen(false);
            refresh();
            changeOrigin(`draft:${id}`);
          }}
          onService={(reason) => {
            setEntryOpen(false);
            setEntryReason(reason);
            setServiceEntryOpen(true);
          }}
        />
      )}
      {serviceEntryOpen && (
        <StandaloneServiceDialog
          key={`${user?.id}:${p.workspaceId}:${dealId}`}
          dealId={dealId}
          initialReason={entryReason}
          onClose={() => {
            setServiceEntryOpen(false);
            setEntryReason("");
          }}
          onCreated={() => {
            setServiceEntryOpen(false);
            setEntryReason("");
            void qc.invalidateQueries({ queryKey: ["standalone-deal-services"] });
            void qc.invalidateQueries({ queryKey: ["services"] });
            setTab("delivery");
          }}
        />
      )}
      <Suspense fallback={loading}>
        <QuoteWizard
          dealId={dealId}
          open={quoteOpen}
          onOpenChange={(open) => {
            setQuoteOpen(open);
            if (!open) refresh();
          }}
        />
        <ProposalWizard
          source={proposalSource}
          initialStandaloneReason={entryReason}
          onOpenChange={(open) => {
            if (!open) {
              setProposalSource(null);
              setEntryReason("");
              refresh();
            }
          }}
          onDone={refresh}
        />
      </Suspense>
      <QuoteInternalPreview id={quotePreview} onClose={() => setQuotePreview(null)} />
      <ContractWizard
        source={wizard}
        onOpenChange={(open) => {
          if (!open) {
            setWizard(null);
            refresh();
          }
        }}
      />
    </>
  );
}

export function DealContractingPanel(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <DealJourneySummary
        dealId={props.dealId}
        origin={props.origin}
        onOpen={() => setOpen(true)}
      />
      <ContractHandoffs dealId={props.dealId} />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full sm:max-w-5xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Contratação do negócio</SheetTitle>
            <SheetDescription>
              Documentos, aprovações e assinaturas sem sair da ficha do negócio.
            </SheetDescription>
          </SheetHeader>
          {open && (
            <div className="mt-5">
              <DealContractingJourney {...props} />
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

export function DealJourneySummary({
  dealId,
  origin,
  onOpen,
}: {
  dealId: string;
  origin: string | null;
  onOpen?: () => void;
}) {
  const {
    j,
    q,
    signature,
    permissions,
    services,
    standaloneServices,
    acceptance,
    canReadServices,
    canReadStandalone,
    canReadAcceptance,
  } = useJourney(dealId, origin);
  const execution = journeyExecutionState(
    canReadServices && services.isSuccess ? services.data : null,
  );
  const hasStandaloneServices =
    canReadStandalone &&
    standaloneServices.isSuccess &&
    standaloneServices.data.some((row) => row.role === "provider" && row.contract_id == null);
  const forsignFn = useServerFn(getContractForsign);
  const { user } = useAuth();
  const canReadSignature =
    !!user?.id &&
    !!permissions.workspaceId &&
    !permissions.isLoading &&
    !permissions.isError &&
    permissions.can("techcontracts.signature_evidence.view.workspace");
  const forsign = useQuery({
    queryKey: [
      "contract-forsign",
      user?.id,
      permissions.workspaceId,
      Array.from(permissions.permissions ?? [])
        .sort()
        .join("|"),
      j?.contract?.id,
      "journey-summary",
    ],
    queryFn: () => forsignFn({ data: { contractId: j!.contract!.id } }),
    enabled: !!j?.contract && !j.ambiguous && canReadSignature,
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  });
  if (q.isError || permissions.isError)
    return (
      <Card>
        <CardContent className="space-y-3 p-4" role="alert">
          <p>Não foi possível carregar a contratação.</p>
          <Button
            variant="outline"
            onClick={() => {
              void q.refetch();
              permissions.refetch();
            }}
          >
            Tentar novamente
          </Button>
        </CardContent>
      </Card>
    );
  if (!j || permissions.isLoading)
    return (
      <Card>
        <CardContent className="p-4" role="status">
          Carregando contratação…
        </CardContent>
      </Card>
    );
  const ready =
    !!j.contract &&
    !j.ambiguous &&
    permissions.can("techcontracts.signature_evidence.view.workspace") &&
    signature.isSuccess &&
    journeySignatureReason(signature.data) === null;
  const progress =
    ready || !canReadSignature || !forsign.isSuccess
      ? null
      : activeForsignProgress(forsign.data?.operations ?? []);
  type Item = { label: string; tone: "signed" | "waiting" | "pending"; hint?: string };
  const items: Item[] = [
    { label: "Proposta aceita pelo cliente", tone: j.proposalSigned ? "signed" : "pending" },
    {
      label: "Cláusulas aprovadas",
      tone: j.clausesApproved ? "signed" : "pending",
      hint: j.clausesSource === "contract" ? "Aprovadas pelo Jurídico no contrato" : undefined,
    },
    {
      label:
        canReadAcceptance && acceptance.data?.accepted
          ? "Contrato aceito comercialmente"
          : "Aceite comercial do contrato",
      tone: canReadAcceptance && acceptance.data?.accepted ? "signed" : "pending",
      hint: "Aceite separado da assinatura",
    },
    ready
      ? { label: "Assinatura verificável da versão atual", tone: "signed" }
      : progress
        ? {
            label: `Em assinatura — ${progress.signed} de ${progress.total} assinaram`,
            tone: "waiting",
            hint: "Envio pelo ForSign",
          }
        : { label: "Assinatura verificável da versão atual", tone: "pending" },
  ];
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm">Contratação</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {canReadStandalone && standaloneServices.isSuccess && (
          <StandaloneDealServices rows={standaloneServices.data} />
        )}
        {canReadStandalone && standaloneServices.isError && (
          <p role="alert" className="text-xs text-muted-foreground">
            Serviços sem contrato indisponíveis para consulta.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {hasStandaloneServices && "Documentação comercial · "}Etapa {ready ? 5 : j.stage + 1} de 5
          · {JOURNEY_STEPS[ready ? 4 : j.stage]}
        </p>
        {j.contract && (
          <div className="space-y-1 text-xs" aria-label="Resumo da execução">
            <p
              className={execution.complete ? "font-medium text-primary" : "text-muted-foreground"}
            >
              {services.isError ? "Execução indisponível para consulta" : execution.label}
            </p>
            {execution.complete && !ready && <p>Execução concluída · assinatura a conferir</p>}
            {execution.held > 0 && (
              <p className="text-muted-foreground">
                Cobrança retida em {execution.held} serviço(s).
              </p>
            )}
          </div>
        )}
        <p className="text-sm font-medium">
          {ready
            ? "Operações"
            : j.stage === 3
              ? progress
                ? "Financeiro · assinaturas em andamento"
                : "Financeiro"
              : j.stage === 2
                ? "Comercial + Jurídico"
                : "Comercial"}
        </p>
        <ul className="space-y-2 text-xs">
          {items.map((it) => (
            <li key={it.label} className="flex gap-2">
              {it.tone === "signed" ? (
                <Check aria-hidden className="size-4 shrink-0 text-primary" />
              ) : it.tone === "waiting" ? (
                <SignatureStatusIcon tone="waiting" className="mt-0 size-4" />
              ) : (
                <span aria-hidden className="size-4 text-center text-muted-foreground">
                  ○
                </span>
              )}
              <span>
                {it.label}
                {it.hint && <span className="block text-muted-foreground">{it.hint}</span>}
              </span>
            </li>
          ))}
        </ul>
        {onOpen && (
          <Button className="w-full" onClick={onOpen}>
            Abrir jornada e documentos
          </Button>
        )}
        <p className="rounded-md border-l-2 border-primary/30 bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          {ready
            ? "Assinatura válida. Recrutamento e execução ainda respeitam as aprovações e alocações aplicáveis."
            : "Execução, aceite comercial e assinatura têm registros separados. O faturamento exige liberação financeira; a conclusão do serviço não substitui a assinatura."}
        </p>
      </CardContent>
    </Card>
  );
}
