import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { readProjectHours, type ProjectHoursFilters } from "@/lib/projects/hours-grid.functions";
import { useReferenceIdentity } from "./project-reference-picker";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { useGridSelection } from "@/components/grid/use-grid-selection";
import { useGridColumns, type GridColumnDef } from "@/hooks/use-grid-columns";
import { SortableColumns, SortableColumnHeader } from "@/components/grid/sortable-columns";
import { SortableTableHead } from "@/components/grid/sortable-table-head";
import { BulkActionBar } from "@/components/bulk-action-bar";
import { IsoDateRangePicker } from "@/components/iso-date-range-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDateOnly } from "@/lib/crm";
import { TIME_ENTRY_STATUS_LABEL, TIME_ENTRY_SOURCE_LABEL } from "@/lib/projects/time-entry.shared";
import { exportRows, type ExportFormat } from "@/lib/export/export-rows";

type Row = Awaited<ReturnType<typeof readProjectHours>>[number];
const defaults = ["entry_date", "person", "description", "hours", "source", "status"];
const sortable = new Set(["entry_date", "description", "hours", "source", "status"]);

export function ProjectHoursGrid({ projectId }: { projectId: string }) {
  const { identity } = useReferenceIdentity();
  return <HoursGrid key={`${identity}:${projectId}`} projectId={projectId} />;
}

