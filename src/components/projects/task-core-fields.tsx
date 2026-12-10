import { getTaskStatusReferences } from "@/lib/projects/project-detail.functions";
import { useReferenceIdentity } from "./project-reference-picker";
// Campos principais da tarefa; toda gravação passa pelas ações autenticadas existentes.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { useWorkRecordCapability } from "@/components/work-action";
import { updateTask } from "@/lib/projects.functions";
import { moveTaskStatus } from "@/lib/project-hierarchy.functions";
import { TaskAssigneesField } from "@/components/projects/task-assignees-field";
import { TASK_QUERY_KEYS } from "@/components/projects/task-query-keys";

export { TASK_QUERY_KEYS } from "@/components/projects/task-query-keys";

export const TASK_STATUS_LABEL: Record<string, string> = {
  todo: "A fazer",
  doing: "Em execução",
  review: "Em revisão",
  done: "Concluída",
};

export const TASK_PRIORITY_LABEL: Record<string, string> = {
  low: "Baixa",
  normal: "Normal",
  high: "Alta",
  urgent: "Urgente",
};

type TaskStatus = "todo" | "doing" | "review" | "done";
type TaskPriority = "low" | "normal" | "high" | "urgent";

export type TaskCoreValues = {
  id: string;
  title: string;
  description?: string | null;
  status?: string | null;
  custom_status_id?: string | null;
  priority?: string | null;
  assignee_id?: string | null;
  assignee_ids?: string[] | null;
  due_at?: string | null;
  estimated_hours?: number | string | null;
  list_id?: string | null;
  projects?: { id: string; name: string } | null;
};

type Patch = {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assignee_id?: string | null;
  due_at?: string | null;
  estimated_hours?: number | null;
};

type CustomStatus = { id: string; name: string; sort_order: number };

