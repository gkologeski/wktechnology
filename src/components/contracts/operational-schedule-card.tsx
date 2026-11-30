import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { getOperationalSchedule } from "@/lib/contracts/operational-schedule.functions";
import { OPERATIONAL_SCHEDULE_PERMISSIONS } from "@/lib/contracts/operational-schedule";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { OperationalScheduleEditor } from "./operational-schedule-editor";

const date = (value: string | null | undefined) =>
  value ? value.split("-").reverse().join("/") : "Pendente";
export function OperationalScheduleCard({
  contractId,
  canEdit = false,
}: {
  contractId: string;
  canEdit?: boolean;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const key = `${user?.id}:${p.workspaceId}:${Array.from(p.permissions ?? [])
    .sort()
    .join("|")}:${viewAs?.viewId}:${viewAs?.mode}:${viewAs?.readOnly}:${contractId}`;
  return (
    <OperationalScheduleBody key={key} contractId={contractId} canEdit={canEdit} contextKey={key} />
  );
}
function OperationalScheduleBody({
  contractId,
  canEdit,
  contextKey,
}: {
  contractId: string;
  canEdit: boolean;
  contextKey: string;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const get = useServerFn(getOperationalSchedule),
    qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const ready =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  const q = useQuery({
    queryKey: ["operational-schedule", contextKey],
    queryFn: () => get({ data: { contractId } }),
    enabled: ready,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const data = q.isFetchedAfterMount && !q.isFetching && !q.isError ? q.data : undefined;
  const allowed =
    ready &&
    canEdit &&
    !!data?.canManage &&
    data.canViewCalendars &&
    p.can(OPERATIONAL_SCHEDULE_PERMISSIONS.manage) &&
    p.can(OPERATIONAL_SCHEDULE_PERMISSIONS.calendarView) &&
    p.canAny(
      ["own", "team", "workspace"].map((scope) => `techcontracts.contracts.update.${scope}`),
    ) &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role";
  if (!ready) return null;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Cronograma operacional</CardTitle>
          {allowed && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                const fresh = await q.refetch();
                if (
                  mounted.current &&
                  !fresh.isError &&
                  fresh.data?.canManage &&
                  fresh.data.canViewCalendars
                )
                  setOpen(true);
              }}
            >
              Revisar cronograma
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Planejamento próprio deste contrato. Não altera documentos assinados nem inicia serviço ou
          faturamento.
        </p>
        {q.isError ? (
          <div role="alert">
            <p>Não foi possível consultar o cronograma.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !data ? (
          <p role="status">Conferindo cronograma…</p>
        ) : (
          <>
            {data.needsReview && (
              <p role="status">
                Dados de origem mudaram. Confira uma nova revisão sem substituir a versão anterior.
              </p>
            )}
            {data.calendarUpdated && (
              <p role="status">
                O calendário tem uma versão nova. Esta revisão mantém o calendário que foi
                escolhido.
              </p>
            )}
            {!data.revision ? (
              <p>Nenhum cronograma operacional salvo.</p>
            ) : (
              <>
                <p>
                  Revisão {data.revision} · {data.calendarSnapshot?.definition.name} · calendário
                  versão {data.calendarSnapshot?.revision}
                </p>
                <p>
                  Início informado: {date(data.plan?.startOn)} · primeiro dia considerado:{" "}
                  {date(data.computed?.firstWorkingOn)} · fim previsto:{" "}
                  {date(data.computed?.endsOn)}
                </p>
                <ul className="space-y-2">
                  {data.plan?.items.map((row) => {
                    const dates = data.computed?.items.find((item) => item.id === row.id);
                    return (
                      <li key={row.id}>
                        <strong>{row.label}</strong> · {row.durationBusinessDays} dia(s) útil(eis) ·
                        deslocamento {row.offsetBusinessDays}
                        <div className="text-muted-foreground">
                          {date(dates?.startsOn)} → {date(dates?.endsOn)}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {data.reason && (
                  <p className="whitespace-pre-wrap break-words text-muted-foreground">
                    Motivo: {data.reason}
                  </p>
                )}
                {!!data.history.length && (
                  <details>
                    <summary className="cursor-pointer">Histórico de revisões</summary>
                    <ul className="space-y-2 pt-2">
                      {data.history.map((row) => (
                        <li key={row.revision}>
                          Revisão {row.revision}
                          {row.actorName ? ` · ${row.actorName}` : ""}
                          <p className="whitespace-pre-wrap break-words text-muted-foreground">
                            {row.reason}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
            {!allowed && (
              <p className="text-xs text-muted-foreground">
                Alterar exige edição do contrato, gestão do cronograma e consulta de calendários.
              </p>
            )}
          </>
        )}
        {open && data && (
          <OperationalScheduleEditor
            contractId={contractId}
            context={data}
            contextKey={contextKey}
            allowed={allowed}
            onClose={() => setOpen(false)}
            onSaved={async () => {
              setOpen(false);
              await qc.invalidateQueries({ queryKey: ["operational-schedule"] });
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}
