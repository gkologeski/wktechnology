import { usePermissions } from "@/lib/access-control/use-permissions";
import { useWorkCapabilities } from "@/lib/access-control/use-work-capabilities";
import { WorkAction } from "@/components/work-action";
import { HrScreenAccess as Order3ScreenAccess } from "@/components/hr-access";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { DELETE_NOT_ALLOWED_TITLE } from "@/lib/access-control/use-can-delete";
import { ArrowLeft, Package, Play, Save, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { CurrencyCommitInput } from "@/components/ui/currency-commit-input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  getService,
  updateService,
  deleteService,
  activateService,
} from "@/lib/services.functions";
import { formatCurrency, formatDateTime } from "@/lib/crm";
import { supabase } from "@/integrations/supabase/client";
import { confirmDialog } from "@/components/ui/confirm-dialog";

import { IsoDatePicker } from "@/components/iso-date-picker";
import { ServiceExecutionButton } from "@/components/services/service-execution-button";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";
import {
  StandaloneServiceHistory,
  StandaloneServiceStartButton,
  ServiceContractOrigin,
} from "@/components/services/standalone-service-execution";
import { ServiceContractAssociationCard } from "@/components/services/service-contract-association-card";
export const Route = createFileRoute("/_authenticated/services/$id")({
  head: () => ({ meta: [{ title: "Serviço" }] }),
  component: Order3RouteAccess,
});

const STATUS_LABEL: Record<string, string> = {
  pending: "Pendente",
  active: "Ativo",
  paused: "Pausado",
  cancelled: "Cancelado",
  completed: "Concluído",
};

const STATUS_TONE: Record<string, string> = {
  pending: "bg-muted text-muted-foreground",
  active: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  paused: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  cancelled: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
  completed: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
};

function ServiceDetail() {
  const { user } = useAuth();
  const p = usePermissions();
  const { id } = Route.useParams();
  return (
    <ServiceDetailContent
      key={`${user?.id}:${p.workspaceId}:${id}:${Array.from(p.permissions ?? [])
        .sort()
        .join("|")}`}
    />
  );
}

