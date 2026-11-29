import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { getLaterServicesForContract } from "@/lib/services/contract-association.functions";
import { getReconciledEntriesForContract } from "@/lib/finance/contract-reconciliation.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const statusLabels: Record<string, string> = {
  pending: "Pendente",
  active: "Em execução",
  paused: "Pausado",
  completed: "Concluído",
  cancelled: "Cancelado",
  open: "Em aberto",
  partial: "Parcial",
  paid: "Pago",
  overdue: "Vencido",
};
export function ContractLaterAssociationsCard({ contractId }: { contractId: string }) {
  const { user } = useAuth();
  const p = usePermissions();
  const permissionKey = Array.from(p.permissions ?? [])
    .sort()
    .join("|");
  const context = [user?.id, p.workspaceId, permissionKey, contractId];
  const ready =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  const canReadServices =
    ready &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techservice.services.view.${scope}`));
  const canReadFinance =
    ready &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techfinance.entries.view.${scope}`));
  const getServices = useServerFn(getLaterServicesForContract),
    getFinance = useServerFn(getReconciledEntriesForContract);
  const services = useQuery({
    queryKey: ["contract-later-services", ...context],
    queryFn: () => getServices({ data: { contractId } }),
    enabled: canReadServices,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const finance = useQuery({
    queryKey: ["contract-reconciled-entries", ...context],
    queryFn: () => getFinance({ data: { contractId } }),
    enabled: canReadFinance,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  if (!ready) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Vínculos posteriores</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-xs text-muted-foreground">
          Associações internas registradas depois da origem. Não integram o documento assinado nem
          alteram a execução, os valores ou as baixas existentes.
        </p>
        <section aria-label="Serviços associados posteriormente" className="space-y-2">
          <h3 className="text-sm font-medium">Serviços associados posteriormente</h3>
          {!canReadServices ? (
            <p className="text-sm text-muted-foreground">
              A consulta dos serviços exige acesso próprio.
            </p>
          ) : services.isError ? (
            <div role="alert" className="text-sm">
              <p>Não foi possível consultar os serviços associados.</p>
              <Button size="sm" variant="outline" onClick={() => void services.refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : !services.data ? (
            <p role="status" className="text-sm text-muted-foreground">
              Conferindo serviços…
            </p>
          ) : !services.data.available ? (
            <p className="text-sm text-muted-foreground">
              Serviços associados não estão disponíveis para consulta nesta conta.
            </p>
          ) : (
            <>
              {services.data.rows.length ? (
                <ul className="space-y-2">
                  {services.data.rows.map((row) => (
                    <li
                      key={row.id}
                      className="flex flex-wrap items-center justify-between gap-2 text-sm"
                    >
                      <Link
                        to="/services/$id"
                        params={{ id: row.id }}
                        className="text-primary hover:underline"
                      >
                        {row.name}
                      </Link>
                      <Badge variant="outline">
                        {statusLabels[row.status] ?? "Consultar situação"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nenhum serviço visível associado posteriormente.
                </p>
              )}
              {services.data.hasMore && (
                <p className="text-xs text-muted-foreground">
                  A lista está limitada; há mais vínculos acessíveis além dos exibidos.
                </p>
              )}
            </>
          )}
        </section>
        <section aria-label="Lançamentos existentes associados" className="space-y-2">
          <h3 className="text-sm font-medium">Lançamentos existentes associados</h3>
          {!canReadFinance ? (
            <p className="text-sm text-muted-foreground">
              A consulta dos lançamentos exige acesso próprio ao TechFinance.
            </p>
          ) : finance.isError ? (
            <div role="alert" className="text-sm">
              <p>Não foi possível consultar os vínculos financeiros.</p>
              <Button size="sm" variant="outline" onClick={() => void finance.refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : !finance.data ? (
            <p role="status" className="text-sm text-muted-foreground">
              Conferindo vínculos financeiros…
            </p>
          ) : !finance.data.available ? (
            <p className="text-sm text-muted-foreground">
              Vínculos financeiros não estão disponíveis para consulta nesta conta.
            </p>
          ) : (
            <>
              {finance.data.rows.length ? (
                <>
                  <ul className="space-y-2">
                    {finance.data.rows.map((row) => (
                      <li key={row.id} className="space-y-1 text-sm">
                        <Link
                          to="/finance/entries/$id"
                          params={{ id: row.id }}
                          className="text-primary hover:underline"
                        >
                          {row.description}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {row.direction === "receivable" ? "A receber" : "A pagar"} ·{" "}
                          {statusLabels[row.status] ?? "Consultar situação"}
                        </p>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    Lançamentos deste contrato são conciliados manualmente; novas gerações
                    automáticas ficam bloqueadas para evitar duplicidade.
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nenhum lançamento visível associado posteriormente.
                </p>
              )}
              {finance.data.hasMore && (
                <p className="text-xs text-muted-foreground">
                  A lista está limitada; há mais vínculos acessíveis além dos exibidos.
                </p>
              )}
            </>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
