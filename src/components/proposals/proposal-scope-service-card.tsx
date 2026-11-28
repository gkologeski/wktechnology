import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import {
  CONTRACTING_MODALITIES,
  CONTRACTING_MODALITY_META,
} from "@/lib/proposals/proposal-scope-forms";
import {
  SERVICE_FAMILIES,
  SERVICE_SCOPE_FIELDS,
  SERVICE_SCOPE_META,
  type ScopeServiceItem,
  type ServiceFamily,
} from "@/lib/proposals/proposal-service-scope";
import { cn } from "@/lib/utils";

type Props = {
  service: ScopeServiceItem;
  canEdit: boolean;
  action: "create" | "update";
  onConfirmingChange?: (confirming: boolean) => void;
  canRemove: boolean;
  onPatch: (patch: Partial<ScopeServiceItem>) => void;
  onAnswer: (key: string, value: string) => void;
  onRemove: () => void;
};

const MODALITY_HINTS = {
  fixed_price: "Entregáveis, critérios de aceite e tratamento das mudanças.",
  hourly: "Apontamento, aprovação das horas e limite de consumo.",
  monthly: "Dedicação, cobertura, franquia de horas e continuidade do atendimento.",
};

export function ProposalScopeServiceCard({
  service,
  canEdit: parentCanEdit,
  action,
  canRemove,
  onPatch,
  onAnswer,
  onRemove,
  onConfirmingChange,
}: Props) {
  const { can } = usePermissions();
  const viewAs = readViewAs();
  const canEdit =
    parentCanEdit &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    ["own", "team", "workspace"].some((scope) => can(`techsales.proposals.${action}.${scope}`));
  async function changeFamily(serviceType: ServiceFamily) {
    if (!canEdit || serviceType === service.serviceType) return;
    const allowed = new Set(SERVICE_SCOPE_FIELDS[serviceType].map((field) => field.key));
    const removed = Object.entries(service.answers).filter(
      ([key, value]) => !allowed.has(key) && value.trim(),
    );
    if (removed.length) {
      const { confirmDialog } = await import("@/components/ui/confirm-dialog");
      onConfirmingChange?.(true);
      const confirmed = await confirmDialog({
        title: "Trocar a família do serviço?",
        description:
          "Os campos específicos que não pertencem à nova família serão removidos deste escopo. As notas complementares serão mantidas.",
        confirmLabel: "Trocar família",
      });
      window.setTimeout(() => onConfirmingChange?.(false), 300);
      if (!confirmed) return;
    }
    onPatch({
      serviceType,
      answers: Object.fromEntries(
        Object.entries(service.answers).filter(([key]) => allowed.has(key)),
      ),
    });
  }

  return (
    <div
      role="tabpanel"
      aria-label={`Escopo de ${service.name}`}
      className="space-y-3 rounded-md border border-border bg-background p-3"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={`svc-name-${service.id}`} className="text-xs">
            Nome do item
          </Label>
          <Input
            id={`svc-name-${service.id}`}
            disabled={!canEdit}
            readOnly={service.origin === "item"}
            maxLength={240}
            value={service.name}
            onChange={(event) => onPatch({ name: event.target.value })}
            className="h-8 text-xs"
          />
          {service.origin === "item" && (
            <p className="text-[11px] text-muted-foreground">
              Nome e vínculo acompanham o item da origem.
            </p>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor={`svc-type-${service.id}`} className="text-xs">
            Família do serviço
          </Label>
          <Select
            disabled={!canEdit}
            value={service.serviceType}
            onValueChange={(value) => void changeFamily(value as ServiceFamily)}
          >
            <SelectTrigger id={`svc-type-${service.id}`} className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SERVICE_FAMILIES.map((family) => (
                <SelectItem key={family} value={family}>
                  {SERVICE_SCOPE_META[family].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`svc-mod-${service.id}`} className="text-xs">
            Modalidade de contratação
          </Label>
          <div className="flex items-center gap-1.5">
            <Select
              disabled={!canEdit}
              value={service.modality}
              onValueChange={(value) =>
                onPatch({ modality: value as ScopeServiceItem["modality"] })
              }
            >
              <SelectTrigger id={`svc-mod-${service.id}`} className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONTRACTING_MODALITIES.map((modality) => (
                  <SelectItem key={modality} value={modality}>
                    {CONTRACTING_MODALITY_META[modality].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canRemove && (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={!canEdit}
                aria-label={`Remover escopo ${service.name}`}
                onClick={onRemove}
                className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {SERVICE_SCOPE_META[service.serviceType].shortDesc}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {SERVICE_SCOPE_FIELDS[service.serviceType].map((field) => {
          const fieldId = `svc-${service.id}-${field.key}`;
          return (
            <div key={field.key} className={cn("space-y-1", field.multiline && "sm:col-span-2")}>
              <Label htmlFor={fieldId} className="text-xs">
                {field.label}
              </Label>
              <Textarea
                id={fieldId}
                disabled={!canEdit}
                rows={2}
                maxLength={4000}
                value={service.answers[field.key] ?? ""}
                placeholder={field.placeholder}
                onChange={(event) => onAnswer(field.key, event.target.value)}
                className="text-xs"
              />
            </div>
          );
        })}
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`svc-modality-notes-${service.id}`} className="text-xs">
            Regras de execução da modalidade
          </Label>
          <Textarea
            id={`svc-modality-notes-${service.id}`}
            disabled={!canEdit}
            rows={2}
            maxLength={4000}
            value={service.modalityNotes}
            placeholder={MODALITY_HINTS[service.modality]}
            onChange={(event) => onPatch({ modalityNotes: event.target.value })}
            className="text-xs"
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`svc-notes-${service.id}`} className="text-xs">
            Informações complementares do item
          </Label>
          <Textarea
            id={`svc-notes-${service.id}`}
            disabled={!canEdit}
            rows={3}
            maxLength={6000}
            value={service.freeNotes}
            placeholder="Detalhe atividades, dependências e limites deste item."
            onChange={(event) => onPatch({ freeNotes: event.target.value })}
            className="text-xs"
          />
        </div>
      </div>
    </div>
  );
}
