import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, FolderKanban } from "lucide-react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { createProject } from "@/lib/projects.functions";
import { createList, listSpaceTree } from "@/lib/project-hierarchy.functions";
import { createListFromTemplate, listTemplates } from "@/lib/project-list-extras.functions";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { cn } from "@/lib/utils";
import {
  ProjectBasicsStep,
  ProjectOrganizationStep,
  ProjectReviewStep,
} from "@/components/projects/quick-create-project-steps";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contractId?: string;
  serviceId?: string;
  onCreated?: (id: string) => void;
  initialName?: string;
  initialSpaceId?: string;
};

const steps = [
  { id: 1, label: "Projeto" },
  { id: 2, label: "Organização" },
  { id: 3, label: "Revisão" },
] as const;

export function QuickCreateProjectDialog({
  open,
  onOpenChange,
  contractId,
  serviceId,
  onCreated,
  initialName = "",
  initialSpaceId = "",
}: Props) {
  const create = useServerFn(createProject);
  const createInitialList = useServerFn(createList);
  const createTemplatedList = useServerFn(createListFromTemplate);
  const treeFn = useServerFn(listSpaceTree);
  const templatesFn = useServerFn(listTemplates);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [step, setStep] = useState(1);
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [plannedHours, setPlannedHours] = useState("");
  const [withInitialList, setWithInitialList] = useState(true);
  const [spaceId, setSpaceId] = useState(initialSpaceId);
  const [listName, setListName] = useState("Geral");
  const [templateId, setTemplateId] = useState("__blank");
  const [saving, setSaving] = useState(false);
  const p = usePermissions();
  const allowed =
    !p.isLoading &&
    !p.isError &&
    !!p.workspaceId &&
    !readViewAs()?.readOnly &&
    p.canAny(["techprojects.projects.create.own", "techprojects.projects.create.workspace"]);
  const canViewSpaces =
    allowed &&
    p.canAny([
      "techprojects.spaces.view.own",
      "techprojects.spaces.view.team",
      "techprojects.spaces.view.workspace",
    ]);
  const canOrganize =
    canViewSpaces &&
    p.canAny([
      "techprojects.lists.create.own",
      "techprojects.lists.create.team",
      "techprojects.lists.create.workspace",
    ]);
  const canViewTemplates =
    canOrganize &&
    p.canAny([
      "techprojects.list_templates.view.own",
      "techprojects.list_templates.view.team",
      "techprojects.list_templates.view.workspace",
    ]);

  const treeQuery = useQuery({
    queryKey: ["project-space-tree", p.workspaceId, "project-wizard"],
    queryFn: () => treeFn({ data: {} as never }),
    enabled: open && canViewSpaces,
    staleTime: 60_000,
  });
  const templatesQuery = useQuery({
    queryKey: ["project-list-templates"],
    queryFn: () => templatesFn({}),
    enabled: open && canViewTemplates && step === 2,
  });
  const spaces = useMemo(() => treeQuery.data?.spaces ?? [], [treeQuery.data]);
  const selectedSpace = spaces.find((space) => space.id === spaceId);
  const selectedTemplate = templatesQuery.data?.find((template) => template.id === templateId);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setName(initialName);
    setDescription("");
    setDueAt("");
    setPlannedHours("");
    setWithInitialList(true);
    setSpaceId(initialSpaceId);
    setListName("Geral");
    setTemplateId("__blank");
  }, [open, initialName, initialSpaceId]);

  useEffect(() => {
    if (!spaceId && spaces.length === 1) setSpaceId(spaces[0]!.id);
  }, [spaceId, spaces]);

  const basicsInvalid = !name.trim() || !spaceId;
  const organizationInvalid = canOrganize && withInitialList && !listName.trim();
  const next = () => {
    if (step === 1 && !name.trim()) {
      toast.error("Informe o nome do projeto");
      return;
    }
    if (step === 1 && !spaceId) {
      toast.error("Escolha o espaço do projeto");
      return;
    }
    if (step === 2 && organizationInvalid) {
      toast.error("Informe o nome da lista inicial");
      return;
    }
    setStep((current) => Math.min(3, current + 1));
  };

  const submit = async () => {
    if (!allowed) {
      toast.error("Sem permissão para criar projetos.");
      return;
    }
    if (basicsInvalid || organizationInvalid) return;
    setSaving(true);
    try {
      const row = await create({
        data: {
          name: name.trim(),
          spaceId,
          description: description.trim() || null,
          contractId: contractId ?? null,
          serviceId: serviceId ?? null,
          dueAt: dueAt || null,
          plannedHours: plannedHours ? Number(plannedHours) : null,
        },
      });
      const projectId = row.id;
      let listWarning = false;
      if (canOrganize && withInitialList) {
        try {
          if (templateId === "__blank") {
            await createInitialList({
              data: { spaceId, folderId: null, projectId, name: listName.trim() },
            });
          } else {
            await createTemplatedList({
              data: { templateId, spaceId, folderId: null, projectId, name: listName.trim() },
            });
          }
        } catch (error) {
          listWarning = true;
          toast.warning("Projeto criado, mas a lista inicial não foi criada", {
            description: error instanceof Error ? error.message : "Crie a lista depois em Espaços.",
          });
        }
      }
      if (!listWarning) {
        toast.success(
          canOrganize && withInitialList ? "Projeto e lista inicial criados" : "Projeto criado",
        );
      }
      onOpenChange(false);
      void qc.invalidateQueries({ queryKey: ["projects"] });
      void qc.invalidateQueries({ queryKey: ["project-space-tree"] });
      void qc.invalidateQueries({ queryKey: ["project-lists"] });
      onCreated?.(projectId);
      if (!onCreated) navigate({ to: "/projects/$id", params: { id: projectId } });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao criar projeto");
    } finally {
      setSaving(false);
    }
  };

  if (!allowed) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderKanban className="h-5 w-5 text-primary" /> Novo projeto
          </DialogTitle>
          <DialogDescription>
            Configure o essencial agora e deixe o projeto pronto para receber tarefas.
          </DialogDescription>
        </DialogHeader>

        <ol className="grid grid-cols-3 gap-2 border-b pb-4" aria-label="Etapas do novo projeto">
          {steps.map((item) => (
            <li
              key={item.id}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs",
                step === item.id
                  ? "bg-primary/10 font-medium text-primary"
                  : "text-muted-foreground",
              )}
              aria-current={step === item.id ? "step" : undefined}
            >
              <span
                className={cn(
                  "grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10px]",
                  step > item.id && "border-primary bg-primary text-primary-foreground",
                )}
              >
                {step > item.id ? <Check className="h-3 w-3" /> : item.id}
              </span>
              <span className="truncate">{item.label}</span>
            </li>
          ))}
        </ol>

        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {step === 1 && (
            <ProjectBasicsStep
              name={name}
              setName={setName}
              spaceId={spaceId}
              setSpaceId={setSpaceId}
              spaces={spaces}
              treeLoading={treeQuery.isLoading}
              treeError={treeQuery.isError}
              description={description}
              setDescription={setDescription}
              dueAt={dueAt}
              setDueAt={setDueAt}
              plannedHours={plannedHours}
              setPlannedHours={setPlannedHours}
              hasCommercialContext={Boolean(contractId || serviceId)}
            />
          )}
          {step === 2 && (
            <ProjectOrganizationStep
              canOrganize={canOrganize}
              withInitialList={withInitialList}
              setWithInitialList={setWithInitialList}
              spaceName={selectedSpace?.name}
              listName={listName}
              setListName={setListName}
              canViewTemplates={canViewTemplates}
              templateId={templateId}
              setTemplateId={setTemplateId}
              templates={templatesQuery.data ?? []}
            />
          )}
          {step === 3 && (
            <ProjectReviewStep
              name={name}
              description={description}
              dueAt={dueAt}
              plannedHours={plannedHours}
              canOrganize={canOrganize}
              withInitialList={withInitialList}
              listName={listName}
              spaceName={selectedSpace?.name}
              templateName={selectedTemplate?.name}
            />
          )}
        </div>

        <DialogFooter className="flex-row items-center justify-between border-t pt-4">
          <Button
            variant="ghost"
            onClick={() => (step === 1 ? onOpenChange(false) : setStep((current) => current - 1))}
            disabled={saving}
          >
            {step > 1 && <ArrowLeft className="mr-2 h-4 w-4" />}
            {step === 1 ? "Cancelar" : "Voltar"}
          </Button>
          {step < 3 ? (
            <Button onClick={next} disabled={step === 1 && basicsInvalid}>
              Continuar <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          ) : (
            <Button onClick={submit} disabled={saving || basicsInvalid || organizationInvalid}>
              {saving ? "Criando…" : "Criar projeto"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
