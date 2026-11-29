import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import {
  activateTechnicalScopeNotifications,
  getTechnicalScopeNotificationSetup,
} from "@/lib/deals/technical-scope-notifications.functions";
import type {
  TechnicalScopeNotificationSetup as Setup,
  TechnicalScopeNotificationReadiness,
} from "@/lib/deals/technical-scope-notification-types";

const activationKeys = [
  "system.workflows.create.workspace",
  "system.workflows.update.workspace",
  "system.workflows.manage.workspace",
] as const;
const readinessLabel: Record<TechnicalScopeNotificationReadiness["status"], string> = {
  disabled: "Desativado na política",
  configured: "Configuração disponível",
  consent_required: "Consentimento pendente",
  unknown: "Disponibilidade não confirmada",
};

export function TechnicalScopeNotificationSetup({
  disabled,
  onBusyChange,
}: {
  disabled: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const p = usePermissions();
  const { user } = useAuth();
  const viewAs = readViewAs();
  const allowed =
    !disabled &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    !p.isLoading &&
    !p.isError &&
    !!p.workspaceId &&
    !!user?.id &&
    p.can("techsales.technical_scope.assign.workspace") &&
    p.can("system.workflows.view.workspace");
  if (!allowed || !p.workspaceId || !user) return null;
  return (
    <TechnicalScopeNotificationSetupContent
      key={`${p.workspaceId}:${user.id}`}
      workspaceId={p.workspaceId}
      userId={user.id}
      canActivate={activationKeys.every((key) => p.can(key))}
      onBusyChange={onBusyChange}
    />
  );
}

function TechnicalScopeNotificationSetupContent({
  workspaceId,
  userId,
  canActivate,
  onBusyChange,
}: {
  workspaceId: string;
  userId: string;
  canActivate: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const read = useServerFn(getTechnicalScopeNotificationSetup);
  const activate = useServerFn(activateTechnicalScopeNotifications);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const operation = useRef(crypto.randomUUID());
  const mounted = useRef(true);
  const permission = useRef(canActivate);
  permission.current = canActivate;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const key = ["technical-scope-notification-setup", workspaceId, userId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => read({ data: { workspaceId } }),
    enabled: !busy,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
  const commit = async () => {
    if (
      !permission.current ||
      !q.data?.canManage ||
      !q.isFetchedAfterMount ||
      busy ||
      q.isFetching ||
      q.isError
    )
      return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result: Setup = await activate({
        data: { workspaceId, operationId: operation.current },
      });
      if (!mounted.current || !permission.current) return;
      qc.setQueryData(key, result);
      operation.current = crypto.randomUUID();
      setMessage(
        result.enabled
          ? "Regras de avisos técnicos ativas."
          : "Configuração conferida. Revise as regras abaixo para concluir a ativação.",
      );
      void qc.invalidateQueries({ queryKey: ["notification-rules", userId, workspaceId] });
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error ? cause.message : "Não foi possível ativar os avisos técnicos.",
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const data = !q.isError && q.isFetchedAfterMount ? q.data : null;
  return (
    <section
      className="space-y-3 border-t border-border pt-4"
      aria-label="Notificações do apoio técnico"
    >
      <div className="space-y-1">
        <h3 className="text-sm font-medium">Notificações do apoio técnico</h3>
        <p className="text-xs text-muted-foreground">
          As regras usam a Central de notificações e o motor de Workflows deste workspace.
        </p>
      </div>
      {q.isLoading ? (
        <p role="status" className="text-sm">
          Conferindo regras e canais…
        </p>
      ) : q.isError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>Não foi possível conferir as regras e os canais.</p>
          <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : data ? (
        <>
          <Badge variant="outline">
            {data.enabled ? "Regras técnicas ativas" : "Ativação pendente"}
          </Badge>
          <dl className="space-y-2 text-xs">
            {(
              [
                ["E-mail", data.readiness.email],
                ["WhatsApp", data.readiness.whatsapp],
              ] as const
            ).map(([name, channel]) => (
              <div key={name}>
                <dt className="font-medium">{name}</dt>
                <dd>
                  {readinessLabel[channel.status]}
                  {channel.reason ? ` · ${channel.reason}` : ""}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            Configuração disponível não confirma entrega. Políticas, preferências, consentimentos e
            limites continuam valendo para cada envio.
          </p>
          {!!data.workflows.length && (
            <details className="space-y-2 text-xs">
              <summary className="cursor-pointer">
                Conferir regras técnicas ({data.workflows.length})
              </summary>
              {data.workflows.some((workflow) => workflow.modified) && (
                <p className="text-muted-foreground">
                  Há regras alteradas. As alterações serão preservadas; confira os detalhes na
                  Central.
                </p>
              )}
              <ul className="space-y-1" aria-label="Regras de avisos técnicos">
                {data.workflows.map((workflow) => (
                  <li key={workflow.id}>
                    {workflow.name} ·{" "}
                    {workflow.status === "published" && workflow.enabled
                      ? "Publicada e ativa"
                      : workflow.status === "draft"
                        ? "Rascunho"
                        : workflow.status === "archived"
                          ? "Arquivada"
                          : "Desativada"}
                    {workflow.modified && " · Alteração preservada"}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {canActivate && data.canManage && !data.enabled && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                A ativação prepara as regras para os próximos eventos e prazos. Não concede
                consentimento nem habilita canais desativados.
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || q.isFetching}
                onClick={() => void commit()}
              >
                {busy ? "Ativando…" : "Ativar avisos técnicos"}
              </Button>
            </div>
          )}
          {message && (
            <p role="status" className="text-xs">
              {message}
            </p>
          )}
        </>
      ) : null}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <Link
        to="/notifications"
        search={{ area: "rules" }}
        className="text-xs text-primary hover:underline"
      >
        Revisar regras na Central
      </Link>
    </section>
  );
}
