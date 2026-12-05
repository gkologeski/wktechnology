import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ListTodo, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { WorkScreenAccess } from "@/components/work-access";
import { listProjectLists } from "@/lib/projects/project-lists.functions";

export function ProjectListsSection({ projectId }: { projectId: string }) {
  return (
    <WorkScreenAccess resources={["techprojects.lists"]}>
      <ProjectListsContent projectId={projectId} />
    </WorkScreenAccess>
  );
}
function ProjectListsContent({ projectId }: { projectId: string }) {
  const fetchLists = useServerFn(listProjectLists);
  const permissions = usePermissions();
  const query = useQuery({
    queryKey: ["project-lists", projectId, permissions.workspaceId],
    queryFn: () => fetchLists({ data: { projectId } }),
  });
  if (query.isPending)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Carregando listas…
      </p>
    );
  if (query.isError)
    return (
      <div role="alert" className="space-y-2">
        <p>Não foi possível carregar as listas.</p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  if (!query.data.length)
    return (
      <p className="py-4 text-sm text-muted-foreground">Nenhuma lista vinculada a este projeto.</p>
    );
  return (
    <div className="divide-y border-y" aria-label="Listas do projeto">
      {query.data.map((list) => (
        <Link
          key={list.id}
          to="/projects/lists/$id"
          params={{ id: list.id }}
          className="flex items-center gap-3 py-3 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ListTodo className="h-4 w-4 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{list.name}</span>
            <span className="text-xs text-muted-foreground">
              {list.project_spaces?.name ?? "Espaço indisponível"}
            </span>
          </span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      ))}
    </div>
  );
}
