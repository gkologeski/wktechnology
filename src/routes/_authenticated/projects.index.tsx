import { exportProjectRows } from "@/lib/projects.functions";
import { useWorkCapabilities } from "@/lib/access-control/use-work-capabilities";
import { WorkScreenAccess } from "@/components/work-access";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useGridFilters } from "@/hooks/use-grid-filters";
import type { GridFilterField } from "@/lib/grid-filters";
import { GridListShell } from "@/components/grid/grid-list-shell";
import { GridListToolbar } from "@/components/grid/grid-list-toolbar";
import { SortableTableHead } from "@/components/grid/sortable-table-head";
import { useClientSort } from "@/lib/grid-client-sort";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Kanban, LayoutGrid, Plus, Search } from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { listProjects } from "@/lib/projects.functions";
import { listSpaces } from "@/lib/project-hierarchy.functions";
import { formatDateOnly } from "@/lib/crm";
import { formatCompactDateTime } from "@/lib/format/compact-date";
import { QuickCreateProjectDialog } from "@/components/projects/quick-create-project-dialog";
import { AssigneeFilter, useAssigneeFilter } from "@/components/entity/assignee-filter";
import { AssigneeCell } from "@/components/entity/assignee-cell";
import { Checkbox } from "@/components/ui/checkbox";
import { useGridSelection } from "@/components/grid/use-grid-selection";
import { useAuth } from "@/lib/auth";
import { GridBulkBar } from "@/components/grid/grid-bulk-bar";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { KanbanBoard } from "@/components/kanban/kanban-board";
import { ViewModeToggle } from "@/components/kanban/view-mode-toggle";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/_authenticated/projects/")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { view?: "table" | "kanban"; spaceId?: string } => ({
    view: search.view === "kanban" ? "kanban" : "table",
    spaceId:
      typeof search.spaceId === "string" && UUID_RE.test(search.spaceId)
        ? search.spaceId
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Projetos — TechProjects" },
      {
        name: "description",
        content: "Projetos organizados por espaço com listas, tarefas, horas e margem.",
      },
      { property: "og:title", content: "Projetos — TechProjects" },
      {
        property: "og:description",
        content: "Projetos organizados por espaço com listas, tarefas, horas e margem.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <WorkScreenAccess resources={["techprojects.projects"]}>
      <ProjectsPage />
    </WorkScreenAccess>
  ),
});

const STATUS_LABEL: Record<string, string> = {
  planning: "Planejamento",
  active: "Ativo",
  on_hold: "Em espera",
  done: "Concluído",
  cancelled: "Cancelado",
};

const STATUS_TONE: Record<string, string> = {
  planning: "bg-muted text-muted-foreground",
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  on_hold: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  done: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  cancelled: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
};

const KANBAN_TONE: Record<string, string> = {
  planning: "bg-muted-foreground/40",
  active: "bg-emerald-500",
  on_hold: "bg-amber-500",
  done: "bg-primary",
  cancelled: "bg-destructive",
};

