import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { formatDateOnly, formatDateTime } from "@/lib/crm";
import { getOperationalExecution } from "@/lib/contracts/operational-execution.functions";
import {
  OPERATIONAL_EXECUTION_PERMISSIONS,
  OPERATIONAL_ACTION_LABEL,
  OPERATIONAL_STATE_LABEL,
  type OperationalAction,
} from "@/lib/contracts/operational-execution";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { OperationalExecutionDialog } from "./operational-execution-dialog";

export function OperationalExecutionCard(props: { contractId: string; canEdit: boolean }) {
  const { user } = useAuth(),
    p = usePermissions(),
    viewAs = readViewAs();
  const identity = `${user?.id}:${p.workspaceId}:${Array.from(p.permissions ?? [])
    .sort()
    .join(
      "|",
    )}:${viewAs?.viewId}:${viewAs?.mode}:${viewAs?.readOnly}:${props.contractId}:${props.canEdit}`;
  return <OperationalExecutionBody key={identity} {...props} identity={identity} />;
}
function OperationalExecutionBody({
  contractId,
  canEdit,
  identity,
}: {
  contractId: string;
  canEdit: boolean;
  identity: string;
}) {
  const { user } = useAuth(),
    p = usePermissions(),
    viewAs = readViewAs(),
    qc = useQueryClient();
  const get = useServerFn(getOperationalExecution);
  const [action, setAction] = useState<OperationalAction | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [timeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const ready =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.can(OPERATIONAL_EXECUTION_PERMISSIONS.view) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  const q = useQuery({
    queryKey: ["contract-operational-execution", identity, timeZone],
    queryFn: () => get({ data: { contractId, timeZone } }),
    enabled: ready,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const data = !q.isError ? q.data : undefined;
  const manage =
    ready &&
    canEdit &&
    !!data?.canManage &&
    !q.isFetching &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    p.can(OPERATIONAL_EXECUTION_PERMISSIONS.manage) &&
    p.canAny(
      ["own", "team", "workspace"].map((scope) => `techcontracts.contracts.update.${scope}`),
    );
  if (!ready) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Liberação e suspensão operacional</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Registro interno da prestação deste contrato. Não ativa nem pausa serviços ou projetos,
          não registra aceite ou assinatura e não libera cobrança ou pagamento. Compra e venda
          mantêm decisões próprias.
        </p>
        <a href="/services" className="text-sm text-primary hover:underline">
          Abrir o fluxo de execução dos serviços
        </a>
        {q.isError ? (
          <div role="alert" className="space-y-2">
            <p>Não foi possível consultar o histórico operacional.</p>
            <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !data ? (
          <p role="status">Conferindo execução operacional…</p>
        ) : (
          <>
            <Badge variant="outline">{OPERATIONAL_STATE_LABEL[data.state]}</Badge>
            {data.blocker && (
              <p role="status" className="text-sm text-muted-foreground">
                {data.blocker}
              </p>
            )}
            {data.sourceChanged && (
              <p role="status" className="text-sm text-muted-foreground">
                A origem mudou desde a última decisão. Confira o contrato e o cronograma antes de
                registrar outra ação.
              </p>
            )}
            {manage && (
              <div className="flex flex-wrap gap-2">
                {data.actions.map((value) => (
                  <Button
                    key={value}
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const fresh = await q.refetch();
                      if (
                        mounted.current &&
                        !fresh.isError &&
                        fresh.data?.canManage &&
                        fresh.data.actions.includes(value)
                      )
                        setAction(value);
                    }}
                  >
                    {OPERATIONAL_ACTION_LABEL[value]}
                  </Button>
                ))}
              </div>
            )}
            {data.history.length > 0 && (
              <details>
                <summary className="cursor-pointer text-sm">Histórico operacional</summary>
                <ol className="space-y-4 pt-3">
                  {data.history.map((event) => (
                    <li key={event.revision} className="space-y-1 text-sm">
                      <p className="font-medium">
                        {OPERATIONAL_ACTION_LABEL[event.action]} ·{" "}
                        {formatDateOnly(event.effectiveOn)}
                      </p>
                      <p>Responsável: {event.responsible.name || "Cadastro indisponível"}</p>
                      <p className="whitespace-pre-wrap break-words">{event.reason}</p>
                      <p className="text-xs text-muted-foreground">
                        Revisão {event.revision} · {event.actorName || "Usuário indisponível"} ·{" "}
                        {formatDateTime(event.createdAt)} · {event.timeZone}
                      </p>
                      {event.schedule && (
                        <p className="text-xs text-muted-foreground">
                          Cronograma de referência: revisão {event.schedule.revision}.
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {data.historyHasMore && (
              <p className="text-xs text-muted-foreground">
                São exibidas as 20 decisões mais recentes; o histórico anterior permanece guardado.
              </p>
            )}
            {action && (
              <OperationalExecutionDialog
                action={action}
                contractId={contractId}
                context={data}
                identity={identity}
                allowed={manage}
                onClose={() => setAction(null)}
                onDone={async () => {
                  setAction(null);
                  await qc.invalidateQueries({ queryKey: ["contract-operational-execution"] });
                }}
              />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
