import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import {
  PURCHASE_ALLOCATION_BASIS_POINTS,
  PURCHASE_ALLOCATION_LIMITS,
  PURCHASE_ALLOCATION_PERMISSIONS,
  purchaseProjectAllocationSaveSchema,
  type PurchaseProjectAllocationContext,
} from "@/lib/contracts/purchase-project-allocations";
import {
  searchPurchaseAllocationProjects,
  searchPurchaseAllocationDeals,
  savePurchaseProjectAllocations,
} from "@/lib/contracts/purchase-project-allocations.functions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AllocationPicker,
  AllocationPercentages,
  allocationInput,
  allocationPercent,
  parseAllocationPercent,
  type AllocationDraft,
} from "./purchase-allocation-fields";

export function PurchaseProjectAllocationDialog({
  purchaseId,
  context,
  contextKey,
  parentAllowed,
  onClose,
  onSaved,
}: {
  purchaseId: string;
  context: PurchaseProjectAllocationContext;
  contextKey: string;
  parentAllowed: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const projects = useServerFn(searchPurchaseAllocationProjects);
  const deals = useServerFn(searchPurchaseAllocationDeals);
  const save = useServerFn(savePurchaseProjectAllocations);
  const [opening] = useState(() => ({
    actor: user?.id,
    workspace: p.workspaceId,
    purchaseId,
    contextKey,
    revision: context.revision,
  }));
  const [items, setItems] = useState<AllocationDraft[]>(() =>
    context.items.map((item) => ({
      project: { id: item.project.id, label: item.project.name, status: item.project.status },
      percent: allocationInput(item.basisPoints),
      deals: item.deals.map((row) => ({
        deal: { id: row.deal.id, label: row.deal.name },
        percent: allocationInput(row.basisPoints),
      })),
    })),
  );
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const identity = `${user?.id}:${p.workspaceId}:${contextKey}`;
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const allowed =
    parentAllowed &&
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    opening.actor === user.id &&
    opening.workspace === p.workspaceId &&
    opening.purchaseId === purchaseId &&
    opening.contextKey === contextKey &&
    context.available &&
    !context.redacted &&
    context.canViewAllocation &&
    context.canManage &&
    p.can(PURCHASE_ALLOCATION_PERMISSIONS.view) &&
    p.can(PURCHASE_ALLOCATION_PERMISSIONS.manage) &&
    ["view", "update"].every((action) =>
      p.canAny(
        ["own", "team", "workspace"].map((scope) => `techcontracts.contracts.${action}.${scope}`),
      ),
    ) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techprojects.projects.view.${scope}`));
  const stale = context.revision !== opening.revision;
  const command = {
    purchaseId,
    expectedRevision: opening.revision,
    requestId,
    reason: step < 2 ? "Distribuição em preparação." : reason,
    items: items.map((item) => ({
      projectId: item.project.id,
      basisPoints:
        parseAllocationPercent(item.percent) ?? (item.percent.trim() ? Number.NaN : null),
      deals: item.deals.map((row) => ({
        dealId: row.deal.id,
        basisPoints: parseAllocationPercent(row.percent) ?? Number.NaN,
      })),
    })),
  };
  const validated = purchaseProjectAllocationSaveSchema.safeParse(command);
  const validPercentages =
    items.every((item) => parseAllocationPercent(item.percent) !== undefined) &&
    items.every((item) => item.deals.every((row) => parseAllocationPercent(row.percent) != null));
  const total = items.reduce((sum, item) => sum + (parseAllocationPercent(item.percent) ?? 0), 0);
  function change(next: AllocationDraft[]) {
    if (!allowed || busy || stale) return;
    setItems(next);
    setRequestId(crypto.randomUUID());
    setError("");
  }
  async function confirm() {
    if (!allowed || stale || busy || !validated.success || step !== 2) return;
    const expected = identity;
    setBusy(true);
    setError("");
    try {
      const result = await save({ data: validated.data });
      if (!mounted.current || currentIdentity.current !== expected) return;
      if (!Number.isInteger(result.revision) || result.revision <= opening.revision)
        throw new Error(
          "Não foi possível confirmar a revisão. Releia os vínculos antes de repetir.",
        );
      toast.success(
        result.duplicate
          ? "A distribuição já estava registrada."
          : "Vínculos e rateio registrados.",
      );
      await onSaved();
    } catch (failure) {
      if (mounted.current && currentIdentity.current === expected)
        setError(
          failure instanceof Error
            ? failure.message
            : "Não foi possível salvar a distribuição. O rascunho foi mantido.",
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-w-2xl max-h-[90vh] overflow-y-auto"
        onEscapeKeyDown={(event) => {
          if (busy || document.activeElement?.getAttribute("aria-expanded") === "true")
            event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Projetos atendidos e rateio</DialogTitle>
          <DialogDescription>
            Defina associações internas da compra. Contratos, horas, preços e lançamentos permanecem
            nos seus próprios fluxos.
          </DialogDescription>
        </DialogHeader>
        <ol aria-label="Etapas do rateio" className="flex flex-wrap gap-3 text-sm">
          {["Projetos", "Percentuais", "Conferência"].map((label, index) => (
            <li
              key={label}
              aria-current={step === index ? "step" : undefined}
              className={step === index ? "font-semibold text-primary" : "text-muted-foreground"}
            >
              {index + 1}. {label}
            </li>
          ))}
        </ol>
        {!allowed && (
          <p role="alert" className="text-sm text-destructive">
            O acesso ou o contexto mudou. A gravação está bloqueada.
          </p>
        )}
        {stale && (
          <p role="alert" className="text-sm text-destructive">
            Existe uma revisão mais recente. Feche e reabra para conferir; este rascunho não
            substituiu os dados atuais.
          </p>
        )}
        {context.needsReview && (
          <p role="status" className="text-sm text-muted-foreground">
            A origem ou os vínculos mudaram. Confira novamente todos os destinos antes de confirmar.
          </p>
        )}
        {step === 0 && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Selecione projetos existentes. Um projeto pode atender o cliente enquanto a compra tem
              uma prestadora diferente; isso não copia dados comerciais entre as partes.
            </p>
            <ul className="space-y-2">
              {items.map((item) => (
                <li
                  key={item.project.id}
                  className="flex items-center justify-between gap-2 text-sm"
                >
                  <span>{item.project.label}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!allowed || busy || stale}
                    onClick={() =>
                      change(items.filter((row) => row.project.id !== item.project.id))
                    }
                  >
                    Remover projeto
                  </Button>
                </li>
              ))}
            </ul>
            {items.length < PURCHASE_ALLOCATION_LIMITS.projects && (
              <AllocationPicker
                id="purchase-allocation-project"
                label="Projeto"
                contextKey={`${contextKey}:revision:${opening.revision}`}
                disabled={!allowed || busy || stale}
                excluded={items.map((item) => item.project.id)}
                load={(search) => projects({ data: { purchaseId, search } })}
                onPick={(project) => change([...items, { project, percent: "", deals: [] }])}
              />
            )}
            <p className="text-xs text-muted-foreground">
              Selecionar não salva nem cria projeto. Para um novo cadastro, prepare-o no fluxo
              oficial em outra aba e depois pesquise novamente.
            </p>
            {p.canAny(
              ["own", "team", "workspace"].map((scope) => `techprojects.projects.create.${scope}`),
            ) && (
              <a
                href="/projects"
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-primary hover:underline"
              >
                Abrir projetos em outra aba
              </a>
            )}
          </div>
        )}
        {step === 1 && (
          <AllocationPercentages
            items={items}
            onChange={change}
            contextKey={`${contextKey}:revision:${opening.revision}`}
            disabled={!allowed || busy || stale}
            loadDeals={(projectId, search) => deals({ data: { purchaseId, projectId, search } })}
          />
        )}
        {step >= 1 && (
          <p role="status" className="text-sm">
            {validPercentages && total <= PURCHASE_ALLOCATION_BASIS_POINTS ? (
              <>
                A distribuir entre projetos:{" "}
                <strong>{allocationPercent(PURCHASE_ALLOCATION_BASIS_POINTS - total)}</strong>
              </>
            ) : (
              "Confira os percentuais informados."
            )}
          </p>
        )}
        {step === 2 && (
          <div className="space-y-4">
            <ul className="space-y-3 text-sm">
              {items.map((item) => (
                <li key={item.project.id}>
                  <strong>{item.project.label}</strong> ·{" "}
                  {allocationPercent(parseAllocationPercent(item.percent))}
                  {item.deals.length > 0 && (
                    <ul className="pl-4 text-muted-foreground">
                      {item.deals.map((row) => (
                        <li key={row.deal.id}>
                          {row.deal.label}: {allocationPercent(parseAllocationPercent(row.percent))}{" "}
                          dentro deste projeto
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            {!items.length && (
              <p className="text-sm">
                Confirme que esta revisão ficará sem projetos associados. O histórico anterior será
                preservado.
              </p>
            )}
            <Label htmlFor="purchase-allocation-reason">Motivo da distribuição ou revisão *</Label>
            <Textarea
              id="purchase-allocation-reason"
              value={reason}
              maxLength={2000}
              disabled={!allowed || busy || stale}
              onChange={(event) => {
                setReason(event.target.value);
                setRequestId(crypto.randomUUID());
                setError("");
              }}
            />
            <p className="text-xs text-muted-foreground">
              Mínimo de 10 caracteres. Distribuição parcial mantém saldo a distribuir; não libera
              cobrança, pagamento ou execução, e não muda documentos assinados.
            </p>
          </div>
        )}
        {step >= 1 && !validated.success && (
          <p role="alert" className="text-sm text-destructive">
            {!validPercentages
              ? "Informe percentuais entre 0% e 100%, com até duas casas decimais."
              : validated.error.issues[0]?.message}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error} O rascunho foi mantido. Confira o resultado antes de repetir a confirmação.
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          {step > 0 && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setStep(step - 1)}
            >
              Voltar
            </Button>
          )}
          {step < 2 ? (
            <Button
              type="button"
              disabled={!allowed || stale || busy || (step === 1 && !validated.success)}
              onClick={() => setStep(step + 1)}
            >
              Continuar
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!allowed || stale || busy || !validated.success}
              onClick={() => void confirm()}
            >
              {busy ? "Salvando…" : "Confirmar vínculos e rateio"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
