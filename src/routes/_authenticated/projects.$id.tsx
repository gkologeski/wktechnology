import { useReferenceIdentity } from "@/components/projects/project-reference-picker";
import { ProjectPartyLinks } from "@/components/projects/project-party-links";
import { ProjectHoursGrid } from "@/components/projects/project-hours-grid";
import { getProjectOperationalHours } from "@/lib/projects/project-detail.functions";
import { useModuleAccess } from "@/hooks/use-module-access";
import { ProjectGroupAccessPanel } from "@/components/projects/project-group-access-panel";
import { ProjectReferencesButton } from "@/components/projects/reference-link-dialog";
import { initialBillingPeriod, billingPeriodDates } from "@/lib/projects/billing-period";
import { WorkAction, WorkCapabilityScope } from "@/components/work-action";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { WorkScreenAccess, WorkRecordAccess } from "@/components/work-access";
import { useWorkCapabilities } from "@/lib/access-control/use-work-capabilities";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Clock, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { TaskDetailsSheet } from "@/components/projects/task-details-sheet";
import { ProjectListsSection } from "@/components/projects/project-lists-section";
import { ProjectDeliveryContent } from "@/components/projects/project-delivery-content";
import { ProjectFinanceContent } from "@/components/projects/project-finance-content";
import { ProjectGovernanceContent } from "@/components/projects/project-governance-content";
import { TaskTimerButton } from "@/components/projects/task-timer-button";
import {
  getProject,
  updateProject,
  listTasks,
  createTask,
  updateTask,
  deleteTask,
  listMilestones,
  createMilestone,
  completeMilestone,
  deleteMilestone,
  logTime,
  getTimeActionCapabilities,
  listMembers,
  addMember,
  removeMember,
} from "@/lib/projects.functions";
import { listSpaces } from "@/lib/project-hierarchy.functions";
import { formatCurrency, formatDateOnly } from "@/lib/crm";
import { getProfitability } from "@/lib/projects/billing.functions";
import { formatMoney } from "@/lib/projects/billing.shared";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { ProjectOriginCard } from "@/components/projects/project-origin-card";
import { ProjectPurchaseAllocationsCard } from "@/components/projects/project-purchase-allocations-card";

import { IsoDatePicker } from "@/components/iso-date-picker";
import { formatIsoDate } from "@/lib/iso-date";
import { useAuth } from "@/lib/auth";
export const Route = createFileRoute("/_authenticated/projects/$id")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    tab?: "overview" | "tasks" | "milestones" | "timesheet" | "members" | "financial" | "links";
    milestoneId?: string;
  } => ({
    tab:
      search.tab === "tasks" ||
      search.tab === "milestones" ||
      search.tab === "timesheet" ||
      search.tab === "members" ||
      search.tab === "financial" ||
      search.tab === "links"
        ? search.tab
        : "overview",
    milestoneId:
      typeof search.milestoneId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        search.milestoneId,
      )
        ? search.milestoneId
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Ficha do projeto — TechProjects" },
      {
        name: "description",
        content: "Visão geral, listas, tarefas, horas, entregas e vínculos do projeto.",
      },
      { property: "og:title", content: "Ficha do projeto — TechProjects" },
      {
        property: "og:description",
        content: "Operação do projeto em abas, respeitando permissões comerciais e financeiras.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: WorkDetailAccess,
});

const STATUS_LABEL: Record<string, string> = {
  planning: "Planejamento",
  active: "Ativo",
  on_hold: "Em espera",
  done: "Concluído",
  cancelled: "Cancelado",
};

const TASK_COLUMNS = [
  { key: "todo", label: "A fazer" },
  { key: "doing", label: "Em andamento" },
  { key: "review", label: "Em revisão" },
  { key: "done", label: "Concluído" },
] as const;

