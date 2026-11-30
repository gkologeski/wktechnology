import { ContractHandoffs } from "@/components/contracts/contract-handoffs";
import { useEffect, useRef, useState } from "react";
import { ContractSignatureDelivery } from "@/components/contracts/contract-signature-delivery";
import { ContractForsignPanel } from "@/components/contracts/contract-forsign-panel";
import { SignatureAttachmentsSummary } from "@/components/contracts/signature-attachments-summary";
import { HistoricalSignatureValidationDialog } from "@/components/contracts/historical-signature-validation-dialog";
import { historicalAttestationStatus } from "@/lib/contracts/signature-attestation";
import { readViewAs } from "@/lib/view-as-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ContractSignersEditor } from "@/components/contracts/contract-signers-editor";
import {
  applySignerSuggestions,
  contractSignersSchema,
  type SignerContact,
} from "@/lib/contracts/signers";
import { getSuggestedContractSigners } from "@/lib/contracts/signer-contacts.functions";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { DealPicker } from "@/components/ats/deal-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  getContractSignature,
  prepareContractSignature,
  attestExternalSignature,
  revokeContractEvidence,
  selectCommercialContract,
  saveContractHiringOrigin,
  getSignedContractEvidenceUrl,
} from "@/lib/hiring/signature.functions";
import type { SignatureContext } from "@/lib/hiring/signature.types";
import { legacyNotice, type LegacyGate } from "@/lib/contracts/legacy-view";

type ContractSignatureCardProps = {
  contractId: string;
  revisionKey: string;
  /** LEGADO-REGULARIZA: legado (ou situação ainda desconhecida) nunca abre nova assinatura. */
  legacy?: LegacyGate;
};

export function ContractSignatureCard(props: ContractSignatureCardProps) {
  const p = usePermissions();
  const { user } = useAuth();
  const view = readViewAs();
  const identity = `${user?.id}:${p.workspaceId}:${p.isLoading}:${p.isError}:${[...(p.permissions ?? [])].sort().join("|")}:${view?.viewId}:${view?.mode}:${view?.readOnly}:${props.contractId}:${props.revisionKey}:${props.legacy}`;
  const allowed =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.can("techcontracts.signature_evidence.view.workspace");
  return (
    <ContractSignatureCardBody key={identity} {...props} identity={identity} allowed={allowed} />
  );
}

