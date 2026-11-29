import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import {
  STANDALONE_SERVICE_PERMISSIONS,
  standaloneServiceFieldsSchema,
  standaloneServiceReasonSchema,
  type StandaloneServiceFields,
} from "@/lib/services/standalone-execution";
import { createStandaloneService } from "@/lib/services/standalone-execution.functions";
import { IsoDatePicker } from "@/components/iso-date-picker";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Operational entry only: price, payment terms and signatures are deliberately absent. */
export function StandaloneServiceDialog({
  dealId,
  initialReason = "",
  onClose,
  onCreated,
}: {
  dealId?: string;
  initialReason?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { user } = useAuth();
  const p = usePermissions();
  const create = useServerFn(createStandaloneService);
  const permissionKey = Array.from(p.permissions ?? [])
    .sort()
    .join("|");
  const viewAs = readViewAs();
  const contextKey = `${user?.id}:${p.workspaceId}:${dealId}:${permissionKey}:${p.isLoading}:${p.isError}:${!!viewAs?.readOnly}:${viewAs?.mode}`;
  const currentContext = useRef(contextKey);
  currentContext.current = contextKey;
  useEffect(
    () => () => {
      currentContext.current = "unmounted";
    },
    [],
  );
  const [requestId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [role, setRole] = useState<"provider" | "client" | "">(dealId ? "provider" : "");
  const [type, setType] = useState<StandaloneServiceFields["type"]>("one_time");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [reason, setReason] = useState(initialReason);
  const [busy, setBusy] = useState(false);
  const allowed =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    p.can(STANDALONE_SERVICE_PERMISSIONS.create) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techservice.services.create.${scope}`)) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techservice.services.view.${scope}`));
  const valid =
    quantity.trim() !== "" &&
    standaloneServiceReasonSchema.safeParse(reason).success &&
    standaloneServiceFieldsSchema.safeParse({
      name,
      description,
      role,
      type,
      quantity: Number(quantity),
      unit: unit.trim() || null,
      starts_at: startsAt || null,
      ends_at: endsAt || null,
      deal_id: dealId ?? null,
    }).success;

  async function submit() {
    if (!allowed || !valid || busy || !role) return;
    const expected = contextKey;
    setBusy(true);
    try {
      const result = await create({
        data: {
          requestId,
          fields: {
            name: name.trim(),
            description: description.trim() || null,
            type,
            quantity: Number(quantity),
            unit: unit.trim() || null,
            starts_at: startsAt || null,
            ends_at: endsAt || null,
            role: dealId ? "provider" : role,
            deal_id: dealId ?? null,
          },
          reason: reason.trim(),
        },
      });
      if (currentContext.current !== expected) return;
      toast.success("Serviço pendente criado. Nenhuma cobrança ou pagamento foi gerado.");
      onCreated(result.service.id);
    } catch (error) {
      if (currentContext.current === expected)
        toast.error(error instanceof Error ? error.message : "Não foi possível criar o serviço.");
    } finally {
      if (currentContext.current !== "unmounted") setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Serviço sem contrato</DialogTitle>
          <DialogDescription>
            Registre a execução de forma independente. Esta entrada não gera cobranças ou pagamentos
            e não registra aceite ou assinatura.
          </DialogDescription>
        </DialogHeader>
        {!allowed && (
          <p role="alert" className="text-sm text-destructive">
            A criação exige acesso ao serviço e permissão específica para iniciar sem contrato.
          </p>
        )}
        <fieldset disabled={!allowed || busy} className="space-y-4">
          {dealId ? (
            <p className="text-sm text-muted-foreground">
              Serviço prestado ao cliente deste negócio. Dados de compra da prestadora não são
              utilizados.
            </p>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="standalone-service-role">Relação do serviço *</Label>
              <Select value={role} onValueChange={(value) => setRole(value as typeof role)}>
                <SelectTrigger id="standalone-service-role">
                  <SelectValue placeholder="Escolha a relação do serviço" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="provider">Prestadora ao cliente</SelectItem>
                  <SelectItem value="client">Contratante de prestadora</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Venda e compra têm escopos e quantidades próprios. Esta escolha não associa
                contratos nem copia valores.
              </p>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="standalone-service-name">Nome *</Label>
            <Input
              id="standalone-service-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={255}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="standalone-service-description">Escopo operacional</Label>
            <Textarea
              id="standalone-service-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={5000}
              rows={3}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="standalone-service-type">Tipo de execução</Label>
            <Select value={type} onValueChange={(value) => setType(value as typeof type)}>
              <SelectTrigger id="standalone-service-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="one_time">Única</SelectItem>
                <SelectItem value="recurring">Recorrente</SelectItem>
                <SelectItem value="milestone">Por marco</SelectItem>
                <SelectItem value="usage_based">Por uso</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="standalone-service-quantity">Quantidade prevista</Label>
              <Input
                id="standalone-service-quantity"
                type="number"
                min={0}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="standalone-service-unit">Unidade</Label>
              <Input
                id="standalone-service-unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                maxLength={40}
                placeholder="Ex.: horas"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="standalone-service-starts">Início previsto</Label>
              <IsoDatePicker
                id="standalone-service-starts"
                ariaLabel="Início previsto"
                value={startsAt}
                onChange={(value) => setStartsAt(value ?? "")}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="standalone-service-ends">Fim previsto</Label>
              <IsoDatePicker
                id="standalone-service-ends"
                ariaLabel="Fim previsto"
                value={endsAt}
                onChange={(value) => setEndsAt(value ?? "")}
              />
            </div>
          </div>
          {startsAt && endsAt && startsAt > endsAt && (
            <p role="alert" className="text-sm text-destructive">
              O fim previsto deve ser igual ou posterior ao início.
            </p>
          )}
          <div className="space-y-2">
            <Label htmlFor="standalone-service-reason">Motivo da entrada sem contrato *</Label>
            <Textarea
              id="standalone-service-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={10}
              maxLength={2000}
            />
            <p className="text-xs text-muted-foreground">
              Mínimo de 10 caracteres. O motivo, seu usuário e a data ficam no histórico interno.
            </p>
          </div>
        </fieldset>
        <p className="text-xs text-muted-foreground">
          O serviço será criado como pendente. Use “Iniciar execução” para registrar o início real
          com justificativa.
        </p>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={!allowed || !valid || busy} onClick={() => void submit()}>
            {busy ? "Criando…" : "Criar serviço pendente"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
