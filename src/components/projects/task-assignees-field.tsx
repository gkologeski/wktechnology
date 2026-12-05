import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, ChevronDown, Loader2, Users2 } from "lucide-react";
import { toast } from "sonner";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";
import { useWorkRecordCapability } from "@/components/work-action";
import { updateTaskAssignees } from "@/lib/project-tasks-advanced.functions";
import { TASK_QUERY_KEYS } from "@/components/projects/task-query-keys";

export function TaskAssigneesField({
  task,
  disabled = false,
  compact = false,
}: {
  task: { id: string; assignee_id?: string | null; assignee_ids?: string[] | null };
  disabled?: boolean;
  compact?: boolean;
}) {
  const members = useWorkspaceMembers();
  const capability = useWorkRecordCapability("techprojects.tasks", task.id);
  const updateFn = useServerFn(updateTaskAssignees);
  const qc = useQueryClient();
  const initialIds = Array.from(
    new Set([task.assignee_id, ...(task.assignee_ids ?? [])].filter(Boolean)),
  ) as string[];
  const [selected, setSelected] = useState<string[]>(initialIds);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  const mutation = useMutation({
    mutationFn: (assigneeIds: string[]) => updateFn({ data: { taskId: task.id, assigneeIds } }),
    onSuccess: () => {
      toast.success("Responsáveis atualizados");
      TASK_QUERY_KEYS.forEach((key) => void qc.invalidateQueries({ queryKey: [...key] }));
      setOpen(false);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const activeMembers = (members.data ?? []).filter((member) => {
    const name = member.full_name?.trim() || "Sem nome";
    return name.toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR"));
  });
  const inactiveSelected = (members.allMembers ?? []).filter(
    (member) =>
      member.status === "inactive" &&
      selected.includes(member.user_id) &&
      !(members.data ?? []).some((active) => active.user_id === member.user_id),
  );
  const summary = selected.length
    ? selected
        .slice(0, 2)
        .map((id) => members.nameFor(id))
        .join(", ") + (selected.length > 2 ? ` +${selected.length - 2}` : "")
    : "Sem responsável";

  function toggle(userId: string, checked: boolean) {
    setSelected((current) =>
      checked ? [...current, userId] : current.filter((id) => id !== userId),
    );
  }

  return (
    <div className="space-y-1.5">
      <Label className={compact ? "sr-only" : undefined} htmlFor={`task-${task.id}-assignees`}>
        Responsáveis
      </Label>
      <DropdownMenu
        open={open}
        onOpenChange={(value) => {
          if (value) setSelected(initialIds);
          setOpen(value);
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            id={`task-${task.id}-assignees`}
            type="button"
            variant="outline"
            className="h-auto min-h-10 w-full justify-between gap-2 px-3 py-2 text-left font-normal"
            disabled={disabled || !capability.can_assign || members.isLoading || mutation.isPending}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="flex -space-x-1.5" aria-hidden="true">
                {selected.slice(0, 3).map((id) => (
                  <Avatar key={id} className="h-6 w-6 border bg-background">
                    <AvatarFallback className="text-[9px]">
                      {members.initialsFor(id)}
                    </AvatarFallback>
                  </Avatar>
                ))}
              </span>
              <span className="truncate">
                {open
                  ? summary
                  : initialIds.length
                    ? initialIds.map((id) => members.nameFor(id)).join(", ")
                    : "Sem responsável"}
              </span>
            </span>
            {mutation.isPending ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80 p-0">
          <div className="p-2">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => event.stopPropagation()}
              placeholder="Buscar membro ativo…"
              aria-label="Buscar responsável"
            />
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
            <Users2 className="h-3.5 w-3.5" /> O primeiro selecionado é o responsável principal
          </DropdownMenuLabel>
          <div className="max-h-64 overflow-y-auto p-1">
            {inactiveSelected.map((member) => (
              <DropdownMenuCheckboxItem
                key={member.user_id}
                checked
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) => toggle(member.user_id, checked === true)}
              >
                {member.full_name?.trim() || "Sem nome"} (inativo)
              </DropdownMenuCheckboxItem>
            ))}
            {activeMembers.map((member) => (
              <DropdownMenuCheckboxItem
                key={member.user_id}
                checked={selected.includes(member.user_id)}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) => toggle(member.user_id, checked === true)}
              >
                <span className="truncate">{member.full_name?.trim() || "Sem nome"}</span>
                {selected[0] === member.user_id && (
                  <Check className="ml-auto h-3.5 w-3.5 text-primary" aria-label="Principal" />
                )}
              </DropdownMenuCheckboxItem>
            ))}
            {!members.isLoading && activeMembers.length === 0 && (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                Nenhum membro encontrado.
              </p>
            )}
          </div>
          {members.isError && (
            <p className="px-3 py-2 text-xs text-destructive" role="alert">
              Não foi possível carregar os membros.
            </p>
          )}
          <DropdownMenuSeparator />
          <div className="flex justify-end gap-2 p-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelected(initialIds);
                setOpen(false);
              }}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate(selected)}
            >
              Salvar responsáveis
            </Button>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
