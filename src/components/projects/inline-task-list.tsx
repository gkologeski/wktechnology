import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import { IsoDatePicker } from "@/components/iso-date-picker";
import { WorkAction, useWorkRecordCapability } from "@/components/work-action";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { TaskAssigneesField } from "./task-assignees-field";
import { TaskTimerButton } from "./task-timer-button";
import { TASK_QUERY_KEYS } from "./task-query-keys";
import { type TaskLite } from "./task-details-sheet";
import { createListTask, moveTaskStatus, deleteListTask } from "@/lib/project-hierarchy.functions";
import { updateTask } from "@/lib/projects.functions";
import { taskStatusGroups } from "@/lib/projects/task-status-groups";
import { parseEstimatedHours } from "@/lib/projects/list-experience";

type Status = { id: string; name: string; category: "todo" | "doing" | "done" };
type Task = TaskLite & {
  custom_status_id: string | null;
  due_at: string | null;
  estimated_hours: number | null;
  priority: "low" | "normal" | "high" | "urgent";
};
const priorities = { low: "Baixa", normal: "Normal", high: "Alta", urgent: "Urgente" } as const;

export function InlineTaskList({
  tasks,
  statuses,
  listId,
  hasProject,
  grouped = true,
  onChanged,
  onOpen,
}: {
  tasks: Task[];
  statuses: Status[];
  listId: string;
  hasProject: boolean;
  grouped?: boolean;
  onChanged: () => void;
  onOpen: (task: Task) => void;
}) {
  const groups = taskStatusGroups(statuses, tasks);
  if (!grouped)
    return (
      <TaskGroup
        name="Todas as tarefas"
        tasks={tasks}
        statuses={statuses}
        listId={listId}
        hasProject={hasProject}
        onChanged={onChanged}
        onOpen={onOpen}
      />
    );
  return (
    <div className="space-y-5">
      {statuses.map((status) => (
        <TaskGroup
          key={status.id}
          name={status.name}
          statusId={status.id}
          tasks={groups.byStatus.get(status.id) ?? []}
          statuses={statuses}
          listId={listId}
          hasProject={hasProject}
          onChanged={onChanged}
          onOpen={onOpen}
        />
      ))}
      {(groups.unclassified.length > 0 || statuses.length === 0) && (
        <TaskGroup
          name="Sem status da lista"
          tasks={groups.unclassified}
          statuses={statuses}
          listId={listId}
          hasProject={hasProject}
          onChanged={onChanged}
          onOpen={onOpen}
        />
      )}
    </div>
  );
}

function TaskGroup({
  name,
  statusId,
  tasks,
  statuses,
  listId,
  hasProject,
  onChanged,
  onOpen,
}: {
  name: string;
  statusId?: string;
  tasks: Task[];
  statuses: Status[];
  listId: string;
  hasProject: boolean;
  onChanged: () => void;
  onOpen: (task: Task) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [title, setTitle] = useState("");
  const create = useServerFn(createListTask);
  const mutation = useMutation({
    mutationFn: () =>
      create({ data: { listId, title: title.trim(), customStatusId: statusId ?? null } }),
    onSuccess: () => {
      setTitle("");
      onChanged();
      toast.success("Tarefa criada");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return (
    <section aria-label={name} className="min-w-0">
      <Button
        variant="ghost"
        className="mb-2 gap-2 px-0 hover:bg-transparent"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((value) => !value)}
      >
        {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        {name}
        <Badge variant="secondary">{tasks.length}</Badge>
      </Button>
      {!collapsed && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-60">Tarefa</TableHead>
                <TableHead className="min-w-40">Status</TableHead>
                <TableHead className="min-w-52">Responsáveis</TableHead>
                <TableHead className="min-w-36">Prazo</TableHead>
                <TableHead className="min-w-32">Prioridade</TableHead>
                <TableHead className="min-w-24">Estimativa (h)</TableHead>
                <TableHead>Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasks.map((task) => (
                <InlineTaskRow
                  key={task.id}
                  task={task}
                  statuses={statuses}
                  onChanged={onChanged}
                  onOpen={() => onOpen(task)}
                />
              ))}
              {tasks.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-muted-foreground">
                    Nenhuma tarefa neste grupo.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          <WorkAction resource="techprojects.tasks" action="create">
            <form
              className="flex items-center gap-2 py-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (title.trim() && !mutation.isPending) mutation.mutate();
              }}
            >
              <Plus className="h-4 w-4 shrink-0 text-muted-foreground" />
              <Input
                aria-label={`Nova tarefa em ${name}`}
                placeholder="Adicionar tarefa…"
                value={title}
                disabled={!hasProject || mutation.isPending}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setTitle("");
                }}
              />
              <Button
                type="submit"
                size="sm"
                disabled={!hasProject || !title.trim() || mutation.isPending}
              >
                {mutation.isPending ? "Salvando…" : "Adicionar"}
              </Button>
            </form>
          </WorkAction>
        </>
      )}
    </section>
  );
}

