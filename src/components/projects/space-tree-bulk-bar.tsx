import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Archive, ArchiveRestore, MoveRight, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { BulkActionBar } from "@/components/bulk-action-bar";
import { Button } from "@/components/ui/button";
import { WorkAction } from "@/components/work-action";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { deleteList, deleteSpace, updateSpace } from "@/lib/project-hierarchy.functions";
import { setProjectArchived } from "@/lib/projects/archive.functions";
import { moveProjectToSpace } from "@/lib/projects/move.functions";
import { MoveToSpaceDialog } from "./move-to-space-dialog";
import { useSpaceTreeOptimistic } from "@/hooks/use-space-tree-optimistic";
import type { SpaceTreeChange } from "@/lib/projects/space-tree-cache";
import { useSpaceTreeSelection, type SpaceTreeItem } from "./space-tree-selection";

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Barra inferior de ações em massa da árvore Espaços → Projetos → Listas.
 * Cada item passa pela mesma server function da ação individual (permissão e RLS no servidor). */
export function SpaceTreeBulkBar({ onDone }: { onDone: () => void }) {
  const { selected, clear } = useSpaceTreeSelection();
  const [busy, setBusy] = useState(false);
  const [openMove, setOpenMove] = useState(false);
  const moveProject = useServerFn(moveProjectToSpace);
  const updSpace = useServerFn(updateSpace);
  const archiveProject = useServerFn(setProjectArchived);
  const delSpace = useServerFn(deleteSpace);
  const delList = useServerFn(deleteList);
  const optimistic = useSpaceTreeOptimistic();

  const items = [...selected.values()];
  if (items.length === 0) return null;
  const spaces = items.filter((i) => i.kind === "space");
  const projects = items.filter((i) => i.kind === "project");
  const lists = items.filter((i) => i.kind === "list");
  const archivable = [...spaces, ...projects];
  const toArchive = archivable.filter((i) => !i.archived);
  const toRestore = archivable.filter((i) => i.archived);
  const movable = projects.filter((i) => !i.archived);
  const deletable = [...spaces, ...lists];
  // Gate de tela; o servidor reconfere permissão e RLS item a item.
  const archiveResource = projects.length ? "techprojects.projects" : "techprojects.spaces";
  const deleteResource = lists.length ? "techprojects.lists" : "techprojects.spaces";

  const run = async (
    targets: SpaceTreeItem[],
    action: (item: SpaceTreeItem) => Promise<unknown>,
    doneLabel: string,
    change: (item: SpaceTreeItem) => SpaceTreeChange,
  ) => {
    // Mudança na tela na hora; itens recusados pelo servidor voltam ao estado anterior.
    const undos = new Map(targets.map((t) => [t.id, optimistic(change(t))]));
    clear();
    setBusy(true);
    let ok = 0;
    const failures: string[] = [];
    for (const item of targets) {
      try {
        await action(item);
        ok += 1;
      } catch (e) {
        undos.get(item.id)?.();
        failures.push(`${item.name}: ${e instanceof Error ? e.message : "falha"}`);
      }
    }
    setBusy(false);
    if (ok) toast.success(`${plural(ok, "item", "itens")} ${doneLabel}`);
    if (failures.length)
      toast.error(`${plural(failures.length, "item não processado", "itens não processados")}`, {
        description: failures.slice(0, 5).join("\n"),
      });
    onDone();
  };

  const setArchived = (archived: boolean) => (item: SpaceTreeItem) =>
    item.kind === "space"
      ? updSpace({ data: { id: item.id, archived } })
      : archiveProject({ data: { id: item.id, archived } });

  return (
    <BulkActionBar count={items.length} onClear={clear}>
      <span className="text-xs text-muted-foreground">
        {[
          spaces.length && plural(spaces.length, "espaço", "espaços"),
          projects.length && plural(projects.length, "projeto", "projetos"),
          lists.length && plural(lists.length, "lista", "listas"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
      {movable.length > 0 && (
        <WorkAction resource="techprojects.projects" action="update">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setOpenMove(true)}>
            <MoveRight className="mr-1 h-4 w-4" /> Mover ({movable.length})
          </Button>
        </WorkAction>
      )}
      <MoveToSpaceDialog
        open={openMove}
        onOpenChange={setOpenMove}
        count={movable.length}
        onConfirm={(to) =>
          void run(
            movable,
            (item) => moveProject({ data: { id: item.id, spaceId: to } }),
            "movido(s)",
            (i) => ({ kind: "project", id: i.id, moveTo: to }),
          )
        }
      />
      {toArchive.length > 0 && (
        <WorkAction resource={archiveResource} action="update">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={async () => {
              if (
                await confirmDialog(
                  `Arquivar ${plural(toArchive.length, "item", "itens")}? Saem da visão normal e ficam somente leitura. Nada é excluído e você pode restaurar quando quiser.`,
                )
              )
                await run(toArchive, setArchived(true), "arquivado(s)", (i) => ({
                  kind: i.kind === "space" ? "space" : "project",
                  id: i.id,
                  archived: true,
                }));
            }}
          >
            <Archive className="mr-1 h-4 w-4" /> Arquivar ({toArchive.length})
          </Button>
        </WorkAction>
      )}
      {toRestore.length > 0 && (
        <WorkAction resource={archiveResource} action="update">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(toRestore, setArchived(false), "restaurado(s)", (i) => ({
                kind: i.kind === "space" ? "space" : "project",
                id: i.id,
                archived: false,
              }))
            }
          >
            <ArchiveRestore className="mr-1 h-4 w-4" /> Restaurar ({toRestore.length})
          </Button>
        </WorkAction>
      )}
      {deletable.length > 0 && (
        <WorkAction resource={deleteResource} action="delete">
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            title={projects.length ? "Projetos não são excluídos aqui; use Arquivar." : undefined}
            onClick={async () => {
              const parts = [
                spaces.length && plural(spaces.length, "espaço", "espaços"),
                lists.length && plural(lists.length, "lista", "listas"),
              ].filter(Boolean);
              const msg =
                `Excluir ${parts.join(" e ")}?` +
                (spaces.length
                  ? " Remover um espaço exclui suas pastas e listas e deixa seus projetos sem espaço."
                  : "") +
                (projects.length ? " Os projetos selecionados não serão excluídos." : "");
              if (await confirmDialog(msg))
                await run(
                  deletable,
                  (item) =>
                    item.kind === "space"
                      ? delSpace({ data: { id: item.id } })
                      : delList({ data: { id: item.id } }),
                  "excluído(s)",
                  (i) => ({ kind: i.kind === "space" ? "space" : "list", id: i.id, deleted: true }),
                );
            }}
          >
            <Trash2 className="mr-1 h-4 w-4" /> Excluir ({deletable.length})
          </Button>
        </WorkAction>
      )}
    </BulkActionBar>
  );
}
