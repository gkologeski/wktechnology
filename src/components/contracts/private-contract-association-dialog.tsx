import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  SERVICE_CONTRACT_ASSOCIATION_PERMISSION,
  type ContractCandidate,
} from "@/lib/services/contract-association";
import {
  FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION,
  type CompatibleServiceAssociation,
} from "@/lib/finance/contract-reconciliation";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";
import { standaloneServiceReasonSchema } from "@/lib/services/standalone-execution";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { SearchCreateField } from "@/components/ui/search-create-field";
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

export type PrivateAssociationCommand = {
  requestId: string;
  contractId: string;
  serviceId: string | null;
  reason: string;
};

/** Pick-only use of the canonical search control; permission-aware callers own all I/O. */
export function PrivateContractAssociationDialog({
  mode,
  contextKey,
  allowed: parentAllowed,
  expectedRole,
  existingServiceId,
  searchContracts,
  listServices,
  onConfirm,
  onClose,
  onDone,
}: {
  mode: "service" | "finance";
  contextKey: string;
  allowed: boolean;
  expectedRole: "provider" | "client";
  existingServiceId?: string | null;
  searchContracts: (search: string) => Promise<ContractCandidate[]>;
  listServices?: (contractId: string) => Promise<CompatibleServiceAssociation[]>;
  onConfirm: (command: PrivateAssociationCommand) => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
}) {
  const p = usePermissions();
  const { user } = useAuth();
  const viewAs = readViewAs();
  const [openingContext] = useState(() => ({
    key: contextKey,
    actor: user?.id,
    workspace: p.workspaceId,
    mode,
    role: expectedRole,
    existingServiceId,
  }));
  const resource = mode === "service" ? "techservice.services" : "techfinance.entries";
  const allowed =
    parentAllowed &&
    !p.isLoading &&
    !p.isError &&
    !!user?.id &&
    !!p.workspaceId &&
    openingContext.key === contextKey &&
    openingContext.mode === mode &&
    openingContext.role === expectedRole &&
    openingContext.existingServiceId === existingServiceId &&
    openingContext.actor === user.id &&
    openingContext.workspace === p.workspaceId &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    p.can(
      mode === "service"
        ? SERVICE_CONTRACT_ASSOCIATION_PERMISSION
        : FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION,
    ) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `${resource}.view.${scope}`)) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `${resource}.update.${scope}`)) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techcontracts.contracts.view.${scope}`));
  const [step, setStep] = useState(0);
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<ContractCandidate | null>(null);
  const [serviceText, setServiceText] = useState("");
  const [selectedService, setSelectedService] = useState<CompatibleServiceAssociation | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const term = useDebouncedValue(text, 300).trim();
  const currentContext = useRef(contextKey);
  currentContext.current = `${contextKey}:${allowed}`;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const debouncing = term !== text.trim();
  const query = useQuery({
    queryKey: ["later-contract-picker", mode, contextKey, expectedRole, existingServiceId, term],
    queryFn: () => searchContracts(term),
    enabled: allowed && step === 0 && !selected && term.length >= 2,
    retry: false,
    staleTime: 0,
  });
  const options =
    allowed && !query.isError && !debouncing
      ? (query.data ?? []).filter((candidate) => candidate.role === expectedRole)
      : [];
  const services = useQuery({
    queryKey: [
      "later-compatible-service-picker",
      mode,
      contextKey,
      existingServiceId,
      selected?.id,
    ],
    queryFn: () => listServices!(selected!.id),
    enabled: allowed && !!selected && !!listServices && step === 0,
    retry: false,
    staleTime: 0,
  });
  const serviceOptions =
    allowed && !services.isError
      ? (services.data ?? []).filter(
          (service) =>
            (!existingServiceId || service.id === existingServiceId) &&
            service.name.toLocaleLowerCase().includes(serviceText.trim().toLocaleLowerCase()),
        )
      : [];
  const validReason = standaloneServiceReasonSchema.safeParse(reason).success;
  const selectedCompatible =
    !!selected &&
    selected.role === expectedRole &&
    (!existingServiceId || selectedService?.id === existingServiceId);
  const optionalServicesReady =
    !selectedService ||
    (services.isSuccess &&
      !services.isFetching &&
      services.data.some((service) => service.id === selectedService.id));

  function clearContract() {
    setText("");
    setSelected(null);
    setSelectedService(null);
    setServiceText("");
  }
  async function submit() {
    if (!allowed || !selectedCompatible || !validReason || busy || !selected) return;
    const expected = `${contextKey}:${allowed}`;
    setBusy(true);
    try {
      await onConfirm({
        requestId,
        contractId: selected.id,
        serviceId: selectedService?.id ?? null,
        reason: reason.trim(),
      });
      if (!mounted.current || currentContext.current !== expected) return;
      toast.success(
        mode === "service"
          ? "Contrato associado. Execução e financeiro manual preservados."
          : "Lançamento existente associado. Nenhum novo título ou pagamento foi criado.",
      );
      onDone();
    } catch (error) {
      if (mounted.current && currentContext.current === expected)
        toast.error(
          error instanceof Error ? error.message : "Não foi possível registrar a associação.",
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
        className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
        onEscapeKeyDown={(event) => {
          if (document.activeElement?.getAttribute("aria-expanded") === "true")
            event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {mode === "service" ? "Associar contrato ao serviço" : "Associar lançamento existente"}
          </DialogTitle>
          <DialogDescription>
            {mode === "service"
              ? "Registre um vínculo interno posterior. A execução e o financeiro manual permanecem independentes."
              : "Relacione este título ao contrato correto, sem criar cobrança, pagamento ou recebimento."}
          </DialogDescription>
        </DialogHeader>
        <ol
          className="flex flex-wrap gap-3 text-xs text-muted-foreground"
          aria-label="Etapas da associação"
        >
          {["Contrato", "Motivo", "Conferência"].map((label, index) => (
            <li
              key={label}
              aria-current={index === step ? "step" : undefined}
              className={index === step ? "font-semibold text-foreground" : ""}
            >
              {index + 1}. {label}
            </li>
          ))}
        </ol>
        {!allowed && (
          <p role="alert" className="text-sm text-destructive">
            A autorização ou o contexto mudou. Confira seu acesso antes de continuar.
          </p>
        )}
        {step === 0 && (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="later-contract-search">Contrato existente *</Label>
              <SearchCreateField
                id="later-contract-search"
                label="Contrato"
                text={allowed ? (selected?.label ?? text) : ""}
                selectedId={allowed ? (selected?.id ?? null) : null}
                options={options.map((candidate) => ({
                  id: candidate.id,
                  label: candidate.label,
                  hint:
                    candidate.role === "provider" ? "Prestação ao cliente" : "Compra de prestadora",
                }))}
                loading={allowed && (query.isFetching || debouncing)}
                searched={allowed && !debouncing && term.length >= 2 && query.isSuccess}
                error={
                  allowed && query.isError
                    ? "Não foi possível buscar os contratos compatíveis."
                    : null
                }
                disabled={!allowed || busy}
                onTextChange={(value) => {
                  setText(value.slice(0, 160));
                  setSelected(null);
                  setSelectedService(null);
                  setServiceText("");
                }}
                onPick={(option) => {
                  const candidate = options.find((item) => item.id === option.id);
                  if (candidate) {
                    setSelected(candidate);
                    setText(candidate.label);
                    setSelectedService(null);
                    setServiceText("");
                  }
                }}
                onClear={clearContract}
                onRetry={() => void query.refetch()}
              />
              <p className="text-xs text-muted-foreground">
                Digite pelo menos dois caracteres. Somente contratos compatíveis com o papel e com
                seu acesso são oferecidos. Um novo contrato deve ser preparado no fluxo próprio.
              </p>
            </div>
            {selected && listServices && (
              <div className="space-y-2">
                <Label htmlFor="later-service-search">
                  {existingServiceId
                    ? "Confirme o serviço já vinculado ao lançamento *"
                    : "Serviço já associado ao contrato (opcional)"}
                </Label>
                <SearchCreateField
                  id="later-service-search"
                  label="Serviço associado"
                  text={allowed ? (selectedService?.name ?? serviceText) : ""}
                  selectedId={allowed ? (selectedService?.id ?? null) : null}
                  options={serviceOptions.map((service) => ({
                    id: service.id,
                    label: service.name,
                  }))}
                  loading={services.isFetching}
                  searched={services.isSuccess}
                  error={
                    services.isError
                      ? "Não foi possível conferir os serviços associados a este contrato."
                      : null
                  }
                  disabled={!allowed || busy}
                  onTextChange={(value) => {
                    setServiceText(value);
                    setSelectedService(null);
                  }}
                  onPick={(option) => {
                    const service = serviceOptions.find((item) => item.id === option.id);
                    if (service) {
                      setSelectedService(service);
                      setServiceText(service.name);
                    }
                  }}
                  onClear={() => {
                    setSelectedService(null);
                    setServiceText("");
                  }}
                  onRetry={() => void services.refetch()}
                />
                <p className="text-xs text-muted-foreground">
                  {existingServiceId
                    ? "O serviço original precisa estar associado a este contrato. Confirme o mesmo serviço; esta operação não permite trocá-lo."
                    : "A seleção não associa um novo serviço nem faz rateio. Você pode relacionar somente o contrato."}
                </p>
              </div>
            )}
          </div>
        )}
        {step === 1 && (
          <div className="space-y-2">
            <Label htmlFor="later-association-reason">Motivo da associação *</Label>
            <Textarea
              id="later-association-reason"
              value={allowed ? reason : ""}
              onChange={(event) => setReason(event.target.value)}
              minLength={10}
              maxLength={2000}
              disabled={!allowed || busy}
              rows={4}
            />
            <p className="text-xs text-muted-foreground">
              Explique a relação entre os registros com pelo menos 10 caracteres. O motivo fica no
              histórico interno e não integra o documento assinado.
            </p>
          </div>
        )}
        {step === 2 && (
          <div className="space-y-3 text-sm">
            <p>
              <span className="text-muted-foreground">Contrato: </span>
              {allowed ? selected?.label : "Acesso não confirmado"}
            </p>
            {mode === "finance" && (
              <p>
                <span className="text-muted-foreground">Serviço: </span>
                {allowed ? (selectedService?.name ?? "Somente contrato") : "Acesso não confirmado"}
              </p>
            )}
            {allowed && <p className="whitespace-pre-wrap text-muted-foreground">{reason}</p>}
            <p className="rounded-md bg-muted/40 p-3">
              {mode === "service"
                ? "Nenhuma cobrança ou pagamento será gerado. Datas, quantidades, origem e conclusão da execução serão preservadas."
                : "Zero novos lançamentos. Valores, moeda, vencimentos, saldo, situação e baixas deste título serão preservados."}
            </p>
            {mode === "finance" && (
              <p className="rounded-md bg-muted/40 p-3">
                Lançamentos deste contrato serão conciliados manualmente; gerações automáticas ficam
                bloqueadas para evitar duplicidade.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Este vínculo é interno e não altera documentos, aceites, aprovações ou assinaturas.
              Seu usuário, a data e o motivo ficam registrados. Confira o contrato e o motivo.
              Depois de confirmada, esta associação não pode ser alterada nesta tela.
            </p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          {step > 0 && (
            <Button variant="outline" disabled={busy || !allowed} onClick={() => setStep(step - 1)}>
              Voltar
            </Button>
          )}
          {step < 2 ? (
            <Button
              disabled={
                !allowed ||
                busy ||
                (step === 0 ? !selectedCompatible || !optionalServicesReady : !validReason)
              }
              onClick={() => setStep(step + 1)}
            >
              Continuar
            </Button>
          ) : (
            <Button
              disabled={!allowed || busy || !selectedCompatible || !validReason}
              onClick={() => void submit()}
            >
              {busy ? "Associando…" : "Confirmar associação"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
