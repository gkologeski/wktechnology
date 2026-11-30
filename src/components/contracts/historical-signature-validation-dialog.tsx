import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AlertTriangle, ShieldAlert, ShieldCheck } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CardSkeleton } from "@/components/techhire/ui";
import { HistoricalSignatureDiagnosticPanel } from "@/components/contracts/historical-signature-diagnostic-panel";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { getSignedContractEvidenceUrl } from "@/lib/hiring/signature.functions";
import {
  attestHistoricalEvidence,
  getHistoricalEvidenceDiagnostic,
} from "@/lib/contracts/signature-attestation.functions";
import {
  EMPTY_HISTORICAL_CHECKLIST,
  HISTORICAL_ATTEST_PERMISSION,
  HISTORICAL_CHECKLIST_ITEMS,
  historicalApprovalCopy,
  resolveHistoricalApprovalFlow,
  type HistoricalChecklist,
  type HistoricalEvidenceCandidate,
} from "@/lib/contracts/signature-attestation";

export function HistoricalSignatureValidationDialog({
  open,
  onOpenChange,
  contractId,
  evidenceId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contractId: string;
  evidenceId: string | null;
}) {
  const { can } = usePermissions();
  const qc = useQueryClient();
  const loadDiagnostic = useServerFn(getHistoricalEvidenceDiagnostic);
  const submitAttest = useServerFn(attestHistoricalEvidence);
  const getPdfUrl = useServerFn(getSignedContractEvidenceUrl);

  const [checklist, setChecklist] = useState<HistoricalChecklist>(EMPTY_HISTORICAL_CHECKLIST);
  const [decision, setDecision] = useState<"attested" | "divergent">("attested");
  const [justification, setJustification] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const diagnosticQuery = useQuery({
    queryKey: ["historical-evidence-diagnostic", contractId],
    queryFn: () => loadDiagnostic({ data: { contractId } }),
    enabled: open && Boolean(contractId),
    staleTime: 0,
    retry: false,
  });

  const resetForm = () => {
    setChecklist(EMPTY_HISTORICAL_CHECKLIST);
    setDecision("attested");
    setJustification("");
    setConfirmed(false);
  };

  const diagnostic = diagnosticQuery.data;
  const candidate: HistoricalEvidenceCandidate | undefined =
    diagnostic?.candidates.find((c) => c.evidence_id === evidenceId) ?? diagnostic?.candidates[0];

  const viewAs = readViewAs();
  const readOnlyView = Boolean(viewAs?.readOnly) || viewAs?.mode === "role";
  const canAttest = Boolean(diagnostic?.can_attest) && can(HISTORICAL_ATTEST_PERMISSION);
  const flow =
    diagnostic && candidate
      ? resolveHistoricalApprovalFlow({
          canAttest,
          hiringOrigin: diagnostic.hiring_origin,
          candidate,
          readOnlyView,
          callerUserId: diagnostic.caller_user_id ?? null,
        })
      : null;
  const blockReason = flow?.blockReason ?? null;
  const attestBlockedForCaller = Boolean(flow?.attestBlockReason);
  const effectiveDecision: "attested" | "divergent" =
    attestBlockedForCaller && decision === "attested" ? "divergent" : decision;
  const copy = historicalApprovalCopy(flow?.step ?? "independent_single", effectiveDecision);

  const checklistReady =
    effectiveDecision === "attested"
      ? checklist.pdf_reviewed &&
        checklist.parties_match &&
        checklist.values_and_payment_match &&
        checklist.term_and_scope_match &&
        checklist.no_material_changes
      : checklist.pdf_reviewed;

  const trimmedJustification = justification.trim();
  const canSubmit =
    !busy &&
    !blockReason &&
    Boolean(diagnostic && candidate) &&
    !(effectiveDecision === "attested" && attestBlockedForCaller) &&
    checklistReady &&
    confirmed &&
    trimmedJustification.length >= 20 &&
    trimmedJustification.length <= 2000;

  const openSignedPdf = async (targetEvidenceId: string) => {
    setBusy(true);
    try {
      const url = await getPdfUrl({ data: { evidenceId: targetEvidenceId } });
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível abrir o PDF assinado.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async () => {
    if (!diagnostic || !candidate || !canSubmit) return;
    setBusy(true);
    try {
      const result = await submitAttest({
        data: {
          contractId,
          evidenceId: candidate.evidence_id,
          expectedCurrentFingerprint: diagnostic.current_fingerprint,
          decision: effectiveDecision,
          checklist,
          justification: trimmedJustification,
          confirmed: true,
        },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["contract-signature", contractId] }),
        qc.invalidateQueries({ queryKey: ["contract", contractId] }),
        qc.invalidateQueries({ queryKey: ["deal-contracting-journey"] }),
        qc.invalidateQueries({ queryKey: ["historical-evidence-diagnostic", contractId] }),
      ]);
      toast.success(
        result.decision === "divergent"
          ? "Divergência material registrada; etapa mantida para nova assinatura."
          : result.approvalStatus === "pending_second_approval"
            ? "1ª aprovação registrada. Aguardando 2ª aprovação de outro signatário ou revisor autorizado."
            : "Atestação histórica concluída para a versão atual.",
      );
      resetForm();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível registrar a conferência.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) {
          resetForm();
          onOpenChange(false);
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Validar evidência histórica de assinatura</DialogTitle>
        </DialogHeader>

        {diagnosticQuery.isLoading ? (
          <CardSkeleton />
        ) : diagnosticQuery.error ? (
          <div
            role="alert"
            className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm"
          >
            <p className="font-medium text-destructive">
              Não foi possível carregar o diagnóstico da evidência histórica.
            </p>
            <p className="text-muted-foreground">{diagnosticQuery.error.message}</p>
            <Button variant="outline" size="sm" onClick={() => void diagnosticQuery.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !diagnostic || !candidate ? (
          <p role="status" className="text-sm text-muted-foreground">
            Nenhuma evidência externa histórica divergente está pendente de validação neste
            contrato.
          </p>
        ) : (
          <div className="space-y-4">
            <HistoricalSignatureDiagnosticPanel
              diagnostic={diagnostic}
              candidate={candidate}
              busy={busy}
              onOpenPdf={(id) => void openSignedPdf(id)}
            />

            {blockReason ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <p className="text-foreground">{blockReason}</p>
              </div>
            ) : (
              <div className="space-y-3 rounded-md border border-border p-3">
                {flow?.reducedSegregationNotice && (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-xs text-foreground"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                    <p>{flow.reducedSegregationNotice}</p>
                  </div>
                )}

                {flow?.pendingAttestation && (
                  <div className="space-y-1 rounded-md border border-border bg-muted/40 p-3 text-xs">
                    <p className="font-medium text-foreground">
                      1ª aprovação registrada — aguardando 2ª aprovação
                    </p>
                    <p className="text-muted-foreground">
                      1º aprovador: {flow.pendingAttestation.attested_by_name ?? "Signatário"}
                    </p>
                    <p className="text-muted-foreground">
                      Justificativa: {flow.pendingAttestation.justification}
                    </p>
                  </div>
                )}

                {flow?.attestBlockReason && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-foreground"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                    <p>
                      {flow.attestBlockReason} Caso tenha identificado divergência material, você
                      ainda pode encerrar o pedido registrando divergência abaixo.
                    </p>
                  </div>
                )}

                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    Decisão da conferência humana
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Esta rotina nunca altera hashes históricos, não marca o contrato como assinado,
                    não libera TechHire nem encerra tarefas financeiras automaticamente.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={effectiveDecision === "attested" ? "default" : "outline"}
                      disabled={busy || attestBlockedForCaller}
                      onClick={() => {
                        setDecision("attested");
                        setConfirmed(false);
                      }}
                    >
                      <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                      {copy.decisionButton}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={effectiveDecision === "divergent" ? "destructive" : "outline"}
                      disabled={busy}
                      onClick={() => {
                        setDecision("divergent");
                        setConfirmed(false);
                      }}
                    >
                      <ShieldAlert className="mr-1.5 h-3.5 w-3.5" />
                      Registrar divergência (exigir nova assinatura)
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-foreground">Checklist obrigatório</p>
                  {HISTORICAL_CHECKLIST_ITEMS.filter(
                    (item) => effectiveDecision === "attested" || item.requiredForDivergent,
                  ).map((item) => (
                    <label
                      key={item.key}
                      className="flex items-start gap-2 text-xs text-foreground"
                    >
                      <Checkbox
                        checked={checklist[item.key]}
                        disabled={busy}
                        onCheckedChange={(checked) =>
                          setChecklist((prev) => ({ ...prev, [item.key]: checked === true }))
                        }
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="historical-attest-justification">
                    Justificativa da conferência (mínimo 20 caracteres)
                  </Label>
                  <Textarea
                    id="historical-attest-justification"
                    value={justification}
                    onChange={(e) => setJustification(e.target.value)}
                    maxLength={2000}
                    disabled={busy}
                    placeholder="Descreva o que foi conferido no PDF assinado em relação à versão atual do contrato..."
                  />
                  <p className="text-xs text-muted-foreground">
                    {trimmedJustification.length}/2000 caracteres
                  </p>
                </div>

                <label className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-2.5 text-xs text-foreground">
                  <Checkbox
                    checked={confirmed}
                    disabled={busy}
                    onCheckedChange={(v) => setConfirmed(v === true)}
                  />
                  <span>{copy.confirmationText}</span>
                </label>

                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      resetForm();
                      onOpenChange(false);
                    }}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    variant={effectiveDecision === "divergent" ? "destructive" : "default"}
                    disabled={!canSubmit}
                    onClick={() => void handleSubmit()}
                  >
                    {copy.submitButton}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
