import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Clock3, Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QuickTimeEntryDialog } from "@/components/projects/quick-time-entry-dialog";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { listTimeEntries } from "@/lib/projects/time-tracking.functions";
import {
  formatSeconds,
  TIME_ENTRY_STATUS_LABEL,
  type TimeEntryStatus,
} from "@/lib/projects/time-entry.shared";
import { formatCompactDate } from "@/lib/format/compact-date";

function entrySeconds(entry: Pick<Entry, "duration_seconds" | "duration_minutes" | "hours">) {
  return (
    entry.duration_seconds ?? Math.round((entry.duration_minutes ?? (entry.hours ?? 0) * 60) * 60)
  );
}

type Entry = {
  id: string;
  entry_date: string;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  duration_seconds: number | null;
  hours: number | null;
  description: string | null;
  status: string;
};

export function TaskHoursSection({ task }: { task: { id: string; project_id?: string | null } }) {
  const [entryOpen, setEntryOpen] = useState(false);
  const permissions = usePermissions();
  const listFn = useServerFn(listTimeEntries);
  const canCreate =
    !permissions.isLoading &&
    !permissions.isError &&
    !readViewAs()?.readOnly &&
    permissions.canAny([
      "techprojects.time_entries.create.own",
      "techprojects.time_entries.create.team",
      "techprojects.time_entries.create.workspace",
    ]);
  const query = useQuery({
    queryKey: ["project-task-time-entries", task.id],
    queryFn: () =>
      listFn({
        data: { from: "2000-01-01", to: "2099-12-31", taskId: task.id },
      }),
  });
  const allEntries = (query.data?.entries ?? []) as Entry[];
  const entries = allEntries.slice(-50).reverse();
  const totalSeconds = allEntries.reduce((total, entry) => total + entrySeconds(entry), 0);

  return (
    <section className="space-y-4" aria-label="Horas da tarefa">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Clock3 className="h-4 w-4 text-muted-foreground" /> Suas horas nesta tarefa
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {entries.length
              ? `${formatSeconds(totalSeconds)} registradas`
              : "Nenhum apontamento seu até agora."}
          </p>
        </div>
        {canCreate && task.project_id && (
          <Button size="sm" onClick={() => setEntryOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> Lançar horas
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <div className="space-y-2" role="status" aria-label="Carregando horas">
          {[0, 1].map((item) => (
            <div key={item} className="h-16 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : query.isError ? (
        <div className="rounded-lg border border-destructive/30 p-4" role="alert">
          <p className="text-sm text-destructive">Não foi possível carregar suas horas.</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => void query.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center">
          <Clock3 className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">Sem horas nesta tarefa</p>
          <p className="mt-1 text-xs text-muted-foreground">
            O lançamento já traz projeto e tarefa preenchidos e nasce como rascunho.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {entries.map((entry) => (
            <article key={entry.id} className="rounded-lg border bg-card p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">
                    {formatSeconds(
                      entry.duration_seconds ??
                        Math.round((entry.duration_minutes ?? (entry.hours ?? 0) * 60) * 60),
                    )}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatCompactDate(entry.entry_date)}
                    {entry.start_time && entry.end_time
                      ? ` · ${entry.start_time.slice(0, 5)}–${entry.end_time.slice(0, 5)}`
                      : " · só duração"}
                  </p>
                </div>
                <Badge variant="outline">
                  {TIME_ENTRY_STATUS_LABEL[entry.status as TimeEntryStatus] ?? entry.status}
                </Badge>
              </div>
              {entry.description && <p className="mt-2 text-sm">{entry.description}</p>}
            </article>
          ))}
        </div>
      )}
      <Button asChild variant="link" size="sm" className="h-auto px-0">
        <Link to="/projects/my-hours">Abrir Minhas Horas</Link>
      </Button>

      {task.project_id && (
        <QuickTimeEntryDialog
          open={entryOpen}
          onOpenChange={setEntryOpen}
          draft={{ projectId: task.project_id, taskId: task.id }}
          onSaved={() => void query.refetch()}
        />
      )}
    </section>
  );
}
