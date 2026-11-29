import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { SERVICE_CONTRACT_ASSOCIATION_PERMISSION } from "@/lib/services/contract-association";
import {
  associateServiceContract,
  getServiceContractAssociation,
  searchServiceAssociationContracts,
} from "@/lib/services/contract-association.functions";
import { PrivateContractAssociationDialog } from "@/components/contracts/private-contract-association-dialog";
import { PrivateContractAssociationHistory } from "@/components/contracts/private-contract-association-history";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function ServiceContractAssociationCard(props: {
  serviceId: string;
  role: "provider" | "client";
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const contextKey = `${user?.id}:${p.workspaceId}:${props.serviceId}:${props.role}:${Array.from(
    p.permissions ?? [],
  )
    .sort()
    .join("|")}:${!!viewAs?.readOnly}:${viewAs?.mode}`;
  return <ServiceContractAssociationContent key={contextKey} {...props} contextKey={contextKey} />;
}

function ServiceContractAssociationContent({
  serviceId,
  role,
  contextKey,
}: {
  serviceId: string;
  role: "provider" | "client";
  contextKey: string;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const get = useServerFn(getServiceContractAssociation),
    search = useServerFn(searchServiceAssociationContracts),
    associate = useServerFn(associateServiceContract);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const canRead =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techservice.services.view.${scope}`));
  const context = useQuery({
    queryKey: ["service-contract-association", contextKey],
    queryFn: () => get({ data: { serviceId } }),
    enabled: canRead,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const data = canRead && !context.isError ? context.data : undefined;
  const allowed =
    canRead &&
    !!data &&
    !context.isFetching &&
    !data.linked &&
    data.canManage &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    p.can(SERVICE_CONTRACT_ASSOCIATION_PERMISSION) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techservice.services.update.${scope}`)) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  if (!canRead) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Contrato associado posteriormente</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {context.isError ? (
          <div className="space-y-2 text-sm" role="alert">
            <p>Não foi possível conferir a associação ou seu acesso.</p>
            <Button size="sm" variant="outline" onClick={() => void context.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !data ? (
          <p role="status" className="text-sm text-muted-foreground">
            Conferindo associação…
          </p>
        ) : data.linked ? (
          data.association ? (
            <PrivateContractAssociationHistory association={data.association} />
          ) : (
            <p className="text-sm text-muted-foreground">
              Vínculo registrado. O contrato não está disponível para consulta nesta conta.
            </p>
          )
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Nenhum contrato associado posteriormente. A execução e o financeiro manual permanecem
              independentes.
            </p>
            {allowed && (
              <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                Associar contrato
              </Button>
            )}
          </>
        )}
      </CardContent>
      {open && (
        <PrivateContractAssociationDialog
          mode="service"
          contextKey={contextKey}
          allowed={allowed}
          expectedRole={role}
          onClose={() => setOpen(false)}
          searchContracts={(term) => search({ data: { serviceId, search: term } })}
          onConfirm={async (command) => {
            if (!allowed)
              throw new Error("Não foi possível confirmar a autorização para associar o contrato.");
            await associate({
              data: {
                serviceId,
                contractId: command.contractId,
                requestId: command.requestId,
                reason: command.reason,
              },
            });
          }}
          onDone={() => {
            setOpen(false);
            void qc.invalidateQueries({ queryKey: ["service-contract-association"] });
            void qc.invalidateQueries({ queryKey: ["contract-later-services"] });
          }}
        />
      )}
    </Card>
  );
}
