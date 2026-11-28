import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Copy, Loader2, Plus, Sparkles } from "lucide-react";
import { sanitizeHtml } from "@/components/rich-html-editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import {
  type GeneratedScopeSection,
  type ProposalScopeBrief,
} from "@/lib/proposals/proposal-scope-forms";
import {
  GENERAL_SERVICE_SCOPE_FIELDS,
  SERVICE_SCOPE_META,
  hasServiceScopeInput,
  legacyScopeTechnicalSections,
  type ProposalServiceScope,
  type ScopeServiceItem,
} from "@/lib/proposals/proposal-service-scope";
import { cn } from "@/lib/utils";
import { ProposalScopeServiceCard } from "./proposal-scope-service-card";

export type GeneratedScopeOutput = { html: string; sections: GeneratedScopeSection[] };

type Props = {
  brief: ProposalServiceScope;
  canEdit: boolean;
  action: "create" | "update";
  persistedScope?: ProposalServiceScope | null;
  onConfirmingChange?: (confirming: boolean) => void;
  hasSourceItems: boolean;
  hasLegacyScope?: boolean;
  legacyScope?: ProposalScopeBrief | null;
  onChange: (next: ProposalServiceScope) => void;
  onGenerate: (brief: ProposalServiceScope) => Promise<GeneratedScopeOutput>;
  defaultOpen?: boolean;
};

