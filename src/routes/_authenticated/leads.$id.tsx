import { PersonPhotoEditor } from "@/components/people/person-photo-editor";
import { RecordEnrichedBadge } from "@/components/enrichment/record-enriched-badge";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ArrowLeft, Trash2 } from "lucide-react";
import { MergeRecordButton } from "@/components/merge/merge-record-dialog";
import { Button } from "@/components/ui/button";
import { CreateDealFromLeadDialog } from "@/components/leads/create-deal-from-lead-dialog";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { QualificationPanel } from "@/components/prospecting/qualification-panel";
import {
  markLinkedinEnriched,
  useLinkedinEnrichment,
} from "@/lib/prospecting/use-linkedin-enrichment";
import { SurveyActivityDialog } from "@/components/surveys/survey-activity-dialog";
import { getPendingSurveyActivity } from "@/lib/surveys/survey-activity.functions";
import {
  completeDealIntent,
  getPendingDealIntent,
  type PendingDealIntent,
} from "@/lib/leads/deal-intent.functions";
import { lastBusinessDayOfMonth } from "@/lib/date-business";
import { triggerTickNow } from "@/lib/workflows.functions";
import { listQuestionnaires, getQuestionnaire } from "@/lib/prospecting/questionnaires.functions";
import { useServerFn } from "@tanstack/react-start";
import { StageTracker } from "@/components/stage-tracker";
import { SubstatusSelect } from "@/components/pipelines/substatus-select";

import { ActivityTimeline } from "@/components/activity-timeline";
import { AiSummaryPanel } from "@/components/ai/ai-summary-panel";
import { PropertiesPanel } from "@/components/properties-panel";
import { deleteLeadsByIds } from "@/lib/lead-delete";
import { RecordLayout } from "@/components/record/record-layout";
import { WhatsAppSuppressionNotice } from "@/components/whatsapp/whatsapp-suppression-notice";
import { AssociationsPanel } from "@/components/record/associations-panel";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { qk } from "@/lib/entity-queries";

import {
  useLeadStages,
  resolveLeadStageValue,
  deriveLeadStatus,
  findLeadStage,
  buildLeadSubstatusPatch,
} from "@/lib/leads/stages";

import type { Lead } from "@/lib/db-types";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";
import { useCanDelete, DELETE_NOT_ALLOWED_TITLE } from "@/lib/access-control/use-can-delete";
import { deniedIfUnaffected } from "@/lib/access-control/rls-denied";

