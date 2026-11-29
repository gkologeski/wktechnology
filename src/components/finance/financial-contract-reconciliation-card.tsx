import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION } from "@/lib/finance/contract-reconciliation";
import {
  getFinancialContractReconciliation,
  listCompatibleServiceAssociations,
  reconcileFinancialEntry,
  searchFinanceReconciliationContracts,
} from "@/lib/finance/contract-reconciliation.functions";
import { PrivateContractAssociationDialog } from "@/components/contracts/private-contract-association-dialog";
import { PrivateContractAssociationHistory } from "@/components/contracts/private-contract-association-history";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FinancialEntryCompanyEditor } from "./financial-entry-company-editor";

type Props = {
  entryId: string;
  direction: "receivable" | "payable";
  disabled?: boolean;
  existingServiceId?: string | null;
  companyId?: string | null;
  companyLabel?: string | null;
};
export function FinancialContractReconciliationCard(props: Props) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const contextKey = `${user?.id}:${p.workspaceId}:${props.entryId}:${props.direction}:${props.existingServiceId}:${props.companyId}:${Array.from(
    p.permissions ?? [],
  )
    .sort()
    .join("|")}:${!!viewAs?.readOnly}:${viewAs?.mode}`;
  return (
    <FinancialContractReconciliationContent key={contextKey} {...props} contextKey={contextKey} />
  );
}
function FinancialContractReconciliationContent({
  entryId,
  direction,
  disabled = false,
  existingServiceId,
  companyId = null,
  companyLabel,
  contextKey,
}: Props & { contextKey: string }) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const get = useServerFn(getFinancialContractReconciliation),
    search = useServerFn(searchFinanceReconciliationContracts),
    list = useServerFn(listCompatibleServiceAssociations),
    associate = useServerFn(reconcileFinancialEntry);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [identifyingCompany, setIdentifyingCompany] = useState(false);
  const canRead =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techfinance.entries.view.${scope}`));
  const context = useQuery({
    queryKey: ["financial-contract-reconciliation", contextKey],
    queryFn: () => get({ data: { entryId } }),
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
    !!companyId &&
    !identifyingCompany &&
    !disabled &&
    !context.isFetching &&
    !data.linked &&
    data.canManage &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    p.can(FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techfinance.entries.update.${scope}`)) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  if (!canRead) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Associar lançamento existente</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {context.isError ? (
          <div className="space-y-2 text-sm" role="alert">
            <p>Não foi possível conferir o vínculo deste lançamento ou seu acesso.</p>
            <Button size="sm" variant="outline" onClick={() => void context.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !data ? (
          <p role="status" className="text-sm text-muted-foreground">
            Conferindo vínculo…
          </p>
        ) : data.linked ? (
          <>
            {data.association ? (
              <PrivateContractAssociationHistory association={data.association} />
            ) : (
              <p className="text-sm text-muted-foreground">
                Vínculo registrado. O contrato não está disponível para consulta nesta conta.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              A associação não registra baixa. Novas gerações automáticas desse contrato ficam
              bloqueadas para evitar duplicidade; o financeiro permanece manual.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Relacione este título ao contrato correto. Não serão criados novos lançamentos ou
              baixas. As gerações automáticas desse contrato ficarão bloqueadas para evitar
              duplicidade.
            </p>
            <p className="text-xs text-muted-foreground">
              Identifique a empresa cliente ou fornecedora na contraparte do lançamento. Contratos
              com pessoa física identificada somente por contato não são compatíveis com esta
              operação.
            </p>
            {allowed && (
              <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                Associar ao contrato
              </Button>
            )}
          </>
        )}
        {data && !data.linked && !context.isError && (
          <FinancialEntryCompanyEditor
            entryId={entryId}
            currentCompanyId={companyId}
            currentCompanyLabel={companyLabel}
            disabled={disabled || context.isFetching}
            locked={data.linked}
            open={identifyingCompany}
            onOpenChange={setIdentifyingCompany}
          />
        )}
      </CardContent>
      {open && (
        <PrivateContractAssociationDialog
          mode="finance"
          contextKey={contextKey}
          allowed={allowed}
          expectedRole={direction === "receivable" ? "provider" : "client"}
          existingServiceId={existingServiceId}
          onClose={() => setOpen(false)}
          searchContracts={(term) => search({ data: { entryId, search: term } })}
          listServices={(contractId) => list({ data: { entryId, contractId } })}
          onConfirm={async (command) => {
            if (!allowed)
              throw new Error(
                "Não foi possível confirmar a autorização para associar o lançamento.",
              );
            await associate({
              data: {
                entryId,
                contractId: command.contractId,
                serviceId: command.serviceId,
                requestId: command.requestId,
                reason: command.reason,
              },
            });
          }}
          onDone={() => {
            setOpen(false);
            void qc.invalidateQueries({ queryKey: ["financial-contract-reconciliation"] });
            void qc.invalidateQueries({ queryKey: ["contract-reconciled-entries"] });
          }}
        />
      )}
    </Card>
  );
}
