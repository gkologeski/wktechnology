import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { getTechnicalScopeHistory } from "@/lib/deals/technical-scope.functions";
import type {
  DealTechnicalScopeRequest,
  TechnicalScopeEvent,
} from "@/lib/deals/technical-scope-types";
import { formatDateTime } from "@/lib/crm";

type HistoryPage = {
  events: TechnicalScopeEvent[];
  offset: number;
  total: number;
  limit: number;
  hasMore: boolean;
  version: number;
};
export function TechnicalScopeHistory({ request }: { request: DealTechnicalScopeRequest }) {
  const p = usePermissions();
  const { user } = useAuth();
  const get = useServerFn(getTechnicalScopeHistory);
  const [open, setOpen] = useState(false),
    [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [request.id, request.version]);
  const allowed =
    !p.isLoading &&
    !p.isError &&
    !!p.workspaceId &&
    !!user &&
    ["techsales.technical_scope", "techsales.technical_scope_reply"].some((resource) =>
      ["own", "team", "workspace"].some((scope) => p.can(`${resource}.view.${scope}`)),
    );
  const q = useQuery({
    queryKey: [
      "technical-scope-history",
      p.workspaceId,
      user?.id,
      request.id,
      request.version,
      offset,
    ],
    queryFn: () =>
      get({ data: { id: request.id, offset, version: request.version } }) as Promise<HistoryPage>,
    enabled: allowed && open && offset > 0,
    staleTime: 0,
    gcTime: 0,
  });
  if (!allowed) return null;
  const page =
    offset === 0
      ? {
          events: request.history,
          offset: 0,
          total: request.historyTotal,
          limit: 20,
          hasMore: request.historyTotal > 20,
          version: request.version,
        }
      : q.data;
  return (
    <details className="space-y-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">
        Histórico da solicitação ({request.historyTotal})
      </summary>
      {offset > 0 && q.isLoading ? (
        <p role="status">Carregando histórico…</p>
      ) : offset > 0 && q.isError ? (
        <div role="alert" className="space-y-2">
          <p>Não foi possível consultar esta página do histórico.</p>
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : (
        page && (
          <ol className="space-y-3 pt-3">
            {page.events.map((event) => (
              <li key={event.id} className="space-y-1 border-l border-border pl-3 text-sm">
                <p>
                  <strong>{event.actorName}</strong> ·{" "}
                  {event.authorKind === "technical" ? "Área Técnica" : "Comercial"} ·{" "}
                  {formatDateTime(event.createdAt)}
                </p>
                <p className="whitespace-pre-wrap">{event.message}</p>
                <span className="text-xs text-muted-foreground">Versão {event.version}</span>
              </li>
            ))}
          </ol>
        )
      )}
      <div className="flex flex-wrap items-center gap-2 pt-3">
        <Button
          variant="outline"
          size="sm"
          disabled={offset === 0 || q.isFetching}
          onClick={() => setOffset(Math.max(0, offset - 20))}
        >
          Mais recentes
        </Button>
        <span className="text-xs text-muted-foreground">
          Página {Math.floor(offset / 20) + 1} de{" "}
          {Math.max(1, Math.ceil(request.historyTotal / 20))}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={offset + 20 >= request.historyTotal || q.isFetching}
          onClick={() => setOffset(offset + 20)}
        >
          Mais antigas
        </Button>
      </div>
    </details>
  );
}
