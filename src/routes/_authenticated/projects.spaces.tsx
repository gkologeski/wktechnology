import { LinkListProjectButton } from "@/components/projects/reference-link-dialog";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { WorkAction, WorkCapabilityScope } from "@/components/work-action";
import { HrScreenAccess as Order3ScreenAccess } from "@/components/hr-access";
// Sprint C - Fase 4.2 parte 1
// Hub estilo ClickUp: Espaços → Pastas → Listas.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderKanban,
  LayoutGrid,
  List as ListIcon,
  Plus,
  Table2,
  Trash2,
  Users,
  MoveRight,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  listSpaceTree,
  createSpace,
  createFolder,
  deleteSpace,
  deleteFolder,
  deleteList,
  updateSpace,
} from "@/lib/project-hierarchy.functions";
import { moveProjectToSpace } from "@/lib/projects/move.functions";
import {
  MoveToSpaceDialog,
  SpaceOptionsProvider,
} from "@/components/projects/move-to-space-dialog";
import { setProjectArchived } from "@/lib/projects/archive.functions";
import { CreateListFromTemplateButton } from "@/components/projects/list-templates-dialog";
import { CreateProjectListDialog } from "@/components/projects/create-project-list-dialog";
import { QuickCreateProjectDialog } from "@/components/projects/quick-create-project-dialog";
import {
  buildProjectNavigationTree,
  type ProjectNavigationList,
  type ProjectNavigationProjectInput,
  type ProjectNavigationSpace,
} from "@/lib/projects/navigation-tree";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { SpaceAccessDialog } from "@/components/projects/space-access-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import {
  SpaceTreeSelectionProvider,
  useSpaceTreeSelection,
  type SpaceTreeItem,
} from "@/components/projects/space-tree-selection";
import { SpaceTreeBulkBar } from "@/components/projects/space-tree-bulk-bar";
import { useSpaceTreeOptimistic } from "@/hooks/use-space-tree-optimistic";

function SelectBox({ item }: { item: SpaceTreeItem }) {
  const { isSelected, toggle } = useSpaceTreeSelection();
  const label = { space: "espaço", project: "projeto", list: "lista" }[item.kind];
  return (
    <Checkbox
      className="shrink-0"
      checked={isSelected(item.kind, item.id)}
      onCheckedChange={() => toggle(item)}
      aria-label={`Selecionar ${label} ${item.name}`}
    />
  );
}

