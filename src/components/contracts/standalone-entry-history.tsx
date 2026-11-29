import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import {
  getStandaloneProposalEntry,
  getStandaloneDraftEntry,
  getStandaloneContractEntry,
} from "@/lib/sales/standalone-entry.functions";
import type { StandaloneDocumentKind } from "@/lib/sales/standalone-entry";
import { formatDateTime } from "@/lib/crm";

/** Internal-only provenance. Deliberately not imported by any public renderer. */
export function useStandaloneEntry(kind: StandaloneDocumentKind, documentId: string | null) {
  const p = usePermissions();
  const { user } = useAuth();
  const resource =
    kind === "proposal"
      ? "techsales.proposals"
      : kind === "draft"
        ? "techcontracts.contract_drafts"
        : "techcontracts.contracts";
  const permitted = p.canAny(["own", "team", "workspace"].map((s) => `${resource}.view.${s}`));
  const fn = useServerFn(
    kind === "proposal"
      ? getStandaloneProposalEntry
      : kind === "draft"
        ? getStandaloneDraftEntry
        : getStandaloneContractEntry,
  );
  const enabled =
    !!user?.id && !!p.workspaceId && !!documentId && !p.isLoading && !p.isError && permitted;
  const q = useQuery({
    queryKey: [
      "standalone-entry",
      user?.id,
      p.workspaceId,
      kind,
      documentId,
      Array.from(p.permissions ?? [])
        .sort()
        .join("|"),
    ],
    queryFn: () => fn({ data: { id: documentId! } }),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
  return { ...q, data: enabled ? q.data : undefined };
}
export function StandaloneEntryHistory({
  kind,
  documentId,
}: {
  kind: StandaloneDocumentKind;
  documentId: string;
}) {
  const p = usePermissions();
  const q = useStandaloneEntry(kind, documentId);
  const resource =
    kind === "proposal"
      ? "techsales.proposals"
      : kind === "draft"
        ? "techcontracts.contract_drafts"
        : "techcontracts.contracts";
  if (
    !p.canAny(["own", "team", "workspace"].map((s) => `${resource}.view.${s}`)) ||
    p.isLoading ||
    p.isError
  )
    return null;
  if (q.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        Não foi possível conferir o histórico da entrada. Tente recarregar a ficha.
      </p>
    );
  if (!q.data) return null;
  const entry = q.data;
  return (
    <section
      aria-label="Origem e motivo da entrada avulsa"
      className="space-y-2 rounded-md border p-3 text-sm"
    >
      <p className="font-medium">Entrada avulsa registrada</p>
      <p className="whitespace-pre-wrap">{entry.reason}</p>
      <p className="text-xs text-muted-foreground">
        {entry.actor_name || "Usuário responsável registrado"} · {formatDateTime(entry.created_at)}
      </p>
      <p className="text-xs text-muted-foreground">
        Etapas não utilizadas:{" "}
        {entry.skipped_steps
          .map(
            (step) =>
              (
                ({ quote: "Cotação", proposal: "Proposta", draft: "Minuta" }) as Record<
                  string,
                  string
                >
              )[step] ?? step,
          )
          .join(", ")}
        . Não representam aprovações ou aceites.
      </p>
    </section>
  );
}