function ProjectDetailPage({ userId, workspaceId }: { userId: string; workspaceId: string }) {
  const { id } = Route.useParams();
  const { tab = "overview" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const get = useServerFn(getProject);
  const update = useServerFn(updateProject);
  const operational = useServerFn(getProjectOperationalHours);
  const modules = useModuleAccess();
  const canFinance = modules.canAccessModule("finance");
  const listSpacesFn = useServerFn(listSpaces);
  const access = useWorkCapabilities("techprojects.projects", [id]);
  const permissions = usePermissions();
  const permissionsReady =
    !permissions.isLoading && !permissions.isError && permissions.workspaceId === workspaceId;
  const canViewMembers =
    permissionsReady &&
    permissions.canAny(
      ["own", "team", "workspace"].map((scope) => `techprojects.members.view.${scope}`),
    );
  const canViewProfitability =
    permissionsReady && canFinance && permissions.can("techprojects.profitability.view.workspace");
  const canViewHours =
    permissionsReady &&
    permissions.canAny(
      ["own", "team", "workspace"].flatMap((scope) => [
        `techprojects.time_entries.view.${scope}`,
        `techprojects.timesheet.view.${scope}`,
        `techpeople.timesheet.view.${scope}`,
      ]),
    );
  const canViewSpaces = permissions.canAny([
    "techprojects.spaces.view.own",
    "techprojects.spaces.view.team",
    "techprojects.spaces.view.workspace",
  ]);
  const { data: spaces = [] } = useQuery({
    queryKey: ["project-spaces", userId, workspaceId],
    queryFn: () => listSpacesFn({ data: {} as never }),
    enabled: Boolean(userId && workspaceId && canViewSpaces),
    staleTime: 60_000,
  });

  const projectQuery = useQuery({
    queryKey: ["project", id, userId, workspaceId, [...permissions.permissions].sort().join("|")],
    queryFn: () => get({ data: { id } }),
    staleTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
  const [confirmedProject, setConfirmedProject] = useState<typeof projectQuery.data>();
  const readReady =
    projectQuery.isFetchedAfterMount && !projectQuery.isError && !projectQuery.isFetching;
  useEffect(() => {
    if (readReady) setConfirmedProject(projectQuery.data);
  }, [readReady, projectQuery.data]);
  const project = confirmedProject ?? (readReady ? projectQuery.data : null);
  const revalidating = !readReady || !projectQuery.data;

  const { data: hoursSummary, isError: hoursError } = useQuery({
    queryKey: [
      "project-operational-hours",
      id,
      userId,
      workspaceId,
      [...permissions.permissions].sort().join("|"),
    ],
    queryFn: () => operational({ data: { projectId: id } }),
    enabled: tab === "overview" && canViewHours,
  });

  if (!project && projectQuery.isFetching)
    return <div className="p-6 text-sm text-muted-foreground">Carregando…</div>;
  if (!project && projectQuery.isError)
    return (
      <div role="alert" className="p-6 text-sm text-muted-foreground">
        Não foi possível conferir o projeto.
      </div>
    );
  if (!project)
    return <div className="p-6 text-sm text-muted-foreground">Projeto não encontrado.</div>;

  const p: any = project;

  return (
    <>
      {revalidating && (
        <div
          role={projectQuery.isError ? "alert" : "status"}
          className="p-6 text-sm text-muted-foreground"
        >
          {projectQuery.isError
            ? "Não foi possível conferir o projeto. Tente novamente para confirmar seu acesso."
            : "Conferindo acesso ao projeto…"}
          {projectQuery.isError && (
            <Button
              variant="outline"
              size="sm"
              className="ml-3"
              onClick={() => void projectQuery.refetch()}
            >
              Tentar novamente
            </Button>
          )}
        </div>
      )}
      <div
        className="p-6 space-y-5"
        hidden={revalidating}
        inert={revalidating || undefined}
        aria-hidden={revalidating || undefined}
      >
        <PageHeader
          title={p.name}
          description={p.description ?? undefined}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" asChild>
                <Link to="/projects/$id/entrega" params={{ id }}>
                  Acompanhamento de entrega
                </Link>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link to="/projects/$id/horas" params={{ id }}>
                  Horas e aprovação
                </Link>
              </Button>
              {canFinance && (
                <Button variant="outline" size="sm" asChild>
                  <Link to="/projects/$id/financeiro" params={{ id }}>
                    Medições e rentabilidade
                  </Link>
                </Button>
              )}
              <Select
                disabled={!access.for(id).can_update}
                value={p.status}
                onValueChange={async (v) => {
                  await update({ data: { id, patch: { status: v as any } } });
                  qc.invalidateQueries({ queryKey: ["project", id] });
                  qc.invalidateQueries({ queryKey: ["projects"] });
                }}
              >
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_LABEL).map(([k, v]) => (
                    <SelectItem key={k} value={k}>
                      {v}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          }
        />

        <div className="rounded-lg border bg-card p-4 space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Progresso informado</span>
            <span className="tabular-nums font-medium">{p.progress ?? 0}%</span>
          </div>
          <Progress value={p.progress ?? 0} />
          <p className="text-xs text-muted-foreground">
            Percentual cadastrado no projeto. A conclusão das tarefas é calculada separadamente no
            Dashboard.
          </p>
          <div className="flex flex-wrap gap-4 pt-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-2">
              <span>Espaço:</span>
              {access.for(id).can_update && canViewSpaces && spaces.length > 0 ? (
                <Select
                  value={p.space_id ?? ""}
                  onValueChange={async (nextSpaceId) => {
                    if (!nextSpaceId || nextSpaceId === p.space_id) return;
                    try {
                      await update({
                        data: { id, patch: { space_id: nextSpaceId, folder_id: null } },
                      });
                      await Promise.all([
                        qc.invalidateQueries({ queryKey: ["project", id] }),
                        qc.invalidateQueries({ queryKey: ["projects"] }),
                        qc.invalidateQueries({ queryKey: ["project-space-tree"] }),
                        qc.invalidateQueries({ queryKey: ["project-lists", id] }),
                      ]);
                      toast.success("Espaço do projeto atualizado");
                    } catch (error) {
                      toast.error(
                        error instanceof Error
                          ? error.message
                          : "Não foi possível mover o projeto.",
                      );
                    }
                  }}
                >
                  <SelectTrigger
                    className="h-7 w-auto min-w-40 text-xs text-foreground"
                    aria-label="Espaço do projeto"
                  >
                    <SelectValue placeholder="Sem espaço" />
                  </SelectTrigger>
                  <SelectContent>
                    {(spaces as Array<{ id: string; name: string }>).map((space) => (
                      <SelectItem key={space.id} value={space.id}>
                        {space.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-foreground">
                  {p.project_spaces?.color && (
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: p.project_spaces.color }}
                    />
                  )}
                  {p.project_spaces?.name ?? "Sem espaço"}
                </span>
              )}
            </span>
            {p.contracts && (
              <span>
                Contrato:{" "}
                <Link
                  to="/contracts/$id"
                  params={{ id: p.contracts.id }}
                  className="text-foreground hover:underline"
                >
                  {p.contracts.number ?? p.contracts.title}
                </Link>
              </span>
            )}
            {p.services && (
              <span>
                Serviço:{" "}
                <Link
                  to="/services/$id"
                  params={{ id: p.services.id }}
                  className="text-foreground hover:underline"
                >
                  {p.services.name}
                </Link>
              </span>
            )}
            {p.starts_at && <span>Início: {formatDateOnly(p.starts_at)}</span>}
            {p.due_at && <span>Prazo: {formatDateOnly(p.due_at)}</span>}
          </div>
        </div>

        <Tabs
          className="min-w-0 w-full"
          value={tab}
          onValueChange={(value) =>
            void navigate({
              to: ".",
              search: (previous) => ({
                ...previous,
                tab: value as
                  | "overview"
                  | "tasks"
                  | "milestones"
                  | "timesheet"
                  | "members"
                  | "financial"
                  | "links",
              }),
            })
          }
        >
          <TabsList
            className="sticky top-0 z-10 h-auto max-w-full flex-wrap justify-start bg-background"
            aria-label="Seções do projeto"
          >
            <TabsTrigger value="overview">Visão geral</TabsTrigger>
            <TabsTrigger value="tasks">Listas e tarefas</TabsTrigger>
            <TabsTrigger value="timesheet">Horas</TabsTrigger>
            <TabsTrigger value="milestones">Entrega e marcos</TabsTrigger>
            {permissions.canAny([
              "techprojects.profitability.view.workspace",
              "techprojects.measurements.view.workspace",
            ]) &&
              canFinance && <TabsTrigger value="financial">Financeiro</TabsTrigger>}
            <TabsTrigger value="links">Vínculos</TabsTrigger>
            {canViewMembers && <TabsTrigger value="members">Equipe</TabsTrigger>}
          </TabsList>
          <TabsContent value="overview" className="mt-4 space-y-5">
            {(canViewHours || canViewProfitability) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {canViewHours && (
                  <MetricTile
                    label={
                      hoursSummary?.scope === "own"
                        ? "Minhas horas apontadas"
                        : hoursSummary?.scope === "team"
                          ? "Horas da equipe autorizada"
                          : "Horas apontadas — escopo autorizado"
                    }
                    value={
                      hoursError
                        ? "Indisponível"
                        : hoursSummary
                          ? `${Number(hoursSummary.hours).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`
                          : "…"
                    }
                  />
                )}
                {canViewProfitability && (
                  <ProjectProfitabilityTiles
                    projectId={id}
                    currency={p.contracts?.currency ?? p.services?.currency ?? "BRL"}
                  />
                )}
              </div>
            )}

            {canViewHours && hoursSummary && (
              <p className="text-xs text-muted-foreground">
                Todo o histórico autorizado · {Number(hoursSummary.entries).toLocaleString("pt-BR")}{" "}
                apontamentos
                {hoursSummary.from && hoursSummary.to
                  ? ` · ${formatDateOnly(hoursSummary.from)} a ${formatDateOnly(hoursSummary.to)}`
                  : ""}
                . Não representa aprovação ou faturamento.
                {hoursSummary.missingHours > 0
                  ? ` ${hoursSummary.missingHours} registro(s) sem horas informadas.`
                  : ""}
              </p>
            )}
            <div className="space-y-2">
              <h2 className="text-sm font-semibold">Descrição</h2>
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                {p.description || "Sem descrição cadastrada."}
              </p>
            </div>
            {canViewMembers && (
              <section aria-label="Equipe do projeto" className="space-y-3">
                <h2 className="text-sm font-semibold">Equipe</h2>
                <WorkScreenAccess resources={["techprojects.members"]}>
                  <MembersPanel projectId={id} />
                </WorkScreenAccess>
              </section>
            )}
          </TabsContent>
          <TabsContent value="tasks" className="mt-4 space-y-5">
            <ProjectListsSection projectId={id} />
            <WorkScreenAccess resources={["techprojects.tasks"]}>
              <TasksKanban
                projectId={id}
                revalidating={revalidating}
                unavailable={projectQuery.isError || (readReady && !projectQuery.data)}
              />
            </WorkScreenAccess>
          </TabsContent>
          <TabsContent value="milestones" className="mt-4 space-y-5">
            <ProjectDeliveryContent projectId={id} />
            <WorkScreenAccess resources={["techprojects.milestones"]}>
              <MilestonesPanel projectId={id} revalidating={revalidating} />
            </WorkScreenAccess>
          </TabsContent>
          <TabsContent value="timesheet" className="mt-4 space-y-5">
            <TimesheetPanel key={`${userId}:${workspaceId}:${id}`} projectId={id} />
            <ProjectGovernanceContent projectId={id} />
          </TabsContent>
          <TabsContent value="financial" className="mt-4">
            {canFinance ? (
              <ProjectFinanceContent projectId={id} />
            ) : (
              <p role="alert">Sem acesso ao TechFinance.</p>
            )}
          </TabsContent>
          <TabsContent value="links" className="mt-4 space-y-5">
            <ProjectPartyLinks project={p} />
            <ProjectReferencesButton project={p} />
            <ProjectOriginCard projectId={id} />
            <ProjectPurchaseAllocationsCard projectId={id} />
          </TabsContent>
          <TabsContent value="members" className="mt-4">
            <WorkScreenAccess resources={["techprojects.members"]}>
              <MembersPanel projectId={id} />
            </WorkScreenAccess>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

function MetricTile({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "positive" | "negative";
}) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={`mt-1 text-2xl font-semibold tabular-nums ${
          tone === "positive" ? "text-emerald-600 dark:text-emerald-400" : ""
        } ${tone === "negative" ? "text-rose-600 dark:text-rose-400" : ""} truncate`}
      >
        {value}
      </div>
      {hint && <div className="text-xs text-muted-foreground mt-1">{hint}</div>}
    </div>
  );
}

// ============= TASKS KANBAN =============

// Cada coluna carrega aos poucos (projetos chegam a 13 mil tarefas). Não há contagem exata
// porque contar com a regra de acesso em milhares de linhas estoura o tempo do banco.
const COLUMN_PAGE = 50;
type TaskStatusKey = (typeof TASK_COLUMNS)[number]["key"];

function useColumnTasks(projectId: string, status: TaskStatusKey) {
  const { identity } = useReferenceIdentity();
  const list = useServerFn(listTasks);
  const q = useInfiniteQuery({
    queryKey: ["project-tasks", projectId, status, identity],
    initialPageParam: 0,
    retry: 1,
    queryFn: ({ pageParam }) =>
      list({ data: { projectId, status, offset: pageParam, limit: COLUMN_PAGE + 1 } }),
    getNextPageParam: (last, pages) =>
      last.length > COLUMN_PAGE ? pages.length * COLUMN_PAGE : undefined,
  });
  const rows = useMemo(
    () => (q.data?.pages ?? []).flatMap((p) => p.slice(0, COLUMN_PAGE)),
    [q.data],
  );
  return { ...q, rows };
}

function TasksKanban({
  projectId,
  revalidating,
  unavailable,
}: {
  projectId: string;
  revalidating: boolean;
  unavailable: boolean;
}) {
  const qc = useQueryClient();
  const upd = useServerFn(updateTask);
  const del = useServerFn(deleteTask);
  const [openCreate, setOpenCreate] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const todo = useColumnTasks(projectId, "todo");
  const doing = useColumnTasks(projectId, "doing");
  const review = useColumnTasks(projectId, "review");
  const done = useColumnTasks(projectId, "done");
  const columns = useMemo(
    () => ({ todo, doing, review, done }) as Record<TaskStatusKey, typeof todo>,
    [todo, doing, review, done],
  );
  const tasks = useMemo(
    () => [...todo.rows, ...doing.rows, ...review.rows, ...done.rows],
    [todo.rows, doing.rows, review.rows, done.rows],
  );

  const taskAccess = useWorkCapabilities(
    "techprojects.tasks",
    tasks.map((t) => t.id),
  );
  const { canAny: canTask } = usePermissions();

  const move = async (taskId: string, status: string) => {
    if (!taskAccess.for(taskId).can_update) return;
    if (tasks.find((t) => t.id === taskId)?.custom_status_id) {
      setSelectedTaskId(taskId);
      toast.info("Escolha o status da lista na ficha da tarefa para preservar sua classificação.");
      return;
    }
    await upd({ data: { id: taskId, patch: { status: status as any } } });
    qc.invalidateQueries({ queryKey: ["project-tasks", projectId] });
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <WorkAction resource="techprojects.tasks" action="create">
          {" "}
          <Button
            size="sm"
            disabled={
              !canTask([
                "techprojects.tasks.create.own",
                "techprojects.tasks.create.team",
                "techprojects.tasks.create.workspace",
              ])
            }
            onClick={() => setOpenCreate(true)}
          >
            <Plus className="h-4 w-4 mr-2" /> Nova tarefa
          </Button>
        </WorkAction>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {TASK_COLUMNS.map((col) => (
          <div
            key={col.key}
            className="rounded-lg border p-3 min-h-64"
            style={{
              borderTop: `3px solid var(--project-task-${col.key}, var(--${col.key === "done" ? "success" : col.key === "review" ? "warning" : col.key === "doing" ? "primary" : "muted-foreground"}))`,
              background: `color-mix(in srgb, var(--project-task-${col.key}, var(--${col.key === "done" ? "success" : col.key === "review" ? "warning" : col.key === "doing" ? "primary" : "muted-foreground"})) 9%, var(--card))`,
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const taskId = e.dataTransfer.getData("text/plain");
              if (taskId) void move(taskId, col.key);
            }}
          >
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground mb-2 flex items-center justify-between">
              <span>{col.label}</span>
              <span
                className="tabular-nums"
                title={columns[col.key].hasNextPage ? "Há mais tarefas para carregar" : undefined}
              >
                {columns[col.key].rows.length}
                {columns[col.key].hasNextPage ? "+" : ""}
              </span>
            </div>
            <div className="space-y-2">
              {columns[col.key].rows.map((t: any) => (
                <div
                  key={t.id}
                  draggable={taskAccess.for(t.id).can_update}
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
                  className="rounded-md border bg-card p-2 text-sm shadow-sm cursor-grab active:cursor-grabbing"
                  style={{
                    borderInlineStart: `3px solid var(--project-task-${col.key}, var(--${col.key === "done" ? "success" : col.key === "review" ? "warning" : col.key === "doing" ? "primary" : "muted-foreground"}))`,
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      className="flex-1 rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Abrir detalhes da tarefa ${t.title}`}
                      onClick={() => setSelectedTaskId(t.id)}
                    >
                      {t.title}
                    </button>
                    <TaskTimerButton task={t} compact />
                    <button
                      type="button"
                      aria-label={`Remover tarefa ${t.title}`}
                      className="text-muted-foreground hover:text-destructive disabled:opacity-50"
                      disabled={!taskAccess.for(t.id).can_delete}
                      onClick={async () => {
                        if (!(await confirmDialog("Remover tarefa?"))) return;
                        await del({ data: { id: t.id } });
                        qc.invalidateQueries({ queryKey: ["project-tasks", projectId] });
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {t.due_at && (
                    <div className="text-[11px] text-muted-foreground mt-1">
                      {formatDateOnly(t.due_at)}
                    </div>
                  )}
                </div>
              ))}
              {columns[col.key].isLoading && (
                <div className="space-y-2" aria-label="Carregando tarefas">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              )}
              {columns[col.key].isError && (
                <div className="rounded-md border border-destructive/40 p-2 text-xs" role="alert">
                  <p className="text-destructive">Não foi possível carregar.</p>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="mt-1 h-7 px-2"
                    onClick={() => void columns[col.key].refetch()}
                  >
                    Tentar novamente
                  </Button>
                </div>
              )}
              {!columns[col.key].isLoading &&
                !columns[col.key].isError &&
                columns[col.key].rows.length === 0 && (
                  <p className="py-4 text-center text-xs text-muted-foreground">Sem tarefas</p>
                )}
              {columns[col.key].hasNextPage && (
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={columns[col.key].isFetchingNextPage}
                  onClick={() => void columns[col.key].fetchNextPage()}
                >
                  {columns[col.key].isFetchingNextPage ? "Carregando…" : "Carregar mais"}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
      <NewTaskDialog
        projectId={projectId}
        open={openCreate && !revalidating}
        onOpenChange={setOpenCreate}
      />
      <TaskDetailsSheet
        task={unavailable ? null : ((tasks as any[]).find((t) => t.id === selectedTaskId) ?? null)}
        open={!unavailable && !!selectedTaskId && tasks.some((t) => t.id === selectedTaskId)}
        revalidating={revalidating}
        showCoreFields
        onOpenChange={(v) => {
          if (!v) setSelectedTaskId(null);
        }}
      />
    </div>
  );
}

function NewTaskDialog({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const create = useServerFn(createTask);
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      await create({ data: { projectId, title: title.trim(), dueAt: dueAt || null } });
      qc.invalidateQueries({ queryKey: ["project-tasks", projectId] });
      setTitle("");
      setDueAt("");
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Falha");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nova tarefa</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label>Título</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label>Prazo</Label>
            <IsoDatePicker ariaLabel="Prazo" value={dueAt} onChange={(v) => setDueAt(v ?? "")} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Criando…" : "Criar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============= MILESTONES =============

function MilestonesPanel({
  projectId,
  revalidating,
}: {
  projectId: string;
  revalidating: boolean;
}) {
  const { milestoneId } = Route.useSearch();
  const { user } = useAuth();
  const permissions = usePermissions();
  const targetRow = useRef<HTMLTableRowElement>(null);
  const qc = useQueryClient();
  const list = useServerFn(listMilestones);
  const create = useServerFn(createMilestone);
  const complete = useServerFn(completeMilestone);
  const del = useServerFn(deleteMilestone);

  const milestoneQuery = useQuery({
    queryKey: ["project-milestones", projectId, user?.id, permissions.workspaceId],
    queryFn: () => list({ data: { projectId } }),
    enabled: !!user && !!permissions.workspaceId && !permissions.isLoading && !permissions.isError,
    staleTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
  const milestones =
    user &&
    permissions.workspaceId &&
    !permissions.isLoading &&
    !permissions.isError &&
    milestoneQuery.isFetchedAfterMount &&
    !milestoneQuery.isFetching &&
    !milestoneQuery.isError
      ? (milestoneQuery.data ?? [])
      : [];
  const focusedMilestone = milestones.find((milestone) => milestone.id === milestoneId);
  useEffect(() => {
    if (!focusedMilestone || !targetRow.current) return;
    targetRow.current.scrollIntoView?.({ block: "nearest" });
    targetRow.current.focus({ preventScroll: true });
  }, [focusedMilestone]);

  const milestoneRights = useWorkCapabilities(
    "techprojects.milestones",
    milestones.map((m) => m.id),
  );
  const canBill =
    permissions.can("techprojects.milestone_billing.create.workspace") &&
    permissions.canAny([
      "techfinance.entries.create.own",
      "techfinance.entries.create.workspace",
    ]) &&
    permissions.canAny(["techfinance.entries.view.own", "techfinance.entries.view.workspace"]);
  const [openCreate, setOpenCreate] = useState(false);
  const [name, setName] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [billable, setBillable] = useState(false);
  const [amount, setAmount] = useState("");

  const submit = async () => {
    if (revalidating || milestoneQuery.isFetching || milestoneQuery.isError || !name.trim()) return;
    await create({
      data: {
        projectId,
        name: name.trim(),
        dueAt: dueAt || null,
        billable,
        billAmount: billable && amount ? Number(amount) : null,
      },
    });
    setName("");
    setDueAt("");
    setBillable(false);
    setAmount("");
    setOpenCreate(false);
    qc.invalidateQueries({ queryKey: ["project-milestones", projectId] });
  };

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <WorkAction resource="techprojects.milestones" action="create">
          <Button
            size="sm"
            disabled={revalidating || milestoneQuery.isFetching || milestoneQuery.isError}
            onClick={() => setOpenCreate(true)}
          >
            <Plus className="h-4 w-4 mr-2" /> Novo marco
          </Button>
        </WorkAction>
      </div>
      {milestoneQuery.isFetching ? (
        <p role="status" className="text-sm text-muted-foreground">
          Conferindo acesso aos marcos…
        </p>
      ) : milestoneQuery.isError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>Não foi possível carregar os marcos.</p>
          <Button size="sm" variant="outline" onClick={() => void milestoneQuery.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : milestoneId && milestoneQuery.isFetchedAfterMount && !focusedMilestone ? (
        <p role="status" className="text-sm text-muted-foreground">
          O marco do link está indisponível ou você não tem acesso a ele.
        </p>
      ) : null}
      <div className="rounded-lg border bg-card">
        {milestoneQuery.isFetching || milestoneQuery.isError ? null : milestones.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            Nenhum marco cadastrado.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Prazo</TableHead>
                <TableHead>Billable</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-40 text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(milestones as any[]).map((m) => (
                <TableRow
                  key={m.id}
                  ref={m.id === focusedMilestone?.id ? targetRow : undefined}
                  tabIndex={m.id === focusedMilestone?.id ? -1 : undefined}
                  aria-current={m.id === focusedMilestone?.id ? "true" : undefined}
                  className={m.id === focusedMilestone?.id ? "bg-accent" : undefined}
                >
                  <TableCell className="font-medium">
                    {m.name}
                    {m.id === focusedMilestone?.id && (
                      <Badge variant="outline" className="ml-2">
                        Marco do aviso
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDateOnly(m.due_at)}
                  </TableCell>
                  <TableCell>{m.billable ? "Sim" : "Não"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {m.bill_amount ? formatCurrency(Number(m.bill_amount)) : "—"}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{m.status}</Badge>
                  </TableCell>
                  <TableCell className="text-right space-x-1">
                    {m.status !== "done" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          !milestoneRights.for(m.id).can_update ||
                          (m.billable && Number(m.bill_amount) > 0 && !canBill)
                        }
                        onClick={async () => {
                          try {
                            await complete({ data: { id: m.id } });
                            toast.success(
                              m.billable
                                ? "Marco concluído. Lançamento financeiro gerado."
                                : "Marco concluído.",
                            );
                            qc.invalidateQueries({ queryKey: ["project-milestones", projectId] });
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Falha");
                          }
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Concluir
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!milestoneRights.for(m.id).can_delete}
                      onClick={async () => {
                        if (!(await confirmDialog("Remover marco?"))) return;
                        await del({ data: { id: m.id } });
                        qc.invalidateQueries({ queryKey: ["project-milestones", projectId] });
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <Dialog
        open={openCreate && !revalidating && !milestoneQuery.isFetching && !milestoneQuery.isError}
        onOpenChange={setOpenCreate}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Novo marco</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>Nome</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label>Prazo</Label>
              <IsoDatePicker ariaLabel="Prazo" value={dueAt} onChange={(v) => setDueAt(v ?? "")} />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="billable"
                checked={billable}
                onCheckedChange={(v) => setBillable(!!v)}
              />
              <Label htmlFor="billable" className="cursor-pointer">
                Gera cobrança ao concluir
              </Label>
            </div>
            {billable && (
              <div className="space-y-1.5">
                <Label>Valor (R$)</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpenCreate(false)}>
              Cancelar
            </Button>
            <Button onClick={submit}>Criar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ============= TIMESHEET =============

function TimesheetPanel({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { workspaceId } = usePermissions();
  const log = useServerFn(logTime);
  const timeRightsFn = useServerFn(getTimeActionCapabilities);
  const { data: timeRights } = useQuery({
    queryKey: ["time-action-capabilities", projectId, user?.id, workspaceId, "create"],
    queryFn: () => timeRightsFn({ data: { ids: [] } }),
  });
  const [date, setDate] = useState(formatIsoDate(new Date()));
  const [hours, setHours] = useState("");
  const [description, setDescription] = useState("");
  const [billable, setFaturável] = useState(true);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!date || !hours || Number(hours) <= 0) {
      toast.error("Informe data e horas");
      return;
    }
    setSaving(true);
    try {
      await log({
        data: { projectId, date, hours: Number(hours), description: description || null, billable },
      });
      setHours("");
      setDescription("");
      qc.invalidateQueries({
        queryKey: ["project-time-entries", projectId],
      });
      qc.invalidateQueries({ queryKey: ["project-operational-hours", projectId] });
      toast.success("Horas apontadas");
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof (err as { message?: unknown })?.message === "string"
            ? String((err as { message: string }).message)
            : "Não foi possível registrar as horas.";
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-card p-4">
        <div className="text-sm font-medium mb-3 flex items-center gap-2">
          <Clock className="h-4 w-4" /> Apontar horas
        </div>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div className="space-y-1.5">
            <Label>Data</Label>
            <IsoDatePicker ariaLabel="Data" value={date} onChange={(v) => setDate(v ?? "")} />
          </div>
          <div className="space-y-1.5">
            <Label>Horas</Label>
            <Input
              type="number"
              min="0"
              step="0.25"
              value={hours}
              onChange={(e) => setHours(e.target.value)}
            />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label>Descrição</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex items-center gap-2 flex-1">
              <Checkbox id="tbill" checked={billable} onCheckedChange={(v) => setFaturável(!!v)} />
              <Label htmlFor="tbill" className="text-xs cursor-pointer">
                Faturável
              </Label>
            </div>
            <Button onClick={submit} disabled={saving || !timeRights?.can_create} size="sm">
              Registrar
            </Button>
          </div>
        </div>
      </div>

      <ProjectHoursGrid projectId={projectId} />
    </div>
  );
}

// ============= MEMBERS =============

function MembersPanel({ projectId }: { projectId: string }) {
  const permissions = usePermissions();
  const { can } = permissions;
  const { user } = useAuth();
  const canManage = can("techprojects.members.manage.workspace");
  const canCost =
    can("techprojects.profitability.view.workspace") || can("techprojects.rates.view.workspace");
  const canChangeCost =
    can("techprojects.costs.manage.workspace") || can("techprojects.rates.manage.workspace");
  const qc = useQueryClient();
  const list = useServerFn(listMembers);
  const add = useServerFn(addMember);
  const rm = useServerFn(removeMember);
  const membersQuery = useQuery({
    queryKey: [
      "project-members",
      projectId,
      user?.id,
      permissions.workspaceId,
      [...permissions.permissions].sort().join("|"),
    ],
    queryFn: () => list({ data: { projectId } }),
  });
  const members = membersQuery.data ?? [];
  const { data: wsMembers = [] } = useWorkspaceMembers();

  const [userId, setUserId] = useState("");
  const [roleInProject, setRoleInProject] = useState<"manager" | "contributor" | "viewer">(
    "contributor",
  );
  const [cost, setCost] = useState("");
  const [bill, setBill] = useState("");

  const existingIds = new Set((members as any[]).map((m) => m.user_id));
  const availableMembers = (wsMembers as any[]).filter((m) => !existingIds.has(m.user_id));

  const submit = async () => {
    if (!userId) {
      toast.error("Selecione um usuário");
      return;
    }
    try {
      await add({
        data: {
          projectId,
          userId,
          roleInProject,
          costRateHour: canChangeCost && cost ? Number(cost) : undefined,
          billRateHour: canChangeCost && bill ? Number(bill) : undefined,
        },
      });
      setUserId("");
      setCost("");
      setBill("");
      qc.invalidateQueries({ queryKey: ["project-members", projectId] });
      qc.invalidateQueries({ queryKey: ["project-operational-hours", projectId] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Falha");
    }
  };

  if (membersQuery.isLoading) return <p role="status">Carregando equipe…</p>;
  if (membersQuery.isError)
    return (
      <div role="alert" className="space-y-2">
        <p>Não foi possível carregar a equipe deste projeto.</p>
        <Button variant="outline" onClick={() => void membersQuery.refetch()}>
          Tentar novamente equipe
        </Button>
      </div>
    );

  return (
    <WorkCapabilityScope resource="techprojects.members" ids={members.map((m) => m.id)}>
      <div className="space-y-3">
        {canManage && (
          <div className="rounded-lg border bg-card p-4">
            <div className="text-sm font-medium mb-3">Adicionar membro</div>
            <div
              className={
                canChangeCost
                  ? "grid grid-cols-1 md:grid-cols-5 gap-3"
                  : "grid grid-cols-1 md:grid-cols-3 gap-3"
              }
            >
              <div className="space-y-1.5 md:col-span-2">
                <Label>Usuário</Label>
                <Select value={userId} onValueChange={setUserId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableMembers.map((m: any) => (
                      <SelectItem key={m.user_id} value={m.user_id}>
                        {m.full_name ?? m.email ?? m.user_id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Papel</Label>
                <Select value={roleInProject} onValueChange={(v) => setRoleInProject(v as any)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="manager">Gestor</SelectItem>
                    <SelectItem value="contributor">Colaborador</SelectItem>
                    <SelectItem value="viewer">Observador</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {canChangeCost && (
                <>
                  <div className="space-y-1.5">
                    <Label>Custo/h</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={!canChangeCost}
                      value={cost}
                      onChange={(e) => setCost(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Bill/h</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={!canChangeCost}
                      value={bill}
                      onChange={(e) => setBill(e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
            <div className="mt-3 flex justify-end">
              <WorkAction resource="techprojects.members" action="manage">
                {" "}
                <Button size="sm" disabled={!canManage} onClick={submit}>
                  <Plus className="h-4 w-4 mr-2" /> Adicionar
                </Button>
              </WorkAction>
            </div>
          </div>
        )}

        <ProjectGroupAccessPanel projectId={projectId} canManage={canManage} />

        <div className="rounded-lg border bg-card">
          {members.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Nenhum membro.</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>Papel</TableHead>
                  {canCost && (
                    <>
                      <TableHead className="text-right">Custo/h</TableHead>
                      <TableHead className="text-right">Bill/h</TableHead>
                    </>
                  )}
                  {canManage && <TableHead className="w-16"></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(members as any[]).map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="font-medium">
                      {m.profiles?.full_name ?? m.user_id}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{m.role_in_project}</Badge>
                    </TableCell>
                    {canCost && (
                      <>
                        <TableCell className="text-right tabular-nums">
                          {m.cost_rate_hour == null
                            ? "Não informado"
                            : formatCurrency(Number(m.cost_rate_hour))}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {m.bill_rate_hour == null
                            ? "Não informado"
                            : formatCurrency(Number(m.bill_rate_hour))}
                        </TableCell>
                      </>
                    )}
                    {canManage && (
                      <TableCell className="text-right">
                        <WorkAction resource="techprojects.members" action="manage" id={m.id}>
                          {" "}
                          <button
                            aria-label="Remover membro"
                            disabled={!canManage}
                            className="text-muted-foreground hover:text-destructive disabled:opacity-50"
                            onClick={async () => {
                              if (!canManage) return;
                              if (!(await confirmDialog("Remover membro?"))) return;
                              await rm({ data: { id: m.id } });
                              qc.invalidateQueries({ queryKey: ["project-members", projectId] });
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </WorkAction>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </div>
    </WorkCapabilityScope>
  );
}

// Custo, receita medida e margem dos últimos 3 meses pela rentabilidade do Ciclo 4 (tarifa vigente
// por data, custo ausente = desconhecido). Sem permissão, mostra o motivo em vez de números.
function ProjectProfitabilityTiles({
  projectId,
  currency,
}: {
  projectId: string;
  currency: string;
}) {
  const permissions = usePermissions();
  const { can } = permissions;
  const { user } = useAuth();
  const me = user?.id;
  const mayView = can("techprojects.profitability.view.workspace");
  const fn = useServerFn(getProfitability);
  const period = initialBillingPeriod(new Date(), currency);
  const dates = billingPeriodDates(period);
  const q = useQuery({
    queryKey: [
      "profitability",
      me,
      permissions.workspaceId,
      [...permissions.permissions].sort().join("|"),
      projectId,
      null,
      period.fromMonth,
      period.toMonth,
      currency,
      "tiles",
    ],
    enabled: mayView,
    queryFn: () =>
      fn({ data: { projectId, fromMonth: period.fromMonth, toMonth: period.toMonth, currency } }),
    retry: false,
  });
  if (!mayView) return null;
  if (q.isError) {
    return (
      <MetricTile label="Rentabilidade (3 meses)" value="—" hint={(q.error as Error).message} />
    );
  }
  const d = q.data;
  return (
    <>
      <MetricTile
        label="Custo estimado (3 meses)"
        value={
          !d
            ? "…"
            : d.effort.total_seconds > 0 &&
                d.effort.cost_covered_seconds === 0 &&
                d.cost.monthly_rates === 0
              ? "desconhecido"
              : formatMoney(d.cost.estimated, d.currency)
        }
        hint={
          d
            ? `Período: ${formatDateOnly(dates.from)} a ${formatDateOnly(dates.to)} · Cobertura: ${d.coverage.cost_pct ?? "n/a"}%`
            : undefined
        }
      />
      <MetricTile
        label="Receita medida aprovada"
        value={d ? formatMoney(d.revenue.approved, d.currency) : "…"}
        hint={d ? `Recebida: ${formatMoney(d.finance.received, d.currency)}` : undefined}
      />
      <MetricTile
        label="Margem estimada"
        value={
          d
            ? d.margin.estimated === null
              ? "desconhecida"
              : formatMoney(d.margin.estimated, d.currency)
            : "…"
        }
        hint={d && d.margin.estimated === null ? "Falta custo para parte das horas" : undefined}
        tone={
          d && d.margin.estimated !== null
            ? d.margin.estimated >= 0
              ? "positive"
              : "negative"
            : undefined
        }
      />
    </>
  );
}

function WorkDetailAccess() {
  const { id } = Route.useParams();
  const { user } = useAuth();
  const { workspaceId } = usePermissions();
  return (
    <WorkScreenAccess resources={["techprojects.projects"]}>
      <WorkRecordAccess resource="techprojects.projects" id={id}>
        {user && workspaceId && (
          <ProjectDetailPage
            key={`${user.id}:${workspaceId}:${id}`}
            userId={user.id}
            workspaceId={workspaceId}
          />
        )}
      </WorkRecordAccess>
    </WorkScreenAccess>
  );
}
