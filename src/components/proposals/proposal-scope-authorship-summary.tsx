import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { getProposalTechnicalScopeReview } from "@/lib/proposals/proposal-technical-scope.functions";
import type { ProposalTechnicalScopeReview } from "@/lib/proposals/proposal-technical-scope-types";
import { ProposalScopeAuthorship } from "./proposal-scope-authorship";

export type ProposalScopeReviewGate =
  | ProposalTechnicalScopeReview["state"]
  | "none"
  | "loading"
  | "error";

/** Private summary above the proposal document, with independent failures made visible. */
export function ProposalScopeAuthorshipSummary({
  id,
  onStatusChange,
}: {
  id: string;
  onStatusChange: (id: string, state: ProposalScopeReviewGate) => void;
}) {
  const p = usePermissions();
  const { user } = useAuth();
  const get = useServerFn(getProposalTechnicalScopeReview);
  const allowed =
    !!user &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    ["own", "team", "workspace"].some((level) => p.can(`techsales.proposals.view.${level}`));
  const canReadTechnicalRequests =
    allowed &&
    ["own", "team", "workspace"].some((level) => p.can(`techsales.technical_scope.view.${level}`));
  const q = useQuery({
    queryKey: ["proposal-scope-review", p.workspaceId, user?.id, id],
    queryFn: () => get({ data: { id } }),
    enabled: allowed,
    retry: 1,
    staleTime: 0,
    gcTime: 0,
  });
  const status: ProposalScopeReviewGate =
    !allowed || q.isError
      ? "error"
      : q.isPending || q.isFetching
        ? "loading"
        : (q.data?.state ?? "none");
  useEffect(() => onStatusChange(id, status), [id, status, onStatusChange]);
  if (!allowed) return null;
  if (status === "loading")
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Conferindo autoria e revisão técnica…
      </p>
    );
  if (status === "error")
    return (
      <div role="alert" className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
        <p>
          Não foi possível conferir a revisão técnica. Tente novamente antes de enviar a proposta.
        </p>
        <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  // Query cache may still contain the old projection after a permission change.
  // Keep only the neutral proposal state when request-level reading is revoked.
  const visibleReview =
    q.data && !canReadTechnicalRequests
      ? {
          ...q.data,
          sourceActorName: null,
          requestId: null,
          responseVersion: null,
          reviewedScope: null,
        }
      : q.data;
  return (
    <ProposalScopeAuthorship
      review={visibleReview}
      changedFields={visibleReview?.changedFields ?? []}
      requiresReview={visibleReview?.state === "requires_review"}
      canCompleteCommercial={false}
      completionReason={null}
      disabled
    />
  );
}