function ProjectsPage() {
  const list = useServerFn(listProjects);
  const listSpacesFn = useServerFn(listSpaces);
  const { user } = useAuth();
  const meId = user?.id ?? null;
  const { workspaceId, canAny } = usePermissions();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [openCreate, setOpenCreate] = useState(false);
  const { assignee, setAssignee, filterRows } = useAssigneeFilter();
  const routeSearch = Route.useSearch();
  const [archivedView, setArchivedView] = useState<"active" | "archived" | "all">("active");
  const view = routeSearch.view ?? "table";
  const spaceId = routeSearch.spaceId ?? "all";
  const navigate = Route.useNavigate();
  const setView = (v: "table" | "kanban") =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, view: v }) });
  const setSpaceId = (next: string) =>
    void navigate({
      to: ".",
      search: (prev) => ({ ...prev, spaceId: next === "all" ? undefined : next }),
    });
  const canViewSpaces = canAny([
    "techprojects.spaces.view.own",
    "techprojects.spaces.view.team",
    "techprojects.spaces.view.workspace",
  ]);

  const { data: spaces = [] } = useQuery({
    queryKey: ["project-spaces", meId, workspaceId],
    queryFn: () => listSpacesFn({ data: {} as never }),
    enabled: Boolean(meId && workspaceId && canViewSpaces),
    staleTime: 60_000,
  });

  const {
    data: allRows = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["projects", meId, workspaceId, { status, spaceId, search, archivedView }],
    queryFn: () =>
      list({
        data: {
          status: status === "all" ? undefined : (status as any),
          spaceId: spaceId === "all" ? undefined : spaceId,
          search: search || undefined,
          archived: archivedView,
          all: true,
        },
      }),
  });

  const filteredRows = filterRows(allRows as any[]);
  const gridFilters = useGridFilters(
    "projects",
    filteredRows as any[],
    [
      {
        key: "status",
        label: "Status",
        type: "multi",
        get: (p) => p.status,
        options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
      },
      {
        key: "space",
        label: "Espaço",
        type: "multi",
        searchable: true,
        get: (p) => p.project_spaces?.name ?? "Sem espaço",
      },
      {
        key: "contract",
        label: "Contrato",
        type: "multi",
        get: (p) => p.contracts?.number ?? p.contracts?.title,
      },
      {
        key: "company",
        label: "Empresa",
        type: "multi",
        searchable: true,
        get: (p) => p.company_id ?? p.contracts?.counterparty_company_id ?? null,
        optionLabel: (_v, p) =>
          (p.company_id ? p.companies?.name : p.contracts?.companies?.name) ??
          "Empresa indisponível",
      },
      { key: "owner", label: "Responsável", type: "owner", get: (p) => p.assigned_to },
      { key: "due", label: "Prazo entre", type: "date", get: (p) => p.due_at },
      {
        key: "progress",
        label: "Progresso informado (%)",
        type: "number",
        get: (p) => Number(p.progress ?? 0),
      },
    ] as GridFilterField<any>[],
  );
  const {
    sorted: rows,
    sort,
    toggle,
    grid: sortGrid,
    setSort: setGridSort,
  } = useClientSort(gridFilters.filtered, {
    name: (p: any) => p.name,
    space: (p: any) => p.project_spaces?.name ?? "",
    contract: (p: any) => p.contracts?.number ?? p.contracts?.title,
    status: (p: any) => STATUS_LABEL[p.status] ?? p.status,
    progress: (p: any) => Number(p.progress ?? 0),
    due: (p: any) => p.due_at,
  });

  // Seleção múltipla / ações em massa (padrão de grids).
  const exportFn = useServerFn(exportProjectRows);
  const canExport = canAny(["techprojects.projects.export.workspace"]);
  const loadExportRows = async (ids: string[]) => {
    const all: Record<string, unknown>[] = [];
    for (let i = 0; i < ids.length; i += 500)
      all.push(...(await exportFn({ data: { ids: ids.slice(i, i + 500) } })));
    return all;
  };
  const selection = useGridSelection(rows as Array<{ id: string }>, {
    // The grid loads every RLS-visible page first; selection uses exactly its current filters.
    loadAllIds: async () => rows.map((row) => row.id),
  });
  const selectionContext = JSON.stringify([
    meId,
    workspaceId,
    search,
    status,
    spaceId,
    assignee,
    gridFilters.state,
  ]);
  const clearSelection = selection.clear;
  useEffect(() => clearSelection(), [selectionContext, clearSelection]);

  const workAccess = useWorkCapabilities(
    "techprojects.projects",
    rows.map((row) => row.id),
  );
  return (
    <div className="p-6 space-y-5">
      <PageHeader
        title="Projetos"
        description="Entregas com marcos billáveis, apontamento de horas e margem por projeto."
        count={rows.length}
        countLabel={rows.length === 1 ? "projeto" : "projetos"}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canViewSpaces && (
              <Button variant="outline" size="sm" asChild>
                <Link to="/projects/spaces">
                  <LayoutGrid className="h-4 w-4 mr-2" /> Gerenciar espaços
                </Link>
              </Button>
            )}
            <Button
              disabled={
                !canAny([
                  "techprojects.projects.create.own",
                  "techprojects.projects.create.workspace",
                ])
              }
              onClick={() => setOpenCreate(true)}
              size="sm"
            >
              <Plus className="h-4 w-4 mr-2" /> Novo projeto
            </Button>
          </div>
        }
      />

      {isError && (
        <div role="alert" className="text-sm text-destructive">
          Não foi possível carregar todos os projetos.{" "}
          <Button variant="link" onClick={() => void refetch()}>
            Tentar novamente
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Buscar por nome…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os status</SelectItem>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <SelectItem key={k} value={k}>
                {v}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canViewSpaces && (
          <Select value={spaceId} onValueChange={setSpaceId}>
            <SelectTrigger className="w-52" aria-label="Filtrar por espaço">
              <SelectValue placeholder="Espaço" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os espaços</SelectItem>
              {(spaces as Array<{ id: string; name: string }>).map((space) => (
                <SelectItem key={space.id} value={space.id}>
                  {space.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select
          value={archivedView}
          onValueChange={(v) => setArchivedView(v as "active" | "archived" | "all")}
        >
          <SelectTrigger className="w-44" aria-label="Filtrar arquivados">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Somente ativos</SelectItem>
            <SelectItem value="archived">Somente arquivados</SelectItem>
            <SelectItem value="all">Ativos e arquivados</SelectItem>
          </SelectContent>
        </Select>
        <AssigneeFilter value={assignee} onChange={setAssignee} />
        <ViewModeToggle value={view} onChange={setView} />
      </div>

      {view === "table" && selection.hasSelection && (
        <GridBulkBar
          csvEnabled={canExport}
          loadExportRows={loadExportRows}
          table="projects"
          ids={selection.ids}
          rows={selection.selectedRows}
          entityLabel="projeto(s)"
          onClear={selection.clear}
          onDone={() => {
            selection.clear();
            void qc.invalidateQueries({ queryKey: ["projects"] });
          }}
          onSelectAll={selection.selectAllMatching}
          isSelectingAll={selection.isSelectingAll}
          canUpdate={
            selection.ids.every((id) => workAccess.for(id).can_update) &&
            canAny([
              "techprojects.projects.update.workspace",
              "techprojects.projects.update.team",
              "techprojects.projects.update.own",
            ])
          }
          canDelete={
            selection.ids.every((id) => workAccess.for(id).can_delete) &&
            canAny(["techprojects.projects.delete.workspace", "techprojects.projects.delete.own"])
          }
          bulkEditFields={[
            {
              name: "status",
              label: "Status",
              type: "select",
              options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
            },
            { name: "due_at", label: "Prazo", type: "date" },
          ]}
        />
      )}

      {view === "kanban" ? (
        <KanbanBoard
          csvEnabled={canExport}
          loadExportRows={loadExportRows}
          rows={rows as Array<{ id: string }>}
          canUpdateRecord={(id) => workAccess.for(id).can_update}
          canDeleteRecord={(id) => workAccess.for(id).can_delete}
          table="projects"
          stageField="status"
          selectable
          entityLabel="projeto"
          canDelete={canAny([
            "techprojects.projects.delete.workspace",
            "techprojects.projects.delete.own",
          ])}
          canUpdate={canAny([
            "techprojects.projects.update.workspace",
            "techprojects.projects.update.team",
            "techprojects.projects.update.own",
          ])}
          isLoading={isLoading}
          invalidateKeys={[["projects"]]}
          ariaLabel="Quadro de projetos"
          columns={Object.entries(STATUS_LABEL).map(([value, label]) => ({
            value,
            label,
            tone: KANBAN_TONE[value],
          }))}
          emptyState={
            <div className="p-12 text-center">
              <Kanban className="mx-auto h-10 w-10 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-medium">Nenhum projeto ainda</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                Crie um projeto avulso ou a partir de um contrato/serviço.
              </p>
            </div>
          }
          renderCard={(row) => {
            const p = row as any;
            return (
              <div className="space-y-1 pr-6">
                <Link
                  to="/projects/$id"
                  params={{ id: p.id }}
                  className="block text-sm font-medium leading-snug hover:underline"
                >
                  {p.name}
                </Link>
                {p.project_spaces && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground"
                      style={
                        p.project_spaces.color
                          ? { backgroundColor: p.project_spaces.color }
                          : undefined
                      }
                    />
                    <span className="truncate">{p.project_spaces.name}</span>
                  </p>
                )}
                {p.contracts && (
                  <p className="text-xs text-muted-foreground">
                    {p.contracts.number ?? p.contracts.title}
                  </p>
                )}
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{p.due_at ? formatCompactDateTime(p.due_at) : "sem prazo"}</span>
                  <span className="tabular-nums">{p.progress ?? 0}%</span>
                </div>
                <AssigneeCell assignedTo={p.assigned_to} />
              </div>
            );
          }}
        />
      ) : (
        <div className="rounded-lg border bg-card">
          {isLoading ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Carregando…</div>
          ) : allRows.length === 0 && status === "all" && !search ? (
            <div className="p-12 text-center">
              <Kanban className="mx-auto h-10 w-10 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-medium">Nenhum projeto ainda</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                Crie um projeto avulso ou a partir de um contrato/serviço.
              </p>
              <Button className="mt-4" size="sm" onClick={() => setOpenCreate(true)}>
                <Plus className="h-4 w-4 mr-2" /> Novo projeto
              </Button>
            </div>
          ) : (
            <>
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
                  sort={sort}
                  setSort={setGridSort}
                  grid={sortGrid}
                  filename="projetos"
                  labels={{
                    name: "Nome",
                    space: "Espaço",
                    contract: "Contrato",
                    status: "Status",
                    progress: "Progresso informado",
                    due: "Prazo",
                  }}
                  search={false}
                />
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <Checkbox
                          aria-label="Selecionar todos os projetos exibidos"
                          checked={
                            selection.allOnPageSelected
                              ? true
                              : selection.someOnPageSelected
                                ? "indeterminate"
                                : false
                          }
                          onCheckedChange={selection.toggleAllOnPage}
                        />
                      </TableHead>
                      <SortableTableHead
                        label="Nome"
                        active={sort?.key === "name"}
                        dir={sort?.dir}
                        onSort={() => toggle("name")}
                      />
                      <SortableTableHead
                        label="Espaço"
                        active={sort?.key === "space"}
                        dir={sort?.dir}
                        onSort={() => toggle("space")}
                      />
                      <SortableTableHead
                        label="Contrato"
                        active={sort?.key === "contract"}
                        dir={sort?.dir}
                        onSort={() => toggle("contract")}
                      />
                      <SortableTableHead
                        label="Status"
                        active={sort?.key === "status"}
                        dir={sort?.dir}
                        onSort={() => toggle("status")}
                      />
                      <SortableTableHead
                        label="Progresso informado"
                        active={sort?.key === "progress"}
                        dir={sort?.dir}
                        onSort={() => toggle("progress")}
                        className="text-right"
                        align="right"
                      />
                      <SortableTableHead
                        label="Prazo"
                        active={sort?.key === "due"}
                        dir={sort?.dir}
                        onSort={() => toggle("due")}
                      />
                      <TableHead>Responsável</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length === 0 && (
                      <TableRow>
                        <TableCell
                          colSpan={9}
                          className="py-10 text-center text-sm text-muted-foreground"
                        >
                          Nenhum projeto com estes filtros.
                        </TableCell>
                      </TableRow>
                    )}
                    {rows.map((p: any) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <Checkbox
                            aria-label={`Selecionar projeto ${p.name}`}
                            checked={selection.selectedIds.has(p.id)}
                            onCheckedChange={() => selection.toggleOne(p.id)}
                          />
                        </TableCell>
                        <TableCell>
                          <Link
                            to="/projects/$id"
                            params={{ id: p.id }}
                            className="font-medium hover:underline"
                          >
                            {p.name}
                          </Link>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {p.project_spaces ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground"
                                style={
                                  p.project_spaces.color
                                    ? { backgroundColor: p.project_spaces.color }
                                    : undefined
                                }
                              />
                              <span className="truncate max-w-44">{p.project_spaces.name}</span>
                            </span>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {p.contracts ? (
                            <Link
                              to="/contracts/$id"
                              params={{ id: p.contracts.id }}
                              className="hover:underline"
                            >
                              {p.contracts.number ?? p.contracts.title}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={STATUS_TONE[p.status] ?? ""}>
                            {STATUS_LABEL[p.status] ?? p.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {p.progress ?? 0}%
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {p.due_at ? formatDateOnly(p.due_at) : "—"}
                        </TableCell>
                        <TableCell>
                          <AssigneeCell assignedTo={p.assigned_to} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </GridListShell>
            </>
          )}
        </div>
      )}

      <QuickCreateProjectDialog
        open={openCreate}
        onOpenChange={setOpenCreate}
        initialSpaceId={spaceId === "all" ? "" : spaceId}
        onCreated={() => qc.invalidateQueries({ queryKey: ["projects"] })}
      />
    </div>
  );
}
