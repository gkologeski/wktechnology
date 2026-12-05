import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createList, listSpaceTree } from "@/lib/project-hierarchy.functions";
import { listProjects } from "@/lib/projects.functions";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";

export function CreateProjectListDialog({
  open,
  onOpenChange,
  fixedSpaceId,
  fixedFolderId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fixedSpaceId?: string;
  fixedFolderId?: string | null;
  onCreated?: (listId: string) => void;
}) {
  const [name, setName] = useState("");
  const [destination, setDestination] = useState("");
  const [projectId, setProjectId] = useState("");
  const createFn = useServerFn(createList);
  const treeFn = useServerFn(listSpaceTree);
  const projectsFn = useServerFn(listProjects);
  const qc = useQueryClient();
  const permissions = usePermissions();
  const allowed =
    !permissions.isLoading &&
    !permissions.isError &&
    Boolean(permissions.workspaceId) &&
    !readViewAs()?.readOnly &&
    permissions.canAny([
      "techprojects.lists.create.own",
      "techprojects.lists.create.team",
      "techprojects.lists.create.workspace",
    ]);

  const treeQuery = useQuery({
    queryKey: ["project-space-tree", permissions.workspaceId, "create-list"],
    queryFn: () => treeFn({ data: {} as never }),
    enabled: open && !fixedSpaceId && allowed,
  });
  const projectsQuery = useQuery({
    queryKey: ["projects", permissions.workspaceId, "picker"],
    queryFn: () => projectsFn({ data: {} }),
    enabled: open && allowed,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!open) {
      setName("");
      setDestination("");
      setProjectId("");
    }
  }, [open]);

  const destinationOptions = useMemo(() => {
    const spaces = treeQuery.data?.spaces ?? [];
    const folders = treeQuery.data?.folders ?? [];
    return spaces.flatMap((space) => [
      {
        value: `space:${space.id}`,
        label: space.name,
        spaceId: space.id,
        folderId: null as string | null,
      },
      ...folders
        .filter((folder) => folder.space_id === space.id)
        .map((folder) => ({
          value: `folder:${folder.id}`,
          label: `${space.name} / ${folder.name}`,
          spaceId: space.id,
          folderId: folder.id as string | null,
        })),
    ]);
  }, [treeQuery.data]);

  const mutation = useMutation({
    mutationFn: async () => {
      const selected = destinationOptions.find((option) => option.value === destination);
      const spaceId = fixedSpaceId ?? selected?.spaceId;
      if (!spaceId) throw new Error("Escolha o espaço da lista.");
      return createFn({
        data: {
          spaceId,
          folderId: fixedSpaceId ? (fixedFolderId ?? null) : (selected?.folderId ?? null),
          name: name.trim(),
          projectId: projectId || null,
        },
      });
    },
    onSuccess: (row) => {
      toast.success("Lista criada");
      onOpenChange(false);
      void qc.invalidateQueries({ queryKey: ["project-space-tree"] });
      onCreated?.(row.id);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const invalidDestination = !fixedSpaceId && !destination;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nova lista</DialogTitle>
          <DialogDescription>
            Organize as tarefas em um espaço e, se desejar, vincule um projeto.
          </DialogDescription>
        </DialogHeader>
        {!allowed ? (
          <p className="text-sm text-muted-foreground" role="alert">
            Você não tem permissão para criar listas neste workspace.
          </p>
        ) : (
          <div className="grid gap-4">
            {!fixedSpaceId && (
              <div className="grid gap-2">
                <Label htmlFor="new-list-destination">Espaço ou pasta</Label>
                <Select value={destination} onValueChange={setDestination}>
                  <SelectTrigger id="new-list-destination" aria-label="Espaço ou pasta">
                    <SelectValue
                      placeholder={
                        treeQuery.isLoading ? "Carregando espaços…" : "Selecione o destino"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {destinationOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {treeQuery.isError && (
                  <p className="text-xs text-destructive" role="alert">
                    Não foi possível carregar os espaços. Reabra a janela para tentar novamente.
                  </p>
                )}
                {!treeQuery.isLoading && !treeQuery.isError && destinationOptions.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    Nenhum espaço disponível. Crie um espaço antes de criar a lista.
                  </p>
                )}
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="new-list-name">Nome</Label>
              <Input
                id="new-list-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ex.: Backlog do produto"
                autoFocus
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="new-list-project">Projeto vinculado (opcional)</Label>
              <Select
                value={projectId || "__none"}
                onValueChange={(value) => setProjectId(value === "__none" ? "" : value)}
              >
                <SelectTrigger id="new-list-project" aria-label="Projeto vinculado">
                  <SelectValue placeholder="Sem projeto" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">Sem projeto</SelectItem>
                  {(projectsQuery.data ?? []).map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                O projeto é necessário para criar tarefas; você também pode vinculá-lo depois.
              </p>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            disabled={!allowed || !name.trim() || invalidDestination || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? "Criando…" : "Criar lista"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
