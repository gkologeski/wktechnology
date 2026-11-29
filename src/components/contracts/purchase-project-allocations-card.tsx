import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { formatDateTime } from "@/lib/crm";
import { PURCHASE_ALLOCATION_PERMISSIONS } from "@/lib/contracts/purchase-project-allocations";
import { getPurchaseProjectAllocations } from "@/lib/contracts/purchase-project-allocations.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { allocationPercent } from "./purchase-allocation-fields";
import { PurchaseProjectAllocationDialog } from "./purchase-project-allocation-dialog";

export function PurchaseProjectAllocationsCard(props: {
  purchaseId: string;
  role: "provider" | "client";
  canEdit: boolean;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const identity = `${user?.id}:${p.workspaceId}:${Array.from(p.permissions ?? [])
    .sort()
    .join(
      "|",
    )}:${viewAs?.viewId}:${viewAs?.readOnly}:${viewAs?.mode}:${props.purchaseId}:${props.role}`;
  if (props.role !== "client") return null;
  return <PurchaseProjectAllocationsBody key={identity} {...props} contextKey={identity} />;
}

function PurchaseProjectAllocationsBody({
  purchaseId,
  canEdit,
  contextKey,
}: {
  purchaseId: string;
  canEdit: boolean;
  contextKey: string;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const [open, setOpen] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const get = useServerFn(getPurchaseProjectAllocations);
  const qc = useQueryClient();
  const ready =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  const canReadProjects =
    ready &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techprojects.projects.view.${scope}`));
  const q = useQuery({
    queryKey: ["purchase-project-allocations", contextKey],
    queryFn: () => get({ data: { purchaseId } }),
    enabled: canReadProjects,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const data = q.data;
  const economic =
    canReadProjects &&
    !q.isError &&
    !!data?.available &&
    !data.redacted &&
    p.can(PURCHASE_ALLOCATION_PERMISSIONS.view) &&
    data.canViewAllocation;
  const completeProjection =
    !!data &&
    Number.isInteger(data.remainingBasisPoints) &&
    data.items.every(
      (item) =>
        Object.hasOwn(item, "basisPoints") &&
        item.deals.every((row) => Object.hasOwn(row, "basisPoints")),
    );
  const mayManage =
    economic &&
    completeProjection &&
    !!data?.canManage &&
    canEdit &&
    !q.isFetching &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    p.can(PURCHASE_ALLOCATION_PERMISSIONS.manage) &&
    p.canAny(
      ["own", "team", "workspace"].map((scope) => `techcontracts.contracts.update.${scope}`),
    );
  useEffect(() => {
    if (!economic || data?.redacted) setOpen(false);
  }, [economic, data?.redacted]);
  if (!ready) return null;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Projetos atendidos e rateio</CardTitle>
          {mayManage && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                const fresh = await q.refetch();
                if (
                  mounted.current &&
                  !fresh.isError &&
                  fresh.data?.available &&
                  !fresh.data.redacted &&
                  fresh.data.canManage &&
                  fresh.data.canViewAllocation
                )
                  setOpen(true);
              }}
            >
              {data?.needsReview ? "Revisar vínculos e rateio" : "Definir projetos e rateio"}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Vínculos internos da compra. Não alteram origem, preços, horas, prazos ou documentos das
          partes e não geram lançamentos.
        </p>
        {!canReadProjects ? (
          <p className="text-sm text-muted-foreground">
            A consulta exige acesso próprio aos projetos.
          </p>
        ) : q.isError ? (
          <div role="alert" className="space-y-2 text-sm">
            <p>Não foi possível consultar os projetos e o rateio.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !data ? (
          <p role="status" className="text-sm">
            Conferindo vínculos…
          </p>
        ) : !data.available || data.redacted ? (
          <p className="text-sm text-muted-foreground">
            Há vínculos ou contexto indisponíveis para este acesso. A edição está bloqueada para
            preservar o plano completo.
          </p>
        ) : (
          <>
            {data.needsReview && (
              <p role="status" className="text-sm text-muted-foreground">
                A origem ou os vínculos mudaram. É necessária uma revisão antes de usar esta
                distribuição.
              </p>
            )}
            {!data.items.length ? (
              <p className="text-sm text-muted-foreground">
                Nenhum projeto associado nesta revisão.
              </p>
            ) : (
              <ul className="space-y-3">
                {data.items.map((item) => (
                  <li key={item.project.id} className="space-y-1 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link
                        to="/projects/$id"
                        params={{ id: item.project.id }}
                        className="text-primary hover:underline"
                      >
                        {item.project.name}
                      </Link>
                      {economic && (
                        <Badge variant="outline">
                          {Object.hasOwn(item, "basisPoints")
                            ? allocationPercent(item.basisPoints)
                            : "Distribuição indisponível"}
                        </Badge>
                      )}
                    </div>
                    {item.deals.length > 0 && (
                      <ul className="pl-3 text-muted-foreground">
                        {item.deals.map((row) => (
                          <li key={row.deal.id}>
                            <Link
                              to="/deals/$id"
                              params={{ id: row.deal.id }}
                              className="hover:underline"
                            >
                              {row.deal.name}
                            </Link>
                            {economic && Object.hasOwn(row, "basisPoints") && (
                              <> · {allocationPercent(row.basisPoints)} dentro do projeto</>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {economic ? (
              <div className="space-y-2 text-sm">
                {Number.isInteger(data.remainingBasisPoints) && (
                  <p>
                    <strong>
                      A distribuir entre projetos: {allocationPercent(data.remainingBasisPoints)}
                    </strong>
                  </p>
                )}
                {data.items.some((item) => item.basisPoints === null) ||
                (data.remainingBasisPoints ?? 0) > 0 ? (
                  <p className="text-muted-foreground">
                    Distribuição parcial ou pendente. Nenhum saldo é completado pelas horas
                    vendidas.
                  </p>
                ) : null}
                {data.reason && (
                  <p className="whitespace-pre-wrap break-words">
                    Motivo da revisão: {data.reason}
                  </p>
                )}
                {!!data.revision && (
                  <p className="text-muted-foreground">
                    Revisão {data.revision}
                    {data.actorName ? ` · ${data.actorName}` : ""}
                    {data.createdAt ? ` · ${formatDateTime(data.createdAt)}` : ""}
                  </p>
                )}
                {data.history && data.history.length > 0 && (
                  <details>
                    <summary className="cursor-pointer">Histórico do rateio</summary>
                    <ol className="space-y-3 pt-3">
                      {data.history.map((row) => (
                        <li key={row.revision}>
                          <p>
                            Revisão {row.revision}
                            {row.actorName ? ` · ${row.actorName}` : ""} ·{" "}
                            {formatDateTime(row.createdAt)}
                          </p>
                          <p className="whitespace-pre-wrap break-words text-muted-foreground">
                            {row.reason}
                          </p>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                {data.historyHasMore && (
                  <p className="text-xs text-muted-foreground">
                    O histórico exibe apenas as revisões mais recentes.
                  </p>
                )}
                {data.historyRedacted && (
                  <p className="text-xs text-muted-foreground">
                    Parte do histórico está indisponível neste acesso.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                A distribuição e seu histórico exigem acesso próprio ao rateio interno.
              </p>
            )}
          </>
        )}
        {open && data && economic && !data.redacted && (
          <PurchaseProjectAllocationDialog
            purchaseId={purchaseId}
            context={data}
            contextKey={contextKey}
            parentAllowed={mayManage}
            onClose={() => setOpen(false)}
            onSaved={async () => {
              setOpen(false);
              await Promise.all([
                qc.invalidateQueries({ queryKey: ["purchase-project-allocations"] }),
                qc.invalidateQueries({ queryKey: ["project-purchase-allocations"] }),
                qc.invalidateQueries({ queryKey: ["linked-projects"] }),
              ]);
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}