function HoursGrid({ projectId }: { projectId: string }) {
  const { identity, p, user } = useReferenceIdentity();
  const read = useServerFn(readProjectHours);
  const [from, setFrom] = useState<string>(),
    [to, setTo] = useState<string>();
  const [search, setSearch] = useState(""),
    term = useDebouncedValue(search, 300);
  const [onlyMine, setOnlyMine] = useState(false),
    [status, setStatus] = useState("all");
  const [sort, setSort] = useState<ProjectHoursFilters["sort"]>("entry_date");
  const [dir, setDir] = useState<"asc" | "desc">("desc"),
    [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const filters = {
    projectId,
    from,
    to,
    search: term,
    userId: onlyMine ? user?.id : undefined,
    status: status === "all" ? undefined : status,
    sort,
    dir,
  };
  const q = useQuery({
    queryKey: ["project-time-entries", projectId, identity, filters, page],
    queryFn: () => read({ data: { filters, offset: page * 100, limit: 101 } }),
    retry: false,
  });
  const rows = (q.data ?? []).slice(0, 100);
  const canExport = p.canAny(
    ["own", "team", "workspace"].flatMap((s) => [
      `techprojects.time_entries.export.${s}`,
      `techprojects.timesheet.export.${s}`,
      `techpeople.timesheet.export.${s}`,
    ]),
  );
  const selection = useGridSelection(rows, {
    maxIds: 5000,
    loadAllIds: async () => {
      const ids: string[] = [];
      for (let offset = 0; ; offset += 500) {
        const part = await read({ data: { filters, offset, limit: 500, mode: "ids" } });
        ids.push(...part.map((r) => r.id));
        if (ids.length > 5000)
          throw Error("Mais de 5.000 resultados. Refine os filtros antes de selecionar todos.");
        if (part.length < 500) return ids;
      }
    },
  });
  const clearSelection = selection.clear;
  const filterKey = JSON.stringify(filters);
  useEffect(() => {
    setPage(0);
    clearSelection();
  }, [filterKey, clearSelection]);
  const allColumns: GridColumnDef<Row>[] = [
    {
      key: "entry_date",
      label: "Data",
      render: (r) => (r.entry_date ? formatDateOnly(r.entry_date) : "Sem data"),
    },
    { key: "person", label: "Pessoa", render: (r) => r.person },
    { key: "description", label: "Descrição", render: (r) => r.description || "Sem descrição" },
    {
      key: "hours",
      label: "Horas",
      render: (r) =>
        r.hours == null
          ? "Não informado"
          : Number(r.hours).toLocaleString("pt-BR", { maximumFractionDigits: 4 }),
    },
    {
      key: "legacy_hours",
      label: "Horas do campo legado",
      render: (r) =>
        r.legacy_hours == null
          ? "Não informado"
          : Number(r.legacy_hours).toLocaleString("pt-BR", { maximumFractionDigits: 4 }),
    },
    {
      key: "source",
      label: "Origem",
      render: (r) => TIME_ENTRY_SOURCE_LABEL[r.source] ?? r.source ?? "Não informada",
    },
    {
      key: "status",
      label: "Situação",
      render: (r) =>
        TIME_ENTRY_STATUS_LABEL[r.status as keyof typeof TIME_ENTRY_STATUS_LABEL] ?? r.status,
    },
    { key: "billable", label: "Faturável", render: (r) => (r.billable ? "Sim" : "Não") },
    {
      key: "start_time",
      label: "Início",
      render: (r) => r.start_time ?? r.started_at ?? "Não informado",
    },
    { key: "end_time", label: "Fim", render: (r) => r.end_time ?? r.stopped_at ?? "Não informado" },
    {
      key: "task_id",
      label: "Tarefa",
      render: (r) =>
        r.task_id ? (
          <a className="underline" href={`/projects/tasks?taskId=${encodeURIComponent(r.task_id)}`}>
            Abrir tarefa
          </a>
        ) : (
          "Sem tarefa"
        ),
    },
    {
      key: "locked_at",
      label: "Bloqueio",
      render: (r) =>
        r.period_closing_id
          ? "Competência fechada"
          : r.locked_at
            ? "Bloqueado"
            : "Sem bloqueio de período",
    },
  ];
  const columns = useGridColumns<Row>({
    gridKey: `project-hours:${p.workspaceId}:${user?.id}`,
    columns: allColumns,
    defaults,
  });
  const exportSelected = async (format: ExportFormat) => {
    setBusy(true);
    try {
      const selected: Row[] = [];
      for (let i = 0; i < selection.ids.length; i += 500)
        selected.push(
          ...(await read({
            data: { filters, ids: selection.ids.slice(i, i + 500), limit: 500, mode: "export" },
          })),
        );
      if (selected.length !== selection.ids.length)
        throw Error("O acesso ou os filtros mudaram. Atualize a seleção antes de exportar.");
      await exportRows(selected, {
        filename: "apontamentos-projeto",
        format,
        columns: [
          { header: "Data", value: (r) => r.entry_date },
          { header: "Pessoa", value: (r) => r.person },
          { header: "Descrição", value: (r) => r.description },
          { header: "Horas", value: (r) => r.hours },
          { header: "Origem", value: (r) => r.source },
          { header: "Situação", value: (r) => r.status },
          { header: "Faturável", value: (r) => (r.billable ? "Sim" : "Não") },
        ],
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3" aria-label="Histórico de horas do projeto">
      <div className="flex flex-wrap items-center gap-3">
        <IsoDateRangePicker
          from={from}
          to={to}
          ariaLabel="Período dos apontamentos"
          placeholder="Todo o período"
          onChange={(r) => {
            setFrom(r.from);
            setTo(r.to);
          }}
          onClear={() => {
            setFrom(undefined);
            setTo(undefined);
          }}
        />
        <Input
          className="w-60"
          aria-label="Buscar descrição dos apontamentos"
          placeholder="Buscar descrição…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={onlyMine} onCheckedChange={(v) => setOnlyMine(v === true)} />
          Somente minhas horas
        </label>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-44" aria-label="Situação dos apontamentos">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as situações</SelectItem>
            {Object.entries(TIME_ENTRY_STATUS_LABEL).map(([k, v]) => (
              <SelectItem key={k} value={k}>
                {v}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <columns.ColumnsButton />
      </div>
      <p className="text-xs text-muted-foreground">
        Somente apontamentos autorizados. Horas usa a duração oficial do Dashboard; o valor legado
        pode ser consultado em Colunas. O período filtra o histórico; a data do formulário acima
        registra um lançamento. Originais importados e períodos bloqueados mantêm suas regras.
      </p>
      {q.isError ? (
        <div role="alert">
          Não foi possível carregar os apontamentos.{" "}
          <Button onClick={() => void q.refetch()} variant="outline">
            Tentar novamente
          </Button>
        </div>
      ) : q.isPending ? (
        <p role="status">Carregando apontamentos…</p>
      ) : (
        <SortableColumns keys={columns.columnKeys} onReorder={columns.reorderColumns}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <Checkbox
                    aria-label="Selecionar página de apontamentos"
                    checked={selection.allOnPageSelected}
                    onCheckedChange={selection.toggleAllOnPage}
                  />
                </TableHead>
                {columns.columns.map((col) => (
                  <SortableColumnHeader key={col.key} columnKey={col.key} label={col.label}>
                    {sortable.has(col.key) ? (
                      <SortableTableHead
                        label={col.label}
                        active={sort === col.key}
                        dir={dir}
                        onSort={() => {
                          setSort(col.key as ProjectHoursFilters["sort"]);
                          setDir(sort === col.key && dir === "desc" ? "asc" : "desc");
                        }}
                      />
                    ) : (
                      <TableHead>{col.label}</TableHead>
                    )}
                  </SortableColumnHeader>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <Checkbox
                      aria-label={`Selecionar apontamento de ${row.person} em ${row.entry_date ?? "data não informada"}`}
                      checked={selection.isSelected(row.id)}
                      onCheckedChange={() => selection.toggleOne(row.id)}
                    />
                  </TableCell>
                  {columns.columns.map((col) => (
                    <TableCell key={col.key}>{col.render(row)}</TableCell>
                  ))}
                </TableRow>
              ))}
              {!rows.length && (
                <TableRow>
                  <TableCell colSpan={columns.columns.length + 1}>
                    Nenhum apontamento nos filtros e no escopo autorizado.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </SortableColumns>
      )}
      <div className="flex items-center justify-end gap-3">
        <Button
          variant="outline"
          disabled={!page || q.isFetching}
          onClick={() => setPage(page - 1)}
        >
          Anterior
        </Button>
        <span>
          Página {page + 1} · {rows.length} apontamentos
        </span>
        <Button
          variant="outline"
          disabled={(q.data?.length ?? 0) <= 100 || q.isFetching}
          onClick={() => setPage(page + 1)}
        >
          Próxima
        </Button>
      </div>
      {selection.hasSelection && (
        <BulkActionBar
          count={selection.ids.length}
          onClear={selection.clear}
          onSelectAll={selection.selectAllMatching}
          isSelectingAll={selection.isSelectingAll}
        >
          {canExport && (
            <>
              <Button disabled={busy} onClick={() => void exportSelected("csv")}>
                Exportar CSV
              </Button>
              <Button disabled={busy} onClick={() => void exportSelected("xlsx")}>
                Exportar Excel
              </Button>
            </>
          )}
        </BulkActionBar>
      )}
      <columns.ColumnsEditor />
    </section>
  );
}
