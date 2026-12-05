// Barra de ações em massa padrão para grids (Fase 0 do padrão de grids).
// Reúne: exportar CSV, editar em massa, atribuir responsável, criar atividade
// e excluir com confirmação por contagem — tudo respeitando RBAC/RLS.
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ListTodo, UserCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { BulkActionBar } from "@/components/bulk-action-bar";
import { ExportMenuButton } from "@/components/export-menu-button";
import { exportRows, type ExportFormat } from "@/lib/export/export-rows";
import { BulkEditDialog, type BulkField } from "@/components/bulk-edit-dialog";
import { BulkEditFieldsDialog } from "@/components/grid/bulk-edit-fields-dialog";
import { BulkAssignDialog } from "@/components/bulk-assign-dialog";
import { ConfirmCountDialog } from "@/components/confirm-count-dialog";
import { useActivityWindows } from "@/components/activity/activity-window-context";
import { ACTIONS_BY_KEY } from "@/components/activity/timeline-shared";
import { reportBulkDelete } from "@/lib/access-control/bulk-delete-report";
import { isBulkEditEntity } from "@/lib/grid/bulk-edit-fields";

export type GridBulkBarProps<T extends { id: string }> = {
  table: string;
  ids: string[];
  rows: T[];
  entityLabel: string;
  onClear: () => void;
  /** Chamado após qualquer mutação em massa concluída. */
  onDone: () => void;
  totalMatching?: number;
  onSelectAll?: () => void;
  isSelectingAll?: boolean;
  /** Campos disponíveis para edição em massa. Omitir desabilita a ação. */
  bulkEditFields?: BulkField[];
  /** Coluna de responsável; omitir desabilita a atribuição em massa. */
  assignColumn?: string | null;
  /** Entidade CRM para criação de atividade em massa. */
  activityEntity?: "leads" | "contacts" | "deals" | "companies";
  /** Permissões da UI (a RLS continua sendo a fonte de verdade). */
  canUpdate?: boolean;
  canDelete?: boolean;
  csvEnabled?: boolean;
  /** Authorized reader for protected exports; always rechecks before downloading. */
  loadExportRows?: (ids: string[]) => Promise<Record<string, unknown>[]>;
  /** Use only the reviewed fixed fields, even if the entity has a dynamic catalog. */
  staticFieldsOnly?: boolean;
  /** Ações extras específicas da tela. */
  extraActions?: ReactNode;
};

export function GridBulkBar<T extends { id: string }>({
  table,
  ids,
  rows,
  entityLabel,
  onClear,
  onDone,
  totalMatching,
  onSelectAll,
  isSelectingAll,
  bulkEditFields,
  assignColumn = "assigned_to",
  activityEntity,
  canUpdate = true,
  canDelete = true,
  csvEnabled = true,
  loadExportRows,
  staticFieldsOnly = false,
  extraActions,
}: GridBulkBarProps<T>) {
  const [exporting, setExporting] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  // Quando a tabela está no catálogo dinâmico, a edição em massa passa a
  // oferecer qualquer campo permitido da entidade; senão usa os campos fixos.
  const dynamicEntity = !staticFieldsOnly && isBulkEditEntity(table) ? table : null;
  const canBulkEdit = canUpdate && (!!dynamicEntity || (bulkEditFields?.length ?? 0) > 0);
  const [assignOpen, setAssignOpen] = useState(false);
  const openActivity = useActivityWindows();
  const [deleteOpen, setDeleteOpen] = useState(false);

  /** Busca as linhas completas dos ids selecionados (em lotes). */
  const fetchAllRows = async (): Promise<Record<string, unknown>[]> => {
    const out: Record<string, unknown>[] = [];
    const CHUNK = 500;
    for (let i = 0; i < ids.length; i += CHUNK) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from(table)
        .select("*")
        .in("id", ids.slice(i, i + CHUNK));
      if (error) throw new Error(error.message);
      out.push(...((data ?? []) as Record<string, unknown>[]));
    }
    return out;
  };

  const exportSelected = async (format: ExportFormat): Promise<void> => {
    if (!ids.length) {
      toast.error("Nada para exportar");
      return;
    }
    setExporting(true);
    try {
      // Quadros paginam os cards (ex.: 100 por etapa) — quando há mais ids
      // selecionados do que linhas carregadas, busca tudo antes de exportar.
      const data = loadExportRows
        ? await loadExportRows(ids)
        : rows.length >= ids.length
          ? rows
          : await fetchAllRows();
      if (!data.length) {
        toast.error("Nada para exportar");
        return;
      }
      if (data.length < ids.length) {
        toast.warning(
          `${data.length} de ${ids.length} registros exportados — os demais estão fora do seu acesso.`,
        );
      }
      await exportRows(data as unknown as Record<string, unknown>[], {
        filename: table,
        format,
      });
    } finally {
      setExporting(false);
    }
  };

  const bulkDelete = async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: affected, error } = await (supabase as any)
      .from(table)
      .delete()
      .in("id", ids)
      .select("id");
    if (error) return toast.error(error.message);
    const { denied } = reportBulkDelete({
      ids,
      affected: affected as { id: string }[] | null,
      rows,
      entityLabel: entityLabel,
    });
    if (denied) return;
    onClear();
    onDone();
  };

  return (
    <>
      <BulkActionBar
        count={ids.length}
        onClear={onClear}
        totalMatching={totalMatching}
        onSelectAll={onSelectAll}
        isSelectingAll={isSelectingAll}
      >
        {csvEnabled && (
          <ExportMenuButton
            label="Exportar selecionados"
            disabled={exporting}
            onExport={exportSelected}
          />
        )}
        {canBulkEdit && (
          <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
            Editar em massa
          </Button>
        )}
        {canUpdate && assignColumn && (
          <Button variant="outline" size="sm" onClick={() => setAssignOpen(true)}>
            <UserCircle2 className="mr-1 h-4 w-4" /> Responsável
          </Button>
        )}
        {activityEntity && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              openActivity?.({
                action: ACTIONS_BY_KEY["log:task"],
                bulk: {
                  ids: [...ids],
                  entity: activityEntity,
                  onDone: () => {
                    onClear();
                    onDone();
                  },
                },
              })
            }
          >
            <ListTodo className="mr-1 h-4 w-4" /> Criar atividade
          </Button>
        )}
        {extraActions}
        {canDelete && (
          <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)}>
            Excluir
          </Button>
        )}
      </BulkActionBar>

      {dynamicEntity ? (
        <BulkEditFieldsDialog
          open={editOpen}
          setOpen={setEditOpen}
          entity={dynamicEntity}
          ids={ids}
          entityLabel={entityLabel}
          priorityFields={bulkEditFields?.map((f) => f.name)}
          onDone={() => {
            onClear();
            onDone();
          }}
        />
      ) : (
        bulkEditFields &&
        bulkEditFields.length > 0 && (
          <BulkEditDialog
            open={editOpen}
            setOpen={setEditOpen}
            table={table}
            ids={ids}
            fields={bulkEditFields}
            onDone={() => {
              onClear();
              onDone();
            }}
          />
        )
      )}

      {assignColumn && (
        <BulkAssignDialog
          open={assignOpen}
          setOpen={setAssignOpen}
          table={table}
          ids={ids}
          column={assignColumn}
          onDone={() => {
            onClear();
            onDone();
          }}
        />
      )}

      <ConfirmCountDialog
        open={deleteOpen}
        setOpen={setDeleteOpen}
        count={ids.length}
        entity={entityLabel}
        onConfirm={async () => {
          await bulkDelete();
        }}
      />
    </>
  );
}
