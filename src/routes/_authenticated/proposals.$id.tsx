// Ficha da proposta: o documento final (igual ao da cotação) com a barra de
// ações. A edição acontece no assistente; aprovação, envio e travamento
// continuam com as mesmas regras.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useState } from "react";
import { SalesRecordAccess, SalesAction } from "@/components/sales-access";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";
import { useCurrentUserId } from "@/hooks/use-current-user-id";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getSalesPublicToken } from "@/lib/access-control/sales-sharing.functions";
import { ArrowLeft, Ban, Copy, Download, Lock, Pencil, Send, ShieldCheck } from "lucide-react";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { GenerateContractButton } from "@/components/contracts/generate-contract-button";
import { StandaloneEntryHistory } from "@/components/contracts/standalone-entry-history";
import { ProposalDocument } from "@/components/proposals/proposal-document";
import { SendProposalEmailDialog } from "@/components/proposals/send-proposal-email-dialog";
import { ProposalWizard, type ProposalSource } from "@/components/proposals/proposal-wizard";
import {
  ProposalScopeAuthorshipSummary,
  type ProposalScopeReviewGate,
} from "@/components/proposals/proposal-scope-authorship-summary";
import {
  getProposal,
  sendProposal,
  requestProposalApproval,
  decideProposalApproval,
} from "@/lib/proposals.functions";
import { cancelProposal } from "@/lib/proposals/proposal-cancel.functions";
import { getProposalDocument } from "@/lib/proposals/proposal-document.functions";
import { PROPOSAL_STATUS_LABEL } from "@/lib/proposals/proposal-document-types";
import { getPublicAppUrl } from "@/lib/app-url";

