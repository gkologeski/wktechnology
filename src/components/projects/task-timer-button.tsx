import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Play, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";
import { startTimerSession } from "@/lib/projects/time-workflow.functions";
import { browserTimeZone } from "@/lib/projects/time-entry.shared";

export function TaskTimerButton({
  task,
  compact = false,
}: {
  task: { id: string; project_id?: string | null; title?: string };
  compact?: boolean;
}) {
  const permissions = usePermissions();
  const { user } = useAuth();
  const qc = useQueryClient();
  const start = useServerFn(startTimerSession);
  const requestId = useRef(crypto.randomUUID());
  const mutation = useMutation({
    mutationFn: () => {
      if (!task.project_id) throw new Error("Projeto indisponível.");
      return start({
        data: {
          projectId: task.project_id,
          taskId: task.id,
          description: task.title ?? null,
          timezone: browserTimeZone(),
          billable: true,
          requestId: requestId.current,
        },
      });
    },
    onSuccess: (state) => {
      requestId.current = crypto.randomUUID();
      qc.setQueryData(["timer", "running", user?.id, permissions.workspaceId], state);
      void qc.invalidateQueries({ queryKey: ["timer", "running"] });
      toast[state.conflict ? "info" : "success"](
        state.conflict ? "Já existe um cronômetro ativo." : "Cronômetro iniciado",
      );
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const canStart =
    !permissions.isLoading &&
    !permissions.isError &&
    !readViewAs()?.readOnly &&
    permissions.canAny([
      "techprojects.time_entries.create.own",
      "techprojects.time_entries.create.team",
      "techprojects.time_entries.create.workspace",
    ]);
  if (!canStart || !task.project_id) return null;
  return (
    <Button
      variant="outline"
      size={compact ? "icon" : "sm"}
      aria-label="Iniciar cronômetro nesta tarefa"
      title="Iniciar cronômetro nesta tarefa"
      disabled={mutation.isPending}
      onClick={(event) => {
        event.stopPropagation();
        mutation.mutate();
      }}
    >
      {mutation.isPending ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <Play className="h-4 w-4" />
      )}
      {!compact && <span className="ml-2">Iniciar cronômetro</span>}
    </Button>
  );
}
