import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import {
  OPERATIONAL_EXECUTION_PERMISSIONS,
  OPERATIONAL_ACTION_LABEL,
  operationalTransitionSchema,
  type OperationalAction,
  type OperationalExecutionContext,
  type OperationalResponsible,
} from "@/lib/contracts/operational-execution";
import {
  searchOperationalResponsibles,
  transitionOperationalExecution,
} from "@/lib/contracts/operational-execution.functions";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { SearchCreateField } from "@/components/ui/search-create-field";

export function OperationalExecutionDialog({
  contractId,
  context,
  action,
  identity,
  allowed,
  onClose,
  onDone,
}: {
  contractId: string;
  context: OperationalExecutionContext;
  action: OperationalAction;
  identity: string;
  allowed: boolean;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const p = usePermissions(),
    viewAs = readViewAs(),
    search = useServerFn(searchOperationalResponsibles),
    transition = useServerFn(transitionOperationalExecution);
  const [opening] = useState(() => ({
    revision: context.revision,
    source: context.sourceHash,
    identity,
  }));
  const [date, setDate] = useState(""),
    [reason, setReason] = useState(""),
    [text, setText] = useState(""),
    [responsible, setResponsible] = useState<OperationalResponsible | null>(null),
    [request, setRequest] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const mounted = useRef(false),
    live = useRef(identity);
  live.current = identity;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const stale =
    context.revision !== opening.revision ||
    context.sourceHash !== opening.source ||
    identity !== opening.identity;
  const locked =
    !allowed ||
    stale ||
    busy ||
    p.isLoading ||
    p.isError ||
    !p.workspaceId ||
    viewAs?.readOnly ||
    viewAs?.mode === "role" ||
    !p.can(OPERATIONAL_EXECUTION_PERMISSIONS.view) ||
    !p.can(OPERATIONAL_EXECUTION_PERMISSIONS.manage) ||
    !context.actions.includes(action);
  const term = useDebouncedValue(text, 300).trim(),
    debouncing = term !== text.trim();
  const result = useQuery({
    queryKey: ["operational-responsible-picker", identity, opening.revision, opening.source, term],
    queryFn: () => search({ data: { contractId, search: term } }),
    enabled: !locked && !responsible && term.length >= 2,
    retry: false,
    staleTime: 0,
  });
  const options =
    locked || debouncing || result.isFetching || result.isError ? [] : (result.data ?? []);
  const command = {
    contractId,
    timeZone: context.timeZone,
    expectedRevision: opening.revision,
    expectedSource: opening.source,
    requestId: request,
    action,
    effectiveOn: date,
    responsibleId: responsible?.id ?? "",
    reason,
  };
  const valid = operationalTransitionSchema.safeParse(command);
  const dateValid =
    !!date &&
    date <= context.today &&
    (!context.lastEffectiveOn || date >= context.lastEffectiveOn);
  function changed() {
    setRequest(crypto.randomUUID());
    setError("");
  }
  async function submit() {
    if (locked || !valid.success || !dateValid) return;
    const expected = identity;
    setBusy(true);
    setError("");
    try {
      const response = await transition({ data: valid.data });
      if (!mounted.current || live.current !== expected) return;
      if (response.operationRevision <= opening.revision)
        throw new Error("Não foi possível conferir a revisão registrada. Reabra a consulta.");
      toast.success(
        response.duplicate
          ? "A decisão já estava registrada."
          : "Decisão operacional registrada. Serviços e financeiro permanecem nos fluxos próprios.",
      );
      await onDone();
    } catch (failure) {
      if (mounted.current && live.current === expected)
        setError(
          failure instanceof Error
            ? failure.message
            : "Não foi possível registrar. O rascunho foi mantido.",
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-w-lg max-h-[90vh] overflow-y-auto"
        onEscapeKeyDown={(event) => {
          if (busy || document.activeElement?.getAttribute("aria-expanded") === "true")
            event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{OPERATIONAL_ACTION_LABEL[action]}</DialogTitle>
          <DialogDescription>
            Confirme a decisão sobre a prestação deste contrato. Esta ação não muda serviços,
            projetos, documentos, assinaturas, aprovações ou lançamentos financeiros.
          </DialogDescription>
        </DialogHeader>
        {stale && (
          <p role="alert" className="text-sm text-destructive">
            A origem ou a revisão mudou. Feche e reabra para conferir; o rascunho não substituiu os
            dados atuais.
          </p>
        )}
        {!allowed && (
          <p role="alert" className="text-sm text-destructive">
            O acesso mudou. A confirmação está bloqueada.
          </p>
        )}
        <div className="space-y-2">
          <Label htmlFor="operational-effective">Data real da decisão *</Label>
          <IsoDatePicker
            id="operational-effective"
            ariaLabel="Data real da decisão"
            value={date}
            onChange={(value) => {
              if (!locked) {
                setDate(value ?? "");
                changed();
              }
            }}
            min={context.lastEffectiveOn ?? undefined}
            max={context.today}
            disabled={locked}
          />
          <p className="text-xs text-muted-foreground">
            Fuso de referência: {context.timeZone}. Não informe uma data futura ou anterior à última
            decisão.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="operational-responsible">Responsável ativo *</Label>
          <SearchCreateField
            id="operational-responsible"
            label="Responsável ativo"
            text={responsible?.label ?? text}
            selectedId={responsible?.id ?? null}
            options={options}
            loading={!locked && (result.isFetching || debouncing)}
            searched={!locked && term.length >= 2 && !debouncing && result.isSuccess}
            error={
              !locked && result.isError
                ? "Não foi possível consultar os responsáveis ativos."
                : null
            }
            disabled={locked}
            onTextChange={(value) => {
              if (!locked) {
                setText(value.slice(0, 160));
                setResponsible(null);
                changed();
              }
            }}
            onPick={(option) => {
              const row = options.find((value) => value.id === option.id);
              if (row && !locked) {
                setResponsible(row);
                setText(row.label);
                changed();
              }
            }}
            onClear={() => {
              if (!locked) {
                setResponsible(null);
                setText("");
                changed();
              }
            }}
            onRetry={() => {
              if (!locked) void result.refetch();
            }}
          />
          <p className="text-xs text-muted-foreground">
            Selecione um membro ativo deste workspace. Nenhum acesso ou substituto é criado por esta
            escolha.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="operational-reason">Motivo e referência *</Label>
          <Textarea
            id="operational-reason"
            value={reason}
            maxLength={2000}
            disabled={locked}
            onChange={(event) => {
              if (!locked) {
                setReason(event.target.value);
                changed();
              }
            }}
          />
          <p className="text-xs text-muted-foreground">
            Mínimo de 10 caracteres. Compra e venda têm registros independentes; não inclua
            condições comerciais da outra parte.
          </p>
        </div>
        {date && !dateValid && (
          <p role="alert" className="text-sm text-destructive">
            Confira a data real e a sequência das decisões.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error} O rascunho foi mantido. Confira o resultado antes de repetir.
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={locked || !valid.success || !dateValid} onClick={() => void submit()}>
            {busy ? "Registrando…" : "Confirmar decisão operacional"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
