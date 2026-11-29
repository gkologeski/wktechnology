import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { formatIsoDate } from "@/lib/iso-date";
import { formatDateOnly, formatDateTime } from "@/lib/crm";
import {
  STANDALONE_SERVICE_PERMISSIONS,
  standaloneServiceStartSchema,
  type StandaloneServiceExecutionContext,
  type StandaloneServiceRow,
} from "@/lib/services/standalone-execution";
import { startStandaloneServiceExecution } from "@/lib/services/standalone-execution.functions";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "@tanstack/react-router";

export function ManualServiceBadge() {
  return <Badge variant="outline">Financeiro manual</Badge>;
}

/** The native FK, rather than a permission-filtered join, determines the origin. */
export function ServiceContractOrigin({
  contractId,
  contract,
  showManualBadge = false,
}: {
  contractId: string | null | undefined;
  contract?: { id: string; number?: string | null; title?: string | null } | null;
  showManualBadge?: boolean;
}) {
  if (contractId === null)
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <span>Origem sem contrato</span>
        {showManualBadge && <ManualServiceBadge />}
      </span>
    );
  if (!contractId || !contract || contract.id !== contractId)
    return <span>Contrato de origem indisponível</span>;
  return (
    <Link to="/contracts/$id" params={{ id: contract.id }} className="hover:underline">
      Contrato de origem {contract.number ?? contract.title}
    </Link>
  );
}

const statusLabels: Record<StandaloneServiceRow["status"], string> = {
  pending: "Pendente",
  active: "Em execução",
  paused: "Pausado",
  cancelled: "Cancelado",
  completed: "Concluído",
};

/** The sales journey never renders a purchasing service, even if a stale caller supplied one. */
export function StandaloneDealServices({ rows }: { rows: readonly StandaloneServiceRow[] }) {
  const visible = rows.filter((row) => row.role === "provider" && row.contract_id === null);
  if (!visible.length) return null;
  return (
    <section className="space-y-3" aria-label="Serviços criados sem contrato do negócio">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Serviços criados sem contrato do negócio</h3>
        <ManualServiceBadge />
      </div>
      <p className="text-xs text-muted-foreground">
        Execução independente dos documentos comerciais. Iniciar ou concluir não gera cobrança,
        pagamento, aceite ou assinatura.
      </p>
      <ul className="space-y-3">
        {visible.map((row) => (
          <li key={row.id} className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                className="font-medium text-primary hover:underline"
                to="/services/$id"
                params={{ id: row.id }}
              >
                {row.name}
              </Link>
              <Badge variant="outline">{statusLabels[row.status]}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {row.quantity}
              {row.unit ? ` ${row.unit}` : " unidade(s)"}
              {row.starts_at ? ` · Início: ${formatDateOnly(row.starts_at)}` : ""}
              {row.ends_at ? ` · Fim: ${formatDateOnly(row.ends_at)}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StandaloneServiceHistory({
  context,
}: {
  context: StandaloneServiceExecutionContext;
}) {
  return (
    <section
      className="space-y-3 rounded-md bg-muted/40 p-4 text-sm"
      aria-label="Histórico do serviço sem contrato"
    >
      <div className="flex flex-wrap items-center gap-2">
        <ManualServiceBadge />
        <span className="font-medium">Serviço criado sem contrato</span>
      </div>
      <p>
        Esta execução não gera cobranças ou pagamentos automaticamente. Aceites, assinaturas e
        lançamentos financeiros mantêm seus próprios registros.
      </p>
      <div className="space-y-1 text-muted-foreground">
        <p>
          Entrada registrada por {context.entry.actorName?.trim() || "Usuário não disponível"} em{" "}
          {formatDateTime(context.entry.createdAt)}.
        </p>
        <p className="whitespace-pre-wrap">{context.entry.reason}</p>
      </div>
      {context.start && (
        <div className="space-y-1">
          <p className="font-medium">
            Execução iniciada em {formatDateOnly(context.start.startedOn)}.
          </p>
          <p className="whitespace-pre-wrap text-muted-foreground">{context.start.reason}</p>
          <p className="text-xs text-muted-foreground">
            Início registrado por {context.start.actorName?.trim() || "Usuário não disponível"} em{" "}
            {formatDateTime(context.start.createdAt)}.
          </p>
        </div>
      )}
    </section>
  );
}

export function StandaloneServiceStartButton({
  serviceId,
  status,
  canUpdate,
}: {
  serviceId: string;
  status: string;
  canUpdate: boolean;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const start = useServerFn(startStandaloneServiceExecution);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [startsOn, setStartsOn] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const viewAs = readViewAs();
  const permissionKey = Array.from(p.permissions ?? [])
    .sort()
    .join("|");
  const contextKey = `${user?.id}:${p.workspaceId}:${serviceId}:${permissionKey}:${p.isLoading}:${p.isError}:${canUpdate}:${status}:${!!viewAs?.readOnly}:${viewAs?.mode}`;
  const currentContext = useRef(contextKey);
  currentContext.current = contextKey;
  useEffect(
    () => () => {
      currentContext.current = "unmounted";
    },
    [],
  );
  const allowed =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    canUpdate &&
    status === "pending" &&
    p.can(STANDALONE_SERVICE_PERMISSIONS.start) &&
    p.can("techservice.service_execution.manage.workspace") &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techservice.services.view.${scope}`)) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techservice.services.update.${scope}`));
  const valid =
    startsOn <= formatIsoDate(new Date()) &&
    standaloneServiceStartSchema.safeParse({ serviceId, startsOn, reason }).success;
  if (!allowed) return null;

  async function submit() {
    if (!allowed || !valid || busy) return;
    const expected = contextKey;
    setBusy(true);
    try {
      await start({ data: { serviceId, startsOn, reason: reason.trim() } });
      if (currentContext.current !== expected) return;
      toast.success("Execução iniciada. Nenhuma cobrança ou pagamento foi gerado.");
      setOpen(false);
      setStartsOn("");
      setReason("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["service", serviceId] }),
        qc.invalidateQueries({ queryKey: ["services"] }),
        qc.invalidateQueries({ queryKey: ["standalone-deal-services"] }),
        qc.invalidateQueries({ queryKey: ["journey-services"] }),
        qc.invalidateQueries({ queryKey: ["deal-contracting-journey"] }),
      ]);
    } catch (error) {
      if (currentContext.current === expected)
        toast.error(
          error instanceof Error ? error.message : "Não foi possível iniciar a execução.",
        );
    } finally {
      if (currentContext.current !== "unmounted") setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Play className="mr-1 h-3.5 w-3.5" aria-hidden />
        Iniciar execução
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Iniciar execução sem contrato</DialogTitle>
            <DialogDescription>
              Registre o início real e o motivo. A ação não gera cobranças ou pagamentos e não
              substitui aceite ou assinatura.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="standalone-service-started-on">Data real de início *</Label>
            <IsoDatePicker
              id="standalone-service-started-on"
              ariaLabel="Data real de início"
              value={startsOn}
              onChange={(value) => setStartsOn(value ?? "")}
              max={formatIsoDate(new Date())}
              required
              disabled={busy}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="standalone-service-start-reason">
              Motivo e autorização para iniciar *
            </Label>
            <Textarea
              id="standalone-service-start-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={10}
              maxLength={2000}
              disabled={busy}
            />
            <p className="text-xs text-muted-foreground">
              Mínimo de 10 caracteres. Seu usuário e a data ficam registrados no histórico interno.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button disabled={!valid || busy} onClick={() => void submit()}>
              {busy ? "Iniciando…" : "Confirmar início da execução"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
