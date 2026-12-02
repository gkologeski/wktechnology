import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  listCandidateFlags,
  scanCandidateFraud,
  resolveCandidateFlag,
} from "@/lib/ats/fraud.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { HrScreenAccess, HrAccessError } from "@/components/hr-access";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { getResourceScope } from "@/lib/access-control/resource-scope.functions";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";

export const Route = createFileRoute("/_authenticated/fraud-flags")({
  component: FraudFlagsPage,
});

type FlagRow = Awaited<ReturnType<typeof listCandidateFlags>>[number];

function FraudFlagsPage() {
  const permissions = usePermissions();
  const { user } = useAuth();
  return (
    <HrScreenAccess resources={["techhire.fraud_flags"]}>
      <FraudFlagsContent
        key={[user?.id, permissions.workspaceId, ...permissions.permissions].join("|")}
      />
    </HrScreenAccess>
  );
}

function FraudFlagsContent() {
  const permissions = usePermissions();
  const { user } = useAuth();
  const list = useServerFn(listCandidateFlags);
  const scan = useServerFn(scanCandidateFraud);
  const resolve = useServerFn(resolveCandidateFlag);
  const resourceScope = useServerFn(getResourceScope);
  const qc = useQueryClient();
  const identity = [user?.id, permissions.workspaceId, ...[...permissions.permissions].sort()];
  const readOnly = readViewAs()?.readOnly === true;
  const canView =
    !permissions.isLoading &&
    !permissions.isError &&
    !!permissions.workspaceId &&
    permissions.canAny([
      "techhire.fraud_flags.view.own",
      "techhire.fraud_flags.view.team",
      "techhire.fraud_flags.view.workspace",
    ]);
  const canScan =
    canView &&
    !readOnly &&
    permissions.canAll([
      "techhire.fraud_flags.view.workspace",
      "techhire.fraud_flags.create.workspace",
      "techhire.fraud_flags.delete.workspace",
      "techhire.candidates.view.workspace",
    ]);

  const q = useQuery({
    queryKey: ["fraud-flags", ...identity],
    queryFn: () => list({ data: undefined as never }),
    enabled: canView,
  });
  const updateScope = useQuery({
    queryKey: ["fraud-flag-update-scope", ...identity],
    queryFn: () => resourceScope({ data: { resource: "techhire.fraud_flags", action: "update" } }),
    enabled:
      canView &&
      permissions.canAny([
        "techhire.fraud_flags.update.own",
        "techhire.fraud_flags.update.team",
        "techhire.fraud_flags.update.workspace",
      ]),
    staleTime: 0,
  });
  const canResolve = (flag: FlagRow) => {
    if (
      !canView ||
      readOnly ||
      updateScope.isPending ||
      updateScope.isError ||
      flag.workspace_id !== permissions.workspaceId ||
      updateScope.data?.workspace_id !== permissions.workspaceId
    )
      return false;
    if (updateScope.data.scope === "workspace")
      return permissions.can("techhire.fraud_flags.update.workspace");
    return (
      updateScope.data.scope !== "none" &&
      updateScope.data.owner_ids?.includes(flag.owner_id) === true &&
      permissions.can(`techhire.fraud_flags.update.${updateScope.data.scope}`)
    );
  };
  const scanM = useMutation({
    mutationFn: () => {
      if (!canScan) throw new Error("Você não tem permissão para recalcular os alertas.");
      return scan({ data: undefined as never });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fraud-flags"] }),
  });
  const resM = useMutation({
    mutationFn: (flag: FlagRow) => {
      if (!canResolve(flag)) throw new Error("Você não tem permissão para resolver este alerta.");
      return resolve({ data: { id: flag.id } });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fraud-flags"] }),
  });
  if (q.isError) return <HrAccessError retry={() => void q.refetch()} />;

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="text-2xl font-semibold">Flags de risco</h1>
          <p className="text-sm text-muted-foreground">
            Duplicatas, CVs suspeitos e sinais de fraude.
          </p>
        </div>
        {canScan && (
          <Button disabled={scanM.isPending} onClick={() => scanM.mutate()}>
            {scanM.isPending ? "Analisando..." : "Rodar scan agora"}
          </Button>
        )}
      </div>
      {(scanM.error || resM.error) && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {(scanM.error || resM.error)?.message}
        </p>
      )}
      <div className="rounded border">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/30">
            <tr>
              <th className="p-2 text-left">Candidato</th>
              <th className="p-2 text-left">Tipo</th>
              <th className="p-2 text-left">Severidade</th>
              <th className="p-2 text-left">Status</th>
              <th className="p-2 text-left"></th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((f: FlagRow) => (
              <tr key={f.id} className="border-b">
                <td className="p-2">{f.ats_candidates?.full_name ?? "-"}</td>
                <td className="p-2">{f.kind}</td>
                <td className="p-2">
                  <Badge
                    variant={
                      f.severity === "high"
                        ? "destructive"
                        : f.severity === "medium"
                          ? "default"
                          : "outline"
                    }
                  >
                    {f.severity}
                  </Badge>
                </td>
                <td className="p-2">{f.resolved ? "Resolvido" : "Aberto"}</td>
                <td className="p-2">
                  {!f.resolved && canResolve(f) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={resM.isPending}
                      onClick={() => resM.mutate(f)}
                    >
                      Marcar resolvido
                    </Button>
                  )}
                </td>
              </tr>
            ))}
            {(q.data ?? []).length === 0 && (
              <tr>
                <td colSpan={5} className="p-6 text-center text-muted-foreground">
                  {q.isPending
                    ? "Carregando alertas…"
                    : canScan
                      ? "Sem flags. Rode um scan."
                      : "Sem alertas de risco."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