function ContractSignatureCardBody({
  contractId,
  revisionKey,
  legacy = "none",
  identity,
  allowed,
}: ContractSignatureCardProps & { identity: string; allowed: boolean }) {
  const load = useServerFn(getContractSignature);
  const result = useQuery({
    queryKey: ["contract-signature", contractId, revisionKey, identity],
    queryFn: () => load({ data: { contractId } }),
    staleTime: 0,
    retry: false,
    enabled: allowed && legacy === "none",
  });
  const current = allowed && !result.isFetching && !result.error ? result.data : undefined;
  if (legacy !== "none")
    return (
      <Card>
        <CardHeader>
          <CardTitle>Assinaturas do contrato</CardTitle>
        </CardHeader>
        <CardContent>
          <p role="status" className="text-sm text-muted-foreground">
            {legacyNotice(legacy)}
          </p>
        </CardContent>
      </Card>
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Assinaturas do contrato</CardTitle>
      </CardHeader>
      <CardContent>
        {current && !current.hiring_origin && <ContractHandoffs contractId={contractId} />}
        {!allowed ? (
          <p role="alert" className="text-sm text-muted-foreground">
            Sem acesso às assinaturas deste contrato no workspace ativo.
          </p>
        ) : result.isLoading || result.isFetching ? (
          <p>Carregando evidências…</p>
        ) : result.error ? (
          <p role="alert" className="text-destructive">
            {result.error.message}
          </p>
        ) : current ? (
          <SignatureForm
            key={`${identity}:${current.hash}`}
            contractId={contractId}
            value={current}
            identity={identity}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
function SignatureForm({
  contractId,
  value: c,
  identity,
}: {
  contractId: string;
  value: SignatureContext;
  identity: string;
}) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { can, canAny } = usePermissions();
  const manage =
    !readViewAs()?.readOnly &&
    readViewAs()?.mode !== "role" &&
    c.can_manage &&
    can("techcontracts.signature_evidence.manage.workspace");
  const qc = useQueryClient();
  const prepare = useServerFn(prepareContractSignature),
    attest = useServerFn(attestExternalSignature),
    revoke = useServerFn(revokeContractEvidence),
    source = useServerFn(selectCommercialContract),
    origin = useServerFn(saveContractHiringOrigin),
    url = useServerFn(getSignedContractEvidenceUrl),
    suggest = useServerFn(getSuggestedContractSigners);
  const [busy, setBusy] = useState(false),
    [mode, setMode] = useState<"native" | "external" | "revoke" | null>(null),
    [historicalEvidenceId, setHistoricalEvidenceId] = useState<string | null>(null);
  const [deal, setDeal] = useState(c.deal_id),
    [entity, setEntity] = useState(c.entity_id ?? "");
  const initialParticipants = (): { role: string; contact: SignerContact | null }[] => [
    { role: "CONTRATANTE", contact: null },
    { role: "CONTRATADO", contact: null },
  ];
  const [participants, setParticipants] =
    useState<{ role: string; contact: SignerContact | null }[]>(initialParticipants);
  const [participantsDirty, setParticipantsDirty] = useState(false);
  const suggestions = useQuery({
    queryKey: ["contract-signer-suggestions", contractId, c.hash, identity],
    queryFn: () => suggest({ data: { contractId } }),
    enabled: manage,
    staleTime: 30_000,
    retry: false,
  });
  useEffect(() => {
    if (mode !== "native" || participantsDirty || !suggestions.data) return;
    setParticipants((prev) => applySignerSuggestions(prev, suggestions.data, false));
  }, [mode, participantsDirty, suggestions.data]);
  const signerPayload = participants.map((p) => ({ role: p.role, contactId: p.contact?.id ?? "" }));
  const [pdf, setPdf] = useState<File | null>(null),
    [signedOn, setSignedOn] = useState(""),
    [reference, setReference] = useState(""),
    [note, setNote] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [evidence, setEvidence] = useState("");
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["contract-signature", contractId] }),
        qc.invalidateQueries({ queryKey: ["contract", contractId] }),
        qc.invalidateQueries({ queryKey: ["hiring-demand"] }),
        qc.invalidateQueries({ queryKey: ["recruitment-authorization"] }),
      ]);
      setMode(null);
      setPdf(null);
      setConfirmed(false);
      setNote("");
      toast.success("Operação registrada.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível concluir.");
    } finally {
      setBusy(false);
    }
  };
  const upload = async () => {
    if (!pdf || pdf.size > 5 * 1024 * 1024) throw new Error("Selecione um PDF de até 5 MB.");
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(new Error("Falha ao ler PDF."));
      reader.readAsDataURL(pdf);
    });
    await attest({
      data: { contractId, hash: c.hash, pdf: base64, signedOn, reference, note, confirmed: true },
    });
  };
  return (
    <div className="space-y-4">
      <div className="rounded-md border p-3">
        <p className="font-medium">
          {c.hiring_origin
            ? c.reason
              ? "Formalização / assinatura pendente"
              : "Assinado — aguarda autorização de início"
            : c.reason
              ? c.journey_reason === null
                ? "Assinatura comercial validada por atestação histórica"
                : "Autorização comercial pendente"
              : "Assinatura válida para a versão atual"}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {!c.hiring_origin && c.reason && c.journey_reason === null
            ? "A jornada comercial avançou com base em atestação humana da evidência histórica para a versão atual. Recrutamento TechHire e faturamento continuam exigindo validação própria."
            : (c.reason ??
              (c.hiring_origin
                ? "Assinatura comprovada não autoriza início, ativação ou pagamento."
                : "A demanda ainda depende da aprovação da área e do CEO e das demais regras do recrutamento."))}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        As ações usam a versão salva deste contrato. Alterar conteúdo, partes ou condições exige
        nova evidência. Marcar o contrato como ativo ou preencher uma data não comprova assinatura.
      </p>
      {manage && !c.hiring_origin && !c.is_purchase && (
        <div className="space-y-3 rounded-md border p-3">
          <h3 className="font-medium">Origem comercial</h3>
          <Label>Negócio</Label>
          <DealPicker value={deal} onChange={setDeal} disabled={busy} />
          <Label>Entidade WK prestadora</Label>
          <Select value={entity || undefined} onValueChange={setEntity} disabled={busy}>
            <SelectTrigger aria-label="Entidade WK prestadora">
              <SelectValue placeholder="Selecione o CNPJ" />
            </SelectTrigger>
            <SelectContent>
              {c.entities.map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {l.name}
                  {l.cnpj ? ` · ${l.cnpj}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            O cliente será o mesmo do negócio selecionado. A mudança de origem ou entidade invalida
            a correspondência com assinaturas anteriores.
          </p>
          <Button
            variant="outline"
            disabled={busy || !deal || !entity || (deal === c.deal_id && entity === c.entity_id)}
            onClick={() =>
              act(() =>
                deal
                  ? origin({ data: { contractId, hash: c.hash, dealId: deal, entityId: entity } })
                  : Promise.reject(new Error("Selecione o negócio.")),
              )
            }
          >
            Salvar origem
          </Button>
        </div>
      )}
      {!c.hiring_origin && !c.is_purchase && (
        <p className="text-sm">
          {c.commercial_source
            ? "Este é o contrato comercial selecionado para recrutamento do negócio."
            : "Este contrato ainda não foi escolhido como origem de recrutamento do negócio."}
        </p>
      )}
      {c.hiring_origin && (
        <SignatureAttachmentsSummary contractId={contractId} canPreviewOverride={c.can_preview} />
      )}
      {manage && (
        <div className="flex flex-wrap gap-2">
          {!c.hiring_origin && !c.is_purchase && (
            <Button
              variant="outline"
              disabled={busy || !c.deal_id || c.commercial_source}
              onClick={() => act(() => source({ data: { contractId } }))}
            >
              Definir como origem do recrutamento
            </Button>
          )}
          <Button
            disabled={
              busy ||
              !canAny([
                "techcontracts.esign.create.own",
                "techcontracts.esign.create.team",
                "techcontracts.esign.create.workspace",
              ])
            }
            onClick={() => setMode("native")}
          >
            Preparar assinatura no TechERP
          </Button>
          {!c.hiring_origin && (
            <Button variant="outline" disabled={busy} onClick={() => setMode("external")}>
              Registrar assinatura externa
            </Button>
          )}
        </div>
      )}
      <ContractForsignPanel
        contractId={contractId}
        hash={c.hash}
        canManage={manage}
        witnessesDetected={c.witnesses_detected}
      />
      <div className="space-y-3">
        {c.evidence.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhuma evidência registrada.</p>
        )}
        {c.evidence.map((e) => (
          <div key={e.id} className="rounded-md border p-3">
            <p className="font-medium">
              {e.kind === "native" ? "Assinatura no TechERP" : "Documento externo atestado"} ·{" "}
              {e.revoked_at ? "Revogada" : e.current_version ? "Versão atual" : "Versão anterior"}
            </p>
            <p className="text-sm text-muted-foreground">
              {e.reference ?? e.note}
              {e.signed_on ? ` · Assinatura: ${e.signed_on.split("-").reverse().join("/")}` : ""}
            </p>
            {e.revocation_reason && <p className="text-sm">{e.revocation_reason}</p>}
            <div className="mt-2 flex gap-2">
              {e.kind === "external" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      const link = await url({ data: { evidenceId: e.id } });
                      if (mounted.current) window.open(link, "_blank", "noopener,noreferrer");
                    })
                  }
                >
                  Ver PDF
                </Button>
              )}
              {e.kind === "external" && !e.revoked_at && !e.current_version && !c.hiring_origin && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => setHistoricalEvidenceId(e.id)}
                >
                  Validar evidência histórica
                </Button>
              )}
              {manage && !e.revoked_at && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setEvidence(e.id);
                    setNote("");
                    setMode("revoke");
                  }}
                >
                  Revogar evidência
                </Button>
              )}
            </div>
            {(c.attestations ?? [])
              .filter((a) => a.evidence_id === e.id)
              .map((a) => (
                <p key={a.id} className="mt-2 text-xs text-muted-foreground">
                  {historicalAttestationStatus(a)}
                  {a.attested_by_name ? ` · ${a.attested_by_name}` : ""}
                  {a.second_attested_by_name ? ` + ${a.second_attested_by_name}` : ""}
                </p>
              ))}
            {e.document_id && (
              <ContractSignatureDelivery
                contractId={contractId}
                documentId={e.document_id}
                hash={c.hash}
                current={e.current_version && !e.revoked_at}
              />
            )}
          </div>
        ))}
      </div>
      <Dialog
        open={mode !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setMode(null);
            setParticipantsDirty(false);
            setParticipants(initialParticipants());
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {mode === "native"
                ? "Preparar assinatura do contrato"
                : mode === "external"
                  ? "Registrar assinatura externa"
                  : "Revogar evidência"}
            </DialogTitle>
          </DialogHeader>
          {mode === "native" && (
            <div className="space-y-3">
              <p className="text-sm">
                O documento será preparado a partir do contrato salvo, seus serviços e anexos.
                Depois, confira os signatários e envie os convites por e-mail neste mesmo painel.
              </p>
              <SignatureAttachmentsSummary contractId={contractId} />
              {suggestions.isLoading && (
                <p role="status" className="text-xs text-muted-foreground">
                  Carregando representantes do contrato…
                </p>
              )}
              {suggestions.isError && (
                <p role="status" className="text-xs text-muted-foreground">
                  Não foi possível sugerir os representantes automaticamente; selecione manualmente
                  abaixo.
                </p>
              )}
              <ContractSignersEditor
                value={participants}
                onChange={(next) => {
                  setParticipantsDirty(true);
                  setParticipants(next);
                }}
                disabled={busy}
                witnessesDetected={c.witnesses_detected}
                partyHints={
                  suggestions.data
                    ? {
                        CONTRATANTE: suggestions.data.contratante,
                        CONTRATADO: suggestions.data.contratado,
                      }
                    : undefined
                }
              />
              <Button
                disabled={
                  busy ||
                  !contractSignersSchema.safeParse(signerPayload).success ||
                  participants.some((p) => !p.contact?.email)
                }
                onClick={() =>
                  act(() =>
                    prepare({
                      data: {
                        contractId,
                        hash: c.hash,
                        signers: signerPayload,
                      },
                    }),
                  )
                }
              >
                Preparar documento
              </Button>
            </div>
          )}
          {mode === "external" && (
            <div className="space-y-3">
              <p className="text-sm">
                Registro por conferência humana do documento assinado fora do ERP. O PDF e sua
                integridade serão preservados; não é uma validação criptográfica das assinaturas.
              </p>
              <Label>PDF assinado (até 5 MB)</Label>
              <Input
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => setPdf(e.target.files?.[0] ?? null)}
              />
              <Label>Data da assinatura</Label>
              <IsoDatePicker
                value={signedOn}
                onChange={(v) => setSignedOn(v ?? "")}
                ariaLabel="Data da assinatura externa"
                required
              />
              <Label>Referência do provedor ou certificado</Label>
              <Input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                maxLength={500}
              />
              <Label>Como foi conferido</Label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
              <label className="flex gap-2 text-sm">
                <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />
                Conferi a assinatura das partes e confirmo que o PDF corresponde à versão salva do
                contrato.
              </label>
              <Button
                disabled={
                  busy ||
                  !pdf ||
                  !signedOn ||
                  reference.trim().length < 3 ||
                  note.trim().length < 20 ||
                  !confirmed
                }
                onClick={() => act(upload)}
              >
                Registrar atestado
              </Button>
            </div>
          )}
          {mode === "revoke" && (
            <div className="space-y-3">
              <p className="text-sm">
                A evidência permanece no histórico e deixa de autorizar novas operações de
                recrutamento.
              </p>
              <Label>Motivo</Label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
              <Button
                variant="destructive"
                disabled={busy || note.trim().length < 10}
                onClick={() => act(() => revoke({ data: { evidenceId: evidence, note } }))}
              >
                Revogar
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <HistoricalSignatureValidationDialog
        open={historicalEvidenceId !== null}
        onOpenChange={(open) => {
          if (!open) setHistoricalEvidenceId(null);
        }}
        contractId={contractId}
        evidenceId={historicalEvidenceId}
      />
    </div>
  );
}
