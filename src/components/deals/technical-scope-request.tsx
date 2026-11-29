import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ActivityDateTimePicker } from "@/components/activity/activity-date-time-picker";
import { formatDateTime } from "@/lib/crm";
import { hasServiceScopeInput } from "@/lib/proposals/proposal-service-scope";
import { technicalScopeDeadlines } from "@/lib/deals/technical-scope-deadlines";
import { useTechnicalScopeClock } from "@/hooks/use-technical-scope-clock";
import type {
  DealTechnicalScopeRequest,
  ManageDealTechnicalScopeInput,
} from "@/lib/deals/technical-scope-types";
import { TechnicalScopeHistory } from "./technical-scope-history";
import { TechnicalScopeEditor } from "./technical-scope-editor";
import {
  TechnicalScopeDeadlineStatus,
  TechnicalScopeSubstitutionStatus,
  TechnicalScopeTaskStatus,
} from "./technical-scope-deadline-status";

export const technicalScopeStatusLabel = {
  requested: "Aguardando Técnico",
  working: "Em elaboração",
  clarification: "Aguardando informações",
  ready: "Escopo pronto",
  cancelled: "Cancelada",
} as const;

export function TechnicalScopeRequest({
  request,
  readOnly,
  manage,
  prepare,
  onDirtyChange,
  onBusyChange,
}: {
  request: DealTechnicalScopeRequest;
  readOnly: boolean;
  manage: (input: ManageDealTechnicalScopeInput) => Promise<DealTechnicalScopeRequest>;
  prepare?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [openedVersion, setOpenedVersion] = useState(request.version);
  const [responseScope, setResponseScope] = useState(request.responseScope ?? request.initialScope);
  const [message, setMessage] = useState("");
  const [firstDue, setFirstDue] = useState<string | null>(request.firstResponseDueAt);
  const [deliveryDue, setDeliveryDue] = useState<string | null>(request.deliveryDueAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef<{ action: string; id: string } | null>(null);
  const baselineScope = useRef(JSON.stringify(request.responseScope ?? request.initialScope));
  const dirty = message.length > 0 || JSON.stringify(responseScope) !== baselineScope.current;
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const reloadCurrent = async () => {
    if (dirty) {
      const { confirmDialog } = await import("@/components/ui/confirm-dialog");
      if (
        !(await confirmDialog({
          title: "Descartar alterações locais?",
          description:
            "A resposta que você estava preparando ainda não foi registrada. Recarregar os campos descartará essas alterações.",
          confirmLabel: "Descartar e recarregar",
        }))
      )
        return;
    }
    baselineScope.current = JSON.stringify(request.responseScope ?? request.initialScope);
    setOpenedVersion(request.version);
    setResponseScope(request.responseScope ?? request.initialScope);
    setFirstDue(request.firstResponseDueAt);
    setDeliveryDue(request.deliveryDueAt);
    setMessage("");
    setError(null);
  };
  const current = request.version === openedVersion;
  const active = !["ready", "cancelled"].includes(request.status);
  const now = useTechnicalScopeClock(active);
  const deadlines = technicalScopeDeadlines(request, now);
  const writable = !readOnly && !busy && current && active;
  const canTechnical = writable && request.capabilities.canRespondTechnical;
  const canCommercial = writable && request.capabilities.canRespondCommercial;
  const canManage = writable && request.capabilities.canManage;
  const send = async (action: ManageDealTechnicalScopeInput["action"]) => {
    if (!writable) return;
    if (
      ["respond_technical", "respond_commercial"].includes(action) &&
      !hasServiceScopeInput(responseScope)
    ) {
      setError("Preencha as informações do escopo antes de concluir a resposta.");
      return;
    }
    const text = action === "start" ? "Elaboração do escopo técnico iniciada." : message.trim();
    if (text.length < 10) {
      setError("Descreva a resposta ou o motivo com pelo menos 10 caracteres.");
      return;
    }
    if (
      action === "reschedule" &&
      (!firstDue ||
        !deliveryDue ||
        !Number.isFinite(Date.parse(firstDue)) ||
        !Number.isFinite(Date.parse(deliveryDue)) ||
        Date.parse(firstDue) <= Date.now() ||
        Date.parse(firstDue) > Date.parse(deliveryDue))
    ) {
      setError("A primeira resposta precisa estar no futuro e até a entrega do escopo.");
      return;
    }
    if (operation.current?.action !== action)
      operation.current = { action, id: crypto.randomUUID() };
    setBusy(true);
    setError(null);
    try {
      const saved = await manage({
        id: request.id,
        version: openedVersion,
        operationId: operation.current.id,
        action,
        message: text,
        ...(["respond_technical", "respond_commercial"].includes(action) ? { responseScope } : {}),
        ...(action === "reschedule"
          ? { firstResponseDueAt: firstDue!, deliveryDueAt: deliveryDue! }
          : {}),
      });
      if (action === "respond_technical" || action === "respond_commercial")
        baselineScope.current = JSON.stringify(saved.responseScope ?? responseScope);
      setOpenedVersion(saved.version);
      operation.current = null;
      if (action !== "start") setMessage("");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Não foi possível atualizar a solicitação.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-5" aria-label="Detalhes da solicitação técnica">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{technicalScopeStatusLabel[request.status]}</Badge>
          {request.urgent && <Badge variant="secondary">Prioridade alta</Badge>}
          <span className="text-xs text-muted-foreground">Versão {request.version}</span>
        </div>
        <h2 className="text-lg font-semibold">{request.title}</h2>
        <p className="whitespace-pre-wrap text-sm">{request.question}</p>
        {request.parentRequestId && (
          <p className="text-xs text-muted-foreground">
            Nova revisão vinculada a uma resposta anterior. A resposta e sua autoria permanecem
            preservadas no histórico, conforme suas permissões de consulta.
          </p>
        )}
      </header>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Solicitante</dt>
          <dd>{request.requestedByName}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Responsável técnico</dt>
          <dd>{request.assigneeName}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Primeira resposta até</dt>
          <dd className="space-y-1">
            <div>{formatDateTime(request.firstResponseDueAt)}</div>
            <TechnicalScopeDeadlineStatus deadline={deadlines.first} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Escopo pronto até</dt>
          <dd className="space-y-1">
            <div>{formatDateTime(request.deliveryDueAt)}</div>
            <TechnicalScopeDeadlineStatus deadline={deadlines.delivery} />
          </dd>
        </div>
      </dl>
      <div className="space-y-1 text-xs text-muted-foreground">
        <TechnicalScopeTaskStatus task={request.task} />
        <p>
          Ler ou adiar uma notificação não registra a primeira resposta nem conclui esta
          solicitação.
        </p>
      </div>
      <TechnicalScopeSubstitutionStatus
        substitution={request.substitution}
        activeOverdue={
          active && (deadlines.first.state === "overdue" || deadlines.delivery.state === "overdue")
        }
      />
      {!current && (
        <div role="alert" className="space-y-2 rounded-md bg-muted p-3 text-sm">
          <p>
            A solicitação foi atualizada. Confira a versão atual antes de responder. Os campos que
            você estava editando permanecem nesta tela.
          </p>
          <Button variant="outline" size="sm" onClick={() => void reloadCurrent()}>
            Conferir versão atual e recarregar campos
          </Button>
        </div>
      )}
      {canTechnical && request.status === "requested" && (
        <Button variant="outline" onClick={() => void send("start")}>
          Iniciar elaboração
        </Button>
      )}
      {request.status === "ready" && (
        <div className="space-y-2 rounded-md bg-primary/5 p-4">
          <h3 className="font-medium">
            Resposta concluída pela{" "}
            {request.responseAuthorKind === "technical" ? "Área Técnica" : "equipe Comercial"}
          </h3>
          <p className="whitespace-pre-wrap text-sm">{request.responseText}</p>
          <p className="text-xs text-muted-foreground">
            Autoria registrada. Revise a resposta antes de incorporá-la à proposta.
          </p>
          {request.capabilities.canApply && prepare && !readOnly && (
            <Button size="sm" onClick={prepare}>
              Preparar proposta com este escopo
            </Button>
          )}
          {!request.capabilities.canApply && (
            <p className="text-xs text-muted-foreground">
              A aplicação depende do acesso à proposta e da correspondência com os itens atuais da
              origem.
            </p>
          )}
        </div>
      )}
      <div className="space-y-3">
        <h3 className="text-sm font-medium">Escopo e informações por item</h3>
        <TechnicalScopeEditor
          value={responseScope}
          canEdit={canTechnical || canCommercial}
          onChange={setResponseScope}
        />
      </div>
      {(canTechnical || canCommercial || canManage) && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            As respostas do escopo só são registradas ao entregar o escopo técnico ou concluir pelo
            Comercial.
          </p>
          <Label htmlFor={`technical-message-${request.id}`}>Resposta, complemento ou motivo</Label>
          <Textarea
            id={`technical-message-${request.id}`}
            value={message}
            maxLength={6000}
            rows={4}
            disabled={!writable}
            onChange={(e) => setMessage(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            {canTechnical && (
              <>
                <Button onClick={() => void send("respond_technical")}>
                  Entregar escopo técnico
                </Button>
                <Button variant="outline" onClick={() => void send("request_information")}>
                  Pedir informações ao Comercial
                </Button>
              </>
            )}
            {canCommercial && (
              <Button variant="outline" onClick={() => void send("respond_commercial")}>
                Concluir pelo Comercial
              </Button>
            )}
            {canManage && (
              <Button variant="outline" onClick={() => void send("add_information")}>
                Registrar complemento
              </Button>
            )}
          </div>
          {canCommercial && (
            <p className="text-xs text-muted-foreground">
              Concluir pelo Comercial registra a autoria comercial e não declara validação da Área
              Técnica.
            </p>
          )}
          {canManage && (
            <details>
              <summary className="cursor-pointer text-sm text-muted-foreground">
                Ajustar prazos ou cancelar
              </summary>
              <div className="space-y-3 pt-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <ActivityDateTimePicker
                    ariaLabel="Nova primeira resposta até"
                    valueFormat="iso"
                    value={firstDue}
                    onChange={setFirstDue}
                    disabled={!writable}
                    optional={false}
                  />
                  <ActivityDateTimePicker
                    ariaLabel="Nova entrega até"
                    valueFormat="iso"
                    value={deliveryDue}
                    onChange={setDeliveryDue}
                    disabled={!writable}
                    optional={false}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => void send("reschedule")}>
                    Salvar novos prazos com motivo
                  </Button>
                  <Button variant="outline" onClick={() => void send("cancel")}>
                    Cancelar solicitação com motivo
                  </Button>
                </div>
              </div>
            </details>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <TechnicalScopeHistory request={request} />
    </section>
  );
}
