import { useSalesCapabilities } from "@/lib/access-control/use-sales-capabilities";
import { deniedIfUnaffected } from "@/lib/access-control/rls-denied";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ArrowLeft, Trash2, Briefcase, Building2, CalendarDays, DollarSign } from "lucide-react";
import { MergeRecordButton } from "@/components/merge/merge-record-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ActivityTimeline } from "@/components/activity-timeline";
import { AiSummaryPanel } from "@/components/ai/ai-summary-panel";
import { PropertiesPanel } from "@/components/properties-panel";
import { RecordLayout } from "@/components/record/record-layout";
import { AssociationsPanel } from "@/components/record/associations-panel";

import { StageTracker } from "@/components/stage-tracker";
import { SubstatusSelect } from "@/components/pipelines/substatus-select";

import {
  DealLineItems,
  DealLineItemsEditor,
  DealLineItemsCount,
} from "@/components/deals/deal-line-items";
import { DealTechnicalScopeLink } from "@/components/deals/technical-scope-link";
import { DealPurchaseProfitability } from "@/components/deals/deal-purchase-profitability";
import { DealContractingPanel } from "@/components/deals/deal-contracting-journey";
import { RoleProfilesCard } from "@/components/deals/role-profiles/role-profiles-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DEAL_STAGES, formatCurrency, formatDateTime } from "@/lib/crm";
import { usePipelines } from "@/lib/pipelines";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { qk } from "@/lib/entity-queries";
import type { Deal } from "@/lib/db-types";
import { CompanyAvatarFromInfo } from "@/components/companies/company-avatar";
import { useCompanyLogos } from "@/hooks/use-company-logos";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { useCanDelete } from "@/lib/access-control/use-can-delete";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { confirmDialog } from "@/components/ui/confirm-dialog";

