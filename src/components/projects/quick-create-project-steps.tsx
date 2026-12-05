import { FolderKanban, List, Sparkles } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { usePermissions } from "@/lib/access-control/use-permissions";

function useWizardWorkspace() {
  const { isLoading, isError, workspaceId } = usePermissions();
  return !isLoading && !isError && Boolean(workspaceId);
}

type SpaceOption = { id: string; name: string };
type TemplateOption = { id: string; name: string };

export function ProjectBasicsStep({
  name,
  setName,
  spaceId,
  setSpaceId,
  spaces,
  treeLoading,
  treeError,
  description,
  setDescription,
  dueAt,
  setDueAt,
  plannedHours,
  setPlannedHours,
  hasCommercialContext,
}: {
  name: string;
  setName: (value: string) => void;
  spaceId: string;
  setSpaceId: (value: string) => void;
  spaces: SpaceOption[];
  treeLoading: boolean;
  treeError: boolean;
  description: string;
  setDescription: (value: string) => void;
  dueAt: string;
  setDueAt: (value: string) => void;
  plannedHours: string;
  setPlannedHours: (value: string) => void;
  hasCommercialContext: boolean;
}) {
  if (!useWizardWorkspace()) return null;
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="project-name">Nome do projeto</Label>
        <Input
          id="project-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Ex.: Implantação do cliente"
          autoFocus
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="project-space">Espaço</Label>
        <Select value={spaceId} onValueChange={setSpaceId}>
          <SelectTrigger id="project-space" aria-label="Espaço do projeto">
            <SelectValue placeholder={treeLoading ? "Carregando espaços…" : "Selecione o espaço"} />
          </SelectTrigger>
          <SelectContent>
            {spaces.map((space) => (
              <SelectItem key={space.id} value={space.id}>
                {space.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!treeLoading && !treeError && spaces.length === 0 && (
          <p className="text-xs text-muted-foreground">
            Nenhum espaço disponível neste workspace. Crie um espaço antes de criar o projeto.
          </p>
        )}
        {treeError && (
          <p className="text-xs text-destructive" role="alert">
            Não foi possível carregar os espaços. Reabra a janela para tentar novamente.
          </p>
        )}
      </div>
      <div className="grid gap-2">
        <Label htmlFor="project-description">Descrição (opcional)</Label>
        <Textarea
          id="project-description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Resultado esperado e contexto para a equipe"
          rows={3}
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label>Prazo (opcional)</Label>
          <IsoDatePicker
            ariaLabel="Prazo do projeto"
            value={dueAt}
            onChange={(value) => setDueAt(value ?? "")}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="project-hours">Horas planejadas (opcional)</Label>
          <Input
            id="project-hours"
            type="number"
            min="0"
            step="0.5"
            value={plannedHours}
            onChange={(event) => setPlannedHours(event.target.value)}
            placeholder="0"
          />
        </div>
      </div>
      {hasCommercialContext && (
        <p className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          O vínculo comercial já selecionado será preservado no projeto.
        </p>
      )}
    </div>
  );
}

export function ProjectOrganizationStep({
  canOrganize,
  withInitialList,
  setWithInitialList,
  spaceName,
  listName,
  setListName,
  canViewTemplates,
  templateId,
  setTemplateId,
  templates,
}: {
  canOrganize: boolean;
  withInitialList: boolean;
  setWithInitialList: (value: boolean) => void;
  spaceName?: string;
  listName: string;
  setListName: (value: string) => void;
  canViewTemplates: boolean;
  templateId: string;
  setTemplateId: (value: string) => void;
  templates: TemplateOption[];
}) {
  if (!useWizardWorkspace()) return null;
  if (!canOrganize) {
    return (
      <div className="rounded-lg border border-dashed p-5 text-center">
        <List className="mx-auto h-7 w-7 text-muted-foreground" />
        <p className="mt-2 text-sm font-medium">Organização depois da criação</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Seu perfil pode criar o projeto, mas não tem a combinação de acesso necessária para criar
          a lista inicial.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
        <div className="grid gap-1">
          <Label htmlFor="project-with-list" className="flex items-center gap-2">
            <List className="h-4 w-4 text-primary" /> Criar lista inicial
          </Label>
          <p className="text-xs text-muted-foreground">
            A lista já sai vinculada ao projeto e pronta para tarefas.
          </p>
        </div>
        <Switch
          id="project-with-list"
          checked={withInitialList}
          onCheckedChange={setWithInitialList}
        />
      </div>
      {withInitialList && (
        <>
          {spaceName && (
            <p className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              A lista inicial será criada no espaço{" "}
              <strong className="text-foreground">{spaceName}</strong>.
            </p>
          )}
          <div className="grid gap-2">
            <Label htmlFor="project-list-name">Nome da lista</Label>
            <Input
              id="project-list-name"
              value={listName}
              onChange={(event) => setListName(event.target.value)}
            />
          </div>
          {canViewTemplates && (
            <div className="grid gap-2">
              <Label htmlFor="project-list-template">Modelo da lista</Label>
              <Select value={templateId} onValueChange={setTemplateId}>
                <SelectTrigger id="project-list-template" aria-label="Modelo da lista inicial">
                  <SelectValue placeholder="Lista em branco" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__blank">Lista em branco</SelectItem>
                  {templates.map((template) => (
                    <SelectItem key={template.id} value={template.id}>
                      {template.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Modelos reutilizam status e campos; tarefas não são copiadas.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ProjectReviewStep({
  name,
  description,
  dueAt,
  plannedHours,
  canOrganize,
  withInitialList,
  listName,
  spaceName,
  templateName,
}: {
  name: string;
  description: string;
  dueAt: string;
  plannedHours: string;
  canOrganize: boolean;
  withInitialList: boolean;
  listName: string;
  spaceName?: string;
  templateName?: string;
}) {
  if (!useWizardWorkspace()) return null;
  const formattedDueAt = dueAt
    ? new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${dueAt}T00:00:00Z`))
    : "Não informado";
  return (
    <div className="grid gap-4">
      <div className="rounded-xl border bg-muted/30 p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <Sparkles className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3 className="font-medium">{name}</h3>
            {description && (
              <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
                {description}
              </p>
            )}
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div className="col-span-2">
            <dt className="text-xs text-muted-foreground">Espaço</dt>
            <dd>{spaceName ?? "Não selecionado"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Prazo</dt>
            <dd>{formattedDueAt}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Horas planejadas</dt>
            <dd>{plannedHours || "Não informado"}</dd>
          </div>
        </dl>
      </div>
      <div className="flex items-center justify-between rounded-lg border p-3">
        <div>
          <p className="text-sm font-medium">Lista inicial</p>
          <p className="text-xs text-muted-foreground">
            {canOrganize && withInitialList
              ? `${listName} · ${spaceName ?? "Espaço selecionado"}`
              : "Será criada depois, se necessário"}
          </p>
        </div>
        {canOrganize && withInitialList && (
          <Badge variant="outline">{templateName ?? "Em branco"}</Badge>
        )}
      </div>
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <FolderKanban className="mt-0.5 h-3.5 w-3.5 shrink-0" />O projeto começa em Planejamento.
        Nenhum negócio ganho ou contrato cria outro projeto automaticamente.
      </p>
    </div>
  );
}
