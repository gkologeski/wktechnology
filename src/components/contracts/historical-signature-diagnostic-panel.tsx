import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/lib/access-control/use-permissions";
import {
  explainHistoricalDivergence,
  historicalAttestationStatus,
  shortFingerprint,
  type HistoricalEvidenceCandidate,
  type HistoricalEvidenceDiagnostic,
} from "@/lib/contracts/signature-attestation";

function formatDatePt(value: string | null | undefined): string {
  if (!value) return "—";
  const iso = value.slice(0, 10);
  const parts = iso.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : value;
}

function formatMoneyBr(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

export function HistoricalSignatureDiagnosticPanel({
  diagnostic,
  candidate,
  busy,
  onOpenPdf,
}: {
  diagnostic: HistoricalEvidenceDiagnostic;
  candidate: HistoricalEvidenceCandidate;
  busy: boolean;
  onOpenPdf: (evidenceId: string) => void;
}) {
  const { can } = usePermissions();
  const canViewEvidence = can("techcontracts.signature_evidence.view.workspace");
  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-foreground">
            {candidate.reference ?? "Evidência externa"} · Assinada em{" "}
            {formatDatePt(candidate.signed_on)}
          </p>
          <Badge variant={candidate.storage_verified ? "secondary" : "destructive"}>
            {candidate.storage_verified ? "PDF íntegro no cofre" : "PDF não verificado"}
          </Badge>
        </div>
        <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
          <p>
            Hash assinado:{" "}
            <span className="font-mono text-foreground" title={candidate.signed_fingerprint}>
              {shortFingerprint(candidate.signed_fingerprint)}
            </span>
          </p>
          <p>
            Hash atual:{" "}
            <span className="font-mono text-foreground" title={diagnostic.current_fingerprint}>
              {shortFingerprint(diagnostic.current_fingerprint)}
            </span>
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">Causas prováveis identificadas:</p>
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {explainHistoricalDivergence(diagnostic, candidate).map((cause, idx) => (
              <li key={idx}>{cause}</li>
            ))}
          </ul>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={
            busy ||
            !canViewEvidence ||
            !candidate.storage_verified ||
            diagnostic.comparison?.available !== true
          }
          onClick={() => onOpenPdf(candidate.evidence_id)}
        >
          <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
          Abrir PDF assinado original
        </Button>
      </div>

      {diagnostic.comparison?.available !== true && (
        <p role="alert" className="text-sm text-muted-foreground">
          A comparação integral não está disponível neste acesso. Dados restritos não são
          apresentados; a conferência e a abertura do PDF neste examinador permanecem bloqueadas.
        </p>
      )}

      <div className="grid gap-3 rounded-md border border-border p-3 text-xs sm:grid-cols-2">
        <div className="space-y-1">
          <p className="font-medium text-foreground">Resumo do contrato atual</p>
          <p className="text-muted-foreground">
            {diagnostic.contract_summary.number ?? "Sem número"} ·{" "}
            {diagnostic.contract_summary.title}
          </p>
          <p className="text-muted-foreground">
            {diagnostic.contract_summary.role === "client"
              ? "Prestadora"
              : diagnostic.contract_summary.role === "provider"
                ? "Cliente"
                : "Contraparte"}
            : {diagnostic.contract_summary.counterparty_name ?? "—"}
            {diagnostic.contract_summary.counterparty_cnpj
              ? ` (${diagnostic.contract_summary.counterparty_cnpj})`
              : ""}
          </p>
          <p className="text-muted-foreground">
            Entidade WK: {diagnostic.contract_summary.issuer_name ?? "—"}
            {diagnostic.contract_summary.issuer_cnpj
              ? ` (${diagnostic.contract_summary.issuer_cnpj})`
              : ""}
          </p>
          <p className="text-muted-foreground">
            Vigência: {formatDatePt(diagnostic.contract_summary.starts_at)} a{" "}
            {formatDatePt(diagnostic.contract_summary.ends_at)} · Valor:{" "}
            {formatMoneyBr(diagnostic.contract_summary.total_value)}
          </p>
        </div>
        <div className="space-y-1">
          <p className="font-medium text-foreground">Signatários registrados na evidência</p>
          {candidate.signers.length === 0 ? (
            <p className="text-muted-foreground">
              Signatários detalhados constam no PDF assinado original.
            </p>
          ) : (
            <ul className="space-y-1 text-muted-foreground">
              {candidate.signers.map((s, idx) => (
                <li key={idx}>
                  {s.name ?? s.email ?? "Signatário"}
                  {s.role ? ` (${s.role})` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {candidate.attestations.length > 0 && (
        <div className="space-y-1.5 rounded-md border border-border p-3 text-xs">
          <p className="font-medium text-foreground">Conferências anteriores registradas</p>
          {candidate.attestations.map((a) => (
            <div
              key={a.id}
              className="space-y-1 border-t border-border pt-1.5 first:border-0 first:pt-0"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  variant={
                    a.decision === "divergent"
                      ? "destructive"
                      : a.revoked_at
                        ? "outline"
                        : a.effective && a.approval_status !== "pending_second_approval"
                          ? "default"
                          : "secondary"
                  }
                >
                  {a.decision === "divergent"
                    ? "Divergência material"
                    : a.revoked_at
                      ? "Pedido encerrado"
                      : a.approval_status === "pending_second_approval"
                        ? a.matches_current && !a.superseded
                          ? "Aguardando 2ª aprovação"
                          : "1ª aprovação superada"
                        : "Atestada"}
                </Badge>
                {a.attestation_mode === "joint_signers" && a.decision === "attested" && (
                  <Badge variant="outline">
                    {a.second_actor_is_signer === false
                      ? "Aprovação em 2 etapas"
                      : "Aprovação conjunta (signatários)"}
                  </Badge>
                )}
                <span className="text-muted-foreground">
                  {a.attestation_mode === "joint_signers" && a.decision === "attested"
                    ? "1ª aprovação: "
                    : ""}
                  {a.attested_by_name ?? "Revisor"} · {formatDatePt(a.attested_at)}
                  {` · ${historicalAttestationStatus(a)}`}
                </span>
              </div>
              <p className="text-muted-foreground">{a.justification}</p>
              {a.second_attested_by && (
                <div className="space-y-0.5 border-l-2 border-border pl-2">
                  <p className="text-muted-foreground">
                    2ª aprovação: {a.second_attested_by_name ?? "Revisor"} ·{" "}
                    {formatDatePt(a.second_attested_at)}
                  </p>
                  {a.second_justification && (
                    <p className="text-muted-foreground">{a.second_justification}</p>
                  )}
                </div>
              )}
              {a.revocation_reason && (
                <p className="text-muted-foreground">Motivo: {a.revocation_reason}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