export const Route = createFileRoute("/_authenticated/leads/$id")({
  head: () => ({
    meta: [
      { title: "Lead | TechSales" },
      { name: "description", content: "Ficha do Lead e classificação profissional no TechSales." },
      { property: "og:title", content: "Lead | TechSales" },
      { property: "og:description", content: "Ficha do Lead e classificação profissional." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LeadDetail,
});

function LeadDetail() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const { user: _user } = useAuth();
  const qc = useQueryClient();
  const [createDealOpen, setCreateDealOpen] = useState(false);
  const [pendingSurvey, setPendingSurvey] = useState<{
    activity_id: string | null;
    source: "survey_template" | "prospecting_questionnaire";
    source_id: string | null;
  } | null>(null);
  const [surveyOpen, setSurveyOpen] = useState(false);
  const [dealIntent, setDealIntent] = useState<PendingDealIntent | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const { data: lead } = useQuery({
    queryKey: qk.lead(id),
    queryFn: async () => {
      const { data, error } = await supabase.from("leads").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return (data as Lead | null) ?? null;
    },
  });
  const load = () => qc.invalidateQueries({ queryKey: qk.lead(id) });

  const pendingFn = useServerFn(getPendingSurveyActivity);
  const pendingDealFn = useServerFn(getPendingDealIntent);
  const completeDealIntentFn = useServerFn(completeDealIntent);
  const tickWorkflows = useServerFn(triggerTickNow);
  const listQuestionnairesFn = useServerFn(listQuestionnaires);
  const getQuestionnaireFn = useServerFn(getQuestionnaire);

  // Pré-carrega o questionário de qualificação para a janela abrir já preenchida.
  useEffect(() => {
    void qc
      .fetchQuery({
        queryKey: ["prospecting", "questionnaires"],
        queryFn: () => listQuestionnairesFn(),
        staleTime: 5 * 60_000,
      })
      .then((list) => {
        const first = (list ?? []).find((q) => q.enabled);
        if (!first) return;
        return qc.prefetchQuery({
          queryKey: ["prospecting", "questionnaire", first.id],
          queryFn: () => getQuestionnaireFn({ data: { id: first.id } }),
          staleTime: 5 * 60_000,
        });
      })
      .catch(() => {
        /* a janela carrega sozinha se o pré-carregamento falhar */
      });
  }, [qc, listQuestionnairesFn, getQuestionnaireFn]);

  /**
   * O LinkedIn é o sinal mais preciso da cascata Apollo. O hook abaixo dispara
   * o enriquecimento apenas quando a URL normalizada muda, com um único toast.
   */
  const reload = useCallback(async () => {
    await load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const { enrichIfChanged } = useLinkedinEnrichment(id, reload);

  // Ancora o valor já existente (uma vez por lead): abrir a tela não enriquece.
  const linkedinSeededFor = useRef<string | null>(null);
  useEffect(() => {
    if (linkedinSeededFor.current === id) return;
    if (!lead) return;
    markLinkedinEnriched(id, lead.linkedin_url ?? null);
    linkedinSeededFor.current = id;
  }, [id, lead]);

  const handlePropertiesSaved = async () => {
    await load();
    const { data } = await supabase.from("leads").select("linkedin_url").eq("id", id).maybeSingle();
    const after = (data as { linkedin_url: string | null } | null)?.linkedin_url ?? null;
    await enrichIfChanged(after);
  };

  /**
   * Abre o modal de criação de oportunidade quando o workflow registrar a
   * intenção pendente (ação "Abrir criação de oportunidade").
   */
  const pollPendingDealIntent = async () => {
    for (let i = 0; i < 8; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 750));
      try {
        const found = await pendingDealFn({ data: { lead_id: id } });
        if (found) {
          setDealIntent(found);
          setCreateDealOpen(true);
          return true;
        }
      } catch {
        return false;
      }
    }
    return false;
  };

  const finishDealIntent = () => {
    const activityId = dealIntent?.activity_id;
    setDealIntent(null);
    if (!activityId) return;
    void completeDealIntentFn({ data: { activity_id: activityId } }).catch(() => {
      /* intenção segue pendente; será reaberta na próxima mudança de etapa */
    });
  };
  /**
   * Procura a pesquisa criada pelo workflow. Quando o diálogo já foi aberto de
   * forma otimista (`silent`), apenas vincula a atividade encontrada — sem
   * bloquear a tela nem exibir aviso tardio.
   */
  const pollPendingSurvey = async (silent = false) => {
    for (let i = 0; i < 8; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 750));
      try {
        const found = await pendingFn({
          data: { related_key: "related_lead_id", related_id: id },
        });
        if (found) {
          setPendingSurvey((prev) =>
            prev && silent ? { ...prev, activity_id: found.activity_id } : found,
          );
          if (!silent) setSurveyOpen(true);
          return;
        }
      } catch (error) {
        if (!silent) {
          toast.error(
            error instanceof Error ? error.message : "Não foi possível buscar a pesquisa.",
          );
        }
        return;
      }
    }
    if (!silent) {
      toast.info("Etapa atualizada. Nenhuma pesquisa pendente foi criada pelo workflow.");
    }
  };

  useRealtimeInvalidate([
    { table: "leads", filter: `id=eq.${id}`, queryKeys: [qk.lead(id)] },
    {
      table: "activities",
      filter: `related_lead_id=eq.${id}`,
      queryKeys: [qk.activities("related_lead_id", id)],
    },
  ]);

  const { canDeleteRecord, isLoading: deletePermLoading } = useCanDelete("techsales.leads");
  const canDelete = !deletePermLoading && canDeleteRecord(lead);
  const { stages, pipelineId, isLoading: stagesLoading } = useLeadStages();

  if (!lead) return <p className="text-sm text-muted-foreground">Carregando...</p>;

  const currentStageValue = resolveLeadStageValue(
    lead as unknown as { stage_id?: string | null; status?: string | null },
    stages,
  );
  const currentStage = findLeadStage(stages, currentStageValue);

  /** O substatus precisa pertencer à etapa atual (validado por gatilho no banco). */
  const setSubstatus = async (substatusId: string | null) => {
    const { data: affected, error } = await supabase
      .from("leads")
      .update(
        buildLeadSubstatusPatch(
          lead as unknown as { pipeline_id?: string | null; stage_id?: string | null },
          substatusId,
          pipelineId,
          currentStageValue,
        ) as never,
      )
      .eq("id", lead.id)
      .select("id");
    if (error) {
      toast.error(error.message);
      return;
    }
    if (deniedIfUnaffected(affected, "alterar o substatus deste lead")) return;
    window.dispatchEvent(new CustomEvent("timeline:refresh"));
    void load();
  };

  const setStage = async (v: string) => {
    if (v === currentStageValue) return;
    const stage = findLeadStage(stages, v);
    // A etapa é sempre gravada. A pesquisa de qualificação é gerada por
    // workflow (ação "Criar pesquisa") e aberta automaticamente abaixo.
    // Etapa de qualificação: abre o questionário no clique, antes da gravação.
    const isQualifying = v === "qualifying";
    if (isQualifying) {
      setPendingSurvey({ activity_id: null, source: "prospecting_questionnaire", source_id: null });
      setSurveyOpen(true);
    }
    const { data: affected, error } = await supabase
      .from("leads")
      .update({
        stage_id: v,
        ...(pipelineId ? { pipeline_id: pipelineId } : {}),
        status: deriveLeadStatus(stage),
      } as never)
      .eq("id", lead.id)
      .select("id");
    if (error || deniedIfUnaffected(affected)) {
      if (isQualifying) {
        setSurveyOpen(false);
        setPendingSurvey(null);
      }
      if (error) toast.error(error.message);
      return;
    }

    void load();

    // Processa a fila em segundo plano e reconcilia pesquisa/oportunidade.
    void (async () => {
      try {
        await tickWorkflows();
      } catch (error) {
        // A etapa já foi salva; a fila é reprocessada pelo cron em instantes.
        console.warn("[lead] execução imediata de workflows falhou", error);
        if (!isQualifying) toast.info("Etapa salva. As automações serão executadas em instantes.");
      }
      if (isQualifying) {
        await pollPendingSurvey(true);
        return;
      }
      const openedDeal = await pollPendingDealIntent();
      if (openedDeal) return;
      await pollPendingSurvey();
    })();
  };

  const doDelete = async () => {
    if (!canDelete) {
      toast.error(DELETE_NOT_ALLOWED_TITLE);
      setConfirmDelete(false);
      return;
    }
    setBusy(true);
    try {
      await deleteLeadsByIds(supabase, [lead.id]);
      toast.success("Excluído");
      qc.removeQueries({ queryKey: qk.lead(id) });
      await qc.invalidateQueries({ queryKey: ["leads"] });
      navigate({ to: "/leads" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao excluir");
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  const header = (
    <div className="bg-card rounded-2xl shadow-sm border border-border/60 p-6 space-y-5">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-5 min-w-0">
          <Button variant="ghost" size="icon" asChild className="rounded-full">
            <Link to="/leads">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <PersonPhotoEditor
            entity="lead"
            id={lead.id}
            name={`${lead.first_name ?? ""} ${lead.last_name ?? ""}`.trim() || "Lead"}
            hasPhoto={!!lead.photo_url}
            photoSource={lead.photo_source}
            onChanged={load}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl font-bold text-foreground truncate">
                {lead.first_name} {lead.last_name ?? ""}
              </h1>
              <RecordEnrichedBadge entity="lead" id={lead.id} />
              <Badge
                variant="outline"
                className="rounded-full px-3 bg-primary/10 text-primary border-primary/20"
              >
                Score: {lead.score ?? 0}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground truncate mt-0.5">
              {lead.company_name && <span>{lead.company_name} · </span>}
              {lead.email ?? "sem email"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setCreateDealOpen(true)}>
            Criar negócio
          </Button>

          <MergeRecordButton
            entity="leads"
            recordId={id}
            record={lead as Record<string, unknown> | null | undefined}
            onMerged={(pid) => {
              if (pid !== id) navigate({ to: "/leads/$id", params: { id: pid } });
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg"
            onClick={() => setConfirmDelete(true)}
            disabled={!canDelete}
            aria-disabled={!canDelete}
            title={canDelete ? "Excluir lead" : DELETE_NOT_ALLOWED_TITLE}
            aria-label="Excluir lead"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <StageTracker
        stages={stages.map((s) => ({ value: s.value, label: s.label }))}
        current={currentStageValue}
        onChange={setStage}
        disabled={stagesLoading}
        activeClassName={
          currentStage?.type === "won"
            ? "bg-green-600 text-white"
            : currentStage?.type === "lost"
              ? "bg-red-600 text-white"
              : "bg-slate-700 text-white"
        }
      />
      <SubstatusSelect
        pipelineId={pipelineId}
        stageValue={currentStageValue}
        value={(lead as unknown as { stage_substatus_id?: string | null }).stage_substatus_id}
        onChange={setSubstatus}
        disabled={stagesLoading}
        className="max-w-xs space-y-1"
      />
    </div>
  );

  return (
    <>
      <RecordLayout
        synchronizedTimeline
        header={header}
        left={
          <>
            <WhatsAppSuppressionNotice entity="lead" id={lead.id} />
            <PropertiesPanel
              entity="leads"
              table="leads"
              row={lead as unknown as Record<string, unknown> & { id: string }}
              props={[
                { key: "first_name", label: "Nome", primary: true },
                { key: "last_name", label: "Sobrenome", primary: true },
                { key: "job_title", label: "Cargo", primary: true },
                { key: "cargo_resumido", label: "Cargo resumido", primary: true },
                { key: "area_atuacao", label: "Área de atuação", primary: true },
                { key: "nivel_hierarquico", label: "Nível hierárquico", primary: true },
                { key: "email", label: "Email", type: "email", primary: true },
                { key: "phone", label: "Telefone", type: "tel", primary: true },
                { key: "phone_ext", label: "Ramal", primary: true },
                { key: "mobile_phone", label: "Celular", type: "tel", primary: true },
                { key: "whatsapp_e164", label: "WhatsApp", type: "tel", primary: true },
                { key: "linkedin_url", label: "LinkedIn", type: "url", primary: true },

                { key: "company_name", label: "Empresa", type: "company", primary: true },
                { key: "source", label: "Fonte", primary: true },
                { key: "label", label: "Label" },
                { key: "score", label: "Score", type: "number" },
                { key: "notes", label: "Notas" },
              ]}
              onSaved={() => void handlePropertiesSaved()}
            />
          </>
        }
        center={
          <>
            <AiSummaryPanel entity="lead" entityId={lead.id} />
            <ActivityTimeline relatedKey="related_lead_id" relatedId={lead.id} />
          </>
        }
        right={
          <>
            <AssociationsPanel
              entity="lead"
              entityId={lead.id}
              companyId={(lead as unknown as { company_id?: string | null }).company_id ?? null}
            />
          </>
        }
      />

      <CreateDealFromLeadDialog
        open={createDealOpen}
        onOpenChange={(v) => {
          setCreateDealOpen(v);
          if (!v && dealIntent) finishDealIntent();
        }}
        lead={lead}
        initialPipelineId={dealIntent?.pipeline_id ?? null}
        initialStageValue={dealIntent?.stage_value ?? null}
        initialExpectedClose={
          dealIntent && dealIntent.due_rule !== "none" ? lastBusinessDayOfMonth() : null
        }
        onCreated={() => {
          if (dealIntent) finishDealIntent();
          void load();
        }}
      />

      {pendingSurvey?.source === "prospecting_questionnaire" ? (
        <Dialog
          open={surveyOpen}
          onOpenChange={(v) => {
            setSurveyOpen(v);
            if (!v) setPendingSurvey(null);
          }}
        >
          <DialogContent className="max-w-4xl">
            <DialogHeader>
              <DialogTitle>Qualificar lead</DialogTitle>
              <DialogDescription>
                Responda o questionário para calcular o score e decidir a qualificação.
              </DialogDescription>
            </DialogHeader>
            <QualificationPanel
              entity="lead"
              entityId={lead.id}
              preselectedQuestionnaireId={pendingSurvey.source_id}
              activityId={pendingSurvey.activity_id}
              onDecided={(decision) => {
                setSurveyOpen(false);
                setPendingSurvey(null);
                void load();
                // A qualificação move o lead para a etapa de oportunidade:
                // abre o modal de criação de negócio criado pelo workflow.
                if (decision !== "qualified") return;
                void (async () => {
                  try {
                    await tickWorkflows();
                  } catch {
                    /* processado depois pelo cron */
                  }
                  await pollPendingDealIntent();
                })();
              }}
            />
          </DialogContent>
        </Dialog>
      ) : pendingSurvey ? (
        <SurveyActivityDialog
          open={surveyOpen}
          onOpenChange={(v) => {
            setSurveyOpen(v);
            if (!v) setPendingSurvey(null);
          }}
          relatedKey="related_lead_id"
          relatedId={lead.id}
          initialSource={pendingSurvey.source}
          initialSourceId={pendingSurvey.source_id ?? undefined}
          activityId={pendingSurvey.activity_id ?? undefined}
          onSaved={() => {
            setSurveyOpen(false);
            setPendingSurvey(null);
            void load();
          }}
        />
      ) : null}

      <AlertDialog open={confirmDelete} onOpenChange={(v) => !busy && setConfirmDelete(v)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir lead</AlertDialogTitle>
            <AlertDialogDescription>Esta ação não pode ser desfeita.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={doDelete}
              disabled={busy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {busy ? "Excluindo…" : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
