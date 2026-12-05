import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ListTodo, Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CreateProjectTaskDialog } from "@/components/projects/create-project-task-dialog";
import { TASK_STATUS_LABEL } from "@/components/projects/task-core-fields";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { listTaskSubtasks } from "@/lib/project-tasks-advanced.functions";
import { formatCompactDate } from "@/lib/format/compact-date";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";

export type Subtask = {
  id: string;
  title: string;
  status: string;
  priority: "low" | "normal" | "high" | "urgent";
  due_at: string | null;
  estimated_hours: number | null;
  assignee_id: string | null;
  assignee_ids: string[] | null;
  parent_task_id: string | null;
  project_id: string;
  list_id: string | null;
  custom_status_id: string | null;
};

export function TaskSubtasksSection({
  task,
  onOpenTask,
}: {
  task: { id: string; list_id?: string | null };
  onOpenTask: (task: Subtask) => void;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const permissions = usePermissions();
  const members = useWorkspaceMembers();
  const listFn = useServerFn(listTaskSubtasks);
  const qc = useQueryClient();
  const queryKey = ["project-task-subtasks", task.id];
  const query = useQuery({
    queryKey,
    queryFn: () => listFn({ data: { taskId: task.id } }),
  });
  const subtasks = (query.data ?? []) as Subtask[];
  const done = subtasks.filter((item) => item.status === "done").length;
  const canCreate =
    !permissions.isLoading &&
    !permissions.isError &&
    !readViewAs()?.readOnly &&
    permissions.canAny([
      "techprojects.tasks.create.own",
      "techprojects.tasks.create.team",
      "techprojects.tasks.create.workspace",
    ]);

  return (
    <section className="space-y-4" aria-label="Subtarefas">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ListTodo className="h-4 w-4 text-muted-foreground" /> Subtarefas
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {subtasks.length
              ? `${done} de ${subtasks.length} concluídas`
              : "Divida o trabalho em entregas menores."}
          </p>
        </div>
        {canCreate && task.list_id && (
          <Button size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> Nova subtarefa
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <div className="space-y-2" role="status" aria-label="Carregando subtarefas">
          {[0, 1, 2].map((item) => (
            <div key={item} className="h-14 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : query.isError ? (
        <div className="rounded-lg border border-destructive/30 p-4" role="alert">
          <p className="text-sm text-destructive">Não foi possível carregar as subtarefas.</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => void query.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : subtasks.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center">
          <ListTodo className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">Nenhuma subtarefa</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {task.list_id
              ? "Crie uma subtarefa para detalhar esta entrega."
              : "Vincule a tarefa principal a uma lista para criar subtarefas."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {subtasks.map((subtask) => {
            const assignees = Array.from(
              new Set([subtask.assignee_id, ...(subtask.assignee_ids ?? [])].filter(Boolean)),
            ) as string[];
            return (
              <button
                key={subtask.id}
                type="button"
                className="w-full rounded-lg border bg-card p-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onOpenTask(subtask)}
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{subtask.title}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {assignees.length
                        ? assignees.map((id) => members.nameFor(id)).join(", ")
                        : "Sem responsável"}
                      {subtask.due_at && ` · ${formatCompactDate(subtask.due_at)}`}
                    </span>
                  </span>
                  <Badge variant="outline" className="shrink-0">
                    {TASK_STATUS_LABEL[subtask.status] ?? subtask.status}
                  </Badge>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {task.list_id && (
        <CreateProjectTaskDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          fixedListId={task.list_id}
          parentTaskId={task.id}
          onCreated={() => void qc.invalidateQueries({ queryKey })}
        />
      )}
    </section>
  );
}
