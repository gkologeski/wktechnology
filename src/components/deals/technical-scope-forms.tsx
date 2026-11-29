import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ActivityDateTimePicker } from "@/components/activity/activity-date-time-picker";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/crm";
import { getTechnicalScopeMembers } from "@/lib/deals/technical-scope.functions";
import type {
  CreateDealTechnicalScopeInput,
  DealTechnicalScopeContext,
  TechnicalScopePerson,
  TechnicalScopeSource,
} from "@/lib/deals/technical-scope-types";
import type { ProposalServiceScope } from "@/lib/proposals/proposal-service-scope";
import { TechnicalScopeEditor } from "./technical-scope-editor";
import { TechnicalScopeNotificationSetup } from "./technical-scope-notification-setup";

export function TechnicalScopeRequestForm({
  context,
  source,
  initialScope,
  submit,
  disabled,
  close,
  parentRequestId,
  initialTitle,
  initialQuestion,
}: {
  context: DealTechnicalScopeContext;
  source: TechnicalScopeSource;
  initialScope: ProposalServiceScope;
  submit: (input: CreateDealTechnicalScopeInput) => Promise<void>;
  disabled: boolean;
  close: () => void;
  parentRequestId?: string;
  initialTitle?: string;
  initialQuestion?: string;
}) {
  const [title, setTitle] = useState(initialTitle ?? "Apoio técnico para proposta");
  const [question, setQuestion] = useState(initialQuestion ?? "");
  const [firstDue, setFirstDue] = useState<string | null>(null);
  const [deliveryDue, setDeliveryDue] = useState<string | null>(null);
  const [urgent, setUrgent] = useState(false);
  const [assignee, setAssignee] = useState(
    context.assignees.find((person) => person.id === context.settings.manager?.id)?.id ?? "",
  );
  const [scope, setScope] = useState(initialScope);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const operation = useRef(crypto.randomUUID());
  const writable = !disabled && !busy && context.capabilities.canCreate;
  const send = async () => {
    if (!writable) return;
    if (title.trim().length < 3 || question.trim().length < 10) {
      setError(
        "Informe um título com pelo menos 3 caracteres e descreva as informações necessárias com pelo menos 10 caracteres.",
      );
      return;
    }
    if (
      !firstDue ||
      !deliveryDue ||
      !Number.isFinite(Date.parse(firstDue)) ||
      !Number.isFinite(Date.parse(deliveryDue)) ||
      Date.parse(firstDue) <= Date.now() ||
      Date.parse(firstDue) > Date.parse(deliveryDue)
    ) {
      setError("A primeira resposta precisa estar no futuro e até a entrega do escopo.");
      return;
    }
    if (
      !context.assignees.some(
        (person) => person.id === assignee && person.active && person.eligible,
      )
    ) {
      setError("Selecione um responsável ativo com acesso de resposta técnica.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await submit({
        ...source,
        operationId: operation.current,
        title: title.trim(),
        question: question.trim(),
        assigneeId: assignee,
        firstResponseDueAt: firstDue,
        deliveryDueAt: deliveryDue,
        urgent,
        initialScope: scope,
        ...(parentRequestId ? { parentRequestId } : {}),
      });
      operation.current = crypto.randomUUID();
      close();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Não foi possível registrar a solicitação.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="technical-request-title">O que você precisa preparar?</Label>
          <Input
            id="technical-request-title"
            value={title}
            maxLength={240}
            disabled={!writable}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="technical-request-question">
            Informações necessárias para a proposta
          </Label>
          <Textarea
            id="technical-request-question"
            value={question}
            maxLength={6000}
            rows={4}
            disabled={!writable}
            onChange={(e) => setQuestion(e.target.value)}
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="technical-request-assignee">Responsável técnico</Label>
          <Select value={assignee} disabled={!writable} onValueChange={setAssignee}>
            <SelectTrigger id="technical-request-assignee">
              <SelectValue placeholder="Escolha o responsável" />
            </SelectTrigger>
            <SelectContent>
              {context.assignees
                .filter((p) => p.active && p.eligible)
                .map((person) => (
                  <SelectItem key={person.id} value={person.id}>
                    {person.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {!context.assignees.some((p) => p.active && p.eligible) && (
            <p role="status" className="text-sm text-muted-foreground">
              Nenhum responsável está disponível. Um administrador deve configurar um gestor ativo
              com acesso de resposta técnica.
            </p>
          )}
        </div>
        <div className="space-y-1">
          <Label>Primeira resposta até</Label>
          <ActivityDateTimePicker
            value={firstDue}
            onChange={setFirstDue}
            valueFormat="iso"
            optional={false}
            disabled={!writable}
            ariaLabel="Primeira resposta até"
          />
        </div>
        <div className="space-y-1">
          <Label>Escopo pronto até</Label>
          <ActivityDateTimePicker
            value={deliveryDue}
            onChange={setDeliveryDue}
            valueFormat="iso"
            optional={false}
            disabled={!writable}
            ariaLabel="Escopo pronto até"
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id="technical-request-urgent"
          checked={urgent}
          disabled={!writable}
          onCheckedChange={(checked) => setUrgent(checked === true)}
        />
        <Label htmlFor="technical-request-urgent">Prioridade alta</Label>
      </div>
      <p className="text-sm text-muted-foreground">
        Confira o contexto, o escopo, as quantidades, as horas e os prazos compartilhados com a Área
        Técnica.
      </p>
      <details>
        <summary className="cursor-pointer text-sm font-medium">
          Conferir escopo encaminhado
        </summary>
        <div className="pt-4">
          <TechnicalScopeEditor value={scope} canEdit={writable} onChange={setScope} />
        </div>
      </details>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={close}>
          Cancelar
        </Button>
        <Button disabled={!writable || !assignee} onClick={() => void send()}>
          {busy ? "Registrando…" : "Registrar solicitação"}
        </Button>
      </div>
    </div>
  );
}

export function TechnicalScopeSettings({
  context,
  disabled,
  save,
}: {
  context: DealTechnicalScopeContext;
  disabled: boolean;
  save: (input: {
    managerId: string;
    substituteId: string | null;
    operationId: string;
  }) => Promise<void>;
}) {
  const p = usePermissions();
  const { user } = useAuth();
  const getMembers = useServerFn(getTechnicalScopeMembers);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [manager, setManager] = useState(context.settings.manager?.id ?? "");
  const [substitute, setSubstitute] = useState(context.settings.substitute?.id ?? "none");
  const identity = JSON.stringify([p.workspaceId, user?.id ?? null]);
  const [pickedIdentity, setPickedIdentity] = useState(identity);
  const [pickedManager, setPickedManager] = useState<TechnicalScopePerson | null>(
    context.settings.manager,
  );
  const [pickedSubstitute, setPickedSubstitute] = useState<TechnicalScopePerson | null>(
    context.settings.substitute,
  );
  const [busy, setBusy] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef(crypto.randomUUID());
  useEffect(() => {
    setPickedIdentity(identity);
    setPickedManager(null);
    setPickedSubstitute(null);
    setOpen(false);
    setSearch("");
    setQuery("");
    operation.current = crypto.randomUUID();
  }, [identity]);
  const allowed =
    !disabled &&
    !p.isLoading &&
    !p.isError &&
    !!p.workspaceId &&
    !!user &&
    p.can("techsales.technical_scope.assign.workspace") &&
    context.capabilities.canConfigure;
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const members = useQuery({
    queryKey: ["technical-scope-members", p.workspaceId, user?.id, query],
    queryFn: () => getMembers({ data: { search: query } }) as Promise<TechnicalScopePerson[]>,
    enabled: open && allowed,
    staleTime: 0,
    gcTime: 0,
  });
  const choices = Array.from(
    new Map(
      [
        ...[context.settings.manager, context.settings.substitute].filter(
          (x): x is TechnicalScopePerson => !!x,
        ),
        ...[pickedManager, pickedSubstitute].filter((x): x is TechnicalScopePerson => !!x),
        ...(members.data ?? []),
      ].map((person) => [person.id, person]),
    ).values(),
  );
  const memberLabel = (person: TechnicalScopePerson) => {
    const duplicate =
      choices.filter(
        (choice) => choice.name.toLocaleLowerCase() === person.name.toLocaleLowerCase(),
      ).length > 1;
    return (
      person.name +
      (duplicate
        ? ` · cadastro ${person.createdAt ? formatDateTime(person.createdAt) : person.id.slice(-6)}`
        : "")
    );
  };
  if (!allowed || pickedIdentity !== identity) return null;
  const commit = async () => {
    if (
      !allowed ||
      pickedIdentity !== identity ||
      busy ||
      !manager ||
      notifying ||
      members.isError ||
      members.isLoading
    )
      return;
    setBusy(true);
    setError(null);
    try {
      await save({
        managerId: manager,
        substituteId: substitute === "none" ? null : substitute,
        operationId: operation.current,
      });
      operation.current = crypto.randomUUID();
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível salvar os responsáveis.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setPickedManager(context.settings.manager);
          setPickedSubstitute(context.settings.substitute);
          setSearch("");
          setQuery("");
          setManager(context.settings.manager?.id ?? "");
          setSubstitute(context.settings.substitute?.id ?? "none");
          setError(null);
          setOpen(true);
        }}
      >
        Responsáveis técnicos
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy && !notifying) setOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Responsáveis técnicos</DialogTitle>
            <DialogDescription>
              Defina o gestor e o substituto deste workspace. O cadastro preserva os acessos atuais
              de cada membro.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Label htmlFor="technical-member-search">Buscar membro</Label>
            <Input
              id="technical-member-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              disabled={busy || notifying}
            />
            {members.isLoading && <p role="status">Carregando membros…</p>}
            {members.isError && <p role="alert">Não foi possível consultar os membros.</p>}
            <div className="space-y-1">
              <Label htmlFor="technical-manager">Gestor técnico</Label>
              <Select
                value={manager}
                onValueChange={(id) => {
                  setManager(id);
                  setPickedManager(choices.find((person) => person.id === id) ?? null);
                }}
                disabled={busy || notifying || members.isError || members.isLoading}
              >
                <SelectTrigger id="technical-manager">
                  <SelectValue placeholder="Escolha o gestor" />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((person) => (
                    <SelectItem
                      key={person.id}
                      value={person.id}
                      disabled={!person.active || !person.eligible}
                    >
                      {memberLabel(person)}
                      {!person.active
                        ? " · inativo"
                        : !person.eligible
                          ? " · sem acesso de resposta"
                          : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="technical-substitute">Substituto</Label>
              <Select
                value={substitute}
                onValueChange={(id) => {
                  setSubstitute(id);
                  setPickedSubstitute(choices.find((person) => person.id === id) ?? null);
                }}
                disabled={busy || notifying || members.isError || members.isLoading}
              >
                <SelectTrigger id="technical-substitute">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem substituto</SelectItem>
                  {choices.map((person) => (
                    <SelectItem key={person.id} value={person.id} disabled={person.id === manager}>
                      {memberLabel(person)}
                      {!person.active
                        ? " · inativo"
                        : !person.eligible
                          ? " · sem acesso de resposta"
                          : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">
              Um substituto inativo pode ficar registrado para uso futuro. Ele só poderá receber e
              responder quando estiver ativo e autorizado.
            </p>
            <TechnicalScopeNotificationSetup
              disabled={disabled || busy}
              onBusyChange={setNotifying}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy || notifying} onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={busy || notifying || !manager || members.isError || members.isLoading}
              onClick={() => void commit()}
            >
              {busy ? "Salvando…" : "Salvar responsáveis"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
