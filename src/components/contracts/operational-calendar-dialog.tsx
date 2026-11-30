import { useEffect, useRef, useState } from "react";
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
  OPERATIONAL_SCHEDULE_PERMISSIONS,
  businessCalendarSaveSchema,
  OPERATIONAL_SCHEDULE_LIMITS,
  type BusinessCalendarDefinition,
  type BusinessCalendarRow,
} from "@/lib/contracts/operational-schedule";
import { saveBusinessCalendar } from "@/lib/contracts/operational-schedule.functions";

export const OPERATIONAL_WEEKDAYS = [
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
  "Domingo",
];
export function OperationalCalendarDialog({
  calendar,
  allowed,
  onClose,
  onSaved,
}: {
  calendar: BusinessCalendarRow | null;
  allowed: boolean;
  onClose: () => void;
  onSaved: (row: BusinessCalendarRow) => void;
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
    permissions.can(OPERATIONAL_SCHEDULE_PERMISSIONS.calendarView) &&
    permissions.can(OPERATIONAL_SCHEDULE_PERMISSIONS.calendarManage) &&
    permissions.canAny(
      ["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`),
    );
  const authorityRef = useRef(authority);
  authorityRef.current = authority;
  const save = useServerFn(saveBusinessCalendar);
  const [definition, setDefinition] = useState<BusinessCalendarDefinition>(
    () =>
      calendar?.definition ?? {
        name: "",
        timeZone: "",
        weekdays: [],
        exceptions: [],
        confirmed: true,
      },
  );
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  const request = useRef<{ fingerprint: string; id: string } | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const change = (next: BusinessCalendarDefinition) => {
    setDefinition(next);
    setConfirmed(false);
    setError("");
  };
  const submit = async () => {
    if (!authority || busy || !confirmed) return;
    const fingerprint = JSON.stringify({
      calendarId: calendar?.id ?? null,
      revision: calendar?.revision ?? 0,
      definition,
      reason,
    });
    if (request.current?.fingerprint !== fingerprint)
      request.current = { fingerprint, id: crypto.randomUUID() };
    const parsed = businessCalendarSaveSchema.safeParse({
      calendarId: calendar?.id ?? null,
      expectedRevision: calendar?.revision ?? 0,
      requestId: request.current.id,
      definition,
      reason,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Confira os campos.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const row = await save({ data: parsed.data });
      if (mounted.current && authorityRef.current) onSaved(row);
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error ? failure.message : "Não foi possível salvar o calendário.",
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
            <DialogTitle>Acesso ao calendário indisponível</DialogTitle>
            <DialogDescription>
              O usuário, workspace ou as permissões mudaram. Feche e reabra após conferir o acesso.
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{calendar ? "Revisar calendário" : "Criar calendário"}</DialogTitle>
          <DialogDescription>
            A nova versão só será usada nos cronogramas que a escolherem explicitamente. Nenhum
            feriado é incluído automaticamente.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={!authority || busy} className="space-y-4">
          <div>
            <Label htmlFor="operational-calendar-name">Nome</Label>
            <Input
              id="operational-calendar-name"
              value={definition.name}
              onChange={(event) => change({ ...definition, name: event.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="operational-calendar-zone">Fuso IANA</Label>
            <Input
              id="operational-calendar-zone"
              value={definition.timeZone}
              placeholder="Ex.: America/Sao_Paulo"
              onChange={(event) => change({ ...definition, timeZone: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label>Dias de expediente</Label>
            <div className="flex flex-wrap gap-3">
              {OPERATIONAL_WEEKDAYS.map((label, index) => (
                <label key={label} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={definition.weekdays.includes(index + 1)}
                    onChange={(event) =>
                      change({
                        ...definition,
                        weekdays: event.target.checked
                          ? [...definition.weekdays, index + 1]
                          : definition.weekdays.filter((day) => day !== index + 1),
                      })
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => change({ ...definition, weekdays: [1, 2, 3, 4, 5] })}
            >
              Selecionar segunda a sexta
            </Button>
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Label>Exceções de data</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={definition.exceptions.length >= OPERATIONAL_SCHEDULE_LIMITS.exceptions}
                onClick={() =>
                  change({
                    ...definition,
                    exceptions: [
                      ...definition.exceptions,
                      { date: "", isWorking: false, label: "" },
                    ],
                  })
                }
              >
                Adicionar data
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Cadastre manualmente os dias sem expediente ou os dias extras de trabalho. Importações
              não são aplicadas a este calendário por conta própria.
            </p>
            {definition.exceptions.map((row, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <IsoDatePicker
                  ariaLabel={`Data da exceção ${index + 1}`}
                  value={row.date || null}
                  onChange={(date) =>
                    change({
                      ...definition,
                      exceptions: definition.exceptions.map((entry, n) =>
                        n === index ? { ...entry, date: date ?? "" } : entry,
                      ),
                    })
                  }
                />
                <Input
                  aria-label={`Descrição da exceção ${index + 1}`}
                  placeholder="Descrição"
                  value={row.label}
                  onChange={(event) =>
                    change({
                      ...definition,
                      exceptions: definition.exceptions.map((entry, n) =>
                        n === index ? { ...entry, label: event.target.value } : entry,
                      ),
                    })
                  }
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    change({
                      ...definition,
                      exceptions: definition.exceptions.filter((_, n) => n !== index),
                    })
                  }
                >
                  Remover
                </Button>
                <label className="flex items-center gap-2 text-sm sm:col-span-3">
                  <input
                    type="checkbox"
                    checked={row.isWorking}
                    onChange={(event) =>
                      change({
                        ...definition,
                        exceptions: definition.exceptions.map((entry, n) =>
                          n === index ? { ...entry, isWorking: event.target.checked } : entry,
                        ),
                      })
                    }
                  />
                  Esta data tem expediente, mesmo fora dos dias selecionados.
                </label>
              </div>
            ))}
          </div>
          <div>
            <Label htmlFor="operational-calendar-reason">Motivo da versão</Label>
            <Textarea
              id="operational-calendar-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            Conferi o fuso, os dias de expediente e as exceções. Serão consideradas somente as datas
            cadastradas.
          </label>
        </fieldset>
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
            disabled={!authority || busy || !confirmed}
            onClick={() => void submit()}
          >
            {busy ? "Salvando…" : "Salvar versão do calendário"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
