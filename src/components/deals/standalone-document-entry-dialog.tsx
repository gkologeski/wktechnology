import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import {
  STANDALONE_ENTRY_PERMISSIONS,
  standaloneReasonSchema,
  type StandaloneDocumentKind,
} from "@/lib/sales/standalone-entry";
import { prepareStandaloneContractDraft } from "@/lib/sales/standalone-entry.functions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WordEditor } from "@/components/word-editor-lazy";
import { STANDALONE_SERVICE_PERMISSIONS } from "@/lib/services/standalone-execution";

type EntryKind = StandaloneDocumentKind | "service";

const resources = {
  proposal: "techsales.proposals",
  draft: "techcontracts.contract_drafts",
  contract: "techcontracts.contracts",
} as const;
const labels = {
  proposal: "Proposta sem cotação",
  draft: "Minuta sem proposta",
  contract: "Contrato sem minuta ou proposta",
  service: "Serviço sem contrato",
} as const;
export function StandaloneDocumentEntryDialog({
  dealId,
  onClose,
  onProposal,
  onContract,
  onDraft,
  onService,
}: {
  dealId: string;
  onClose: () => void;
  onProposal: (reason: string) => void;
  onContract: (reason: string) => void;
  onDraft: (id: string) => void;
  onService?: (reason: string) => void;
}) {
  const p = usePermissions();
  const { user } = useAuth();
  const permissionFingerprint = Array.from(p.permissions ?? [])
    .sort()
    .join("|");
  const contextKey = `${user?.id}:${p.workspaceId}:${dealId}:${permissionFingerprint}:${p.isLoading}:${p.isError}:${!!readViewAs()?.readOnly}:${readViewAs()?.mode}`;
  const currentContext = useRef(contextKey);
  currentContext.current = contextKey;
  useEffect(
    () => () => {
      currentContext.current = "unmounted";
    },
    [],
  );
  const [kind, setKind] = useState<EntryKind>("proposal");
  const [reason, setReason] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const prepare = useServerFn(prepareStandaloneContractDraft);
  const writable =
    !p.isLoading &&
    !p.isError &&
    !!user?.id &&
    !!p.workspaceId &&
    !readViewAs()?.readOnly &&
    readViewAs()?.mode !== "role";
  const allowed = (value: EntryKind) =>
    writable &&
    (value === "service"
      ? !!onService &&
        p.can(STANDALONE_SERVICE_PERMISSIONS.create) &&
        p.canAny(["own", "team", "workspace"].map((s) => `techservice.services.create.${s}`)) &&
        p.canAny(["own", "team", "workspace"].map((s) => `techservice.services.view.${s}`))
      : p.can(STANDALONE_ENTRY_PERMISSIONS[value]) &&
        p.canAny(["own", "team", "workspace"].map((s) => `${resources[value]}.create.${s}`)) &&
        p.canAny(["own", "team", "workspace"].map((s) => `${resources[value]}.view.${s}`)));
  const valid = standaloneReasonSchema.safeParse(reason).success;
  const proceed = async () => {
    if (!allowed(kind) || !valid || busy) return;
    if (kind === "service") {
      onService?.(reason.trim());
      return;
    }
    if (kind === "proposal") {
      onProposal(reason.trim());
      return;
    }
    if (kind === "contract") {
      onContract(reason.trim());
      return;
    }
    const expected = contextKey;
    setBusy(true);
    try {
      const result = await prepare({
        data: { dealId, reason: reason.trim(), title: title.trim(), body },
      });
      if (currentContext.current !== expected) return;
      onDraft(result.draft_id);
      toast.success("Minuta criada para revisão jurídica. Nenhum aceite foi presumido.");
    } catch (error) {
      if (currentContext.current === expected)
        toast.error(error instanceof Error ? error.message : "Não foi possível criar a minuta.");
    } finally {
      if (currentContext.current !== "unmounted") setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Começar por outra etapa</DialogTitle>
          <DialogDescription>
            Escolha a etapa deste negócio. O motivo será privado; documentos mantêm suas aprovações
            e assinaturas. A execução sem contrato mantém o financeiro manual.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2" aria-label="Documento inicial">
          {(Object.keys(labels) as EntryKind[])
            .filter((value) => value !== "service" || !!onService)
            .map((value) => (
              <Button
                key={value}
                variant={kind === value ? "default" : "outline"}
                disabled={!allowed(value) || busy}
                onClick={() => setKind(value)}
                aria-pressed={kind === value}
              >
                {labels[value]}
              </Button>
            ))}
        </div>
        {!allowed(kind) && (
          <p role="alert" className="text-sm text-destructive">
            Selecione uma etapa permitida. A criação avulsa exige permissão específica.
          </p>
        )}
        <div className="space-y-2">
          <Label htmlFor="standalone-entry-reason">Motivo da entrada avulsa *</Label>
          <Textarea
            id="standalone-entry-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            minLength={10}
            maxLength={2000}
            disabled={busy}
            aria-describedby="standalone-entry-explanation"
          />
          <p id="standalone-entry-explanation" className="text-xs text-muted-foreground">
            Mínimo de 10 caracteres. Nenhum aceite de etapas anteriores é registrado. O motivo não
            acompanha os documentos do cliente.{" "}
            {kind === "service" &&
              "O serviço nasce pendente e não gera cobranças ou pagamentos automaticamente."}
          </p>
        </div>
        {kind === "draft" && (
          <>
            <div className="space-y-2">
              <Label htmlFor="standalone-draft-title">Título da minuta *</Label>
              <Input
                id="standalone-draft-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={255}
                disabled={busy}
              />
            </div>
            <div className="space-y-2">
              <Label>Texto inicial para revisão jurídica</Label>
              <WordEditor
                value={body}
                onChange={setBody}
                minHeight={240}
                placeholder="Informe as cláusulas iniciais. O Jurídico revisará o texto e a empresa WK antes do envio."
              />
            </div>
            <p className="text-xs text-muted-foreground">
              O Jurídico poderá escolher um modelo de venda, completar o texto e definir o CNPJ WK.
              A minuta nasce aguardando revisão.
            </p>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button
            onClick={() => void proceed()}
            disabled={!allowed(kind) || !valid || busy || (kind === "draft" && !title.trim())}
          >
            {busy
              ? "Criando minuta…"
              : kind === "draft"
                ? "Criar para revisão jurídica"
                : "Continuar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
