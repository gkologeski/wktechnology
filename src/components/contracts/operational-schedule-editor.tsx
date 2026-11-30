import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  OPERATIONAL_SCHEDULE_LIMITS,
  OPERATIONAL_SCHEDULE_PERMISSIONS,
  operationalSchedulePreviewSchema,
  operationalScheduleSaveSchema,
  type BusinessCalendarRow,
  type OperationalScheduleContext,
  type OperationalSchedulePlan,
  type OperationalSchedulePreview,
} from "@/lib/contracts/operational-schedule";
import {
  listBusinessCalendars,
  previewOperationalSchedule,
  saveOperationalSchedule,
} from "@/lib/contracts/operational-schedule.functions";
import { OperationalCalendarDialog } from "./operational-calendar-dialog";

export function OperationalScheduleEditor({
  contractId,
  context,
  contextKey,
  allowed,
  onClose,
  onSaved,
}: {
  contractId: string;
  context: OperationalScheduleContext;
  contextKey: string;
  allowed: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { user } = useAuth();
  const permissions = usePermissions();
  const viewAs = readViewAs();
  const [opening] = useState(() => ({
    actor: user?.id,
    workspace: permissions.workspaceId,
    view: viewAs?.viewId,
  }));
  const authority =
    allowed &&
    !!user?.id &&
    !!permissions.workspaceId &&
    !permissions.isLoading &&
    !permissions.isError &&
    user.id === opening.actor &&
    permissions.workspaceId === opening.workspace &&
    viewAs?.viewId === opening.view &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    permissions.can(OPERATIONAL_SCHEDULE_PERMISSIONS.manage) &&
    permissions.can(OPERATIONAL_SCHEDULE_PERMISSIONS.calendarView) &&
    permissions.canAny(
      ["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`),
    ) &&
    permissions.canAny(
      ["own", "team", "workspace"].map((scope) => `techcontracts.contracts.update.${scope}`),
    );
  const authorityRef = useRef(authority);
  authorityRef.current = authority;
  const list = useServerFn(listBusinessCalendars),
    preview = useServerFn(previewOperationalSchedule),
    save = useServerFn(saveOperationalSchedule);
  const qc = useQueryClient();
  const calendars = useQuery({
    queryKey: ["business-calendars", contextKey],
    queryFn: () => list({ data: {} }),
    enabled: authority && context.canViewCalendars,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const [plan, setPlan] = useState<OperationalSchedulePlan>(
    () => context.plan ?? { startOn: null, includeStartDay: true, items: [] },
  );
  const [selected, setSelected] = useState(context.calendarSnapshot?.revisionId ?? "");
  const [savedCalendar, setSavedCalendar] = useState<BusinessCalendarRow | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<{
    fingerprint: string;
    value: OperationalSchedulePreview;
  } | null>(null);
  const [calendarEditor, setCalendarEditor] = useState<"new" | "selected" | null>(null);
  const mounted = useRef(true),
    request = useRef<{ fingerprint: string; id: string } | null>(null);
  const fingerprint = JSON.stringify({ calendarRevisionId: selected, plan });
  const currentFingerprint = useRef(fingerprint);
  currentFingerprint.current = fingerprint;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setConfirmation(null);
    setError("");
  }, [fingerprint]);
  const rows = [...(calendars.data?.items ?? [])];
  if (
    context.calendarSnapshot &&
    !rows.some((row) => row.revisionId === context.calendarSnapshot!.revisionId)
  )
    rows.push(context.calendarSnapshot);
  if (savedCalendar && !rows.some((row) => row.revisionId === savedCalendar.revisionId))
    rows.push(savedCalendar);
  const selectedCalendar = rows.find((row) => row.revisionId === selected) ?? null;
  const ready =
    authority &&
    !busy &&
    calendars.isFetchedAfterMount &&
    !calendars.isFetching &&
    !calendars.isError;
  const parsed = () =>
    operationalSchedulePreviewSchema.safeParse({ contractId, calendarRevisionId: selected, plan });
  const check = async () => {
    if (!ready) return;
    const input = parsed();
    if (!input.success) {
      setError(input.error.issues[0]?.message ?? "Confira as etapas e o calendário.");
      return;
    }
    const opening = fingerprint;
    setBusy(true);
    setError("");
    try {
      const value = await preview({ data: input.data });
      if (mounted.current && authorityRef.current && currentFingerprint.current === opening)
        setConfirmation({ fingerprint: opening, value });
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error ? failure.message : "Não foi possível calcular a prévia.",
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const submit = async () => {
    if (!ready || confirmation?.fingerprint !== fingerprint) return;
    const operation = JSON.stringify({ fingerprint, reason, expectedRevision: context.revision });
    if (request.current?.fingerprint !== operation)
      request.current = { fingerprint: operation, id: crypto.randomUUID() };
    const input = operationalScheduleSaveSchema.safeParse({
      contractId,
      calendarRevisionId: selected,
      plan,
      reason,
      expectedRevision: context.revision,
      requestId: request.current.id,
      previewHash: confirmation.value.previewHash,
    });
    if (!input.success) {
      setError(input.error.issues[0]?.message ?? "Confira o motivo.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await save({ data: input.data });
      if (mounted.current && authorityRef.current) await onSaved();
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error ? failure.message : "Não foi possível salvar o cronograma.",
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  if (!authority)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Acesso ao cronograma indisponível</DialogTitle>
            <DialogDescription>
              O usuário, workspace ou as permissões mudaram. Reabra a ficha para conferir o contexto
              atual.
            </DialogDescription>
          </DialogHeader>
          <Button onClick={onClose}>Fechar</Button>
        </DialogContent>
      </Dialog>
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Cronograma operacional deste contrato</DialogTitle>
          <DialogDescription>
            Compra e venda mantêm prazos próprios. Salvar não altera documentos, assinatura, início
            real, jornada, SLA ou faturamento.
          </DialogDescription>
        </DialogHeader>
        {calendars.isError ? (
          <div role="alert">
            <p>Não foi possível carregar os calendários.</p>
            <Button variant="outline" onClick={() => void calendars.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !calendars.isFetchedAfterMount || calendars.isFetching ? (
          <p role="status">Conferindo calendários…</p>
        ) : (
          <fieldset disabled={!ready} className="space-y-4">
            <div>
              <Label htmlFor="schedule-calendar">Versão do calendário</Label>
              <select
                id="schedule-calendar"
                className="flex h-10 w-full rounded-md border bg-background px-3 text-sm"
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">Escolha explicitamente</option>
                {rows.map((row) => (
                  <option key={row.revisionId} value={row.revisionId}>
                    {row.definition.name} · versão {row.revision}
                  </option>
                ))}
              </select>
              {context.canManageCalendars && calendars.data?.canManage && (
                <div className="mt-2 flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setCalendarEditor("new")}
                  >
                    Criar calendário
                  </Button>
                  {selectedCalendar && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setCalendarEditor("selected")}
                    >
                      Revisar calendário
                    </Button>
                  )}
                </div>
              )}
              {calendars.data?.hasMore && (
                <p className="text-xs text-muted-foreground">
                  A lista exibe até 100 calendários. Consulte a administração para localizar outro.
                </p>
              )}
            </div>
            <div>
              <Label htmlFor="schedule-start">Início previsto (opcional)</Label>
              <IsoDatePicker
                id="schedule-start"
                value={plan.startOn}
                onChange={(startOn) => setPlan({ ...plan, startOn })}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Sem data, o plano fica salvo com previsão pendente; nenhum início é presumido.
              </p>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={plan.includeStartDay}
                onChange={(event) => setPlan({ ...plan, includeStartDay: event.target.checked })}
              />
              Contar a data de início, se houver expediente. Desmarcado: contar a partir do próximo
              dia útil.
            </label>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Etapas e deslocamentos explícitos</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={plan.items.length >= OPERATIONAL_SCHEDULE_LIMITS.items}
                  onClick={() =>
                    setPlan({
                      ...plan,
                      items: [
                        ...plan.items,
                        {
                          id: crypto.randomUUID(),
                          label: "",
                          offsetBusinessDays: 0,
                          durationBusinessDays: 1,
                        },
                      ],
                    })
                  }
                >
                  Adicionar etapa
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Deslocamento zero inicia no primeiro dia considerado. Etapas podem se sobrepor; a
                sequência não é inferida pelas horas.
              </p>
              {plan.items.map((row, index) => (
                <div key={row.id} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
                  <Input
                    aria-label={`Nome da etapa ${index + 1}`}
                    value={row.label}
                    placeholder="Etapa"
                    onChange={(event) =>
                      setPlan({
                        ...plan,
                        items: plan.items.map((entry) =>
                          entry.id === row.id ? { ...entry, label: event.target.value } : entry,
                        ),
                      })
                    }
                  />
                  <div>
                    <Label htmlFor={`offset-${row.id}`}>Deslocamento útil</Label>
                    <Input
                      id={`offset-${row.id}`}
                      type="number"
                      min={0}
                      max={OPERATIONAL_SCHEDULE_LIMITS.businessDays}
                      value={row.offsetBusinessDays}
                      onChange={(event) =>
                        setPlan({
                          ...plan,
                          items: plan.items.map((entry) =>
                            entry.id === row.id
                              ? { ...entry, offsetBusinessDays: Number(event.target.value) }
                              : entry,
                          ),
                        })
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor={`duration-${row.id}`}>Duração útil</Label>
                    <Input
                      id={`duration-${row.id}`}
                      type="number"
                      min={1}
                      max={OPERATIONAL_SCHEDULE_LIMITS.businessDays}
                      value={row.durationBusinessDays}
                      onChange={(event) =>
                        setPlan({
                          ...plan,
                          items: plan.items.map((entry) =>
                            entry.id === row.id
                              ? { ...entry, durationBusinessDays: Number(event.target.value) }
                              : entry,
                          ),
                        })
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      setPlan({ ...plan, items: plan.items.filter((entry) => entry.id !== row.id) })
                    }
                  >
                    Remover
                  </Button>
                </div>
              ))}
            </div>
            <div>
              <Label htmlFor="schedule-reason">Motivo desta revisão</Label>
              <Textarea
                id="schedule-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          </fieldset>
        )}
        {confirmation?.fingerprint === fingerprint && (
          <div role="status" className="space-y-2 text-sm">
            <p className="font-medium">Prévia calculada no servidor</p>
            {confirmation.value.computed.status === "start_required" ? (
              <p>Início não informado: datas permanecem pendentes.</p>
            ) : confirmation.value.computed.status === "empty" ? (
              <p>Nenhuma etapa nesta revisão. O histórico anterior será preservado.</p>
            ) : (
              <ul>
                {confirmation.value.computed.items.map((row) => (
                  <li key={row.id}>
                    {plan.items.find((item) => item.id === row.id)?.label}: {row.startsOn} →{" "}
                    {row.endsOn}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!ready || !selected}
            onClick={() => void check()}
          >
            Calcular e conferir prévia
          </Button>
          <Button
            type="button"
            disabled={!ready || confirmation?.fingerprint !== fingerprint}
            onClick={() => void submit()}
          >
            {busy ? "Conferindo…" : "Salvar revisão operacional"}
          </Button>
        </DialogFooter>
        {calendarEditor && (
          <OperationalCalendarDialog
            key={calendarEditor + selected}
            calendar={calendarEditor === "selected" ? selectedCalendar : null}
            allowed={authority && context.canManageCalendars && !!calendars.data?.canManage}
            onClose={() => setCalendarEditor(null)}
            onSaved={(row) => {
              setCalendarEditor(null);
              setSavedCalendar(row);
              setSelected(row.revisionId);
              void qc.invalidateQueries({ queryKey: ["business-calendars"] });
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