export function TaskCoreFields({ task }: { task: TaskCoreValues }) {
  const capability = useWorkRecordCapability("techprojects.tasks", task.id);
  const canEdit = capability.can_update;
  const qc = useQueryClient();
  const updateFn = useServerFn(updateTask);
  const moveStatusFn = useServerFn(moveTaskStatus);
  const references = useServerFn(getTaskStatusReferences);
  const { identity } = useReferenceIdentity();
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [hours, setHours] = useState(
    task.estimated_hours == null ? "" : String(task.estimated_hours),
  );

  const listQuery = useQuery({
    queryKey: ["task-status-references", identity, task.id, task.list_id],
    queryFn: () => references({ data: { taskId: task.id } }),
    enabled: Boolean(task.list_id),
  });
  const customStatuses = ((listQuery.data?.statuses ?? []) as CustomStatus[]).sort(
    (a, b) => a.sort_order - b.sort_order,
  );
  const invalidate = () => {
    TASK_QUERY_KEYS.forEach((key) => void qc.invalidateQueries({ queryKey: [...key] }));
  };
  const m = useMutation({
    mutationFn: (patch: Patch) => updateFn({ data: { id: task.id, patch } }),
    onSuccess: () => {
      toast.success("Tarefa atualizada");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message || "Não foi possível atualizar a tarefa."),
  });
  const statusMutation = useMutation({
    mutationFn: (customStatusId: string) =>
      moveStatusFn({ data: { taskId: task.id, customStatusId } }),
    onSuccess: () => {
      toast.success("Status atualizado");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const save = (patch: Patch) => {
    if (canEdit) m.mutate(patch);
  };
  const saveTitle = () => {
    const next = title.trim();
    if (!next) {
      setTitle(task.title);
      toast.error("O título não pode ficar vazio.");
      return;
    }
    if (next !== task.title) save({ title: next });
  };
  const saveDescription = () => {
    const next = description.trim() ? description : null;
    if ((next ?? "") !== (task.description ?? "")) save({ description: next });
  };
  const saveHours = () => {
    const raw = hours.trim().replace(",", ".");
    const next = raw === "" ? null : Number(raw);
    if (next != null && (!Number.isFinite(next) || next < 0)) {
      toast.error("Informe um número de horas válido.");
      setHours(task.estimated_hours == null ? "" : String(task.estimated_hours));
      return;
    }
    const current = task.estimated_hours == null ? null : Number(task.estimated_hours);
    if (next !== current) save({ estimated_hours: next });
  };

  const statusKnown = !!task.status && task.status in TASK_STATUS_LABEL;
  const fieldId = (name: string) => `task-${task.id}-${name}`;

  return (
    <section className="space-y-4" aria-label="Dados da tarefa">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Dados da tarefa
        </div>
        {(m.isPending || statusMutation.isPending) && (
          <span className="text-xs text-muted-foreground" role="status">
            Salvando…
          </span>
        )}
      </div>

      {!canEdit && (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          {capability.can_view
            ? "Você pode consultar esta tarefa, mas não tem permissão para alterá-la."
            : "Verificando permissão para editar esta tarefa…"}
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={fieldId("title")}>Título</Label>
        <Input
          id={fieldId("title")}
          value={title}
          disabled={!canEdit}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={saveTitle}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={fieldId("status")}>Status</Label>
          {customStatuses.length > 0 ? (
            <Select
              value={
                customStatuses.some((s) => s.id === task.custom_status_id)
                  ? task.custom_status_id!
                  : "__current__"
              }
              disabled={!canEdit || statusMutation.isPending}
              onValueChange={(value) => {
                if (value !== "__current__" && value !== task.custom_status_id)
                  statusMutation.mutate(value);
              }}
            >
              <SelectTrigger id={fieldId("status")}>
                <SelectValue placeholder="Sem status" />
              </SelectTrigger>
              <SelectContent>
                {!customStatuses.some((s) => s.id === task.custom_status_id) && (
                  <SelectItem value="__current__" disabled>
                    {TASK_STATUS_LABEL[task.status ?? ""] ?? "Status não informado"} (status atual)
                  </SelectItem>
                )}
                {customStatuses.map((status) => (
                  <SelectItem key={status.id} value={status.id}>
                    {status.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Select
              value={statusKnown ? (task.status as string) : undefined}
              disabled={!canEdit || listQuery.isLoading}
              onValueChange={(value) =>
                value !== task.status && save({ status: value as TaskStatus })
              }
            >
              <SelectTrigger id={fieldId("status")}>
                <SelectValue placeholder={listQuery.isLoading ? "Carregando…" : "Sem status"} />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(TASK_STATUS_LABEL).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {listQuery.isError && (
            <p className="text-xs text-destructive" role="alert">
              Não foi possível carregar os status da lista; o status legado continua disponível.
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={fieldId("priority")}>Prioridade</Label>
          <Select
            value={task.priority ?? "normal"}
            disabled={!canEdit}
            onValueChange={(value) => {
              if (value !== task.priority) save({ priority: value as TaskPriority });
            }}
          >
            <SelectTrigger id={fieldId("priority")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(TASK_PRIORITY_LABEL).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <TaskAssigneesField task={task} disabled={!canEdit || !capability.can_assign} />

        <div className="space-y-1.5">
          <Label htmlFor={fieldId("hours")}>Horas estimadas</Label>
          <Input
            id={fieldId("hours")}
            inputMode="decimal"
            value={hours}
            disabled={!canEdit}
            placeholder="—"
            onChange={(event) => setHours(event.target.value)}
            onBlur={saveHours}
          />
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={fieldId("due")}>Prazo</Label>
          <IsoDatePicker
            id={fieldId("due")}
            ariaLabel="Prazo"
            value={task.due_at ?? null}
            disabled={!canEdit}
            onChange={(value) => value !== (task.due_at ?? null) && save({ due_at: value })}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={fieldId("description")}>Descrição</Label>
        <Textarea
          id={fieldId("description")}
          rows={4}
          value={description}
          disabled={!canEdit}
          placeholder="Sem descrição"
          onChange={(event) => setDescription(event.target.value)}
          onBlur={saveDescription}
        />
      </div>

      {task.projects && (
        <p className="text-xs text-muted-foreground">
          Projeto:{" "}
          <Link
            to="/projects/$id"
            params={{ id: task.projects.id }}
            className="font-medium text-foreground hover:underline"
          >
            {task.projects.name}
          </Link>
        </p>
      )}
    </section>
  );
}
