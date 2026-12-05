import { taskFiltersSchema } from "@/lib/projects/task-query";
import { exportProjectTaskRows } from "@/lib/projects.functions";
import { useWorkCapabilities } from "@/lib/access-control/use-work-capabilities";
import { WorkScreenAccess } from "@/components/work-access";
// TechProjects — listagem cross-project de `project_tasks`.
// Desacopla o menu de "Tarefas" do domínio de Sales (`activities` em /tasks).
import { createFileRoute, Link } from "@tanstack/react-router";
import { GridListToolbar } from "@/components/grid/grid-list-toolbar";
import { GridListShell } from "@/components/grid/grid-list-shell";
import { useGridFilters } from "@/hooks/use-grid-filters";
import type { GridFilterState, GridFilterField } from "@/lib/grid-filters";
import { SortableTableHead } from "@/components/grid/sortable-table-head";
import { useClientSort } from "@/lib/grid-client-sort";
import { useEffect, useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ListTodo, Search } from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateOnly } from "@/lib/crm";
import { formatCompactDate } from "@/lib/format/compact-date";
import {
  getProjectTaskById,
  listAllProjectTaskIds,
  listAllProjectTasks,
  listProjects,
} from "@/lib/projects.functions";
import { useGridSelection } from "@/components/grid/use-grid-selection";
import { GridBulkBar } from "@/components/grid/grid-bulk-bar";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { KanbanBoard } from "@/components/kanban/kanban-board";
import { TaskDetailsSheet } from "@/components/projects/task-details-sheet";
import { TASK_STATUS_LABEL } from "@/components/projects/task-core-fields";
import { ViewModeToggle } from "@/components/kanban/view-mode-toggle";

export const Route = createFileRoute("/_authenticated/projects/tasks")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { view?: "table" | "kanban"; taskId?: string } => ({
    view: search.view === "kanban" ? "kanban" : "table",
    taskId:
      typeof search.taskId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        search.taskId,
      )
        ? search.taskId
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Tarefas de projetos" },
      {
        name: "description",
        content:
          "Tarefas de todos os projetos ativos com filtros por status, projeto e responsável.",
      },
    ],
  }),
  component: ProjectTasksAccess,
});

function ProjectTasksAccess() {
  const { user } = useAuth();
  const { workspaceId } = usePermissions();
  return (
    <WorkScreenAccess resources={["techprojects.tasks"]}>
      {user && workspaceId && (
        <ProjectTasksPage
          key={`${user.id}:${workspaceId}`}
          userId={user.id}
          workspaceId={workspaceId}
        />
      )}
    </WorkScreenAccess>
  );
}

const STATUS_LABEL = TASK_STATUS_LABEL;

const STATUS_TONE: Record<string, string> = {
  todo: "bg-muted text-muted-foreground",
  doing: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  review: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  done: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
};

// Tom dos "dots" das colunas do kanban (tokens semânticos).
const KANBAN_TONE: Record<string, string> = {
  todo: "bg-muted-foreground/40",
  doing: "bg-primary",
  review: "bg-amber-500",
  done: "bg-emerald-500",
};

type StatusFilter = "all" | "todo" | "doing" | "review" | "done";
type OwnerFilter = "all" | "mine";
const PAGE_SIZE = 100;