export const Route = createFileRoute("/_authenticated/deals/$id")({
  // `tab=perfis` é aceito apenas por compatibilidade com links antigos.
  validateSearch: (
    s: Record<string, unknown>,
  ): { tab?: "perfis"; profile?: string; approval?: string; journey?: string } => ({
    ...(typeof s["journey"] === "string" &&
    /^(proposal|quote|contract):[0-9a-f-]{36}$/i.test(s["journey"])
      ? { journey: s["journey"] }
      : {}),
    ...(s["tab"] === "perfis" ? { tab: "perfis" as const } : {}),
    ...(typeof s["profile"] === "string" && /^[0-9a-f-]{36}$/i.test(s["profile"])
      ? { profile: s["profile"] }
      : {}),
    ...(typeof s["approval"] === "string" && /^[0-9a-f-]{36}$/i.test(s["approval"])
      ? { approval: s["approval"] }
      : {}),
  }),
  component: DealDetail,
  head: () => ({
    meta: [
      { title: "Detalhe do negócio | TechERP" },
      {
        name: "description",
        content: "Consulte atividades, propriedades e associações do negócio.",
      },
      { property: "og:title", content: "Detalhe do negócio | TechERP" },
      {
        property: "og:description",
        content: "Consulte atividades, propriedades e associações do negócio.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function DealDetail() {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  const capabilities = useSalesCapabilities("deals", [id]);
  const canUpdate = capabilities.for(id).can_update;
  const navigate = useNavigate();
  const journeyOrigin = search.journey ?? null;
  const setJourneyOrigin = (value: string) =>
    void navigate({
      to: "/deals/$id",
      params: { id },
      search: (prev) => ({ ...prev, journey: value }),
      replace: true,
    });
  const qc = useQueryClient();
  const { pipelines } = usePipelines("deal");
  const { can } = usePermissions();
  const { user } = useAuth();
  const { canDeleteRecord, isLoading: deletePermLoading } = useCanDelete("techsales.deals");

  const {
    data: deal,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: qk.deal(id),
    queryFn: async () => {
      const { data, error } = await supabase.from("deals").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return (data as Deal | null) ?? null;
    },
  });
  const load = () => qc.invalidateQueries({ queryKey: qk.deal(id) });

  useRealtimeInvalidate([
    { table: "deals", filter: `id=eq.${id}`, queryKeys: [qk.deal(id)] },
    {
      table: "deal_line_items",
      filter: `deal_id=eq.${id}`,
      queryKeys: [qk.deal(id), qk.dealLineItems(id)],
    },
    {
      table: "activities",
      filter: `related_deal_id=eq.${id}`,
      queryKeys: [qk.activities("related_deal_id", id)],
    },
  ]);

  useEffect(() => {
    function onChanged(e: Event) {
      const detail = (e as CustomEvent<{ dealId?: string }>).detail;
      if (!detail?.dealId || detail.dealId === id) void load();
    }
    window.addEventListener("deal:line-items-changed", onChanged);
    return () => window.removeEventListener("deal:line-items-changed", onChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const dealPipeline = useMemo(() => {
    if (!deal) return null;
    const pid = (deal as unknown as { pipeline_id?: string | null }).pipeline_id;
    return (
      pipelines.find((p) => p.id === pid) ??
      pipelines.find((p) => p.is_default) ??
      pipelines[0] ??
      null
    );
  }, [deal, pipelines]);

  const { data: dealLogos } = useCompanyLogos([deal?.company_id]);
  const dealCompany = deal?.company_id ? dealLogos?.get(deal.company_id) : undefined;

  const stages = useMemo(
    () =>
      dealPipeline
        ? dealPipeline.stages.map((s) => ({ value: s.value, label: s.label }))
        : DEAL_STAGES.map((s) => ({ value: s.value, label: s.label })),
    [dealPipeline],
  );

  if (isLoading)
    return (
      <div className="-m-4 space-y-3 bg-product-canvas p-6 md:-m-6">
        <div className="h-36 animate-pulse rounded-md bg-product-panel-strong" />
        <div className="grid gap-3 xl:grid-cols-3">
          <div className="h-96 animate-pulse rounded-md bg-product-panel-strong" />
          <div className="h-96 animate-pulse rounded-md bg-product-panel-strong" />
          <div className="h-96 animate-pulse rounded-md bg-product-panel-strong" />
        </div>
      </div>
    );
  if (isError)
    return (
      <div className="grid min-h-72 place-items-center text-center">
        <div>
          <p className="font-medium">Não foi possível carregar este negócio.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
            Tentar novamente
          </Button>
        </div>
      </div>
    );
  if (!deal)
    return (
      <div className="grid min-h-72 place-items-center text-center">
        <div>
          <p className="font-medium">Negócio não encontrado.</p>
          <Button asChild variant="outline" size="sm" className="mt-3">
            <Link to="/deals">Voltar para negócios</Link>
          </Button>
        </div>
      </div>
    );

  const currentStage = deal.stage_id || (deal.stage as string);

  const setStage = async (v: string) => {
    if (!canUpdate) return;
    const legacyEnum = ["new", "qualified", "proposal", "negotiation", "won", "lost"];
    const payload: Record<string, unknown> = { stage_id: v };
    if (legacyEnum.includes(v)) payload.stage = v;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: affected, error } = await (supabase as any)
      .from("deals")
      .update(payload)
      .eq("id", deal.id)
      .select("id");
    if (error) return void toast.error(error.message);
    if (deniedIfUnaffected(affected)) return;
    void load();
  };

  /** O substatus precisa pertencer à etapa atual (validado por gatilho no banco). */
  const setSubstatus = async (substatusId: string | null) => {
    if (!canUpdate) return;
    const { data: affected, error } = await supabase
      .from("deals")
      .update({ stage_substatus_id: substatusId } as never)
      .eq("id", deal.id)
      .select("id");
    if (error) {
      toast.error(error.message);
      return;
    }
    if (deniedIfUnaffected(affected)) return;
    window.dispatchEvent(new CustomEvent("timeline:refresh"));
    void load();
  };

  const setPipeline = async (pipelineId: string) => {
    if (!canUpdate) return;
    const next = pipelines.find((p) => p.id === pipelineId);
    const firstStage = next?.stages[0]?.value ?? "new";
    const legacyEnum = ["new", "qualified", "proposal", "negotiation", "won", "lost"];
    const payload: Record<string, unknown> = {
      pipeline_id: pipelineId,
      stage_id: firstStage,
    };
    if (legacyEnum.includes(firstStage)) payload.stage = firstStage;
    else {
      const type = next?.stages[0]?.type;
      payload.stage = type === "won" ? "won" : type === "lost" ? "lost" : "new";
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: affected, error } = await (supabase as any)
      .from("deals")
      .update(payload)
      .eq("id", deal.id)
      .select("id");
    if (error) {
      toast.error(error.message);
      return;
    }
    if (deniedIfUnaffected(affected)) return;
    toast.success("Funil atualizado");
    void load();
  };

  const canDelete =
    !deletePermLoading && canDeleteRecord(deal as Parameters<typeof canDeleteRecord>[0]);

  const remove = async () => {
    if (!canDelete) {
      toast.error("Você não tem permissão para excluir este negócio.");
      return;
    }
    if (!(await confirmDialog("Excluir negócio?"))) return;
    const { data: deleted, error } = await supabase
      .from("deals")
      .delete()
      .eq("id", deal.id)
      .select("id");
    if (error) {
      toast.error(error.message);
      return;
    }
    if (!deleted || deleted.length === 0) {
      toast.error("Você não tem permissão para excluir este negócio.");
      return;
    }
    toast.success("Excluído");
    qc.removeQueries({ queryKey: qk.deal(id) });
    await qc.invalidateQueries({ queryKey: ["deals"] });
    navigate({ to: "/deals" });
  };

  const header = (
    <header className="bg-product-header px-4 py-2 md:px-6">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:flex sm:flex-nowrap sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            asChild
            className="shrink-0"
            aria-label="Voltar para negócios"
          >
            <Link to="/deals">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
            <Briefcase className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="truncate text-lg font-semibold text-text-primary">{deal.name}</h1>
              <Badge
                variant="outline"
                className="border-primary/20 bg-primary/10 px-2.5 text-primary"
              >
                {stages.find((s) => s.value === currentStage)?.label ?? deal.stage}
              </Badge>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
              <span className="inline-flex items-center gap-1">
                <DollarSign className="h-3.5 w-3.5" />
                {formatCurrency(deal.value, deal.currency)}
              </span>
              {deal.expected_close_date && (
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="h-3.5 w-3.5" />
                  Fechamento {formatDateTime(deal.expected_close_date)}
                </span>
              )}
              {deal.company_id && (
                <Link
                  to="/companies/$id"
                  params={{ id: deal.company_id }}
                  className="inline-flex min-w-0 items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CompanyAvatarFromInfo
                    id={deal.company_id}
                    name={dealCompany?.name}
                    info={dealCompany}
                    size="xs"
                  />
                  <span className="truncate">{dealCompany?.name ?? "Empresa associada"}</span>
                </Link>
              )}
            </div>
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {pipelines.length > 0 && (
            <Select
              value={(deal as unknown as { pipeline_id?: string | null }).pipeline_id ?? ""}
              onValueChange={setPipeline}
              disabled={!canUpdate}
            >
              <SelectTrigger className="h-9 w-[200px]">
                <SelectValue placeholder="Selecione o funil" />
              </SelectTrigger>
              <SelectContent>
                {pipelines.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <MergeRecordButton
            entity="deals"
            recordId={id}
            record={deal as Record<string, unknown> | null | undefined}
            onMerged={(pid) => {
              if (pid !== id) navigate({ to: "/deals/$id", params: { id: pid } });
            }}
          />
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg disabled:opacity-50"
                    onClick={remove}
                    disabled={!canDelete}
                    aria-label="Excluir negócio"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </span>
              </TooltipTrigger>
              {!canDelete && (
                <TooltipContent>Você não tem permissão para excluir este negócio.</TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        </div>
      </div>
      <div className="mt-2 flex flex-col gap-2 border-t border-product-divider pt-2 lg:flex-row lg:items-center">
        <div className="min-w-0 flex-1">
          <StageTracker
            stages={stages}
            current={currentStage}
            onChange={setStage}
            disabled={!canUpdate}
          />
        </div>
        <div className="w-full shrink-0 lg:w-56 [&_button]:h-8">
          <SubstatusSelect
            pipelineId={dealPipeline?.id ?? null}
            stageValue={currentStage}
            value={(deal as unknown as { stage_substatus_id?: string | null }).stage_substatus_id}
            onChange={setSubstatus}
            disabled={!canUpdate}
            label={null}
          />
        </div>
      </div>
    </header>
  );

  return (
    <>
      <RecordLayout
        synchronizedTimeline
        header={header}
        left={
          <PropertiesPanel
            entity="deals"
            table="deals"
            row={deal as unknown as Record<string, unknown> & { id: string }}
            props={[
              { key: "name", label: "Nome", primary: true },
              { key: "value", label: "Valor", type: "currency", primary: true },
              { key: "currency", label: "Moeda", primary: true },
              { key: "stage", label: "Etapa", primary: true },
              {
                key: "expected_close_date",
                label: "Fechamento previsto",
                type: "date",
                primary: true,
              },
              { key: "dealtype", label: "Tipo" },
              { key: "hs_priority", label: "Prioridade" },
              { key: "description", label: "Descrição" },
              { key: "notes", label: "Notas" },
            ]}
            onSaved={load}
          />
        }
        center={
          <>
            <AiSummaryPanel entity="deal" entityId={deal.id} />
            <ActivityTimeline relatedKey="related_deal_id" relatedId={deal.id} />
          </>
        }
        right={
          <>
            <DealContractingPanel
              dealId={deal.id}
              companyId={deal.company_id}
              origin={journeyOrigin}
              onOriginChange={setJourneyOrigin}
            />
            <DealTechnicalScopeLink dealId={deal.id} />
            <DealPurchaseProfitability dealId={deal.id} />
            <AssociationsPanel entity="deal" entityId={deal.id} companyId={deal.company_id} />
            <RoleProfilesCard
              dealId={deal.id}
              openProfileId={search.profile}
              approvalId={search.approval}
              onOpenProfile={(pid) =>
                void navigate({
                  to: "/deals/$id",
                  params: { id },
                  search: (prev) => ({ ...prev, tab: undefined, profile: pid }),
                  replace: true,
                })
              }
            />
            <Card>
              <CardHeader className="pb-3 flex-row items-center justify-between space-y-0">
                <CardTitle className="text-base">
                  Itens de linha (<DealLineItemsCount dealId={deal.id} />)
                </CardTitle>
                <DealLineItemsEditor
                  dealId={deal.id}
                  ownerId={deal.owner_id}
                  currency={deal.currency ?? "BRL"}
                  trigger={
                    <Button variant="link" size="sm" className="h-auto p-0">
                      Editar
                    </Button>
                  }
                />
              </CardHeader>
              <CardContent>
                <DealLineItems
                  dealId={deal.id}
                  ownerId={deal.owner_id}
                  currency={deal.currency ?? "BRL"}
                />
              </CardContent>
            </Card>
          </>
        }
      />
    </>
  );
}
