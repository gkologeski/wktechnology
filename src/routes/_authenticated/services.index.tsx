import { HrScreenAccess as Order3ScreenAccess } from "@/components/hr-access";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Package, Plus, Search } from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { FiltersSidebar } from "@/components/crm/hubspot-shell";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import { listServiceIds, listServices } from "@/lib/services.functions";
import {
  ASSIGNEE_ALL,
  ASSIGNEE_ME,
  ASSIGNEE_NONE,
  AssigneeFilter,
  useAssigneeFilter,
} from "@/components/entity/assignee-filter";
import { AssigneeCell } from "@/components/entity/assignee-cell";
import { formatCurrency, formatDateTime } from "@/lib/crm";
import { formatLineItemIdentity } from "@/lib/line-item-display";
import { useGridColumns, type GridColumnDef } from "@/hooks/use-grid-columns";
import { useGridSelection } from "@/components/grid/use-grid-selection";
import { useCurrentUserId } from "@/hooks/use-current-user-id";
import { GridBulkBar } from "@/components/grid/grid-bulk-bar";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { KanbanBoard } from "@/components/kanban/kanban-board";
import { ViewModeToggle } from "@/components/kanban/view-mode-toggle";
import { SortableColumnHeader, SortableColumns } from "@/components/grid/sortable-columns";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";
import { STANDALONE_SERVICE_PERMISSIONS } from "@/lib/services/standalone-execution";
import { StandaloneServiceDialog } from "@/components/services/standalone-service-dialog";
import { ManualServiceBadge } from "@/components/services/standalone-service-execution";
import type { BulkField } from "@/components/bulk-edit-dialog";

export const Route = createFileRoute("/_authenticated/services/")({
  validateSearch: (search: Record<string, unknown>): { view?: "table" | "kanban" } => ({
    view: search.view === "kanban" ? "kanban" : "table",
  }),
  head: () => ({
    meta: [
      { title: "Serviços em execução" },
      {
        name: "description",
        content: "Acompanhamento operacional dos serviços, com ou sem contrato.",
      },
    ],
  }),
  component: Order3RouteAccess,
});

const STATUS_LABEL: Record<string, string> = {
  pending: "Pendente",
  active: "Ativo",
  paused: "Pausado",
  cancelled: "Cancelado",
  completed: "Concluído",
};

const STATUS_TONE: Record<string, string> = {
  pending: "bg-muted text-muted-foreground",
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  paused: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  cancelled: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
  completed: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
};

// Tokens semânticos do "dot" das colunas do kanban.
const KANBAN_TONE: Record<string, string> = {
  pending: "bg-muted-foreground/40",
  active: "bg-emerald-500",
  paused: "bg-amber-500",
  cancelled: "bg-rose-500",
  completed: "bg-blue-500",
};

const TYPE_LABEL: Record<string, string> = {
  recurring: "Recorrente",
  one_time: "Único",
  milestone: "Por marco",
  usage_based: "Por uso",
};

type ServiceRow = {
  id: string;
  name?: string | null;
  quantity?: number | string | null;
  service_name?: string | null;
  preset_name?: string | null;
  assigned_to?: string | null;
} & Record<string, any>;

function ServicesPage() {
  const { user } = useAuth();
  const p = usePermissions();
  return (
    <ServicesPageContent
      key={`${user?.id}:${p.workspaceId}:${Array.from(p.permissions ?? [])
        .sort()
        .join("|")}`}
    />
  );
}

