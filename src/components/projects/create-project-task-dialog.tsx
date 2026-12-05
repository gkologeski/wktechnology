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
import { createListTask, getList, listSpaceTree } from "@/lib/project-hierarchy.functions";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";

type TaskStatus = {
  id: string;
  name: string;
  is_default: boolean;
};

export function CreateProjectTaskDialog({
  open,
  onOpenChange,
  fixedListId,
  fixedStatuses,
  parentTaskId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fixedListId?: string;
  fixedStatuses?: TaskStatus[];
  parentTaskId?: string;
  onCreated?: () => void;
}) {
  const [title, setTitle] = useState("");
  const [listId, setListId] = useState("");
  const [statusId, setStatusId] = useState("");
  const [priority, setPriority] = useState<"low" | "normal" | "high" | "urgent">("normal");
  const createFn = useServerFn(createListTask);
  const treeFn = useServerFn(listSpaceTree);
  const getListFn = useServerFn(getList);
  const qc = useQueryClient();
  const permissions = usePermissions();
  const allowed =
    !permissions.isLoading &&
    !permissions.isError &&
    Boolean(permissions.workspaceId) &&
    !readViewAs()?.readOnly &&
    permissions.canAny([
      "techprojects.tasks.create.own",
      "techprojects.tasks.create.team",
      "techprojects.tasks.create.workspace",
    ]);
  const selectedListId = fixedListId ?? listId;

  const treeQuery = useQuery({
    queryKey: ["project-space-tree", permissions.workspaceId, "create-task"],
    queryFn: () => treeFn({ data: {} as never }),
    enabled: open && !fixedListId && allowed,
  });
  const listQuery = useQuery({
    queryKey: ["project-list", selectedListId, "create-task"],
    queryFn: () => getListFn({ data: { id: selectedListId } }),
    enabled: open && Boolean(selectedListId) && !fixedStatuses && allowed,
  });
  const statuses = useMemo(
    () => fixedStatuses ?? ((listQuery.data?.statuses ?? []) as TaskStatus[]),
    [fixedStatuses, listQuery.data],
  );
  const listOptions = useMemo(
    () =>
      (treeQuery.data?.lists ?? [])
        .filter((list) => list.project_id && list.projects)
        .map((list) => ({
          id: list.id,
          name: `${list.projects?.name ?? "Projeto"} / ${list.name}`,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    [treeQuery.data],
  );

  useEffect(() => {
    if (!open) {
      setTitle("");
      setListId("");
      setStatusId("");
      setPriority("normal");
    }
  }, [open]);

  useEffect(() => {
    if (!open || statusId) return;
    const defaultStatus = statuses.find((status) => status.is_default) ?? statuses[0];
    if (defaultStatus) setStatusId(defaultStatus.id);
  }, [open, statusId, statuses]);

  useEffect(() => {
    setStatusId("");
  }, [selectedListId]);

  const mutation = useMutation({
    mutationFn: () =>
      createFn({
        data: {
          listId: selectedListId,
          title: title.trim(),
          priority,
          customStatusId: statusId || null,
          parentTaskId: parentTaskId ?? null,
        },
      }),
    onSuccess: () => {
      toast.success("Tarefa criada");
      onOpenChange(false);
      void qc.invalidateQueries({ queryKey: ["project_tasks"] });
      void qc.invalidateQueries({ queryKey: ["project-list", selectedListId] });
      onCreated?.();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{parentTaskId ? "Nova subtarefa" : "Nova tarefa"}</DialogTitle>
          <DialogDescription>
            {parentTaskId
              ? "A subtarefa usa a mesma lista e o mesmo projeto da tarefa principal."
              : "Escolha uma lista vinculada a um projeto e descreva o trabalho."}
          </DialogDescription>
        </DialogHeader>
        {!allowed ? (
          <p className="text-sm text-muted-foreground" role="alert">
            Você não tem permissão para criar tarefas neste workspace.
          </p>
        ) : (
          <div className="grid gap-4">
            {!fixedListId && (
              <div className="grid gap-2">
                <Label htmlFor="new-task-list">Lista</Label>
                <Select value={listId} onValueChange={setListId}>
                  <SelectTrigger id="new-task-list" aria-label="Lista da tarefa">
                    <SelectValue
                      placeholder={treeQuery.isLoading ? "Carregando listas…" : "Selecione a lista"}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {listOptions.map((list) => (
                      <SelectItem key={list.id} value={list.id}>
                        {list.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!treeQuery.isLoading && !treeQuery.isError && listOptions.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    Nenhuma lista com projeto visível. Crie ou vincule uma lista antes da tarefa.
                  </p>
                )}
                {treeQuery.isError && (
                  <p className="text-xs text-destructive" role="alert">
                    Não foi possível carregar as listas. Reabra a janela para tentar novamente.
                  </p>
                )}
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="new-task-title">Título</Label>
              <Input
                id="new-task-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Ex.: Revisar aceite do cliente"
                autoFocus
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="new-task-status">Status</Label>
                <Select
                  value={statusId}
                  onValueChange={setStatusId}
                  disabled={!selectedListId || listQuery.isLoading}
                >
                  <SelectTrigger id="new-task-status" aria-label="Status da tarefa">
                    <SelectValue
                      placeholder={listQuery.isLoading ? "Carregando…" : "Status inicial"}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {statuses.map((status) => (
                      <SelectItem key={status.id} value={status.id}>
                        {status.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="new-task-priority">Prioridade</Label>
                <Select
                  value={priority}
                  onValueChange={(value) => setPriority(value as typeof priority)}
                >
                  <SelectTrigger id="new-task-priority" aria-label="Prioridade da tarefa">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Baixa</SelectItem>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="high">Alta</SelectItem>
                    <SelectItem value="urgent">Urgente</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            disabled={!allowed || !title.trim() || !selectedListId || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? "Criando…" : parentTaskId ? "Criar subtarefa" : "Criar tarefa"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