export const Route = createFileRoute("/_authenticated/projects/spaces")({
  head: () => ({
    meta: [
      { title: "Espaços — TechProjects" },
      {
        name: "description",
        content: "Organize projetos por Espaço e acompanhe suas listas em uma única árvore.",
      },
      { property: "og:title", content: "Espaços — TechProjects" },
      {
        property: "og:description",
        content: "Organize projetos por Espaço e acompanhe suas listas em uma única árvore.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Order3RouteAccess,
});

type Space = {
  id: string;
  name: string;
  color: string | null;
  description: string | null;
  archived_at?: string | null;
};
type FolderRow = { id: string; name: string; space_id: string };
type ListRow = {
  id: string;
  name: string;
  color: string | null;
  space_id: string;
  folder_id: string | null;
  project_id: string | null;
  projects: { id: string; name: string } | null;
};

function SpacesHub() {
  const qc = useQueryClient();
  const tree = useServerFn(listSpaceTree);
  const { user } = useAuth();
  const me = user?.id,
    { workspaceId } = usePermissions();
  const [showArchived, setShowArchived] = useState(false);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["project-space-tree", me, workspaceId, showArchived ? "all" : "active"],
    queryFn: () => tree({ data: { includeArchived: showArchived } }),
  });
  const projectArchivedById = useMemo(
    () =>
      new Map(
        ((data?.projects ?? []) as Array<{ id: string; archived_at?: string | null }>).map((p) => [
          p.id,
          p.archived_at ?? null,
        ]),
      ),
    [data],
  );

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["project-space-tree"] });
    void qc.invalidateQueries({ queryKey: ["projects"] });
    void qc.invalidateQueries({ queryKey: ["project-spaces"] });
  };
  const branches = useMemo(
    () =>
      buildProjectNavigationTree(
        (data?.spaces ?? []) as ProjectNavigationSpace[],
        (data?.lists ?? []) as ProjectNavigationList[],
        (data?.projects ?? []) as ProjectNavigationProjectInput[],
      ),
    [data],
  );
  const listById = useMemo(
    () => new Map(((data?.lists ?? []) as ListRow[]).map((l) => [l.id, l])),
    [data],
  );
  const spaceMetaById = useMemo(
    () => new Map(((data?.spaces ?? []) as Space[]).map((s) => [s.id, s])),
    [data],
  );

  return (
    <SpaceOptionsProvider spaces={(data?.spaces ?? []) as Space[]}>
      <SpaceTreeSelectionProvider>
        <WorkCapabilityScope
          resource="techprojects.spaces"
          ids={data?.spaces.map((r) => r.id) ?? []}
        >
          <WorkCapabilityScope
            resource="techprojects.folders"
            ids={data?.folders.map((r) => r.id) ?? []}
          >
            <WorkCapabilityScope
              resource="techprojects.lists"
              ids={data?.lists.map((r) => r.id) ?? []}
            >
              <div className="p-6 space-y-5">
                <PageHeader
                  title="Espaços"
                  description="Agrupe projetos por espaço (cliente, área ou carteira). Cada projeto concentra suas listas, tarefas, horas e financeiro."
                  count={data?.spaces.length}
                  countLabel={(data?.spaces.length ?? 0) === 1 ? "espaço" : "espaços"}
                  actions={
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant={showArchived ? "secondary" : "ghost"}
                        size="sm"
                        aria-pressed={showArchived}
                        onClick={() => setShowArchived((v) => !v)}
                      >
                        <Archive className="h-4 w-4 mr-2" />
                        {showArchived ? "Ocultar arquivados" : "Mostrar arquivados"}
                      </Button>
                      <Button variant="outline" size="sm" asChild>
                        <Link to="/projects">
                          <Table2 className="h-4 w-4 mr-2" /> Ver projetos em tabela
                        </Link>
                      </Button>
                      <WorkAction resource="techprojects.spaces" action="create">
                        <NewSpaceButton onCreated={invalidate} />
                      </WorkAction>
                    </div>
                  }
                />

                {isLoading ? (
                  <div className="p-8 text-center text-sm text-muted-foreground">Carregando…</div>
                ) : isError ? (
                  <div className="rounded-lg border bg-card p-8 text-center text-sm">
                    Não foi possível carregar os espaços.{" "}
                    <Button variant="link" size="sm" onClick={() => void refetch()}>
                      Tentar novamente
                    </Button>
                  </div>
                ) : branches.length === 0 ? (
                  <div className="rounded-lg border bg-card p-12 text-center">
                    <LayoutGrid className="mx-auto h-10 w-10 text-muted-foreground" />
                    <h3 className="mt-4 text-lg font-medium">Nenhum espaço ainda</h3>
                    <p className="mt-2 text-sm text-muted-foreground">
                      Crie um espaço para organizar seus projetos e listas.
                    </p>
                    <div className="mt-4 flex justify-center">
                      <WorkAction resource="techprojects.spaces" action="create">
                        <NewSpaceButton onCreated={invalidate} />
                      </WorkAction>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {branches.map((branch) => (
                      <SpaceCard
                        key={branch.id}
                        space={
                          spaceMetaById.get(branch.id) ?? {
                            id: branch.id,
                            name: branch.name,
                            color: branch.color,
                            description: null,
                          }
                        }
                        branch={branch}
                        folders={(data!.folders as FolderRow[]).filter(
                          (f) => f.space_id === branch.id,
                        )}
                        listById={listById}
                        projectArchivedById={projectArchivedById}
                        onChanged={invalidate}
                      />
                    ))}
                  </div>
                )}
                <SpaceTreeBulkBar onDone={invalidate} />
              </div>
            </WorkCapabilityScope>
          </WorkCapabilityScope>
        </WorkCapabilityScope>
      </SpaceTreeSelectionProvider>
    </SpaceOptionsProvider>
  );
}

