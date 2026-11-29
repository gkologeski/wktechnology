import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  GENERAL_SERVICE_SCOPE_FIELDS,
  SERVICE_SCOPE_FIELDS,
  SERVICE_SCOPE_META,
  type ProposalServiceScope,
  type ScopeServiceItem,
} from "@/lib/proposals/proposal-service-scope";
import { cn } from "@/lib/utils";

type Props = {
  value: ProposalServiceScope;
  canEdit: boolean;
  onChange: (scope: ProposalServiceScope) => void;
};

/** Only technical answers are editable; source IDs, families and item names stay fixed. */
export function TechnicalScopeEditor({ value, canEdit, onChange }: Props) {
  const [activeId, setActiveId] = useState(value.services[0]?.id ?? "");
  const active = value.services.find((item) => item.id === activeId) ?? value.services[0];
  const patchService = (patch: Partial<ScopeServiceItem>) => {
    if (!canEdit || !active) return;
    onChange({
      ...value,
      services: value.services.map((item) =>
        item.id === active.id ? { ...item, ...patch } : item,
      ),
    });
  };
  return (
    <div className="space-y-5">
      <details open className="space-y-3">
        <summary className="cursor-pointer text-sm font-medium">Dados gerais do escopo</summary>
        <div className="grid gap-3 pt-2 sm:grid-cols-2">
          {GENERAL_SERVICE_SCOPE_FIELDS.map((field) => {
            const id = `technical-general-${field.key}`;
            return (
              <div className="space-y-1" key={field.key}>
                <Label htmlFor={id}>{field.label}</Label>
                <Textarea
                  id={id}
                  rows={2}
                  maxLength={4000}
                  value={value.general[field.key as keyof ProposalServiceScope["general"]] ?? ""}
                  disabled={!canEdit}
                  onChange={(event) => {
                    if (canEdit)
                      onChange({
                        ...value,
                        general: { ...value.general, [field.key]: event.target.value },
                      });
                  }}
                />
              </div>
            );
          })}
        </div>
      </details>
      {value.services.length ? (
        <div className="space-y-3">
          <div role="tablist" aria-label="Itens do escopo técnico" className="flex flex-wrap gap-2">
            {value.services.map((item, index) => (
              <button
                type="button"
                key={item.id}
                role="tab"
                aria-selected={item.id === active?.id}
                aria-controls={`technical-item-${item.id}`}
                id={`technical-tab-${item.id}`}
                onClick={() => setActiveId(item.id)}
                className={cn(
                  "rounded-md px-3 py-2 text-sm text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  item.id === active?.id ? "bg-primary/10 text-primary" : "hover:bg-muted",
                )}
              >
                {index + 1}. {item.name}
              </button>
            ))}
          </div>
          {active && (
            <section
              role="tabpanel"
              id={`technical-item-${active.id}`}
              aria-labelledby={`technical-tab-${active.id}`}
              className="space-y-3"
            >
              <p className="text-sm text-muted-foreground">
                {SERVICE_SCOPE_META[active.serviceType].label}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {SERVICE_SCOPE_FIELDS[active.serviceType].map((field) => {
                  const id = `technical-${active.id}-${field.key}`;
                  return (
                    <div key={field.key} className="space-y-1 sm:col-span-2">
                      <Label htmlFor={id}>{field.label}</Label>
                      <Textarea
                        id={id}
                        rows={3}
                        maxLength={4000}
                        disabled={!canEdit}
                        value={active.answers[field.key] ?? ""}
                        onChange={(event) =>
                          patchService({
                            answers: { ...active.answers, [field.key]: event.target.value },
                          })
                        }
                      />
                    </div>
                  );
                })}
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor={`technical-rules-${active.id}`}>Regras de execução</Label>
                  <Textarea
                    id={`technical-rules-${active.id}`}
                    rows={2}
                    maxLength={4000}
                    disabled={!canEdit}
                    value={active.modalityNotes}
                    onChange={(event) => patchService({ modalityNotes: event.target.value })}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor={`technical-notes-${active.id}`}>
                    Informações complementares do item
                  </Label>
                  <Textarea
                    id={`technical-notes-${active.id}`}
                    rows={3}
                    maxLength={6000}
                    disabled={!canEdit}
                    value={active.freeNotes}
                    onChange={(event) => patchService({ freeNotes: event.target.value })}
                  />
                </div>
              </div>
            </section>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Nenhum item técnico nesta origem. Preencha os dados gerais.
        </p>
      )}
    </div>
  );
}
