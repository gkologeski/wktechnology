import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ChevronDown,
  ChevronRight,
  FolderKanban,
  LayoutGrid,
  List as ListIcon,
  RefreshCw,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { listSpaceTree } from "@/lib/project-hierarchy.functions";
import {
  buildProjectNavigationTree,
  type ProjectNavigationList,
  type ProjectNavigationSpace,
} from "@/lib/projects/navigation-tree";

export function ProjectNavigationTree() {
  const treeFn = useServerFn(listSpaceTree);
  const { user } = useAuth();
  const { workspaceId, canAny, isLoading: permissionsLoading, isError } = usePermissions();
  const canView = canAny(["techprojects.spaces.view.team", "techprojects.spaces.view.workspace"]);
  const query = useQuery({
    queryKey: ["project-space-tree", user?.id, workspaceId, "sidebar"],
    queryFn: () => treeFn({ data: {} as never }),
    enabled: Boolean(user?.id && workspaceId && canView && !permissionsLoading && !isError),
    staleTime: 60_000,
  });
  const branches = useMemo(
    () =>
      buildProjectNavigationTree(
        (query.data?.spaces ?? []) as ProjectNavigationSpace[],
        (query.data?.lists ?? []) as ProjectNavigationList[],
      ),
    [query.data],
  );

  if (!canView || isError) return null;

  return (
    <section
      aria-label="Árvore de espaços e projetos"
      className="rounded-2xl border border-border bg-card p-1.5 shadow-sm"
    >
      <div className="flex items-center gap-2 px-2 pb-1 pt-1.5">
        <LayoutGrid className="h-3.5 w-3.5 text-muted-foreground" />
        <h3 className="flex-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          Espaços e projetos
        </h3>
        {query.isFetching && !query.isLoading && (
          <RefreshCw
            className="h-3 w-3 animate-spin text-muted-foreground"
            aria-label="Atualizando"
          />
        )}
      </div>

      {query.isLoading ? (
        <div className="space-y-2 p-2" role="status" aria-label="Carregando espaços e projetos">
          {[0, 1, 2].map((item) => (
            <div key={item} className="h-7 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : query.isError ? (
        <div className="space-y-2 p-2" role="alert">
          <p className="text-xs text-muted-foreground">Não foi possível carregar a árvore.</p>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => void query.refetch()}
          >
            Tentar novamente
          </Button>
        </div>
      ) : branches.length === 0 ? (
        <div className="p-2 text-xs text-muted-foreground">
          Nenhum espaço visível.{" "}
          <Link to="/projects/spaces" className="text-primary hover:underline">
            Abrir Espaços
          </Link>
        </div>
      ) : (
        <div className="max-h-[42dvh] space-y-0.5 overflow-y-auto pr-0.5">
          {branches.map((space) => (
            <SpaceBranch key={space.id} space={space} />
          ))}
        </div>
      )}
    </section>
  );
}

function SpaceBranch({ space }: { space: ReturnType<typeof buildProjectNavigationTree>[number] }) {
  const [open, setOpen] = useState(false);
  const total = space.projects.length + space.unlinkedLists.length;
  return (
    <div>
      <button
        type="button"
        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[13px] font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        aria-label={`${open ? "Recolher" : "Expandir"} espaço ${space.name}`}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        )}
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full bg-muted-foreground"
          style={space.color ? { backgroundColor: space.color } : undefined}
        />
        <span className="min-w-0 flex-1 truncate">{space.name}</span>
        <span className="text-[10px] tabular-nums">{total}</span>
      </button>
      {open && (
        <div className="ml-3.5 border-l border-border/60 pl-2">
          {space.projects.map((project) => (
            <ProjectBranch key={project.id} project={project} />
          ))}
          {space.unlinkedLists.map((list) => (
            <ListLink key={list.id} list={list} unlinked />
          ))}
          {total === 0 && (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">Espaço sem listas.</p>
          )}
        </div>
      )}
    </div>
  );
}

function ProjectBranch({
  project,
}: {
  project: ReturnType<typeof buildProjectNavigationTree>[number]["projects"][number];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="flex items-center rounded-lg hover:bg-muted/50">
        <button
          type="button"
          className="grid h-7 w-6 shrink-0 place-items-center text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={open}
          aria-label={`${open ? "Recolher" : "Expandir"} listas de ${project.name}`}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </button>
        <FolderKanban className="mr-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <Link
          to="/projects/$id"
          params={{ id: project.id }}
          className="min-w-0 flex-1 truncate rounded-sm py-1.5 text-[13px] text-muted-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {project.name}
        </Link>
      </div>
      {open && (
        <div className="ml-5 border-l border-border/60 pl-2">
          {project.lists.map((list) => (
            <ListLink key={list.id} list={list} />
          ))}
        </div>
      )}
    </div>
  );
}

function ListLink({
  list,
  unlinked = false,
}: {
  list: { id: string; name: string };
  unlinked?: boolean;
}) {
  return (
    <Link
      to="/projects/lists/$id"
      params={{ id: list.id }}
      className={cn(
        "flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        unlinked && "italic",
      )}
      title={unlinked ? `${list.name} — sem projeto visível` : list.name}
    >
      <ListIcon className="h-3 w-3 shrink-0" />
      <span className="truncate">{list.name}</span>
    </Link>
  );
}
