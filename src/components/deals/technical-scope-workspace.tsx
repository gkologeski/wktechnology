import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";
import { unitLabel } from "@/lib/catalog/billing-model";
import {
  configureDealTechnicalScope,
  createDealTechnicalScopeRequest,
  getDealTechnicalScope,
  manageDealTechnicalScopeRequest,
} from "@/lib/deals/technical-scope.functions";
import type {
  CreateDealTechnicalScopeInput,
  DealTechnicalScopeContext,
  DealTechnicalScopeRequest,
  ManageDealTechnicalScopeInput,
  TechnicalScopeSource,
} from "@/lib/deals/technical-scope-types";
import { ProposalWizard, type ProposalSource } from "@/components/proposals/proposal-wizard";
import { TechnicalScopeRequestForm, TechnicalScopeSettings } from "./technical-scope-forms";
import { TechnicalScopeRequest, technicalScopeStatusLabel } from "./technical-scope-request";

export function TechnicalScopeWorkspace({
  source,
  requestId,
}: {
  source: TechnicalScopeSource;
  requestId?: string;
}) {
  const p = usePermissions();
  const { user } = useAuth();
  const qc = useQueryClient();
  const get = useServerFn(getDealTechnicalScope);
  const create = useServerFn(createDealTechnicalScopeRequest);
  const manage = useServerFn(manageDealTechnicalScopeRequest);
  const configure = useServerFn(configureDealTechnicalScope);
  const viewAs = readViewAs();
  const readOnly = !!viewAs?.readOnly || viewAs?.mode === "role";
  const allowed =
    !p.isLoading &&
    !p.isError &&
    !!p.workspaceId &&
    !!user &&
    ["techsales.technical_scope", "techsales.technical_scope_reply"].some((r) =>
      ["own", "team", "workspace"].some((scope) => p.can(`${r}.view.${scope}`)),
    );
  const [offset, setOffset] = useState(0);
  const [selectedRequestId, setSelectedRequestId] = useState(requestId);
  useEffect(() => {
    setOffset(0);
    setSelectedRequestId(requestId);
  }, [source.dealId, source.quoteId, source.proposalId, requestId, p.workspaceId, user?.id]);
  const q = useQuery({
    queryKey: ["technical-scope", p.workspaceId, user?.id, source, selectedRequestId, offset],
    queryFn: () =>
      get({
        data: { ...source, requestId: selectedRequestId, offset },
      }) as Promise<DealTechnicalScopeContext>,
    enabled: allowed,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const [responseDirty, setResponseDirty] = useState(false);
  const [responseBusy, setResponseBusy] = useState(false);
  const [editorReset, setEditorReset] = useState(0);
  const navigateOrDiscard = async (action: () => void) => {
    if (responseBusy) return;
    if (responseDirty) {
      const { confirmDialog } = await import("@/components/ui/confirm-dialog");
      const confirmed = await confirmDialog({
        title: "Descartar resposta não registrada?",
        description:
          "Você tem alterações locais no escopo ou na resposta. Ao trocar de solicitação, elas serão descartadas.",
        confirmLabel: "Descartar e continuar",
      });
      if (!confirmed) return;
      setResponseDirty(false);
      setEditorReset((value) => value + 1);
    }
    action();
  };
  const [newOpen, setNewOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(requestId ?? null);
  const [proposal, setProposal] = useState<ProposalSource | null>(null);
  const [proposalRequestId, setProposalRequestId] = useState<string | undefined>();
  const identity = JSON.stringify([
    p.workspaceId,
    user?.id,
    source.dealId,
    source.quoteId,
    source.proposalId,
    selectedRequestId,
    activeId,
    offset,
  ]);
  const current = useRef({ identity, allowed, readOnly });
  current.current = { identity, allowed, readOnly };
  const pendingManage = useRef<{
    identity: string;
    requestId: string;
    operationId: string;
  } | null>(null);
  const [terminalConfirmation, setTerminalConfirmation] = useState<{
    identity: string;
    requestId: string;
    operationId: string;
  } | null>(null);
  useEffect(() => {
    setTerminalConfirmation(null);
    return () => {
      pendingManage.current = null;
    };
  }, [identity]);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["technical-scope"] });
  };
  if (p.isLoading)
    return (
      <p role="status" className="p-4">
        Verificando acesso ao escopo técnico…
      </p>
    );
  if (p.isError)
    return (
      <div role="alert" className="space-y-2 p-4">
        <p>Não foi possível verificar as permissões.</p>
        <Button variant="outline" onClick={() => p.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  if (!allowed)
    return (
      <p role="alert" className="p-4">
        Você não tem permissão para consultar solicitações técnicas.
      </p>
    );
  if (q.isLoading)
    return (
      <p role="status" className="p-4">
        Carregando solicitações técnicas…
      </p>
    );
  if (q.isError || !q.data) {
    if (
      terminalConfirmation?.identity === identity &&
      terminalConfirmation === pendingManage.current
    )
      return (
        <div className="space-y-3 p-4">
          <p role="status">Encerramento registrado com sucesso.</p>
          <p className="text-sm text-muted-foreground">
            A operação foi confirmada. Não foi possível reabrir os detalhes desta solicitação.
          </p>
          <Link to="/technical-scope" className="text-sm text-primary hover:underline">
            Voltar para solicitações técnicas
          </Link>
        </div>
      );
    return (
      <div role="alert" className="space-y-2 p-4">
        <p>Solicitações indisponíveis ou sem acesso para este negócio.</p>
        <Button variant="outline" onClick={() => void q.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  }
  const has = (resource: string, action: string) =>
    ["own", "team", "workspace"].some((scope) => p.can(`${resource}.${action}.${scope}`));
  const maskCapabilities = (cap: DealTechnicalScopeContext["capabilities"]) => ({
    ...cap,
    canCreate: cap.canCreate && has("techsales.technical_scope", "create"),
    canManage: cap.canManage && has("techsales.technical_scope", "update"),
    canRespondTechnical:
      cap.canRespondTechnical &&
      has("techsales.technical_scope_reply", "view") &&
      has("techsales.technical_scope_reply", "update"),
    canRespondCommercial: cap.canRespondCommercial && has("techsales.technical_scope", "update"),
    canApply:
      cap.canApply &&
      (has("techsales.proposals", "create") || has("techsales.proposals", "update")),
  });
  const context = {
    ...q.data,
    capabilities: maskCapabilities(q.data.capabilities),
    requests: q.data.requests.map((request) => ({
      ...request,
      capabilities: maskCapabilities(request.capabilities),
    })),
  };
  const active = context.requests.find((request) => request.id === activeId) ?? context.requests[0];
  const createRequest = async (input: CreateDealTechnicalScopeInput) => {
    setCreating(true);
    try {
      const saved = (await create({ data: input })) as DealTechnicalScopeRequest;
      setActiveId(saved.id);
      await refresh();
    } finally {
      setCreating(false);
    }
  };
  const manageRequest = async (input: ManageDealTechnicalScopeInput) => {
    const operation = { identity, requestId: input.id, operationId: input.operationId };
    pendingManage.current = operation;
    setTerminalConfirmation(null);
    const saved = (await manage({ data: input })) as DealTechnicalScopeRequest;
    if (
      pendingManage.current !== operation ||
      current.current.identity !== identity ||
      !current.current.allowed ||
      current.current.readOnly
    )
      return saved;
    if (saved.id === input.id && ["ready", "cancelled"].includes(saved.status))
      setTerminalConfirmation(operation);
    await refresh();
    return saved;
  };
  const prepare = (request: DealTechnicalScopeRequest) => {
    if (!readOnly && request.capabilities.canApply) {
      setProposalRequestId(request.id);
      setProposal(
        request.proposalId
          ? { proposalId: request.proposalId }
          : request.quoteId
            ? { quoteId: request.quoteId }
            : { dealId: request.dealId },
      );
    }
  };
  const canBack =
    (context.capabilities.canCreate ||
      !!active?.capabilities.canManage ||
      !!active?.capabilities.canApply) &&
    ["own", "team", "workspace"].some((scope) => p.can(`techsales.deals.view.${scope}`));
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link to="/technical-scope" className="text-sm text-muted-foreground hover:underline">
            Solicitações técnicas
          </Link>
          <h1 className="text-2xl font-semibold">Escopo técnico do negócio</h1>
          <p className="text-sm text-muted-foreground">{context.dealLabel}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canBack && (
            <Button variant="outline" size="sm" asChild>
              <Link to="/deals/$id" params={{ id: source.dealId }}>
                Abrir negócio
              </Link>
            </Button>
          )}
          <TechnicalScopeSettings
            context={context}
            disabled={readOnly}
            save={async (input) => {
              await configure({ data: input });
              await refresh();
            }}
          />
          {context.capabilities.canCreate && !readOnly && (
            <Button
              size="sm"
              disabled={responseBusy}
              onClick={() => void navigateOrDiscard(() => setNewOpen(true))}
            >
              Solicitar apoio técnico
            </Button>
          )}
        </div>
      </header>
      <section aria-label="Contexto técnico compartilhado" className="space-y-3">
        <h2 className="text-sm font-medium">Itens desta origem</h2>
        {context.items.length ? (
          <ul className="flex flex-wrap gap-3">
            {context.items.map((item) => (
              <li key={item.id} className="rounded-md bg-muted/50 px-3 py-2 text-sm">
                <strong>{item.name}</strong>
                {item.quantity !== null && (
                  <span className="ml-2 text-muted-foreground">
                    {item.quantity} × {unitLabel(item.unit) ?? "unidade"}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum item cadastrado nesta origem.</p>
        )}
      </section>
      {context.requests.length ? (
        <div className="grid gap-6 md:grid-cols-[15rem_minmax(0,1fr)]">
          <nav aria-label="Solicitações deste negócio" className="space-y-1">
            {context.requests.map((request) => (
              <Button
                key={request.id}
                variant={request.id === active?.id ? "secondary" : "ghost"}
                className="h-auto w-full flex-col items-start gap-1 whitespace-normal py-3 text-left"
                disabled={responseBusy}
                onClick={() => {
                  if (request.id !== active?.id)
                    void navigateOrDiscard(() => setActiveId(request.id));
                }}
              >
                <span>{request.title}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {technicalScopeStatusLabel[request.status]}
                </span>
                {request.urgent && <span className="text-xs font-medium">Prioridade alta</span>}
              </Button>
            ))}
          </nav>
          {active && (
            <TechnicalScopeRequest
              key={`${p.workspaceId}:${user?.id}:${active.id}:${editorReset}`}
              onDirtyChange={setResponseDirty}
              onBusyChange={setResponseBusy}
              request={active}
              readOnly={readOnly}
              manage={manageRequest}
              prepare={() => prepare(active)}
            />
          )}
        </div>
      ) : (
        <p className="rounded-md bg-muted/40 p-6 text-sm text-muted-foreground">
          Nenhuma solicitação técnica registrada para este negócio.
        </p>
      )}
      <nav aria-label="Páginas das solicitações" className="flex flex-wrap items-center gap-2">
        {selectedRequestId ? (
          <Button
            variant="outline"
            size="sm"
            disabled={responseBusy}
            onClick={() =>
              void navigateOrDiscard(() => {
                setSelectedRequestId(undefined);
                setOffset(0);
              })
            }
          >
            Ver todas deste negócio
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={offset === 0 || q.isFetching || responseBusy}
              onClick={() =>
                void navigateOrDiscard(() => {
                  setActiveId(null);
                  setOffset(Math.max(0, offset - context.requestPage.limit));
                })
              }
            >
              Anteriores
            </Button>
            <span className="text-xs text-muted-foreground">
              {context.requestPage.total} solicitação(ões) · página{" "}
              {Math.floor(offset / context.requestPage.limit) + 1}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={!context.requestPage.hasMore || q.isFetching || responseBusy}
              onClick={() =>
                void navigateOrDiscard(() => {
                  setActiveId(null);
                  setOffset(offset + context.requestPage.limit);
                })
              }
            >
              Próximas
            </Button>
          </>
        )}
      </nav>
      <Dialog
        open={newOpen}
        onOpenChange={(open) => {
          if (!creating) setNewOpen(open);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Solicitar apoio técnico</DialogTitle>
            <DialogDescription>
              Defina as informações necessárias e os prazos desta solicitação.
            </DialogDescription>
          </DialogHeader>
          <TechnicalScopeRequestForm
            key={`${p.workspaceId}:${user?.id}:${JSON.stringify(source)}`}
            context={context}
            source={source}
            initialScope={context.initialScope}
            submit={createRequest}
            disabled={readOnly}
            close={() => setNewOpen(false)}
          />
        </DialogContent>
      </Dialog>
      {proposal && (
        <ProposalWizard
          source={proposal}
          technicalScopeRequestId={proposalRequestId}
          onOpenChange={(open) => {
            if (!open) setProposal(null);
          }}
          onDone={() => setProposal(null)}
        />
      )}
    </div>
  );
}
