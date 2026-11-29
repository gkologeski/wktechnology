import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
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
import {
  createDealTechnicalScopeRequest,
  getDealTechnicalScope,
} from "@/lib/deals/technical-scope.functions";
import type {
  DealTechnicalScopeContext,
  DealTechnicalScopeRequest,
  TechnicalScopeSource,
} from "@/lib/deals/technical-scope-types";
import {
  hasServiceScopeInput,
  type ProposalServiceScope,
} from "@/lib/proposals/proposal-service-scope";
import { TechnicalScopeRequestForm } from "./technical-scope-forms";
import { applyTechnicalScopeResponse } from "./technical-scope-apply";
import type { ProposalTechnicalScopeReference } from "@/lib/proposals/proposal-technical-scope-types";

export function TechnicalScopeProposalSupport({
  source,
  requestId,
  scope,
  canEdit,
  onApply,
  onConfirmingChange,
  revisionParentId,
}: {
  source: TechnicalScopeSource;
  requestId?: string;
  scope: ProposalServiceScope;
  canEdit: boolean;
  onApply: (
    scope: ProposalServiceScope,
    reference: ProposalTechnicalScopeReference,
    authorKind: "commercial" | "technical",
  ) => void;
  onConfirmingChange?: (confirming: boolean) => void;
  revisionParentId?: string | null;
}) {
  const p = usePermissions();
  const { user } = useAuth();
  const qc = useQueryClient();
  const get = useServerFn(getDealTechnicalScope);
  const create = useServerFn(createDealTechnicalScopeRequest);
  const allowed =
    !p.isLoading &&
    !p.isError &&
    !!p.workspaceId &&
    !!user &&
    ["own", "team", "workspace"].some((level) => p.can(`techsales.technical_scope.view.${level}`));
  const [offset, setOffset] = useState(0);
  const [selectedRequestId, setSelectedRequestId] = useState(requestId);
  useEffect(() => {
    setOffset(0);
    setSelectedRequestId(requestId);
  }, [requestId, source.dealId, source.quoteId, source.proposalId, p.workspaceId, user?.id]);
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
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(false);
  const [creating, setCreating] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const effectiveEdit =
    canEdit &&
    ["own", "team", "workspace"].some((level) =>
      p.can(`techsales.proposals.${source.proposalId ? "update" : "create"}.${level}`),
    );
  const applyIdentity = JSON.stringify([
    p.workspaceId,
    user?.id ?? null,
    source.dealId,
    source.quoteId ?? null,
    source.proposalId ?? null,
    allowed,
    effectiveEdit,
    requestId ?? null,
    selectedRequestId ?? null,
    offset,
    revisionParentId ?? null,
  ]);
  const latestIdentity = useRef(applyIdentity);
  latestIdentity.current = applyIdentity;
  const epoch = useRef(0);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  useEffect(() => {
    epoch.current += 1;
    setApplying(null);
    setCreating(false);
    setError(null);
    setOpen(false);
    setRevision(false);
  }, [applyIdentity]);
  if (!allowed) return null;
  if (q.isLoading)
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Consultando apoio técnico disponível…
      </p>
    );
  if (q.isError || !q.data)
    return (
      <div className="space-y-1 text-xs" role="alert">
        <p>
          Não foi possível consultar as solicitações técnicas. O conteúdo atual da proposta
          permanece disponível.
        </p>
        <Button variant="link" size="sm" onClick={() => void q.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  const context = q.data;
  const writable = effectiveEdit && !applying && !creating;
  const canCreate =
    writable &&
    context.capabilities.canCreate &&
    ["own", "team", "workspace"].some((level) =>
      p.can(`techsales.technical_scope.create.${level}`),
    );
  const ready = context.requests.filter((request) => {
    try {
      applyTechnicalScopeResponse(scope, request, source);
      return true;
    } catch {
      return false;
    }
  });
  const apply = async (selected: DealTechnicalScopeRequest) => {
    if (!writable) return;
    const started = epoch.current;
    const openedIdentity = applyIdentity;
    const openedScope = JSON.stringify(scope);
    setApplying(selected.id);
    setError(null);
    try {
      const fresh = (await get({
        data: { ...source, requestId: selected.id },
      })) as DealTechnicalScopeContext;
      if (started !== epoch.current || latestIdentity.current !== openedIdentity) return;
      if (JSON.stringify(latestScope.current) !== openedScope)
        throw new Error(
          "O escopo foi editado durante a conferência. Confira as alterações e tente usar a resposta novamente.",
        );
      const request = fresh.requests.find((item) => item.id === selected.id);
      if (!request || request.version !== selected.version)
        throw new Error(
          "A resposta foi atualizada. Recarregue as solicitações e confira a versão atual.",
        );
      const next = applyTechnicalScopeResponse(scope, request, source);
      if (hasServiceScopeInput(scope)) {
        const { confirmDialog } = await import("@/components/ui/confirm-dialog");
        onConfirmingChange?.(true);
        const confirmed = await confirmDialog({
          title: "Usar a resposta no rascunho?",
          description:
            "Os campos técnicos atuais serão substituídos pelas informações desta resposta. O texto comercial e as condições de pagamento são preservados. A proposta só será gravada ao salvar o assistente.",
          confirmLabel: "Usar resposta",
        });
        window.setTimeout(() => onConfirmingChange?.(false), 300);
        if (!confirmed || started !== epoch.current || latestIdentity.current !== openedIdentity)
          return;
      }
      if (started === epoch.current && latestIdentity.current === openedIdentity) {
        if (JSON.stringify(latestScope.current) !== openedScope)
          throw new Error(
            "O escopo foi editado durante a conferência. Confira as alterações e tente usar a resposta novamente.",
          );
        onApply(
          next,
          { requestId: request.id, responseVersion: request.version },
          request.responseAuthorKind === "technical" ? "technical" : "commercial",
        );
        toast.success("Resposta copiada para o rascunho. Confira o escopo e salve a proposta.");
      }
    } catch (cause) {
      if (started === epoch.current)
        setError(cause instanceof Error ? cause.message : "Não foi possível usar a resposta.");
    } finally {
      if (started === epoch.current) setApplying(null);
    }
  };
  return (
    <section
      aria-label="Apoio técnico para a proposta"
      className="space-y-3 rounded-md bg-muted/40 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium">Apoio da Área Técnica</h3>
          <p className="text-xs text-muted-foreground">
            Peça informações para estes itens ou utilize uma resposta concluída.
          </p>
        </div>
        {canCreate && (
          <div className="flex flex-wrap gap-2">
            {revisionParentId && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setRevision(true);
                  setOpen(true);
                }}
              >
                Solicitar nova revisão técnica
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setRevision(false);
                setOpen(true);
              }}
            >
              Solicitar apoio técnico
            </Button>
          </div>
        )}
      </div>
      {ready.map((request) => (
        <div key={request.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <div>
            <p className="font-medium">{request.title}</p>
            <p className="text-xs text-muted-foreground">
              Resposta da{" "}
              {request.responseAuthorKind === "technical" ? "Área Técnica" : "equipe Comercial"} ·
              versão {request.version}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!writable}
            onClick={() => void apply(request)}
          >
            {applying === request.id ? "Conferindo…" : "Usar resposta no rascunho"}
          </Button>
        </div>
      ))}
      {!!context.requests.length && !ready.length && (
        <p className="text-xs text-muted-foreground">
          Nenhuma resposta pronta e compatível com estes itens. Acompanhe os pedidos na ficha do
          negócio ou em Solicitações técnicas.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {selectedRequestId ? (
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              setSelectedRequestId(undefined);
              setOffset(0);
            }}
          >
            Ver outras solicitações
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={offset === 0 || q.isFetching}
              onClick={() => setOffset(Math.max(0, offset - context.requestPage.limit))}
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
              disabled={!context.requestPage.hasMore || q.isFetching}
              onClick={() => setOffset(offset + context.requestPage.limit)}
            >
              Próximas
            </Button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!creating) setOpen(next);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {revision ? "Solicitar nova revisão técnica" : "Solicitar apoio técnico"}
            </DialogTitle>
            <DialogDescription>
              {revision
                ? "Defina os prazos desta revisão. A resposta anterior permanece no histórico e a proposta atual continua aberta. Salve o rascunho para registrar também suas alterações na proposta."
                : "O escopo deste rascunho acompanha a solicitação. A proposta atual permanece aberta."}
            </DialogDescription>
          </DialogHeader>
          <TechnicalScopeRequestForm
            key={JSON.stringify([applyIdentity, revision, revisionParentId])}
            source={source}
            context={context}
            initialScope={scope}
            disabled={!effectiveEdit}
            parentRequestId={revision ? (revisionParentId ?? undefined) : undefined}
            initialTitle={revision ? "Revisão do escopo da proposta" : undefined}
            initialQuestion={
              revision
                ? "Revise as alterações técnicas deste escopo em relação à resposta anterior."
                : undefined
            }
            close={() => setOpen(false)}
            submit={async (input) => {
              const started = epoch.current;
              const openedIdentity = applyIdentity;
              setCreating(true);
              try {
                await create({ data: input });
                if (started !== epoch.current || latestIdentity.current !== openedIdentity) return;
                await qc.invalidateQueries({ queryKey: ["technical-scope"] });
                if (started !== epoch.current || latestIdentity.current !== openedIdentity) return;
                toast.success(
                  revision
                    ? "Nova revisão solicitada. A resposta anterior permanece no histórico."
                    : "Solicitação técnica registrada.",
                );
              } finally {
                if (started === epoch.current) setCreating(false);
              }
            }}
          />
        </DialogContent>
      </Dialog>
    </section>
  );
}
