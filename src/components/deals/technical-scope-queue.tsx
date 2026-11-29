import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { getTechnicalScopeQueue } from "@/lib/deals/technical-scope.functions";
import type { TechnicalScopeQueueItem } from "@/lib/deals/technical-scope-types";
import { formatDateTime } from "@/lib/crm";
import { technicalScopeDeadlines } from "@/lib/deals/technical-scope-deadlines";
import { useTechnicalScopeClock } from "@/hooks/use-technical-scope-clock";
import { technicalScopeStatusLabel } from "./technical-scope-request";
import {
  TechnicalScopeDeadlineStatus,
  TechnicalScopeTaskStatus,
} from "./technical-scope-deadline-status";

export function TechnicalScopeQueue() {
  const p = usePermissions();
  const { user } = useAuth();
  const get = useServerFn(getTechnicalScopeQueue);
  const allowed =
    !p.isLoading &&
    !p.isError &&
    !!p.workspaceId &&
    !!user &&
    ["techsales.technical_scope", "techsales.technical_scope_reply"].some((resource) =>
      ["own", "team", "workspace"].some((scope) => p.can(`${resource}.view.${scope}`)),
    );
  const [offset, setOffset] = useState(0);
  const now = useTechnicalScopeClock(allowed);
  const q = useQuery({
    queryKey: ["technical-scope", p.workspaceId, user?.id, "queue", offset],
    queryFn: () =>
      get({ data: { offset } }) as Promise<{
        items: TechnicalScopeQueueItem[];
        total: number;
        offset: number;
        limit: number;
        hasMore: boolean;
      }>,
    enabled: allowed,
    staleTime: 0,
    gcTime: 0,
  });
  if (p.isLoading) return <p role="status">Verificando acesso…</p>;
  if (p.isError)
    return (
      <div role="alert" className="space-y-2">
        <p>Não foi possível verificar as permissões.</p>
        <Button variant="outline" onClick={() => p.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  if (!allowed)
    return <p role="alert">Você não tem permissão para consultar solicitações técnicas.</p>;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">Solicitações técnicas</h1>
        <p className="text-sm text-muted-foreground">
          Acompanhe os pedidos e responda ao escopo compartilhado com você.
        </p>
        <p className="text-xs text-muted-foreground">
          Ler ou adiar um aviso não registra a primeira resposta nem conclui o escopo.
        </p>
        <div className="flex flex-wrap gap-3 text-xs">
          <Link
            to="/notifications"
            search={{ area: "central" }}
            className="text-primary hover:underline"
          >
            Meus avisos
          </Link>
          <Link
            to="/notifications"
            search={{ area: "preferences" }}
            className="text-primary hover:underline"
          >
            Minhas preferências de aviso
          </Link>
        </div>
      </header>
      {q.isLoading ? (
        <p role="status">Carregando solicitações…</p>
      ) : q.isError ? (
        <div role="alert" className="space-y-2">
          <p>Não foi possível carregar as solicitações técnicas.</p>
          <Button variant="outline" onClick={() => void q.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : q.data?.items.length ? (
        <ul className="divide-y divide-border">
          {q.data.items.map((request) => {
            const deadlines = technicalScopeDeadlines(request, now);
            return (
              <li
                key={request.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="space-y-1">
                  <h2 className="font-medium">{request.title}</h2>
                  <p className="text-sm text-muted-foreground">{request.assigneeName}</p>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">{technicalScopeStatusLabel[request.status]}</Badge>
                    {request.urgent && <Badge variant="secondary">Prioridade alta</Badge>}
                  </div>
                  <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
                    <div className="space-y-1">
                      <dt className="text-muted-foreground">
                        Primeira resposta até {formatDateTime(request.firstResponseDueAt)}
                      </dt>
                      <dd>
                        <TechnicalScopeDeadlineStatus deadline={deadlines.first} />
                      </dd>
                    </div>
                    <div className="space-y-1">
                      <dt className="text-muted-foreground">
                        Escopo até {formatDateTime(request.deliveryDueAt)}
                      </dt>
                      <dd>
                        <TechnicalScopeDeadlineStatus deadline={deadlines.delivery} />
                      </dd>
                    </div>
                  </dl>
                  <TechnicalScopeTaskStatus task={request.task} />
                </div>
                <Button variant="outline" size="sm" asChild>
                  <Link
                    to="/deals/$id/technical-scope"
                    params={{ id: request.dealId }}
                    search={{
                      request: request.id,
                      quote: request.quoteId ?? undefined,
                      proposal: request.proposalId ?? undefined,
                    }}
                  >
                    Abrir solicitação
                  </Link>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-md bg-muted/40 p-6 text-sm text-muted-foreground">
          Nenhuma solicitação disponível para você.
        </p>
      )}
      {!q.isLoading && !q.isError && q.data && (
        <nav aria-label="Páginas da fila técnica" className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={offset === 0 || q.isFetching}
            onClick={() => setOffset(Math.max(0, offset - q.data!.limit))}
          >
            Anteriores
          </Button>
          <span className="text-xs text-muted-foreground">
            {q.data.total} solicitação(ões) · página {Math.floor(offset / q.data.limit) + 1}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={!q.data.hasMore || q.isFetching}
            onClick={() => setOffset(offset + q.data!.limit)}
          >
            Próximas
          </Button>
        </nav>
      )}
    </div>
  );
}