export const Route = createFileRoute("/_authenticated/proposals/$id")({
  head: () => ({
    meta: [
      { title: "Proposta — TechSales" },
      { name: "description", content: "Documento da proposta comercial com aprovação e envio." },
      { property: "og:title", content: "Proposta — TechSales" },
      { property: "og:description", content: "Documento da proposta comercial." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProposalPage,
});

const APPROVAL_LABEL: Record<string, string> = {
  pending: "Pendente",
  approved: "Aprovada",
  rejected: "Reprovada",
};

function ProposalPage() {
  const { id } = Route.useParams();
  return (
    <SalesRecordAccess table="proposals" id={id}>
      <ProposalContent id={id} />
    </SalesRecordAccess>
  );
}
function ProposalContent({ id }: { id: string }) {
  const qc = useQueryClient();
  const members = useWorkspaceMembers();
  const userId = useCurrentUserId();
  const [reviewerId, setReviewerId] = useState("");
  const share = useServerFn(getSalesPublicToken);
  const sharedToken = async () => share({ data: { table: "proposals", id } });
  const getDoc = useServerFn(getProposalDocument);
  const get = useServerFn(getProposal);
  const send = useServerFn(sendProposal);
  const req = useServerFn(requestProposalApproval);
  const decide = useServerFn(decideProposalApproval);
  const cancel = useServerFn(cancelProposal);
  const [comment, setComment] = useState("");
  const [wizard, setWizard] = useState<ProposalSource | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [scopeReview, setScopeReview] = useState<{ id: string; state: ProposalScopeReviewGate }>({
    id,
    state: "loading",
  });
  const onScopeReviewStatus = useCallback((proposalId: string, state: ProposalScopeReviewGate) => {
    setScopeReview((current) =>
      current.id === proposalId && current.state === state ? current : { id: proposalId, state },
    );
  }, []);
  const canSendReviewedProposal =
    scopeReview.id === id && ["none", "commercial", "technical"].includes(scopeReview.state);

  const docQ = useQuery({
    queryKey: ["proposal-doc", id],
    queryFn: () => getDoc({ data: { id } }),
    retry: 1,
  });
  const metaQ = useQuery({ queryKey: ["proposal", id], queryFn: () => get({ data: { id } }) });
  const approvals = metaQ.data?.approvals ?? [];
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["proposal-doc", id] });
    void qc.invalidateQueries({ queryKey: ["proposal", id] });
    void qc.invalidateQueries({ queryKey: ["proposal-scope-review"] });
  };

  const sendM = useMutation({
    mutationFn: async () => {
      if (!canSendReviewedProposal)
        throw new Error("Confira e conclua a revisão do escopo antes de enviar a proposta.");
      // Gera o link antes de selar; o cliente só consegue aprovar após o selo.
      const token = await sharedToken();
      await send({ data: { id } });
      const link = `${getPublicAppUrl()}/proposal/${token}`;
      try {
        await navigator.clipboard.writeText(link);
        return true;
      } catch {
        return false;
      }
    },
    onSuccess: (copied) => {
      toast.success(
        copied
          ? "Proposta selada e link para aprovação copiado."
          : "Proposta selada. Use “Copiar link” para copiar o endereço.",
      );
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const reqM = useMutation({
    mutationFn: () => req({ data: { proposalId: id, reviewerId, comment } }),
    onSuccess: () => {
      toast.success("Aprovação solicitada.");
      setComment("");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const cancelM = useMutation({
    mutationFn: () => cancel({ data: { id } }),
    onSuccess: () => {
      toast.success("Proposta cancelada.");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const decideM = useMutation({
    mutationFn: (v: { approvalId: string; decision: "approved" | "rejected" }) =>
      decide({ data: { ...v, comment } }),
    onSuccess: () => {
      toast.success("Decisão registrada.");
      setComment("");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (docQ.isLoading)
    return (
      <div className="mx-auto max-w-4xl space-y-3 p-6" aria-busy="true">
        <div className="h-10 animate-pulse rounded-md bg-muted" />
        <div className="h-96 animate-pulse rounded-md bg-muted" />
      </div>
    );
  if (docQ.isError || !docQ.data)
    return (
      <div className="space-y-3 p-6">
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <p className="font-medium text-destructive">Não foi possível carregar a proposta.</p>
          <p className="mt-1 text-muted-foreground">{(docQ.error as Error)?.message}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link to="/proposals">
              <ArrowLeft className="mr-2 h-4 w-4" /> Voltar
            </Link>
          </Button>
          <Button onClick={() => void docQ.refetch()}>Tentar novamente</Button>
        </div>
      </div>
    );

  const doc = docQ.data;
  const p = doc.proposal;
  const copyLink = async () => {
    try {
      const token = await sharedToken();
      await navigator.clipboard.writeText(`${getPublicAppUrl()}/proposal/${token}`);
      toast.success("Link copiado.");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" asChild aria-label="Voltar">
            <Link to="/proposals">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="flex items-center gap-2 text-sm">
            <Badge>{PROPOSAL_STATUS_LABEL[p.status] ?? p.status}</Badge>
            <Badge variant="outline">v{p.version}</Badge>
            {p.locked && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Lock className="h-3 w-3" aria-hidden="true" /> Travada
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!p.locked && (
            <SalesAction table="proposals" id={id} action="update">
              <Button variant="outline" onClick={() => setWizard({ proposalId: id })}>
                <Pencil className="mr-2 h-4 w-4" /> Editar
              </Button>
            </SalesAction>
          )}
          <SalesAction
            table="proposals"
            id={id}
            action="manage"
            resource="techsales.proposal_share"
          >
            <Button variant="outline" onClick={() => void copyLink()}>
              <Copy className="mr-2 h-4 w-4" /> Copiar link
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  const token = await sharedToken();
                  window.location.assign(`/api/public/proposals/${token}/pdf`);
                } catch (e) {
                  toast.error((e as Error).message);
                }
              }}
            >
              <Download className="mr-2 h-4 w-4" /> Baixar PDF
            </Button>
          </SalesAction>
          {p.status === "draft" && !p.locked && (
            <SalesAction table="proposals" id={id} action="update">
              <Sheet>
                <SheetTrigger asChild>
                  <Button variant="secondary">
                    <ShieldCheck className="mr-2 h-4 w-4" /> Enviar para aprovação
                  </Button>
                </SheetTrigger>
                <SheetContent>
                  <SheetHeader>
                    <SheetTitle>Solicitar aprovação interna</SheetTitle>
                  </SheetHeader>
                  <div className="space-y-3 pt-4">
                    <Label htmlFor="appr-reviewer">Revisor</Label>
                    <Select value={reviewerId} onValueChange={setReviewerId}>
                      <SelectTrigger id="appr-reviewer">
                        <SelectValue placeholder="Selecione o responsável pela aprovação" />
                      </SelectTrigger>
                      <SelectContent>
                        {(members.data ?? [])
                          .filter((m) => m.user_id !== userId)
                          .map((m) => (
                            <SelectItem key={m.user_id} value={m.user_id}>
                              {m.full_name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      O revisor precisa ter permissão de aprovação. Você não pode aprovar a própria
                      solicitação.
                    </p>
                    <Label htmlFor="appr-comment">Comentário</Label>
                    <Textarea
                      id="appr-comment"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      rows={4}
                    />
                    <Button onClick={() => reqM.mutate()} disabled={reqM.isPending || !reviewerId}>
                      Enviar para revisão
                    </Button>
                  </div>
                </SheetContent>
              </Sheet>
            </SalesAction>
          )}
          {(p.status === "approved" ||
            p.status === "draft" ||
            (p.status === "sent" && p.locked)) && (
            <SalesAction
              table="proposals"
              id={id}
              action="manage"
              resource="techsales.proposal_send"
            >
              <Button
                disabled={!canSendReviewedProposal}
                onClick={() => canSendReviewedProposal && setEmailOpen(true)}
              >
                <Send className="mr-2 h-4 w-4" />{" "}
                {p.status === "sent"
                  ? "Reenviar convite por e-mail"
                  : "Enviar ao cliente aprovar por e-mail"}
              </Button>
              {p.status !== "sent" && (
                <Button
                  variant="outline"
                  onClick={() => sendM.mutate()}
                  disabled={sendM.isPending || !canSendReviewedProposal}
                >
                  <Copy className="mr-2 h-4 w-4" /> Copiar link para cliente aprovar
                </Button>
              )}
              <SendProposalEmailDialog
                open={emailOpen}
                onOpenChange={setEmailOpen}
                proposalId={id}
                title={p.title}
                dealId={p.deal_id}
                company={doc.company}
                contact={doc.contact}
                contactEmail={doc.contactEmail}
                onSent={refresh}
                technicalReviewBlocked={!canSendReviewedProposal}
                sealed={p.status === "sent" && p.locked}
              />
            </SalesAction>
          )}
          {["draft", "in_review", "approved", "sent"].includes(p.status) && (
            <SalesAction table="proposals" id={id} action="update">
              <Button
                variant="outline"
                className="text-destructive"
                disabled={cancelM.isPending}
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: "Cancelar proposta?",
                    description:
                      "A proposta fica registrada como Cancelada e o cliente não poderá mais aceitá-la pelo link. Esta ação não pode ser desfeita.",
                    confirmLabel: "Cancelar proposta",
                    variant: "destructive",
                  });
                  if (ok) cancelM.mutate();
                }}
              >
                <Ban className="mr-2 h-4 w-4" /> Cancelar proposta
              </Button>
            </SalesAction>
          )}
          {p.status !== "canceled" && (
            <GenerateContractButton source={{ proposalId: id }} size="default" />
          )}
        </div>
      </div>

      <ProposalScopeAuthorshipSummary id={id} onStatusChange={onScopeReviewStatus} />
      <StandaloneEntryHistory kind="proposal" documentId={id} />
      {scopeReview.id === id && scopeReview.state === "requires_review" && !p.locked && (
        <p className="text-sm text-muted-foreground">
          Use <strong>Editar</strong> para solicitar e aplicar nova resposta ou concluir o escopo
          pelo Comercial, conforme suas permissões. O rascunho pode ser salvo durante a revisão.
        </p>
      )}
      <ProposalDocument doc={doc} />

      {approvals.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Aprovações</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {approvals.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between rounded-md border p-2 text-sm"
              >
                <div>
                  <Badge
                    variant={
                      a.status === "approved"
                        ? "default"
                        : a.status === "rejected"
                          ? "destructive"
                          : "outline"
                    }
                  >
                    {APPROVAL_LABEL[a.status] ?? a.status}
                  </Badge>
                  <span className="ml-2 text-muted-foreground">{a.comment ?? ""}</span>
                </div>
                {a.status === "pending" &&
                  a.reviewer_id === userId &&
                  a.requested_by !== userId && (
                    <SalesAction table="proposals" id={id} action="approve">
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => decideM.mutate({ approvalId: a.id, decision: "approved" })}
                        >
                          Aprovar
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => decideM.mutate({ approvalId: a.id, decision: "rejected" })}
                        >
                          Reprovar
                        </Button>
                      </div>
                    </SalesAction>
                  )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <ProposalWizard
        source={wizard}
        onOpenChange={(o) => !o && setWizard(null)}
        onDone={refresh}
      />
    </div>
  );
}