function NewSpaceButton({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0ea5e9");
  const create = useServerFn(createSpace);
  const m = useMutation({
    mutationFn: () => create({ data: { name, color } }),
    onSuccess: () => {
      toast.success("Espaço criado");
      setOpen(false);
      setName("");
      onCreated();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="h-4 w-4 mr-2" /> Novo espaço
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Novo espaço</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <label className="text-sm font-medium">Nome</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Engenharia"
            />
          </div>
          <div>
            <label className="text-sm font-medium">Cor</label>
            <Input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-10 w-24"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
          <Button onClick={() => m.mutate()} disabled={!name.trim() || m.isPending}>
            Criar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SpaceCard({
  space,
  branch,
  folders,
  listById,
  projectArchivedById,
  onChanged,
}: {
  space: Space;
  branch: ReturnType<typeof buildProjectNavigationTree>[number];
  folders: FolderRow[];
  listById: Map<string, ListRow>;
  projectArchivedById: Map<string, string | null>;
  onChanged: () => void;
}) {
  const [expanded, setExpanded] = useState(branch.projects.length <= 20);
  const [search, setSearch] = useState("");
  const [openNewProject, setOpenNewProject] = useState(false);
  const [openNewFolder, setOpenNewFolder] = useState(false);
  const [openAccess, setOpenAccess] = useState(false);
  const delSpace = useServerFn(deleteSpace);
  const optimistic = useSpaceTreeOptimistic();
  const delSpaceM = useMutation({
    mutationFn: () => delSpace({ data: { id: space.id } }),
    onMutate: () => ({ undo: optimistic({ kind: "space", id: space.id, deleted: true }) }),
    onSuccess: () => toast.success("Espaço removido"),
    onError: (e: Error, _v, ctx) => {
      ctx?.undo();
      toast.error(e.message);
    },
    onSettled: () => onChanged(),
  });
  const updSpace = useServerFn(updateSpace);
  const spaceArchived = Boolean(space.archived_at);
  const archiveSpaceM = useMutation({
    mutationFn: (archived: boolean) => updSpace({ data: { id: space.id, archived } }),
    onMutate: (archived) => ({ undo: optimistic({ kind: "space", id: space.id, archived }) }),
    onSuccess: (_r, archived) => {
      toast.success(archived ? "Espaço arquivado" : "Espaço restaurado");
    },
    onError: (e: Error, _v, ctx) => {
      ctx?.undo();
      toast.error(e.message);
    },
    onSettled: () => onChanged(),
  });

  const needle = search.trim().toLowerCase();
  const visibleProjects = needle
    ? branch.projects.filter((project) => project.name.toLowerCase().includes(needle))
    : branch.projects;
  const totalLists =
    branch.projects.reduce((acc, project) => acc + project.lists.length, 0) +
    branch.unlinkedLists.length;

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-2 p-3">
        <button
          onClick={() => setExpanded((v) => !v)}
          className="text-muted-foreground hover:text-foreground"
          aria-label={expanded ? "Recolher" : "Expandir"}
        >
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        <SelectBox
          item={{ kind: "space", id: space.id, name: space.name, archived: spaceArchived }}
        />
        <span className="h-3 w-3 rounded-full" style={{ background: space.color ?? "#94a3b8" }} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium truncate">{space.name}</span>
            {spaceArchived && (
              <Badge variant="secondary" className="text-xs shrink-0">
                Arquivado em {new Date(space.archived_at!).toLocaleDateString("pt-BR")}
              </Badge>
            )}
          </div>
          {space.description ? (
            <div className="text-xs text-muted-foreground truncate">{space.description}</div>
          ) : null}
        </div>
        <Badge variant="outline" className="text-xs">
          {branch.projects.length} {branch.projects.length === 1 ? "projeto" : "projetos"}
        </Badge>
        <Badge variant="secondary" className="text-xs">
          {totalLists} {totalLists === 1 ? "lista" : "listas"}
        </Badge>
        <Button variant="ghost" size="sm" className="h-8" asChild>
          <Link to="/projects" search={{ spaceId: space.id }}>
            <Table2 className="h-3.5 w-3.5 mr-1" /> Tabela
          </Link>
        </Button>
        <WorkAction resource="techprojects.projects" action="create">
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => setOpenNewProject(true)}
          >
            <Plus className="h-3.5 w-3.5 mr-1" /> Projeto
          </Button>
        </WorkAction>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={`Ações do espaço ${space.name}`}
            >
              …
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setOpenAccess(true)}>
              <Users className="h-4 w-4 mr-2" /> Acesso
            </DropdownMenuItem>
            <WorkAction resource="techprojects.folders" action="create">
              <DropdownMenuItem onClick={() => setOpenNewFolder(true)}>
                <Folder className="h-4 w-4 mr-2" /> Nova pasta (avançado)
              </DropdownMenuItem>
            </WorkAction>
            <WorkAction resource="techprojects.spaces" action="update" id={space.id}>
              <DropdownMenuItem
                disabled={archiveSpaceM.isPending}
                onClick={async () => {
                  if (spaceArchived) return archiveSpaceM.mutate(false);
                  if (
                    await confirmDialog(
                      "Arquivar este espaço? Ele e seus projetos saem da visão normal e ficam somente leitura (sem novas tarefas ou horas). Nada é excluído e você pode restaurar quando quiser.",
                    )
                  )
                    archiveSpaceM.mutate(true);
                }}
              >
                {spaceArchived ? (
                  <>
                    <ArchiveRestore className="h-4 w-4 mr-2" /> Restaurar espaço
                  </>
                ) : (
                  <>
                    <Archive className="h-4 w-4 mr-2" /> Arquivar espaço
                  </>
                )}
              </DropdownMenuItem>
            </WorkAction>
            <WorkAction resource="techprojects.spaces" action="delete" id={space.id}>
              <DropdownMenuItem
                className="text-destructive"
                onClick={async () => {
                  const msg =
                    branch.projects.length > 0
                      ? `Este espaço possui ${branch.projects.length} projeto(s). Remover o espaço excluirá pastas e listas vinculadas a ele e deixará esses projetos sem espaço. Deseja continuar?`
                      : "Remover este espaço e suas pastas?";
                  if (await confirmDialog(msg)) delSpaceM.mutate();
                }}
              >
                <Trash2 className="h-4 w-4 mr-2" /> Remover espaço
              </DropdownMenuItem>
            </WorkAction>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {expanded && (
        <div className="border-t px-3 py-2 space-y-2">
          {branch.projects.length > 12 && (
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Filtrar projetos em ${space.name}…`}
              aria-label={`Filtrar projetos em ${space.name}`}
              className="h-8 max-w-sm text-sm"
            />
          )}
          {visibleProjects.map((project) => (
            <ProjectRowUI
              key={project.id}
              spaceId={space.id}
              project={project}
              listById={listById}
              archivedAt={projectArchivedById.get(project.id) ?? null}
              onChanged={onChanged}
            />
          ))}
          {needle && visibleProjects.length === 0 && (
            <div className="text-xs text-muted-foreground py-2 pl-2">
              Nenhum projeto encontrado para “{search}”.
            </div>
          )}
          {branch.projects.length === 0 && branch.unlinkedLists.length === 0 && (
            <div className="text-xs text-muted-foreground py-2 pl-6">
              Espaço sem projetos visíveis. Crie um projeto neste espaço.
            </div>
          )}
          {branch.unlinkedLists.length > 0 && (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 space-y-1.5">
              <div className="text-xs font-medium text-amber-700 dark:text-amber-400">
                Listas pendentes de vínculo ({branch.unlinkedLists.length}) — decisão manual
              </div>
              {branch.unlinkedLists.map((item) => {
                const full = listById.get(item.id);
                if (!full) return null;
                return <ListRowUI key={full.id} list={full} onChanged={onChanged} />;
              })}
            </div>
          )}
          {folders.length > 0 && (
            <details className="rounded-md border border-dashed px-2 py-1.5 text-xs">
              <summary className="cursor-pointer select-none font-medium text-muted-foreground hover:text-foreground">
                Pastas opcionais ({folders.length})
              </summary>
              <div className="mt-2 space-y-1.5">
                {folders.map((folder) => (
                  <FolderRowUI key={folder.id} folder={folder} onChanged={onChanged} />
                ))}
              </div>
            </details>
          )}
        </div>
      )}

      <SpaceAccessDialog
        spaceId={space.id}
        spaceName={space.name}
        open={openAccess}
        onOpenChange={setOpenAccess}
      />
      <QuickCreateProjectDialog
        open={openNewProject}
        onOpenChange={setOpenNewProject}
        initialSpaceId={space.id}
        onCreated={onChanged}
      />
      <NewFolderDialog
        spaceId={space.id}
        open={openNewFolder}
        onOpenChange={setOpenNewFolder}
        onCreated={onChanged}
      />
    </div>
  );
}

function ProjectRowUI({
  spaceId,
  project,
  listById,
  archivedAt,
  onChanged,
}: {
  spaceId: string;
  project: ReturnType<typeof buildProjectNavigationTree>[number]["projects"][number];
  listById: Map<string, ListRow>;
  archivedAt: string | null;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [openMove, setOpenMove] = useState(false);
  const move = useServerFn(moveProjectToSpace);
  const setArchived = useServerFn(setProjectArchived);
  const optimistic = useSpaceTreeOptimistic();
  const archiveM = useMutation({
    mutationFn: (archived: boolean) => setArchived({ data: { id: project.id, archived } }),
    onMutate: (archived) => ({ undo: optimistic({ kind: "project", id: project.id, archived }) }),
    onSuccess: (_r, archived) => {
      toast.success(archived ? "Projeto arquivado" : "Projeto restaurado");
    },
    onError: (e: Error, _v, ctx) => {
      ctx?.undo();
      toast.error(e.message);
    },
    onSettled: () => onChanged(),
  });
  const moveM = useMutation({
    mutationFn: (to: string) => move({ data: { id: project.id, spaceId: to } }),
    onMutate: (to) => ({ undo: optimistic({ kind: "project", id: project.id, moveTo: to }) }),
    onSuccess: () => toast.success("Projeto movido"),
    onError: (e: Error, _v, ctx) => {
      ctx?.undo();
      toast.error(e.message);
    },
    onSettled: () => onChanged(),
  });
  return (
    <div className="rounded border bg-background/60">
      <div className="flex flex-wrap items-center gap-2 p-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="text-muted-foreground hover:text-foreground"
          aria-expanded={open}
          aria-label={`${open ? "Recolher" : "Expandir"} listas de ${project.name}`}
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        <SelectBox
          item={{
            kind: "project",
            id: project.id,
            name: project.name,
            archived: Boolean(archivedAt),
          }}
        />
        <FolderKanban className="h-4 w-4 text-muted-foreground shrink-0" />
        <Link
          to="/projects/$id"
          params={{ id: project.id }}
          className="flex-1 min-w-0 text-sm font-medium hover:underline truncate"
        >
          {project.name}
        </Link>
        {archivedAt && (
          <Badge variant="secondary" className="text-xs">
            Arquivado em {new Date(archivedAt).toLocaleDateString("pt-BR")}
          </Badge>
        )}
        <Badge variant="outline" className="text-xs">
          {project.lists.length} {project.lists.length === 1 ? "lista" : "listas"}
        </Badge>
        <WorkAction resource="techprojects.projects" action="update" id={project.id}>
          <Button
            variant="ghost"
            size="sm"
            className="h-8"
            disabled={archiveM.isPending}
            aria-label={`${archivedAt ? "Restaurar" : "Arquivar"} projeto ${project.name}`}
            onClick={async () => {
              if (archivedAt) return archiveM.mutate(false);
              if (
                await confirmDialog(
                  "Arquivar este projeto? Ele sai da visão normal e fica somente leitura (sem novas tarefas ou horas). Nada é excluído e você pode restaurar quando quiser.",
                )
              )
                archiveM.mutate(true);
            }}
          >
            {archivedAt ? (
              <ArchiveRestore className="h-3.5 w-3.5" />
            ) : (
              <Archive className="h-3.5 w-3.5" />
            )}
          </Button>
        </WorkAction>
        {!archivedAt && (
          <WorkAction resource="techprojects.projects" action="update" id={project.id}>
            <Button
              variant="ghost"
              size="sm"
              className="h-8"
              disabled={moveM.isPending}
              aria-label={`Mover projeto ${project.name}`}
              title="Mover para outro espaço"
              onClick={() => setOpenMove(true)}
            >
              <MoveRight className="h-3.5 w-3.5" />
            </Button>
          </WorkAction>
        )}
        <MoveToSpaceDialog
          open={openMove}
          onOpenChange={setOpenMove}
          count={1}
          currentSpaceId={spaceId}
          onConfirm={(to) => moveM.mutate(to)}
        />
        <WorkAction resource="techprojects.lists" action="create">
          <NewListButton spaceId={spaceId} projectId={project.id} onCreated={onChanged} />
        </WorkAction>
        <WorkAction resource="techprojects.lists" action="create">
          <CreateListFromTemplateButton
            spaceId={spaceId}
            projectId={project.id}
            onCreated={onChanged}
          />
        </WorkAction>
      </div>
      {open && (
        <div className="border-t px-3 py-2 pl-8 space-y-1">
          {project.lists.length === 0 ? (
            <div className="text-xs text-muted-foreground py-1">Nenhuma lista neste projeto.</div>
          ) : (
            project.lists.map((item) => {
              const full = listById.get(item.id);
              if (!full) return null;
              return <ListRowUI key={full.id} list={full} onChanged={onChanged} hideProjectBadge />;
            })
          )}
        </div>
      )}
    </div>
  );
}

function FolderRowUI({ folder, onChanged }: { folder: FolderRow; onChanged: () => void }) {
  const del = useServerFn(deleteFolder);
  const optimistic = useSpaceTreeOptimistic();
  const delM = useMutation({
    mutationFn: () => del({ data: { id: folder.id } }),
    onMutate: () => ({ undo: optimistic({ kind: "folder", id: folder.id, deleted: true }) }),
    onSuccess: () => toast.success("Pasta removida"),
    onError: (e: Error, _v, ctx) => {
      ctx?.undo();
      toast.error(e.message);
    },
    onSettled: () => onChanged(),
  });

  return (
    <div className="flex items-center gap-2 rounded border bg-background/50 px-2 py-1.5">
      <Folder className="h-3.5 w-3.5 text-muted-foreground" />
      <div className="flex-1 text-xs font-medium">{folder.name}</div>
      <WorkAction resource="techprojects.folders" action="delete" id={folder.id}>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          aria-label={`Remover pasta ${folder.name}`}
          onClick={async () => {
            if (await confirmDialog("Remover pasta? Os projetos e listas continuam no espaço."))
              delM.mutate();
          }}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </WorkAction>
    </div>
  );
}

function ListRowUI({
  list,
  onChanged,
  hideProjectBadge = false,
}: {
  list: ListRow;
  onChanged: () => void;
  hideProjectBadge?: boolean;
}) {
  const del = useServerFn(deleteList);
  const optimistic = useSpaceTreeOptimistic();
  const delM = useMutation({
    mutationFn: () => del({ data: { id: list.id } }),
    onMutate: () => ({ undo: optimistic({ kind: "list", id: list.id, deleted: true }) }),
    onSuccess: () => toast.success("Lista removida"),
    onError: (e: Error, _v, ctx) => {
      ctx?.undo();
      toast.error(e.message);
    },
    onSettled: () => onChanged(),
  });
  return (
    <div className="flex items-center gap-2 rounded border bg-background/50 px-2 py-1.5">
      <SelectBox item={{ kind: "list", id: list.id, name: list.name, archived: false }} />
      <ListIcon
        className="h-4 w-4"
        style={{ color: list.color ?? "hsl(var(--muted-foreground))" }}
      />
      <Link
        to="/projects/lists/$id"
        params={{ id: list.id }}
        className="flex-1 text-sm font-medium hover:underline truncate"
      >
        {list.name}
      </Link>
      {!hideProjectBadge &&
        (list.projects ? (
          <Badge variant="outline" className="text-xs">
            {list.projects.name}
          </Badge>
        ) : (
          <Badge variant="outline" className="text-xs text-amber-600 border-amber-300">
            {list.project_id ? "Projeto indisponível" : "Sem projeto"}
          </Badge>
        ))}
      {!list.project_id && <LinkListProjectButton listId={list.id} onLinked={onChanged} />}
      <WorkAction resource="techprojects.lists" action="delete" id={list.id}>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={async () => {
            if (await confirmDialog("Remover lista?")) delM.mutate();
          }}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </WorkAction>
    </div>
  );
}

function NewFolderDialog({
  spaceId,
  open,
  onOpenChange,
  onCreated,
}: {
  spaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const create = useServerFn(createFolder);
  const m = useMutation({
    mutationFn: () => create({ data: { spaceId, name } }),
    onSuccess: () => {
      toast.success("Pasta criada");
      onOpenChange(false);
      setName("");
      onCreated();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nova pasta</DialogTitle>
        </DialogHeader>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome da pasta" />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={() => m.mutate()} disabled={!name.trim() || m.isPending}>
            Criar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewListButton({
  spaceId,
  projectId,
  onCreated,
}: {
  spaceId: string;
  projectId: string;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="h-8" onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5 mr-1" /> Lista
      </Button>
      <CreateProjectListDialog
        open={open}
        onOpenChange={setOpen}
        fixedSpaceId={spaceId}
        fixedProjectId={projectId}
        onCreated={onCreated}
      />
    </>
  );
}

const Order3Page = SpacesHub;
function Order3RouteAccess() {
  return (
    <Order3ScreenAccess resources={["techprojects.spaces"]}>
      <Order3Page />
    </Order3ScreenAccess>
  );
}
