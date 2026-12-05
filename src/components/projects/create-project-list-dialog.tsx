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
  fixedProjectId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fixedSpaceId?: string;
  fixedFolderId?: string | null;
  fixedProjectId?: string;
  onCreated?: (listId: string) => void;
}) {
  const [name, setName] = useState("");
  const [folderId, setFolderId] = useState("");
  const [projectId, setProjectId] = useState(fixedProjectId ?? "");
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
    enabled: open && allowed,
  });
  const projectsQuery = useQuery({
    queryKey: ["projects", permissions.workspaceId, "picker"],
    queryFn: () => projectsFn({ data: { all: true } }),
    enabled: open && allowed && !fixedProjectId,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!open) {
      setName("");
      setFolderId("");
      setProjectId(fixedProjectId ?? "");
    } else if (fixedProjectId) {
      setProjectId(fixedProjectId);
    }
  }, [open, fixedProjectId]);

  const availableProjects = useMemo(() => {
    const fromList = (projectsQuery.data ?? []) as Array<{
      id: string;
      name: string;
      space_id?: string | null;
      project_spaces?: { id: string; name: string } | null;
    }>;
    const fromTree = (treeQuery.data?.projects ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      space_id: p.space_id,
      project_spaces: (treeQuery.data?.spaces ?? []).find((s) => s.id === p.space_id) ?? null,
    }));
    const merged = fromList.length > 0 ? fromList : fromTree;
    const filtered = fixedSpaceId
      ? merged.filter((project) => project.space_id === fixedSpaceId)
      : merged;
    return [...filtered].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [projectsQuery.data, treeQuery.data, fixedSpaceId]);

  const selectedProjectId = fixedProjectId ?? projectId;
  const selectedProject = useMemo(() => {
    const match =
      availableProjects.find((p) => p.id === selectedProjectId) ??
      (treeQuery.data?.projects ?? []).find((p) => p.id === selectedProjectId);
    return match ?? null;
  }, [availableProjects, treeQuery.data, selectedProjectId]);
  const resolvedSpaceId = fixedSpaceId ?? selectedProject?.space_id ?? undefined;
  const resolvedSpaceName = useMemo(() => {
    if (!resolvedSpaceId) return null;
    return (treeQuery.data?.spaces ?? []).find((s) => s.id === resolvedSpaceId)?.name ?? null;
  }, [treeQuery.data, resolvedSpaceId]);
  const availableFolders = useMemo(() => {
    if (!resolvedSpaceId || fixedFolderId !== undefined) return [];
    return (treeQuery.data?.folders ?? []).filter((f) => f.space_id === resolvedSpaceId);
  }, [treeQuery.data, resolvedSpaceId, fixedFolderId]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!selectedProjectId) throw new Error("Escolha o projeto da lista.");
      return createFn({
        data: {
          ...(resolvedSpaceId ? { spaceId: resolvedSpaceId } : {}),
          folderId: fixedFolderId !== undefined ? fixedFolderId : folderId || null,
          name: name.trim(),
          projectId: selectedProjectId,
        },
      });
    },
    onSuccess: (row) => {
      toast.success("Lista criada");
      onOpenChange(false);
      void qc.invalidateQueries({ queryKey: ["project-space-tree"] });
      void qc.invalidateQueries({ queryKey: ["project-lists"] });
      onCreated?.(row.id);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const invalidProject = !selectedProjectId;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nova lista</DialogTitle>
          <DialogDescription>
            Toda lista pertence a um projeto e herda automaticamente o espaço dele.
          </DialogDescription>
        </DialogHeader>
        {!allowed ? (
          <p className="text-sm text-muted-foreground" role="alert">
            Você não tem permissão para criar listas neste workspace.
          </p>
        ) : (
          <div className="grid gap-4">
            {!fixedProjectId && (
              <div className="grid gap-2">
                <Label htmlFor="new-list-project">Projeto</Label>
                <Select
                  value={projectId}
                  onValueChange={(value) => {
                    setProjectId(value);
                    setFolderId("");
                  }}
                >
                  <SelectTrigger id="new-list-project" aria-label="Projeto da lista">
                    <SelectValue
                      placeholder={
                        projectsQuery.isLoading ? "Carregando projetos…" : "Selecione o projeto"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {availableProjects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {projectsQuery.isError && (
                  <p className="text-xs text-destructive" role="alert">
                    Não foi possível carregar os projetos. Reabra a janela para tentar novamente.
                  </p>
                )}
                {!projectsQuery.isLoading &&
                  !projectsQuery.isError &&
                  availableProjects.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      Nenhum projeto disponível. Crie um projeto antes de criar a lista.
                    </p>
                  )}
              </div>
            )}
            {resolvedSpaceName && (
              <p className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                Espaço do projeto: <strong className="text-foreground">{resolvedSpaceName}</strong>
              </p>
            )}
            <div className="grid gap-2">
              <Label htmlFor="new-list-name">Nome da lista</Label>
              <Input
                id="new-list-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ex.: Backlog do produto"
                autoFocus
              />
            </div>
            {availableFolders.length > 0 && (
              <div className="grid gap-2">
                <Label htmlFor="new-list-folder">Pasta (opcional)</Label>
                <Select
                  value={folderId || "__none"}
                  onValueChange={(value) => setFolderId(value === "__none" ? "" : value)}
                >
                  <SelectTrigger id="new-list-folder" aria-label="Pasta opcional">
                    <SelectValue placeholder="Sem pasta" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Sem pasta</SelectItem>
                    {availableFolders.map((folder) => (
                      <SelectItem key={folder.id} value={folder.id}>
                        {folder.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            disabled={!allowed || !name.trim() || invalidProject || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? "Criando…" : "Criar lista"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
