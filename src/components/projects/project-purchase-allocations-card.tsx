import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { getProjectPurchaseAllocations } from "@/lib/contracts/purchase-project-allocations.functions";
import { PURCHASE_ALLOCATION_PERMISSIONS } from "@/lib/contracts/purchase-project-allocations";
import { allocationPercent } from "@/components/contracts/purchase-allocation-fields";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export function ProjectPurchaseAllocationsCard({ projectId }: { projectId: string }) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const read = useServerFn(getProjectPurchaseAllocations);
  const ready =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techprojects.projects.view.${scope}`));
  const mayReadContracts =
    ready &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  const q = useQuery({
    queryKey: [
      "project-purchase-allocations",
      projectId,
      user?.id,
      p.workspaceId,
      viewAs?.viewId,
      viewAs?.mode,
      viewAs?.readOnly,
      Array.from(p.permissions ?? [])
        .sort()
        .join("|"),
    ],
    queryFn: () => read({ data: { projectId } }),
    enabled: mayReadContracts,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  if (!ready) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Compras associadas ao projeto</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Associações internas. Cada compra mantém seus próprios documentos, condições e cronograma.
        </p>
        {!mayReadContracts ? (
          <p className="text-sm text-muted-foreground">
            A consulta das compras exige acesso próprio aos contratos.
          </p>
        ) : q.isError ? (
          <div role="alert" className="space-y-2 text-sm">
            <p>Não foi possível consultar as compras associadas.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !q.data ? (
          <p role="status" className="text-sm">
            Conferindo compras…
          </p>
        ) : !q.data.available ? (
          <p className="text-sm text-muted-foreground">
            As compras associadas não estão disponíveis para este acesso.
          </p>
        ) : (
          <>
            {!q.data.rows.length ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma compra visível associada a este projeto.
              </p>
            ) : (
              <ul className="space-y-3">
                {q.data.rows.map((row) => (
                  <li key={row.purchase.id} className="space-y-1 text-sm">
                    <Link
                      to="/contracts/$id"
                      params={{ id: row.purchase.id }}
                      className="text-primary hover:underline"
                    >
                      {row.purchase.label}
                    </Link>
                    {row.canViewAllocation &&
                      p.can(PURCHASE_ALLOCATION_PERMISSIONS.view) &&
                      Object.hasOwn(row, "basisPoints") && (
                        <p className="text-muted-foreground">
                          Parcela da compra neste projeto: {allocationPercent(row.basisPoints)}
                        </p>
                      )}
                    {row.needsReview && (
                      <p className="text-muted-foreground">Vínculos pendentes de revisão.</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {q.data.hasMore && (
              <p className="text-xs text-muted-foreground">
                A consulta atingiu o limite. Consulte a listagem de contratos para continuar a
                conferência.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