function ProjectTasksPage({ userId, workspaceId }: { userId: string; workspaceId: string }) {
  const qc = useQueryClient();
  const listTasksFn = useServerFn(listAllProjectTasks);
  const listProjectsFn = useServerFn(listProjects);
  const { data: projectOptions = [] } = useQuery({
    queryKey: ["task-filter-projects", workspaceId, userId],
    queryFn: () => listProjectsFn({ data: {} }),
  });
  const listTaskIdsFn = useServerFn(listAllProjectTaskIds);
  const getTaskFn = useServerFn(getProjectTaskById);
  const [search, setSearch] = useState("");
  // Status e projeto agora são filtrados pelo painel lateral.
  const status: StatusFilter = "all";
  const projectId: string = "all";
  const [owner, setOwner] = useState<OwnerFilter>("all");
  const [page, setPage] = useState(0);
  const [filterState, setFilterState] = useState<GridFilterState>({});
  useEffect(() => {
    setPage(0);
  }, [filterState]);

  const tasksKey = [
    "project_tasks",
    userId,
    workspaceId,
    "all",
    { status, projectId, owner, search, page, filterState },
  ] as const;
  const {
    data: pageRows = [],
    isLoading,
    isError,
    error: loadError,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: tasksKey,
    // Uma nova tentativa só: com o banco lento, o aviso de erro aparece antes.
    retry: 1,

    queryFn: () =>
      listTasksFn({
        data: {
          filters: taskFiltersSchema.parse(filterState),
          status: status === "all" ? undefined : status,
          projectId: projectId === "all" ? undefined : projectId,
          mineOnly: owner === "mine" ? true : undefined,
          search: search || undefined,
          // Busca uma a mais só para saber se existe próxima página.
          offset: page * PAGE_SIZE,
          limit: PAGE_SIZE + 1,
        },
      }),
  });
  const hasNext = pageRows.length > PAGE_SIZE;
  const rows = hasNext ? pageRows.slice(0, PAGE_SIZE) : pageRows;

  const filterScope = JSON.stringify({ filterState, owner, search });
  const filterScopeRef = useRef(filterScope);
  filterScopeRef.current = filterScope;

  // Seleção múltipla / ações em massa (padrão de grids — Fase 4).
  const { canAny } = usePermissions();
  const exportFn = useServerFn(exportProjectTaskRows);
  const canExport = canAny(["techprojects.tasks.export.workspace"]);
  const loadExportRows = async (ids: string[]) => {
    const all: Record<string, unknown>[] = [];
    for (let i = 0; i < ids.length; i += 500)
      all.push(...(await exportFn({ data: { ids: ids.slice(i, i + 500) } })));
    return all;
  };
  const selection = useGridSelection(rows as Array<(typeof rows)[number] & { id: string }>, {
    loadAllIds: async () => {
      const scope = filterScope;
      const ids = await listTaskIdsFn({
        data: {
          filters: taskFiltersSchema.parse(filterState),
          status: status === "all" ? undefined : status,
          projectId: projectId === "all" ? undefined : projectId,
          mineOnly: owner === "mine" ? true : undefined,
          search: search || undefined,
        },
      });
      if (scope !== filterScopeRef.current)
        throw new Error("Os filtros mudaram. Selecione novamente os registros.");
      return ids;
    },
  });
  const clearSelection = selection.clear;
  useEffect(() => clearSelection(), [filterState, owner, search, clearSelection]);
  const canUpdate = canAny([
    "techprojects.tasks.update.workspace",
    "techprojects.tasks.update.team",
    "techprojects.tasks.update.own",
  ]);
  const canDelete = canAny([
    "techprojects.tasks.delete.workspace",
    "techprojects.tasks.delete.own",
  ]);

  // Painel controlado: os mesmos filtros são executados no servidor antes da página.
  const gridFilters = useGridFilters(
    "project_tasks",
    rows as any[],
    [
      {
        key: "project",
        label: "Projeto",
        options: projectOptions.map((p) => ({ value: p.id, label: p.name })),
        type: "multi",
        searchable: true,
        get: (t) => t.project_id,
        optionLabel: (_v, t) => t.projects?.name ?? "Projeto",
      },
      {
        key: "status",
        label: "Status",
        type: "multi",
        get: (t) => t.status,
        options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
      },
      {
        key: "priority",
        label: "Prioridade",
        type: "multi",
        get: (t) => t.priority,
        options: [
          { value: "low", label: "Baixa" },
          { value: "normal", label: "Normal" },
          { value: "high", label: "Alta" },
          { value: "urgent", label: "Urgente" },
        ],
      },
      { key: "owner", label: "Responsável", type: "owner", get: (t) => t.assignee_id },
      { key: "due", label: "Prazo entre", type: "date", get: (t) => t.due_at },
    ] as GridFilterField<any>[],
    { state: filterState, setState: setFilterState, server: true },
  );

  const { view = "table", taskId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const setView = (v: "table" | "kanban") =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, view: v }) });
  // Painel de detalhes: a tarefa aberta fica na URL (?taskId=) para links diretos.
  const openTask = (id: string) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, taskId: id }) });
  const closeTask = () =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, taskId: undefined }), replace: true });
  const focusedTask = useQuery({
    queryKey: ["project_tasks", userId, workspaceId, "detail", taskId],
    queryFn: () => getTaskFn({ data: { id: taskId! } }),
    enabled: !!taskId,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const [confirmedTask, setConfirmedTask] = useState<typeof focusedTask.data>();
  useEffect(() => {
    if (focusedTask.isFetchedAfterMount && !focusedTask.isFetching && !focusedTask.isError)
      setConfirmedTask(focusedTask.data);
  }, [
    focusedTask.isFetchedAfterMount,
    focusedTask.isFetching,
    focusedTask.isError,
    focusedTask.data,
  ]);
  const selectedTask =
    taskId && focusedTask.isFetchedAfterMount && !focusedTask.isError
      ? focusedTask.isFetching
        ? confirmedTask?.id === taskId
          ? confirmedTask
          : null
        : (focusedTask.data ?? null)
      : null;
  // Só a primeira conferência da tarefa do link oculta o painel; recargas em
  // segundo plano (após salvar um campo ou voltar à janela) mantêm o formulário
  // e o foco do usuário, e uma perda de acesso ainda fecha o painel ao concluir.
  const initialTaskCheck = !!taskId && focusedTask.isFetching && confirmedTask?.id !== taskId;
  const taskMissing =
    !!taskId && focusedTask.isFetchedAfterMount && !focusedTask.isFetching && !selectedTask;
  // Falha de carga (ex.: tempo esgotado no banco) não pode parecer lista vazia.
  const errorState = (
    <div role="alert" className="p-12 text-center">
      <ListTodo className="mx-auto h-10 w-10 text-muted-foreground" />
      <h3 className="mt-4 text-lg font-medium">Não foi possível carregar as tarefas</h3>
      <p className="mt-2 text-sm text-muted-foreground">
        {loadError instanceof Error && loadError.message
          ? loadError.message
          : "O servidor demorou a responder."}{" "}
        Tente novamente em instantes.
      </p>
      <Button
        className="mt-4"
        size="sm"
        variant="outline"
        disabled={isFetching}
        onClick={() => void refetch()}
      >
        {isFetching ? "Tentando…" : "Tentar novamente"}
      </Button>
    </div>
  );

  const {
    sorted: sortedRows,
    sort,
    toggle,
    grid: sortGrid,
  } = useClientSort(gridFilters.filtered, {
    title: (t) => t.title,
    status: (t) => STATUS_LABEL[t.status] ?? t.status,
    hours: (t) => (t.estimated_hours == null ? null : Number(t.estimated_hours)),
    due: (t) => t.due_at,
  });

  const workAccess = useWorkCapabilities(
    "techprojects.tasks",
    rows.map((row) => row.id),
  );
  return (
    <div className="p-6 space-y-5">
      <PageHeader
        title="Tarefas de projetos"
        description="Todas as tarefas dos projetos ativos, com filtros por status, projeto e responsável."
        count={rows.length}
        countLabel={rows.length === 1 ? "tarefa" : "tarefas"}
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Buscar por título…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            className="pl-8"
          />
        </div>
        <Select
          value={owner}
          onValueChange={(v) => {
            setOwner(v as OwnerFilter);
            setPage(0);
          }}
        >
          <SelectTrigger className="w-44">
            <SelectValue placeholder="Responsável" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos</SelectItem>
            <SelectItem value="mine">Minhas tarefas</SelectItem>
          </SelectContent>
        </Select>
        <ViewModeToggle value={view} onChange={setView} />
      </div>

      {(view === "kanban" || isError || (!isLoading && rows.length === 0)) && (
        <GridListToolbar
          canExport={canExport}
          loadExportRows={async () => {
            const ids = sortGrid.sorted.map((row) => row.id);
            return (ids.length
              ? await loadExportRows(ids)
              : []) as unknown as typeof sortGrid.sorted;
          }}
          filters={gridFilters}
          grid={sortGrid}
          filename="tarefas-projetos"
          labels={{ title: "Título", status: "Status", hours: "Horas est.", due: "Prazo" }}
          search={false}
        />
      )}

      {view === "table" && selection.hasSelection && (
        <GridBulkBar
          csvEnabled={canExport}
          loadExportRows={loadExportRows}
          table="project_tasks"
          ids={selection.ids}
          rows={selection.selectedRows}
          entityLabel="tarefa(s)"
          onClear={selection.clear}
          onDone={() => void qc.invalidateQueries({ queryKey: ["project_tasks"] })}
          onSelectAll={selection.selectAllMatching}
          isSelectingAll={selection.isSelectingAll}
          assignColumn={canUpdate ? "assignee_id" : null}
          canUpdate={canUpdate && selection.ids.every((id) => workAccess.for(id).can_update)}
          canDelete={canDelete && selection.ids.every((id) => workAccess.for(id).can_delete)}
          bulkEditFields={[
            {
              name: "status",
              label: "Status",
              type: "select",
              options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
            },
            {
              name: "priority",
              label: "Prioridade",
              type: "select",
              options: [
                { value: "low", label: "Baixa" },
                { value: "normal", label: "Normal" },
                { value: "high", label: "Alta" },
                { value: "urgent", label: "Urgente" },
              ],
            },
            { name: "due_at", label: "Prazo", type: "date" },
          ]}
        />
      )}

      {isError ? (
        <div className="rounded-lg border bg-card">{errorState}</div>
      ) : view === "kanban" ? (
        <KanbanBoard
          key={filterScope}
          csvEnabled={canExport}
          loadExportRows={loadExportRows}
          rows={gridFilters.filtered as Array<(typeof rows)[number] & { id: string }>}
          canUpdateRecord={(id) => workAccess.for(id).can_update}
          canDeleteRecord={(id) => workAccess.for(id).can_delete}
          table="project_tasks"
          stageField="status"
          selectable
          entityLabel="tarefa"
          assignColumn={"assignee_id"}
          canDelete={canDelete}
          canUpdate={canUpdate}
          isLoading={isLoading}
          invalidateKeys={[["project_tasks"]]}
          ariaLabel="Quadro de tarefas de projetos"
          columns={Object.entries(STATUS_LABEL).map(([value, label]) => ({
            value,
            label,
            tone: KANBAN_TONE[value],
          }))}
          emptyState={
            <div className="p-12 text-center">
              <ListTodo className="mx-auto h-10 w-10 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-medium">Nenhuma tarefa encontrada</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                Crie tarefas dentro de um projeto para vê-las aqui.
              </p>
            </div>
          }
          renderCard={(t) => {
            const project = (t as { projects?: { id: string; name: string } }).projects;
            return (
              <div className="space-y-1 pr-6">
                <button
                  type="button"
                  onClick={() => openTask(t.id)}
                  className="block w-full text-left text-sm font-medium leading-snug hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                  aria-label={`Abrir detalhes da tarefa ${t.title}`}
                >
                  {t.title}
                </button>
                {project && (
                  <Link
                    to="/projects/$id"
                    params={{ id: project.id }}
                    className="block text-xs text-muted-foreground hover:underline"
                  >
                    {project.name}
                  </Link>
                )}
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{t.due_at ? formatCompactDate(t.due_at) : "sem prazo"}</span>
                  <span className="tabular-nums">
                    {t.estimated_hours ? `${t.estimated_hours}h` : ""}
                  </span>
                </div>
              </div>
            );
          }}
        />
      ) : (
        <div className="rounded-lg border bg-card">
          {isLoading ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Carregando…</div>
          ) : rows.length === 0 ? (
            <div className="p-12 text-center">
              <ListTodo className="mx-auto h-10 w-10 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-medium">Nenhuma tarefa encontrada</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                Crie tarefas dentro de um projeto para vê-las aqui.
              </p>
              <Button asChild className="mt-4" size="sm" variant="outline">
                <Link to="/projects">Ir para projetos</Link>
              </Button>
            </div>
          ) : (
            <GridListShell filters={gridFilters}>
              <GridListToolbar
                canExport={canExport}
                loadExportRows={async () => {
                  const ids = sortGrid.sorted.map((row) => row.id);
                  return (ids.length
                    ? await loadExportRows(ids)
                    : []) as unknown as typeof sortGrid.sorted;
                }}
                filters={gridFilters}
                grid={sortGrid}
                filename="tarefas-projetos"
                labels={{ title: "Título", status: "Status", hours: "Horas est.", due: "Prazo" }}
                search={false}
              />
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={
                          selection.allOnPageSelected
                            ? true
                            : selection.someOnPageSelected
                              ? "indeterminate"
                              : false
                        }
                        onCheckedChange={() => selection.toggleAllOnPage()}
                        aria-label="Selecionar todas as tarefas da página"
                      />
                    </TableHead>
                    <SortableTableHead
                      label="Título"
                      active={sort?.key === "title"}
                      dir={sort?.dir}
                      onSort={() => toggle("title")}
                    />
                    <TableHead>Projeto</TableHead>
                    <SortableTableHead
                      label="Status"
                      active={sort?.key === "status"}
                      dir={sort?.dir}
                      onSort={() => toggle("status")}
                    />
                    <SortableTableHead
                      label="Horas est."
                      active={sort?.key === "hours"}
                      dir={sort?.dir}
                      onSort={() => toggle("hours")}
                      className="text-right"
                      align="right"
                    />
                    <SortableTableHead
                      label="Prazo"
                      active={sort?.key === "due"}
                      dir={sort?.dir}
                      onSort={() => toggle("due")}
                    />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedRows.map((t) => {
                    const project = (t as { projects?: { id: string; name: string } }).projects;
                    return (
                      <TableRow
                        key={t.id}
                        data-state={selection.isSelected(t.id) ? "selected" : undefined}
                        className="cursor-pointer"
                        onClick={(e) => {
                          // Checkbox e link do projeto mantêm a própria ação.
                          if ((e.target as HTMLElement).closest("a,button,[role=checkbox]")) return;
                          openTask(t.id);
                        }}
                      >
                        <TableCell>
                          <Checkbox
                            checked={selection.isSelected(t.id)}
                            onCheckedChange={() => selection.toggleOne(t.id)}
                            aria-label={`Selecionar tarefa ${t.title}`}
                          />
                        </TableCell>
                        <TableCell>
                          <button
                            type="button"
                            onClick={() => openTask(t.id)}
                            className="text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                            aria-label={`Abrir detalhes da tarefa ${t.title}`}
                          >
                            {t.title}
                          </button>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {project ? (
                            <Link
                              to="/projects/$id"
                              params={{ id: project.id }}
                              className="hover:underline"
                            >
                              {project.name}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_TONE[t.status] ?? ""}>
                            {STATUS_LABEL[t.status] ?? t.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {t.estimated_hours ?? "—"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDateOnly(t.due_at)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </GridListShell>
          )}
        </div>
      )}

      {!isLoading && !isError && (page > 0 || hasNext) && (
        <nav
          aria-label="Paginação de tarefas"
          className="flex items-center justify-between gap-2 text-sm text-muted-foreground"
        >
          <span aria-live="polite">
            Página {page + 1} · tarefas {page * PAGE_SIZE + 1}–{page * PAGE_SIZE + rows.length}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page === 0 || isFetching}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              Anterior
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!hasNext || isFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              Próxima
            </Button>
          </div>
        </nav>
      )}

      {initialTaskCheck && (
        <p role="status" className="text-sm text-muted-foreground">
          Conferindo acesso à tarefa do link…
        </p>
      )}
      {taskMissing && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
        >
          <span className="text-muted-foreground">
            {focusedTask.isError
              ? "Não foi possível conferir a tarefa do link. Tente novamente."
              : "A tarefa do link está indisponível ou você não tem acesso a ela."}
          </span>
          {focusedTask.isError && (
            <Button size="sm" variant="outline" onClick={() => void focusedTask.refetch()}>
              Tentar novamente
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={closeTask}>
            Fechar aviso
          </Button>
        </div>
      )}

      <TaskDetailsSheet
        key={`${userId}:${workspaceId}:${taskId ?? "none"}`}
        revalidating={initialTaskCheck}
        task={
          selectedTask
            ? {
                ...selectedTask,
                custom_field_values: selectedTask.custom_field_values as Record<
                  string,
                  unknown
                > | null,
              }
            : null
        }
        open={!!selectedTask}
        showCoreFields
        onOpenChange={(v) => {
          if (!v) closeTask();
        }}
      />
    </div>
  );
}