export function ProposalScopeCopilot({
  brief,
  canEdit: parentCanEdit,
  action,
  persistedScope,
  onConfirmingChange,
  hasSourceItems,
  hasLegacyScope = false,
  legacyScope,
  onChange,
  onGenerate,
  defaultOpen = false,
}: Props) {
  const { can } = usePermissions();
  const viewAs = readViewAs();
  const canEdit =
    parentCanEdit &&
    !viewAs?.readOnly &&
    viewAs?.mode !== "role" &&
    ["own", "team", "workspace"].some((scope) => can(`techsales.proposals.${action}.${scope}`));
  const [expanded, setExpanded] = useState(defaultOpen);
  const [showGeneral, setShowGeneral] = useState(true);
  const [activeServiceId, setActiveServiceId] = useState<string>(() => brief.services[0]?.id ?? "");
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [generated, setGenerated] = useState<{ key: string; output: GeneratedScopeOutput } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const requestId = useRef(0);
  const briefKey = JSON.stringify(brief);
  const generating = pendingKey === briefKey;
  const currentService =
    brief.services.find((service) => service.id === activeServiceId) ?? brief.services[0];
  const currentOutput = generated?.key === briefKey ? generated.output : null;
  const currentError = error?.key === briefKey ? error.message : null;
  const hasInput = hasServiceScopeInput(brief);
  const previousSections = legacyScope ? legacyScopeTechnicalSections(legacyScope) : [];

  useEffect(() => {
    requestId.current += 1;
    setGenerated(null);
    setPendingKey(null);
    setError(null);
    setCopied(false);
  }, [briefKey]);

  function change(next: ProposalServiceScope) {
    if (!canEdit) return;
    requestId.current += 1;
    setPendingKey(null);
    setGenerated(null);
    setCopied(false);
    onChange(next);
  }

  function updateService(id: string, patch: Partial<ScopeServiceItem>) {
    change({
      ...brief,
      services: brief.services.map((service) =>
        service.id === id ? { ...service, ...patch } : service,
      ),
    });
  }

  function addService() {
    if (!canEdit || hasSourceItems || brief.services.length >= 100) return;
    const id = crypto.randomUUID();
    change({
      ...brief,
      services: [
        ...brief.services,
        {
          id,
          origin: "manual",
          service_catalog_id: null,
          name: `Serviço ${brief.services.length + 1}`,
          serviceType: "consultoria",
          modality: "hourly",
          answers: {},
          freeNotes: "",
          modalityNotes: "",
        },
      ],
    });
    setActiveServiceId(id);
  }

  function removeService(service: ScopeServiceItem) {
    if (!canEdit || hasSourceItems || service.origin !== "manual") return;
    const persisted = persistedScope?.services.find((item) => item.id === service.id);
    change({
      ...brief,
      services: brief.services.filter((item) => item.id !== service.id),
      archivedServices: persisted ? [...brief.archivedServices, persisted] : brief.archivedServices,
    });
    setActiveServiceId(brief.services.find((item) => item.id !== service.id)?.id ?? "");
  }

  async function handleGenerate() {
    if (!canEdit || !hasInput || generating) return;
    const token = ++requestId.current;
    setError(null);
    setCopied(false);
    setPendingKey(briefKey);
    try {
      const output = await onGenerate(brief);
      if (requestId.current === token)
        setGenerated({
          key: briefKey,
          output: { ...output, html: sanitizeHtml(output.html) },
        });
    } catch (cause) {
      if (requestId.current === token)
        setError({
          key: briefKey,
          message: cause instanceof Error ? cause.message : "Não foi possível gerar a sugestão.",
        });
    } finally {
      if (requestId.current === token) setPendingKey(null);
    }
  }

  async function copySuggestion() {
    if (!canEdit || !currentOutput) return;
    try {
      await navigator.clipboard.writeText(
        currentOutput.sections
          .map((section) => `${section.title}\n${section.content}`)
          .join("\n\n"),
      );
      setCopied(true);
    } catch {
      setError({
        key: briefKey,
        message: "Não foi possível copiar. Selecione o texto da sugestão para copiar manualmente.",
      });
    }
  }

  return (
    <section
      aria-label="Escopo por item"
      data-testid="proposal-service-scope"
      className="rounded-lg border border-border bg-card text-card-foreground"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">Escopo por item</span>
            <Badge variant="secondary" className="text-[11px] font-normal">
              {brief.services.length} {brief.services.length === 1 ? "item" : "itens"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Defina o escopo de cada serviço. Os campos preenchidos compõem automaticamente a prévia
            da proposta.
          </p>
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
      </button>
      {expanded && (
        <div className="space-y-4 border-t border-border p-3.5">
          {hasLegacyScope && (
            <p
              role="status"
              className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
            >
              O escopo anterior e o texto existente estão preservados. Ao alterar estes campos,
              confira a prévia e revise o texto anterior para evitar informações repetidas.
            </p>
          )}
          {previousSections.length > 0 && (
            <details className="rounded-md border border-border p-3 text-xs">
              <summary className="cursor-pointer font-medium">
                Respostas anteriores do escopo
              </summary>
              <p className="my-2 text-muted-foreground">
                Consulta do preenchimento anterior. Revise os campos atuais e o texto da proposta
                antes de adotar o novo escopo.
              </p>
              {previousSections.map((section, index) => (
                <div key={index} className="mt-2 border-t border-border pt-2">
                  <p className="font-medium">{section.title}</p>
                  <p className="whitespace-pre-wrap text-muted-foreground">{section.content}</p>
                </div>
              ))}
            </details>
          )}
          {!canEdit && (
            <p className="text-xs text-muted-foreground">Sem permissão para editar este escopo.</p>
          )}
          <div className="rounded-md border border-border bg-muted/20">
            <button
              type="button"
              aria-expanded={showGeneral}
              onClick={() => setShowGeneral((value) => !value)}
              className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>Dados gerais comuns aos serviços</span>
              {showGeneral ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            {showGeneral && (
              <div className="grid gap-3 border-t border-border p-3 sm:grid-cols-2">
                {GENERAL_SERVICE_SCOPE_FIELDS.map((field) => {
                  const inputId = `scope-gen-${field.key}`;
                  const value = brief.general[field.key as keyof ProposalServiceScope["general"]];
                  const onChangeValue = (value: string) =>
                    change({ ...brief, general: { ...brief.general, [field.key]: value } });
                  return (
                    <div
                      key={field.key}
                      className={cn("space-y-1", field.multiline && "sm:col-span-2")}
                    >
                      <Label htmlFor={inputId} className="text-xs">
                        {field.label}
                      </Label>
                      {field.multiline ? (
                        <Textarea
                          id={inputId}
                          disabled={!canEdit}
                          rows={2}
                          maxLength={4000}
                          value={value}
                          placeholder={field.placeholder}
                          onChange={(event) => onChangeValue(event.target.value)}
                          className="text-xs"
                        />
                      ) : (
                        <Input
                          id={inputId}
                          disabled={!canEdit}
                          maxLength={4000}
                          value={value}
                          placeholder={field.placeholder}
                          onChange={(event) => onChangeValue(event.target.value)}
                          className="h-8 text-xs"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium">Detalhes por item e modalidade</span>
              {!hasSourceItems && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addService}
                  disabled={!canEdit || brief.services.length >= 100}
                  className="h-7 gap-1 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Adicionar escopo de serviço
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {hasSourceItems
                ? "Cada item da cotação ou do negócio mantém seu próprio escopo. Para incluir ou remover itens, edite a origem."
                : "Os serviços abaixo organizam o escopo; quantidades e valores permanecem nos itens comerciais."}
            </p>
            {brief.services.length > 0 ? (
              <>
                <div
                  role="tablist"
                  aria-label="Itens com escopo"
                  className="flex flex-wrap gap-1.5"
                >
                  {brief.services.map((service, index) => (
                    <button
                      key={service.id}
                      type="button"
                      role="tab"
                      aria-selected={currentService?.id === service.id}
                      onClick={() => setActiveServiceId(service.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        currentService?.id === service.id
                          ? "border-primary bg-primary/10 font-medium text-primary"
                          : "border-border bg-background text-muted-foreground hover:bg-muted/50",
                      )}
                    >
                      <span className="max-w-[180px] truncate">
                        {index + 1}. {service.name.trim() || `Serviço ${index + 1}`}
                      </span>
                      <span className="text-[10px] opacity-80">
                        {SERVICE_SCOPE_META[service.serviceType].label}
                      </span>
                    </button>
                  ))}
                </div>
                {currentService && (
                  <ProposalScopeServiceCard
                    key={currentService.id}
                    service={currentService}
                    canEdit={canEdit}
                    action={action}
                    onConfirmingChange={onConfirmingChange}
                    canRemove={!hasSourceItems && currentService.origin === "manual"}
                    onPatch={(patch) => updateService(currentService.id, patch)}
                    onAnswer={(key, value) =>
                      updateService(currentService.id, {
                        answers: { ...currentService.answers, [key]: value },
                      })
                    }
                    onRemove={() => removeService(currentService)}
                  />
                )}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                Adicione um serviço para detalhar seu escopo ou preencha os dados gerais.
              </p>
            )}
          </div>
          {brief.archivedServices.length > 0 && (
            <details className="rounded-md border border-border p-3 text-xs">
              <summary className="cursor-pointer font-medium">
                Escopos preservados de itens removidos ({brief.archivedServices.length})
              </summary>
              <p className="my-2 text-muted-foreground">
                Este conteúdo fica no histórico do rascunho e não compõe a proposta do cliente.
              </p>
              {brief.archivedServices.map((service) => (
                <div key={service.id} className="mt-2 border-t border-border pt-2">
                  <p className="font-medium">{service.name}</p>
                  {Object.entries(service.answers)
                    .filter(([, value]) => value.trim())
                    .map(([key, value]) => (
                      <p key={key} className="whitespace-pre-wrap text-muted-foreground">
                        {value}
                      </p>
                    ))}
                  {service.freeNotes && (
                    <p className="whitespace-pre-wrap text-muted-foreground">{service.freeNotes}</p>
                  )}
                  {service.modalityNotes && (
                    <p className="whitespace-pre-wrap text-muted-foreground">
                      {service.modalityNotes}
                    </p>
                  )}
                </div>
              ))}
            </details>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p className="text-xs text-muted-foreground">
              A sugestão da IA é opcional. Revise o texto antes de usá-lo.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleGenerate()}
              disabled={!canEdit || !hasInput || generating}
              aria-busy={generating}
              className="gap-1.5"
            >
              {generating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {generating ? "Gerando sugestão..." : "Sugerir redação com IA"}
            </Button>
          </div>
          {currentError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {currentError}
            </div>
          )}
          {currentOutput && (
            <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium">
                  Sugestão de redação — revise antes de copiar
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canEdit}
                  onClick={() => void copySuggestion()}
                  className="h-7 gap-1.5 text-xs"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  {copied ? "Copiado" : "Copiar sugestão"}
                </Button>
              </div>
              <div
                className="prose prose-sm max-h-64 max-w-none overflow-y-auto rounded border border-border bg-background p-3 text-xs dark:prose-invert"
                dangerouslySetInnerHTML={{ __html: currentOutput.html }}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