function ServicesPageContent() {
  const { user } = useAuth();
  const list = useServerFn(listServices);
  const listIds = useServerFn(listServiceIds);
  const meId = useCurrentUserId();
  const qc = useQueryClient();
  const p = usePermissions();
  const { canAny } = p;
  const permissionKey = Array.from(p.permissions ?? [])
    .sort()
    .join("|");
  const viewAs = readViewAs();
  const writable = !p.isLoading && !p.isError && !viewAs?.readOnly && viewAs?.mode !== "role";
  const canRead =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    canAny(["own", "team", "workspace"].map((scope) => `techservice.services.view.${scope}`));
  const canCreateStandalone =
    canRead &&
    writable &&
    p.can(STANDALONE_SERVICE_PERMISSIONS.create) &&
    canAny(["own", "team", "workspace"].map((scope) => `techservice.services.create.${scope}`));
  const [createOpen, setCreateOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [type, setType] = useState<string>("all");
  const { assignee, setAssignee, filterRows } = useAssigneeFilter();

  const view = Route.useSearch().view ?? "table";
  const navigate = Route.useNavigate();
  const setView = (v: "table" | "kanban") =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, view: v }) });

  const {
    data: allRows = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["services", user?.id, p.workspaceId, permissionKey, { status, type, search }],
    enabled: canRead,
    queryFn: () =>
      list({
        data: {
          status: status === "all" ? undefined : (status as any),
          type: type === "all" ? undefined : (type as any),
          search: search || undefined,
        },
      }),
  });

  const rows = filterRows((canRead && !isError ? allRows : []) as ServiceRow[]) as ServiceRow[];

  const allColumns: GridColumnDef<ServiceRow>[] = [
    {
      key: "name",
      label: "Nome",
      render: (s) => (
        <div>
          <Link to="/services/$id" params={{ id: s.id }} className="font-medium hover:underline">
            {formatLineItemIdentity(s)}
          </Link>
          {s.contract_id == null && (
            <p className="mt-1 text-xs text-muted-foreground">
              {s.role === "provider" ? "Prestadora ao cliente" : "Contratante de prestadora"}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "contract",
      label: "Contrato",
      className: "text-xs text-muted-foreground",
      render: (s) =>
        s.contracts ? (
          <Link to="/contracts/$id" params={{ id: s.contracts.id }} className="hover:underline">
            {s.contracts.number ?? s.contracts.title}
          </Link>
        ) : (
          <span className="inline-flex flex-wrap items-center gap-1">
            <span>Sem contrato</span>
            <ManualServiceBadge />
          </span>
        ),
    },
    {
      key: "type",
      label: "Tipo",
      className: "text-sm",
      render: (s) => TYPE_LABEL[s.type] ?? s.type,
    },
    {
      key: "status",
      label: "Status",
      render: (s) => (
        <Badge variant="outline" className={STATUS_TONE[s.status] ?? ""}>
          {STATUS_LABEL[s.status] ?? s.status}
        </Badge>
      ),
    },
    {
      key: "amount",
      label: "Valor",
      className: "text-right tabular-nums",
      headerClassName: "text-right",
      render: (s) =>
        s.contract_id == null
          ? "Não definido nesta execução"
          : formatCurrency(Number(s.quantity) * Number(s.unit_price), s.currency),
    },
    {
      key: "next_billing_at",
      label: "Próxima cobrança",
      className: "text-xs text-muted-foreground",
      render: (s) =>
        s.contract_id == null
          ? "Financeiro manual"
          : s.next_billing_at
            ? formatDateTime(s.next_billing_at as string).split(" ")[0]
            : "—",
    },
    {
      key: "assigned_to",
      label: "Responsável",
      render: (s) => <AssigneeCell assignedTo={s.assigned_to} />,
    },
  ];

  const grid = useGridColumns<ServiceRow>({
    gridKey: "services",
    columns: allColumns,
    defaults: ["name", "contract", "type", "status", "amount", "next_billing_at", "assigned_to"],
  });

  const selection = useGridSelection(rows, {
    loadAllIds: () =>
      listIds({
        data: {
          status: status === "all" ? undefined : (status as keyof typeof STATUS_LABEL),
          type: type === "all" ? undefined : (type as keyof typeof TYPE_LABEL),
          search: search || undefined,
          assigneeId:
            assignee === ASSIGNEE_NONE
              ? null
              : assignee === ASSIGNEE_ME
                ? (meId ?? undefined)
                : assignee === ASSIGNEE_ALL
                  ? undefined
                  : assignee,
        },
      }),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["services"] });

  const hasActiveFilters = status !== "all" || type !== "all" || assignee !== ASSIGNEE_ALL;
  const clearFilters = () => {
    setStatus("all");
    setType("all");
    setAssignee(ASSIGNEE_ALL);
  };

  return (
    <div className="flex min-h-full">
      <FiltersSidebar hasActiveFilters={hasActiveFilters} onClear={clearFilters}>
        <div className="space-y-4 px-1 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="services-filter-type">Tipo</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger id="services-filter-type">
                <SelectValue placeholder="Tipo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os tipos</SelectItem>
                {Object.entries(TYPE_LABEL).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="services-filter-status">Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger id="services-filter-status">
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
          </div>
          <div className="space-y-1.5">
            <Label>Responsável</Label>
            <AssigneeFilter value={assignee} onChange={setAssignee} className="w-full" />
          </div>
        </div>
      </FiltersSidebar>
      <div className="min-w-0 flex-1 p-6 space-y-5">
        <PageHeader
          title="Serviços em execução"
          description="Acompanhe serviços com ou sem contrato. A execução sem contrato não gera cobranças ou pagamentos automaticamente."
          count={rows.length}
          countLabel={rows.length === 1 ? "serviço" : "serviços"}
          actions={
            <div className="flex items-center gap-2">
              {canCreateStandalone && (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus aria-hidden className="mr-1 size-4" />
                  Novo serviço sem contrato
                </Button>
              )}
              <ViewModeToggle value={view} onChange={setView} />
              <grid.ColumnsButton />
            </div>
          }
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar por nome…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8"
              aria-label="Buscar serviços"
            />
          </div>
          <div className="lg:hidden">
            <AssigneeFilter value={assignee} onChange={setAssignee} />
          </div>
        </div>

        {view === "table" && selection.hasSelection && (
          <GridBulkBar
            table="services"
            ids={selection.ids}
            rows={selection.selectedRows}
            entityLabel="serviço(s)"
            onClear={selection.clear}
            onDone={refresh}
            onSelectAll={selection.selectAllMatching}
            isSelectingAll={selection.isSelectingAll}
            canUpdate={canAny([
              "techservice.services.update.workspace",
              "techservice.services.update.own",
              "techservice.services.update.team",
            ])}
            canDelete={canAny([
              "techservice.services.delete.workspace",
              "techservice.services.delete.own",
              "techservice.services.delete.team",
            ])}
            staticFieldsOnly={selection.selectedRows.some((row) => row.contract_id == null)}
            bulkEditFields={(
              [
                {
                  name: "status",
                  label: "Status",
                  type: "select",
                  options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
                },
                {
                  name: "type",
                  label: "Tipo",
                  type: "select",
                  options: Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })),
                },
                { name: "next_billing_at", label: "Próxima cobrança", type: "date" },
              ] satisfies BulkField[]
            ).filter(
              (field) =>
                !selection.selectedRows.some((row) => row.contract_id == null) ||
                !["status", "next_billing_at"].includes(field.name),
            )}
          />
        )}

        {view === "kanban" && (
          <KanbanBoard
            rows={rows}
            table="services"
            stageField="status"
            readOnly={!writable}
            selectable
            entityLabel="serviço"
            canDelete={canAny([
              "techservice.services.delete.workspace",
              "techservice.services.delete.own",
              "techservice.services.delete.team",
            ])}
            canUpdate={canAny([
              "techservice.services.update.workspace",
              "techservice.services.update.own",
              "techservice.services.update.team",
            ])}
            canUpdateRecord={(id) => rows.find((row) => row.id === id)?.contract_id != null}
            isLoading={isLoading}
            error={error}
            invalidateKeys={[["services"]]}
            ariaLabel="Quadro de serviços"
            columns={Object.entries(STATUS_LABEL).map(([value, label]) => ({
              value,
              label,
              tone: KANBAN_TONE[value],
            }))}
            emptyState={
              <div className="p-12 text-center">
                <Package className="mx-auto h-10 w-10 text-muted-foreground" />
                <h3 className="mt-4 text-lg font-medium">Nenhum serviço ainda</h3>
              </div>
            }
            renderCard={(s) => (
              <div className="space-y-1 pr-6">
                <Link
                  to="/services/$id"
                  params={{ id: s.id }}
                  className="text-sm font-medium hover:underline"
                >
                  {formatLineItemIdentity(s)}
                </Link>
                <p className="text-xs text-muted-foreground">{TYPE_LABEL[s.type] ?? s.type}</p>
                {s.contract_id == null && (
                  <p className="text-xs text-muted-foreground">
                    {s.role === "provider" ? "Prestadora ao cliente" : "Contratante de prestadora"}
                  </p>
                )}
                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {s.contract_id == null ? (
                      <ManualServiceBadge />
                    ) : (
                      formatCurrency(Number(s.quantity) * Number(s.unit_price), s.currency)
                    )}
                  </span>
                  <AssigneeCell assignedTo={s.assigned_to} />
                </div>
              </div>
            )}
          />
        )}

        <div className={`rounded-lg border bg-card ${view === "kanban" ? "hidden" : ""}`}>
          {isError ? (
            <div className="space-y-3 p-8 text-sm" role="alert">
              <p>Não foi possível consultar os serviços ou confirmar seu acesso.</p>
              <Button variant="outline" onClick={() => void refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : isLoading ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Carregando…</div>
          ) : rows.length === 0 ? (
            <div className="p-12 text-center">
              <Package className="mx-auto h-10 w-10 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-medium">Nenhum serviço ainda</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                Associe um serviço no contrato ou registre uma execução sem contrato, conforme suas
                permissões. Serviços sem contrato mantêm o financeiro manual.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Selecionar todos da página"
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
                  <SortableColumns
                    keys={grid.columns.map((column) => column.key)}
                    onReorder={grid.reorderColumns}
                  >
                    {grid.columns.map((c) => (
                      <SortableColumnHeader key={c.key} columnKey={c.key} label={c.label}>
                        <TableHead className={c.headerClassName}>{c.header ?? c.label}</TableHead>
                      </SortableColumnHeader>
                    ))}
                  </SortableColumns>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => (
                  <TableRow
                    key={s.id}
                    data-state={selection.isSelected(s.id) ? "selected" : undefined}
                  >
                    <TableCell>
                      <Checkbox
                        aria-label="Selecionar serviço"
                        checked={selection.isSelected(s.id)}
                        onCheckedChange={() => selection.toggleOne(s.id)}
                      />
                    </TableCell>
                    {grid.columns.map((c) => (
                      <TableCell key={c.key} className={c.className}>
                        {c.render(s)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        <grid.ColumnsEditor />
        {createOpen && canCreateStandalone && (
          <StandaloneServiceDialog
            key={`${user?.id}:${p.workspaceId}`}
            onClose={() => setCreateOpen(false)}
            onCreated={(id) => {
              setCreateOpen(false);
              void refresh();
              void navigate({ to: "/services/$id", params: { id } });
            }}
          />
        )}
      </div>
    </div>
  );
}

const Order3Page = ServicesPage;
function Order3RouteAccess() {
  return (
    <Order3ScreenAccess resources={["techservice.services"]}>
      <Order3Page />
    </Order3ScreenAccess>
  );
}
