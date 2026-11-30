import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { formatDateTime } from "@/lib/crm";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { PurchaseProposalWizard } from "./purchase-proposal-wizard";
import { parseAllocationPercent } from "./purchase-allocation-fields";
import { createEmptyPurchaseProposalData } from "@/lib/contracts/purchase-proposal.types";
import { CONTRACT_FIELD_OPTIONS } from "@/lib/contracts/workflow-field-meta";
import {
  getPurchaseRegularization,
  savePurchaseRegularization,
} from "@/lib/contracts/purchase-regularization.functions";
import {
  PURCHASE_REGULARIZATION_KEYS,
  regularizationDataSchema,
  regularizationPending,
  type PurchaseRegularizationContext,
  type PurchaseRegularizationData,
} from "@/lib/contracts/purchase-regularization";

const steps = ["Diagnóstico", "Condições", "Conferência", "Próximas ações"];
type CardProps = { contractId: string; role: string; canEdit: boolean; onSchedule: () => void };
function PreparationNumberInput({
  id,
  value,
  percent = false,
  onChange,
}: {
  id: string;
  value: number | null;
  percent?: boolean;
  onChange: (next: number | null) => void;
}) {
  const [text, setText] = useState(
    value == null ? "" : String(percent ? value / 100 : value).replace(".", ","),
  );
  return (
    <Input
      id={id}
      inputMode="decimal"
      value={text}
      onChange={(event) => {
        const raw = event.target.value;
        setText(raw);
        if (percent) onChange(parseAllocationPercent(raw) ?? Number.NaN);
        else
          onChange(
            !raw.trim()
              ? null
              : /^\d+(?:[.,]\d+)?$/.test(raw.trim())
                ? Number(raw.replace(",", "."))
                : Number.NaN,
          );
      }}
    />
  );
}
export function PurchaseRegularizationCard(props: CardProps) {
  const p = usePermissions();
  const { user } = useAuth();
  const viewAs = readViewAs();
  const identity = `${user?.id}:${p.workspaceId}:${[...(p.permissions ?? [])].sort().join("|")}:${viewAs?.viewId}:${viewAs?.mode}:${viewAs?.readOnly}:${props.contractId}`;
  return <PurchaseRegularizationBody key={identity} {...props} identity={identity} />;
}
function PurchaseRegularizationBody({
  contractId,
  role,
  canEdit,
  onSchedule,
  identity,
}: CardProps & { identity: string }) {
  const p = usePermissions();
  const { user } = useAuth();
  const viewAs = readViewAs();
  const get = useServerFn(getPurchaseRegularization);
  const allowed =
    role === "client" &&
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    p.can(PURCHASE_REGULARIZATION_KEYS.view) &&
    p.can("techcontracts.purchase_proposals.view.workspace");
  const q = useQuery({
    queryKey: ["purchase-regularization", identity],
    queryFn: () => get({ data: { contractId } }),
    enabled: allowed,
    retry: false,
    staleTime: 0,
  });
  const [open, setOpen] = useState(false);
  const [proposal, setProposal] = useState(false);
  const editable =
    allowed &&
    canEdit &&
    !!q.data?.canManage &&
    p.can(PURCHASE_REGULARIZATION_KEYS.manage) &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role";
  if (!allowed) return null;
  return (
    <Card key={identity}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Regularização assistida da compra</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!q.data || q.isError || q.isFetching}
            onClick={async () => {
              const fresh = await q.refetch();
              if (!fresh.isError && fresh.data) setOpen(true);
            }}
          >
            Conferir preparação
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Confira as condições próprias da prestadora e siga pelos documentos, vínculos e
          cronograma. O registro da conferência não substitui essas etapas.
        </p>
        {q.isError ? (
          <div role="alert">
            <p>Não foi possível consultar a preparação.</p>
            <Button variant="outline" onClick={() => void q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !q.data ? (
          <p role="status">Conferindo preparação…</p>
        ) : (
          <>
            <p>
              {q.data.revision
                ? `Preparação · revisão ${q.data.revision}`
                : "Nenhuma preparação registrada."}
            </p>
            {q.data.needsReview ? (
              <p role="alert">
                A compra, os vínculos ou os documentos mudaram. Confira novamente antes de usar esta
                preparação.
              </p>
            ) : q.data.confirmed ? (
              <p>
                Condições conferidas internamente. Documentos, assinatura, execução e financeiro
                mantêm suas próprias etapas.
              </p>
            ) : (
              <p>Condições em preparação.</p>
            )}
            {open && (
              <RegularizationDialog
                key={identity}
                context={q.data}
                canEdit={editable}
                onClose={() => setOpen(false)}
                onSaved={() => q.refetch()}
                onProposal={() => {
                  setOpen(false);
                  setProposal(true);
                }}
                onSchedule={() => {
                  setOpen(false);
                  onSchedule();
                }}
              />
            )}
            <PurchaseProposalWizard
              contractId={contractId}
              open={proposal}
              onOpenChange={setProposal}
              initialConditions={
                q.data.confirmed && !q.data.needsReview
                  ? {
                      ...(q.data.data.hours !== null ? { hours: q.data.data.hours } : {}),
                      ...(q.data.data.businessDays !== null
                        ? { businessDays: q.data.data.businessDays }
                        : {}),
                      startsOn: q.data.data.startsOn,
                      endsOn: q.data.data.endsOn,
                      paymentTerms: `${createEmptyPurchaseProposalData().paymentTerms}\nPrevisões acordadas, sujeitas às condições contratuais: ${q.data.data.payments.map((row) => `${row.basisPoints / 100}% em ${row.expectedOn?.split("-").reverse().join("/") ?? "data a confirmar"}`).join("; ")}.`,
                    }
                  : undefined
              }
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function RegularizationDialog({
  context,
  canEdit,
  onClose,
  onSaved,
  onProposal,
  onSchedule,
}: {
  context: PurchaseRegularizationContext;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
  onProposal: () => void;
  onSchedule: () => void;
}) {
  const save = useServerFn(savePurchaseRegularization);
  const p = usePermissions();
  const [base] = useState(context);
  const [data, setData] = useState(context.data);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ payload: string; id: string } | null>(null);
  const parsed = regularizationDataSchema.safeParse(data);
  const pending = parsed.success
    ? regularizationPending(parsed.data)
    : ["Confira os valores e as datas informados."];
  const update = <K extends keyof PurchaseRegularizationData>(
    key: K,
    value: PurchaseRegularizationData[K],
  ) => {
    setData((old) => ({ ...old, [key]: value }));
    setConfirmed(false);
  };
  const write = async () => {
    if (!parsed.success) return;
    setBusy(true);
    setError("");
    try {
      const payload = JSON.stringify({ reason: reason.trim(), confirmed, data: parsed.data });
      if (request.current?.payload !== payload)
        request.current = { payload, id: crypto.randomUUID() };
      await save({
        data: {
          contractId: base.contractId,
          expectedRevision: base.revision,
          expectedSourceStamp: base.sourceStamp,
          requestId: request.current.id,
          reason,
          confirmed,
          data: parsed.data,
        },
      });
      await onSaved();
      setStep(3);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível registrar a preparação.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Regularizar uma compra existente</DialogTitle>
          <DialogDescription>
            Um caminho de conferência. Cada alteração efetiva usa seu formulário e sua autorização.
          </DialogDescription>
        </DialogHeader>
        <ol aria-label="Etapas da regularização" className="flex flex-wrap gap-3 text-xs">
          {steps.map((label, i) => (
            <li
              key={label}
              aria-current={i === step ? "step" : undefined}
              className={i === step ? "font-semibold text-primary" : "text-muted-foreground"}
            >
              {i + 1}. {label}
            </li>
          ))}
        </ol>
        <div className="space-y-4 py-3">
          {step === 0 && (
            <>
              <h3 className="font-medium">Preserve o que já foi emitido</h3>
              <p className="text-sm">
                Confirme horas, prazo e parcelas da compra nas fontes acordadas. Eles podem ser
                diferentes dos vendidos ao cliente. O sistema não copia as condições de venda para a
                prestadora.
              </p>
              <p className="text-sm">
                Documento atual:{" "}
                {CONTRACT_FIELD_OPTIONS.status.find(
                  (option) => option.value === context.document.status,
                )?.label ?? "Situação não identificada"}
                . A preparação não comprova assinatura nem autoriza substituir um documento enviado
                ou assinado. Use a revisão ou o aditivo quando o fluxo documental exigir.
              </p>
              <p className="text-sm">
                Depois da conferência, prepare a proposta técnica, revise os anexos e o cronograma.
                Vínculos e rateio continuam na aba Aditivos e vínculos; contas a pagar ficam no
                Financeiro.
              </p>
              {context.needsReview && (
                <p role="alert" className="text-sm text-destructive">
                  Há alterações na origem desde a preparação anterior. Reconfira os dados.
                </p>
              )}
            </>
          )}
          {step === 1 && (
            <fieldset disabled={!canEdit || busy} className="space-y-4">
              <legend className="sr-only">Condições próprias da compra</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                {(
                  [
                    ["hours", "Horas acordadas"],
                    ["businessDays", "Prazo em dias úteis"],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className="space-y-1">
                    <Label htmlFor={`regularization-${key}`}>{label}</Label>
                    <PreparationNumberInput
                      id={`regularization-${key}`}
                      value={data[key]}
                      onChange={(value) => update(key, value)}
                    />
                  </div>
                ))}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="regularization-starts-on">Início da compra</Label>
                  <IsoDatePicker
                    id="regularization-starts-on"
                    ariaLabel="Início da compra"
                    value={data.startsOn}
                    onChange={(value) => update("startsOn", value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="regularization-ends-on">Término da compra</Label>
                  <IsoDatePicker
                    id="regularization-ends-on"
                    ariaLabel="Término da compra"
                    value={data.endsOn}
                    onChange={(value) => update("endsOn", value)}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Confira a contagem no cronograma com o calendário escolhido. Esta ficha não presume
                dias úteis ou feriados.
              </p>
              <div className="space-y-1">
                <Label htmlFor="regularization-source">Fonte conferida</Label>
                <Input
                  id="regularization-source"
                  value={data.sourceReference}
                  maxLength={500}
                  onChange={(e) => update("sourceReference", e.target.value)}
                />
              </div>
              <section className="space-y-3" aria-label="Previsões de pagamento">
                <h3 className="font-medium">Parcelas previstas</h3>
                <p className="text-xs text-muted-foreground">
                  São previsões internas. Não criam vencimentos, contas ou pagamentos e não
                  dispensam aceite, nota fiscal ou aprovações do contrato.
                </p>
                {data.payments.map((payment, index) => (
                  <div key={payment.id} className="flex flex-wrap items-end gap-2">
                    <div className="w-28 space-y-1">
                      <Label htmlFor={`regularization-percent-${payment.id}`}>
                        Parcela {index + 1} (%)
                      </Label>
                      <PreparationNumberInput
                        id={`regularization-percent-${payment.id}`}
                        percent
                        value={payment.basisPoints}
                        onChange={(value) =>
                          update(
                            "payments",
                            data.payments.map((x) =>
                              x.id === payment.id
                                ? {
                                    ...x,
                                    basisPoints: value ?? Number.NaN,
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`regularization-payment-date-${payment.id}`}>
                        Data prevista da parcela {index + 1}
                      </Label>
                      <IsoDatePicker
                        id={`regularization-payment-date-${payment.id}`}
                        ariaLabel={`Data prevista da parcela ${index + 1}`}
                        value={payment.expectedOn}
                        onChange={(value) =>
                          update(
                            "payments",
                            data.payments.map((x) =>
                              x.id === payment.id ? { ...x, expectedOn: value } : x,
                            ),
                          )
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() =>
                        update(
                          "payments",
                          data.payments.filter((x) => x.id !== payment.id),
                        )
                      }
                    >
                      Retirar parcela {index + 1}
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  disabled={data.payments.length >= 24}
                  onClick={() =>
                    update("payments", [
                      ...data.payments,
                      { id: crypto.randomUUID(), basisPoints: 0, expectedOn: null },
                    ])
                  }
                >
                  Adicionar parcela prevista
                </Button>
              </section>
              <div className="space-y-1">
                <Label htmlFor="regularization-notes">Observações e divergências</Label>
                <Textarea
                  id="regularization-notes"
                  maxLength={4000}
                  value={data.notes}
                  onChange={(e) => update("notes", e.target.value)}
                />
              </div>
              {!parsed.success && (
                <p role="alert" className="text-sm text-destructive">
                  Confira os números, as datas e a soma das parcelas (até 100%).
                </p>
              )}
            </fieldset>
          )}
          {step === 2 && (
            <>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt>Horas da compra</dt>
                  <dd>{data.hours ?? "A confirmar"}</dd>
                </div>
                <div>
                  <dt>Prazo próprio</dt>
                  <dd>{data.businessDays ?? "A confirmar"} dias úteis</dd>
                </div>
                <div>
                  <dt>Período</dt>
                  <dd>
                    {data.startsOn ?? "A confirmar"} → {data.endsOn ?? "A confirmar"}
                  </dd>
                </div>
                <div>
                  <dt>Fonte</dt>
                  <dd>{data.sourceReference || "A confirmar"}</dd>
                </div>
              </dl>
              <ul className="space-y-1 text-sm">
                {data.payments.map((row, i) => (
                  <li key={row.id}>
                    Parcela {i + 1}: {row.basisPoints / 100}% · previsão{" "}
                    {row.expectedOn ?? "a confirmar"}
                  </li>
                ))}
              </ul>
              {pending.length > 0 && (
                <div role="status">
                  <p className="text-sm font-medium">Pendências da preparação</p>
                  <ul className="list-inside list-disc text-sm">
                    {pending.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {canEdit && (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="regularization-reason">Motivo do registro ou revisão</Label>
                    <Textarea
                      id="regularization-reason"
                      maxLength={2000}
                      value={reason}
                      disabled={busy}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </div>
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="regularization-confirm"
                      disabled={busy || pending.length > 0}
                      checked={confirmed}
                      onCheckedChange={(value) => setConfirmed(value === true)}
                    />
                    <Label htmlFor="regularization-confirm" className="text-sm leading-relaxed">
                      Conferi estas condições nas fontes informadas. Este registro é interno e não
                      representa aceite, assinatura, liberação operacional ou financeira.
                    </Label>
                  </div>
                </>
              )}
            </>
          )}
          {step === 3 && (
            <>
              <h3 className="font-medium">Continue pelos registros próprios</h3>
              <p className="text-sm">
                A preparação permanece no histórico. A versão efetiva do documento será conferida
                antes de gerar ou enviar para assinatura.
              </p>
              <div className="flex flex-wrap gap-2">
                {p.can("techcontracts.purchase_proposals.view.workspace") && (
                  <Button variant="outline" onClick={onProposal}>
                    Abrir proposta técnica da compra
                  </Button>
                )}
                <Button variant="outline" onClick={onSchedule}>
                  Conferir cronograma e execução
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Confira vínculos e rateio em Aditivos e vínculos. Use os fluxos de revisão ou
                aditivo para documentos já emitidos; lançamentos e baixas existentes não são
                refeitos.
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {context.history.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm">Histórico da preparação</summary>
              <ul className="mt-2 space-y-2 text-xs">
                {context.history.map((row) => (
                  <li key={row.revision}>
                    Revisão {row.revision} · {formatDateTime(row.createdAt)} · {row.actorId}
                    <p>{row.reason}</p>
                  </li>
                ))}
              </ul>
              {context.historyHasMore && (
                <p className="text-xs">Há revisões anteriores preservadas.</p>
              )}
            </details>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Fechar
          </Button>
          {step > 0 && step < 3 && (
            <Button variant="outline" disabled={busy} onClick={() => setStep(step - 1)}>
              Voltar
            </Button>
          )}
          {step < 2 && (
            <Button disabled={step === 1 && !parsed.success} onClick={() => setStep(step + 1)}>
              Continuar
            </Button>
          )}
          {step === 2 && canEdit && (
            <Button
              disabled={busy || !parsed.success || reason.trim().length < 10}
              onClick={() => void write()}
            >
              {busy
                ? "Registrando…"
                : confirmed
                  ? "Registrar conferência interna"
                  : "Salvar preparação com pendências"}
            </Button>
          )}
          {step === 2 && !canEdit && (
            <Button onClick={() => setStep(3)}>Ver próximos passos</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
