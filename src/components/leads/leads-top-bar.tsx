import { Link } from "@tanstack/react-router";
import { Download, Headphones, Play, Plus, Upload } from "lucide-react";
import { Can } from "@/lib/access-control/use-permissions";
import { Button } from "@/components/ui/button";
import { MergeDuplicatesButton } from "@/components/merge/merge-suggestions-dialog";

export function LeadsTopBar({
  isLoading,
  total,
  onExportCsv,
  onStartQueue,
  canProspectingMode,
  prospectingBusy,
  onStartProspectingMode,
  onCreateLead,
  selectedCount = 0,
}: {
  isLoading: boolean;
  total: number;
  onExportCsv: () => void;
  onStartQueue: () => void;
  canProspectingMode: boolean;
  prospectingBusy: boolean;
  onStartProspectingMode: () => void;
  onCreateLead: () => void;
  /** Quantidade de leads selecionados (tabela ou quadro). */
  selectedCount?: number;
}) {
  const hasSelection = selectedCount > 0;
  const selectionSuffix = hasSelection ? ` (${selectedCount.toLocaleString("pt-BR")})` : "";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Leads</h1>
        <p className="text-sm text-muted-foreground">
          {isLoading ? "Carregando…" : `${total.toLocaleString("pt-BR")} registros`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Can
          any={[
            "system.import.export.workspace",
            "techsales.leads.create.workspace",
            "techsales.leads.create.own",
          ]}
        >
          <Button variant="outline" size="sm" asChild>
            <Link to="/settings/import">
              <Upload className="mr-1.5 h-4 w-4" /> Importar HubSpot
            </Link>
          </Button>
        </Can>
        <MergeDuplicatesButton entity="leads" />
        <Can permission="techsales.leads.export.workspace">
          <Button variant="outline" size="sm" onClick={onExportCsv}>
            <Download className="mr-1.5 h-4 w-4" /> Exportar
          </Button>
        </Can>
        {/* Com seleção ativa, essas ações vivem na barra de ações em massa
            (evita duplicar o mesmo comando em dois lugares). */}
        {!hasSelection && (
          <Button
            variant="outline"
            size="sm"
            onClick={onStartQueue}
            disabled={isLoading || total === 0}
            aria-label="Iniciar fila com todos os leads do filtro atual"
            title="Percorrer todos os leads do filtro atual, um a um"
          >
            <Play className="mr-1.5 h-4 w-4" /> Iniciar fila
          </Button>
        )}
        {canProspectingMode && !hasSelection && (
          <Button
            variant="outline"
            size="sm"
            onClick={onStartProspectingMode}
            disabled={isLoading || total === 0 || prospectingBusy}
            aria-label="Modo Prospecção com os leads do filtro atual"
            title="Trabalhar os leads do filtro atual na tela de Prospecção (questionário, qualificação e timeline)"
          >
            <Headphones className="mr-1.5 h-4 w-4" />
            {prospectingBusy ? "Preparando…" : "Modo Prospecção"}
          </Button>
        )}

        <Can permission="techsales.leads.create.own">
          <Button size="sm" onClick={onCreateLead}>
            <Plus className="mr-1.5 h-4 w-4" /> Criar lead
          </Button>
        </Can>
      </div>
    </div>
  );
}