function InlineTaskRow({
  task,
  statuses,
  onChanged,
  onOpen,
}: {
  task: Task;
  statuses: Status[];
  onChanged: () => void;
  onOpen: () => void;
}) {
  const capability = useWorkRecordCapability("techprojects.tasks", task.id);
  const qc = useQueryClient();
  const update = useServerFn(updateTask);
  const move = useServerFn(moveTaskStatus);
  const remove = useServerFn(deleteListTask);
  const [title, setTitle] = useState(task.title);
  const [hours, setHours] = useState(
    task.estimated_hours == null ? "" : String(task.estimated_hours),
  );
  const changed = () => {
    onChanged();
    TASK_QUERY_KEYS.forEach((key) => void qc.invalidateQueries({ queryKey: [...key] }));
  };
  const mutation = useMutation({
    mutationFn: (patch: {
      title?: string;
      priority?: keyof typeof priorities;
      due_at?: string | null;
      estimated_hours?: number | null;
    }) => update({ data: { id: task.id, patch } }),
    onSuccess: changed,
    onError: (error: Error) => {
      setTitle(task.title);
      setHours(task.estimated_hours == null ? "" : String(task.estimated_hours));
      toast.error(error.message);
    },
  });
  const statusMutation = useMutation({
    mutationFn: (customStatusId: string) => move({ data: { taskId: task.id, customStatusId } }),
    onSuccess: changed,
    onError: (error: Error) => toast.error(error.message),
  });
  const deleteMutation = useMutation({
    mutationFn: () => remove({ data: { id: task.id } }),
    onSuccess: changed,
    onError: (error: Error) => toast.error(error.message),
  });
  const disabled = !capability.can_update || mutation.isPending;
  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Abrir tarefa ${task.title}`}
            title="Abrir tarefa"
            onClick={onOpen}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Input
            className="min-w-40 border-transparent bg-transparent"
            aria-label={`Título de ${task.title}`}
            value={title}
            disabled={disabled}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => {
              const value = title.trim();
              if (!value) setTitle(task.title);
              else if (value !== task.title) mutation.mutate({ title: value });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") setTitle(task.title);
            }}
          />
        </div>
      </TableCell>
      <TableCell>
        <Select
          value={task.custom_status_id ?? ""}
          disabled={disabled || statusMutation.isPending}
          onValueChange={(value) => statusMutation.mutate(value)}
        >
          <SelectTrigger aria-label={`Status de ${task.title}`}>
            <SelectValue placeholder="Sem status" />
          </SelectTrigger>
          <SelectContent>
            {statuses.map((status) => (
              <SelectItem key={status.id} value={status.id}>
                {status.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        <TaskAssigneesField task={task} compact disabled={!capability.can_assign} />
      </TableCell>
      <TableCell>
        <IsoDatePicker
          ariaLabel={`Prazo de ${task.title}`}
          value={task.due_at ?? null}
          disabled={disabled}
          onChange={(value) => mutation.mutate({ due_at: value })}
        />
      </TableCell>
      <TableCell>
        <Select
          value={task.priority ?? "normal"}
          disabled={disabled}
          onValueChange={(value) => mutation.mutate({ priority: value as keyof typeof priorities })}
        >
          <SelectTrigger aria-label={`Prioridade de ${task.title}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(priorities).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        <Input
          aria-label={`Estimativa de ${task.title}`}
          inputMode="decimal"
          value={hours}
          disabled={disabled}
          onChange={(event) => setHours(event.target.value)}
          onBlur={() => {
            try {
              const value = parseEstimatedHours(hours);
              if (value !== (task.estimated_hours == null ? null : Number(task.estimated_hours)))
                mutation.mutate({ estimated_hours: value });
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Estimativa inválida");
            }
          }}
        />
      </TableCell>
      <TableCell>
        <div className="flex gap-1">
          <TaskTimerButton task={task} compact />
          <WorkAction resource="techprojects.tasks" action="delete" id={task.id}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remover tarefa ${task.title}`}
              disabled={deleteMutation.isPending}
              onClick={async () => {
                if (await confirmDialog("Remover tarefa?")) deleteMutation.mutate();
              }}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </WorkAction>
        </div>
      </TableCell>
    </TableRow>
  );
}
