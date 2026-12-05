import { ProjectReferencePicker, useReferenceIdentity } from "./project-reference-picker";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useWorkCapabilities } from "@/lib/access-control/use-work-capabilities";
import { regularizeProjectReferences, linkListProject } from "@/lib/projects/reference.functions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type Project = { id: string; role: string; contract_id: string | null; service_id: string | null };

export function ProjectReferencesButton({ project }: { project: Project }) {
  const { identity, ready } = useReferenceIdentity();
  const access = useWorkCapabilities("techprojects.projects", [project.id]);
  if (!ready || !access.for(project.id).can_update || (project.contract_id && project.service_id))
    return null;
  return (
    <ProjectReferencesDialog
      key={`${identity}:${project.id}:${project.contract_id}:${project.service_id}`}
      project={project}
    />
  );
}

function ProjectReferencesDialog({ project }: { project: Project }) {
  const [open, setOpen] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const [contractId, setContract] = useState(project.contract_id),
    [serviceId, setService] = useState(project.service_id);
  const save = useServerFn(regularizeProjectReferences),
    qc = useQueryClient();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) {
          setOpen(next);
          if (!next) {
            setContract(project.contract_id);
            setService(project.service_id);
            setError("");
          }
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Completar vínculos
        </Button>
      </DialogTrigger>
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('[role="dialog"]')?.querySelector('[aria-expanded="true"]')
          )
            event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Completar contrato e serviço do projeto</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {project.role === "provider" ? "Venda — WK fornecedora." : "Compra — WK contratante."}{" "}
          Escolha somente registros da mesma empresa e papel. Compras para uma entrega de venda
          ficam em Rateio de compras.
        </p>
        {!project.contract_id ? (
          <ProjectReferencePicker
            kind="contract"
            parentId={project.id}
            value={contractId}
            disabled={saving}
            onChange={(id) => {
              setContract(id);
              setService(null);
            }}
          />
        ) : (
          <p className="text-sm">O contrato já vinculado será preservado.</p>
        )}
        {!project.service_id ? (
          <ProjectReferencePicker
            key={contractId}
            kind="service"
            parentId={project.id}
            contractId={contractId}
            value={serviceId}
            onChange={setService}
            disabled={saving}
          />
        ) : (
          <p className="text-sm">O serviço já vinculado será preservado.</p>
        )}
        <p className="text-xs text-muted-foreground">
          O vínculo fica registrado no histórico. Não altera arquivos, horas, prazos, tarifas,
          medições, pagamentos ou recebimentos. O projeto pode continuar sem contrato. Escolha um
          contrato para buscar seus serviços de origem. Execuções avulsas permanecem na ficha de
          Serviços e não recebem vínculo direto com projeto.
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={saving}
            onClick={() => {
              setOpen(false);
              setError("");
              setContract(project.contract_id);
              setService(project.service_id);
            }}
          >
            Cancelar
          </Button>
          <Button
            disabled={
              saving ||
              (!contractId && !serviceId) ||
              (contractId === project.contract_id && serviceId === project.service_id)
            }
            onClick={async () => {
              setSaving(true);
              setError("");
              try {
                await save({
                  data: {
                    projectId: project.id,
                    contractId,
                    serviceId,
                    expectedContractId: project.contract_id,
                    expectedServiceId: project.service_id,
                  },
                });
                await Promise.all([
                  qc.invalidateQueries({ queryKey: ["project", project.id] }),
                  qc.invalidateQueries({ queryKey: ["projects"] }),
                  qc.invalidateQueries({ queryKey: ["profitability"] }),
                ]);
                toast.success("Vínculos registrados.");
                setOpen(false);
              } catch (error) {
                setError((error as Error).message);
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? "Salvando…" : "Confirmar vínculos"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LinkListProjectButton({
  listId,
  onLinked,
}: {
  listId: string;
  onLinked?: () => void;
}) {
  const { identity, ready } = useReferenceIdentity();
  const access = useWorkCapabilities("techprojects.lists", [listId]);
  if (!ready || !access.for(listId).can_update) return null;
  return (
    <LinkListProjectDialog key={`${identity}:${listId}`} listId={listId} onLinked={onLinked} />
  );
}

function LinkListProjectDialog({ listId, onLinked }: { listId: string; onLinked?: () => void }) {
  const [open, setOpen] = useState(false),
    [projectId, setProject] = useState<string | null>(null);
  const [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const save = useServerFn(linkListProject),
    qc = useQueryClient();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) {
          setOpen(next);
          if (!next) {
            setProject(null);
            setError("");
          }
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Vincular projeto
        </Button>
      </DialogTrigger>
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('[role="dialog"]')?.querySelector('[aria-expanded="true"]')
          )
            event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Vincular projeto à lista</DialogTitle>
        </DialogHeader>
        <ProjectReferencePicker
          kind="project"
          parentId={listId}
          value={projectId}
          onChange={setProject}
          disabled={saving}
        />
        <p className="text-sm text-muted-foreground">
          Disponível para lista sem projeto e sem tarefas. As novas tarefas usarão o projeto
          escolhido. Nenhuma tarefa existente será transferida.
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={saving}
            onClick={() => {
              setOpen(false);
              setProject(null);
              setError("");
            }}
          >
            Cancelar
          </Button>
          <Button
            disabled={saving || !projectId}
            onClick={async () => {
              if (!projectId) return;
              setSaving(true);
              setError("");
              try {
                await save({ data: { listId, projectId } });
                await Promise.all([
                  qc.invalidateQueries({ queryKey: ["project-space-tree"] }),
                  qc.invalidateQueries({ queryKey: ["project-list", listId] }),
                ]);
                toast.success("Projeto vinculado à lista.");
                setOpen(false);
                onLinked?.();
              } catch (error) {
                setError((error as Error).message);
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? "Salvando…" : "Confirmar vínculo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