function ServiceDetailContent() {
  const { user } = useAuth();
  const permissions = usePermissions();
  const permissionKey = Array.from(permissions.permissions ?? [])
    .sort()
    .join("|");
  const viewAs = readViewAs();
  const writable =
    !permissions.isLoading && !permissions.isError && !viewAs?.readOnly && viewAs?.mode !== "role";
  const canRead =
    !!user?.id &&
    !!permissions.workspaceId &&
    !permissions.isLoading &&
    !permissions.isError &&
    permissions.canAny(
      ["own", "team", "workspace"].map((scope) => `techservice.services.view.${scope}`),
    );
  const canBill =
    writable &&
    permissions.can("techservice.billing.manage.workspace") &&
    permissions.canAny([
      "techfinance.entries.create.own",
      "techfinance.entries.create.workspace",
    ]) &&
    permissions.canAny(["techfinance.entries.view.own", "techfinance.entries.view.workspace"]);
  const { id } = Route.useParams();
  const contextKey = `${user?.id}:${permissions.workspaceId}:${id}:${permissionKey}:${writable}`;
  const currentContext = useRef(contextKey);
  currentContext.current = contextKey;
  useEffect(
    () => () => {
      currentContext.current = "unmounted";
    },
    [],
  );
  const navigate = useNavigate();
  const qc = useQueryClient();
  const get = useServerFn(getService);
  const update = useServerFn(updateService);
  const remove = useServerFn(deleteService);
  const activate = useServerFn(activateService);

  const {
    data: serviceData,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["service", id, user?.id, permissions.workspaceId, permissionKey],
    queryFn: () => get({ data: { id } }),
    enabled: canRead,
  });
  const row = canRead && !isError ? serviceData : null;
  const standalone = !!row && row.contract_id == null;

  const access = useWorkCapabilities("techservice.services", [id]);
  const canDelete = access.for(id).can_delete;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<string>("pending");
  const [cadence, setCadence] = useState<string>("monthly");
  const [quantity, setQuantity] = useState<number>(1);
  const [unit, setUnit] = useState("");
  const [unitPrice, setUnitPrice] = useState<number>(0);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!row) return;
    setName(row.name ?? "");
    setDescription(row.description ?? "");
    setStatus(row.status ?? "pending");
    setCadence(row.cadence ?? "monthly");
    setQuantity(Number(row.quantity ?? 1));
    setUnit(row.unit ?? "");
    setUnitPrice(Number(row.unit_price ?? 0));
    setStartsAt(row.starts_at ? String(row.starts_at).slice(0, 10) : "");
    setEndsAt(row.ends_at ? String(row.ends_at).slice(0, 10) : "");
  }, [row]);

  const { data: entries = [] } = useQuery({
    queryKey: ["service-entries", id, user?.id, permissions.workspaceId, permissionKey],
    enabled:
      canRead &&
      !!row &&
      !standalone &&
      permissions.canAny(
        ["own", "team", "workspace"].map((scope) => `techfinance.entries.view.${scope}`),
      ),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("financial_entries")
        .select("id, description, amount, currency, due_date, status, direction")
        .eq("service_id", id)
        .order("due_date", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  async function save() {
    if (!writable || !row || !access.for(id).can_update) return;
    const expected = contextKey;
    setSaving(true);
    try {
      await update({
        data: {
          id,
          patch: {
            name,
            description: description || null,
            quantity,
            ...(standalone
              ? {
                  unit: unit.trim() || null,
                  ...(!row.execution_context?.start
                    ? { starts_at: startsAt || null, ends_at: endsAt || null }
                    : {}),
                }
              : {
                  status: status as any,
                  cadence: cadence as any,
                  unit_price: unitPrice,
                  starts_at: startsAt || null,
                  ends_at: endsAt || null,
                }),
          },
        },
      });
      if (currentContext.current !== expected) return;
      toast.success("Alterações salvas.");
      qc.invalidateQueries({ queryKey: ["service", id] });
      qc.invalidateQueries({ queryKey: ["services"] });
      qc.invalidateQueries({ queryKey: ["contract-acceptance"] });
      qc.invalidateQueries({ queryKey: ["contract-services", row?.contract_id] });
      qc.invalidateQueries({ queryKey: ["journey-services"] });
      qc.invalidateQueries({ queryKey: ["standalone-deal-services"] });
    } catch (e) {
      if (currentContext.current === expected) toast.error((e as Error).message);
    } finally {
      if (currentContext.current !== "unmounted") setSaving(false);
    }
  }

  async function activateNow() {
    if (!writable || standalone || !canBill || !access.for(id).can_update) return;
    const expected = contextKey;
    try {
      const res = (await activate({ data: { id } })) as { billing_hold?: string | null } | null;
      if (currentContext.current !== expected) return;
      toast.success(
        res?.billing_hold === "awaiting_signature"
          ? "Serviço ativado. Cobrança retida até a liberação do contrato por aceite ou assinatura."
          : "Serviço ativado.",
      );
      qc.invalidateQueries({ queryKey: ["service", id] });
      qc.invalidateQueries({ queryKey: ["service-entries", id] });
    } catch (e) {
      if (currentContext.current === expected) toast.error((e as Error).message);
    }
  }

  async function del() {
    if (!writable || !canDelete) {
      toast.error(DELETE_NOT_ALLOWED_TITLE);
      return;
    }
    const expected = contextKey;
    if (!(await confirmDialog("Excluir este serviço?")) || currentContext.current !== expected)
      return;
    try {
      await remove({ data: { id } });
      if (currentContext.current !== expected) return;
      toast.success("Serviço excluído.");
      qc.removeQueries({ queryKey: ["service", id] });
      await qc.invalidateQueries({ queryKey: ["services"] });
      navigate({ to: "/services" });
    } catch (e) {
      if (currentContext.current === expected) toast.error((e as Error).message);
    }
  }

  if (isLoading || permissions.isLoading) {
    return <div className="p-6 text-sm text-muted-foreground">Carregando…</div>;
  }
  if (isError)
    return (
      <div className="space-y-3 p-6" role="alert">
        <p>Não foi possível consultar o serviço ou confirmar seu acesso.</p>
        <Button variant="outline" onClick={() => void refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  if (!row) {
    return (
      <div className="p-6 space-y-3">
        <p className="text-sm text-muted-foreground">Serviço não encontrado.</p>
        <Button variant="outline" onClick={() => navigate({ to: "/services" })}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Voltar
        </Button>
      </div>
    );
  }

  const contract = (row as any).contracts;
  const amount = Number(quantity) * Number(unitPrice);

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="ghost" size="icon" onClick={() => navigate({ to: "/services" })}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <Package className="h-6 w-6 text-muted-foreground" />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold truncate">{row.name}</h1>
            <p className="text-xs text-muted-foreground">
              <ServiceContractOrigin contractId={row.contract_id} contract={contract} />
            </p>
          </div>
          <Badge variant="outline" className={STATUS_TONE[row.status] ?? ""}>
            {STATUS_LABEL[row.status] ?? row.status}
          </Badge>
          {row.billing_hold === "awaiting_signature" ? (
            <Badge variant="outline" role="status">
              {row.role === "provider"
                ? "Cobrança retida · conferir aceite ou assinatura"
                : "Cobrança aguardando assinatura do contrato"}
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <ServiceExecutionButton
            serviceId={id}
            status={row.status}
            contractId={row.contract_id}
            canUpdate={writable && access.for(id).can_update}
            manualExecution={standalone}
          />
          {standalone && row.execution_context?.financialMode === "manual" && (
            <StandaloneServiceStartButton
              serviceId={id}
              status={row.status}
              canUpdate={writable && access.for(id).can_update}
            />
          )}
          {!standalone && row.status === "pending" && canBill ? (
            <WorkAction resource="techservice.services" action="update" id={id}>
              <Button variant="outline" onClick={activateNow}>
                <Play className="h-4 w-4 mr-1" /> Ativar
              </Button>
            </WorkAction>
          ) : null}
          <WorkAction resource="techservice.services" action="update" id={id}>
            <Button variant="outline" onClick={save} disabled={saving}>
              <Save className="h-4 w-4 mr-1" /> {saving ? "Salvando…" : "Salvar"}
            </Button>
          </WorkAction>
          <WorkAction resource="techservice.services" action="delete" id={id}>
            <Button
              variant="ghost"
              size="icon"
              onClick={del}
              disabled={!canDelete}
              aria-disabled={!canDelete}
              title={canDelete ? "Excluir serviço" : DELETE_NOT_ALLOWED_TITLE}
              aria-label="Excluir serviço"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </WorkAction>
        </div>
      </div>

      {row.execution_context && <StandaloneServiceHistory context={row.execution_context} />}
      {standalone && !row.execution_context && (
        <p role="alert" className="rounded-md bg-muted/40 p-4 text-sm">
          Serviço sem contrato. Não foi possível confirmar o histórico operacional; iniciar a
          execução está indisponível. Nenhuma cobrança ou pagamento é gerado automaticamente.
        </p>
      )}

      {row.execution_completion && (
        <section className="rounded-md bg-muted/40 p-4 text-sm" aria-label="Conclusão da execução">
          <p className="font-medium">
            Execução concluída em{" "}
            {row.execution_completion.completed_on.split("-").reverse().join("/")}.
          </p>
          <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
            {row.execution_completion.reason}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Registrada em {formatDateTime(row.execution_completion.created_at)}. A assinatura e a
            cobrança são acompanhadas separadamente.
          </p>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Detalhes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Nome</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Descrição</Label>
              <Textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Status</Label>
                <Select
                  value={status}
                  onValueChange={setStatus}
                  disabled={standalone || row.status === "completed"}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(STATUS_LABEL).map(([k, v]) => (
                      <SelectItem
                        key={k}
                        value={k}
                        disabled={k === "completed" && row.status !== "completed"}
                      >
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {standalone
                    ? "Use Iniciar execução ou Concluir execução para registrar cada ação com data e motivo."
                    : row.status === "completed"
                      ? "Execução já concluída. O registro auditado é preservado."
                      : "Para registrar a entrega com data e motivo, use Concluir execução."}
                </p>
              </div>
              {!standalone && row.type === "recurring" ? (
                <div className="space-y-2">
                  <Label>Cadência</Label>
                  <Select value={cadence} onValueChange={setCadence}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="monthly">Mensal</SelectItem>
                      <SelectItem value="quarterly">Trimestral</SelectItem>
                      <SelectItem value="yearly">Anual</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div />
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Quantidade</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                />
              </div>
              <div className="space-y-2">
                <Label>{standalone ? "Unidade" : "Preço unitário"}</Label>
                {standalone ? (
                  <Input value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={40} />
                ) : (
                  <CurrencyCommitInput
                    value={unitPrice}
                    onCommit={(v) => setUnitPrice(typeof v === "number" ? v : 0)}
                    currency={row.currency}
                  />
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>
                  {standalone && !row.execution_context?.start ? "Início previsto" : "Início"}
                </Label>
                <IsoDatePicker
                  ariaLabel="Início"
                  value={startsAt}
                  onChange={(v) => setStartsAt(v ?? "")}
                  disabled={standalone && !!row.execution_context?.start}
                />
              </div>
              <div className="space-y-2">
                <Label>Fim</Label>
                <IsoDatePicker
                  ariaLabel="Fim"
                  value={endsAt}
                  onChange={(v) => setEndsAt(v ?? "")}
                  disabled={standalone && !!row.execution_context?.start}
                />
                {standalone && row.execution_context?.start && (
                  <p className="text-xs text-muted-foreground">
                    A data real de fim é registrada em Concluir execução.
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          {standalone ? (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Execução independente</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <p>
                    {row.role === "provider"
                      ? "WK prestadora ao cliente"
                      : "WK contratante de prestadora"}
                  </p>
                  <p className="text-muted-foreground">
                    Quantidade e período são operacionais. Preços, cobranças e pagamentos não são
                    definidos por esta execução.
                  </p>
                </CardContent>
              </Card>
              <ServiceContractAssociationCard serviceId={id} role={row.role} />
            </>
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Resumo</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Valor por ciclo</span>
                    <span className="tabular-nums font-medium">
                      {formatCurrency(amount, row.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Próxima cobrança</span>
                    <span className="tabular-nums">
                      {row.next_billing_at
                        ? formatDateTime(row.next_billing_at as string).split(" ")[0]
                        : "—"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Direção</span>
                    <span>{row.role === "provider" ? "A receber" : "A pagar"}</span>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Lançamentos gerados</CardTitle>
                </CardHeader>
                <CardContent>
                  {entries.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nenhum lançamento ainda.</p>
                  ) : (
                    <div className="space-y-2">
                      {entries.map((e: any) => (
                        <div key={e.id} className="flex items-center justify-between text-xs">
                          <div className="min-w-0">
                            <div className="truncate">{e.description}</div>
                            <div className="text-muted-foreground">
                              {formatDateTime(e.due_date).split(" ")[0]} · {e.status}
                            </div>
                          </div>
                          <div className="tabular-nums font-medium">
                            {formatCurrency(Number(e.amount), e.currency)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const Order3Page = ServiceDetail;
function Order3RouteAccess() {
  return (
    <Order3ScreenAccess resources={["techservice.services"]}>
      <Order3Page />
    </Order3ScreenAccess>
  );
}
