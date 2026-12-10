import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Plus, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WorkAction } from "@/components/work-action";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  listProjectGroupAccess,
  addProjectGroupAccess,
  updateProjectGroupAccess,
  removeProjectGroupAccess,
} from "@/lib/projects/group-access.functions";

type Role = "manager" | "contributor" | "viewer";
const ROLE_LABEL: Record<Role, string> = {
  manager: "Gestor",
  contributor: "Colaborador",
  viewer: "Observador",
};

export function ProjectGroupAccessPanel({
  projectId,
  canManage,
}: {
  projectId: string;
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const key = ["project-group-access", projectId];
  const list = useServerFn(listProjectGroupAccess);
  const add = useServerFn(addProjectGroupAccess);
  const upd = useServerFn(updateProjectGroupAccess);
  const rm = useServerFn(removeProjectGroupAccess);
  const q = useQuery({ queryKey: key, queryFn: () => list({ data: { projectId } }) });
  const [groupId, setGroupId] = useState("");
  const [role, setRole] = useState<Role>("contributor");
  const onErr = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : "Não foi possível salvar.");
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const addM = useMutation({
    mutationFn: () => add({ data: { projectId, groupId, role } }),
    onSuccess: () => {
      setGroupId("");
      toast.success("Grupo adicionado ao projeto.");
      refresh();
    },
    onError: onErr,
  });
  const updM = useMutation({
    mutationFn: (v: { id: string; role: Role }) => upd({ data: v }),
    onSuccess: refresh,
    onError: onErr,
  });
  const rmM = useMutation({
    mutationFn: (id: string) => rm({ data: { id } }),
    onSuccess: refresh,
    onError: onErr,
  });

  const groups = q.data?.groups ?? [];
  const access = q.data?.access ?? [];
  const nameOf = new Map(groups.map((g) => [g.id, g.name]));
  const used = new Set(access.map((a) => a.group_id));
  const available = groups.filter((g) => !used.has(g.id));

  return (
    <div className="rounded-lg border bg-card p-4 space-y-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Users className="h-4 w-4" aria-hidden /> Grupos de usuários com acesso
      </div>
      <p className="text-xs text-muted-foreground">
        Todos os membros do grupo recebem o nível escolhido. Se a pessoa também tiver acesso
        individual, vale o nível mais alto.
      </p>
      {canManage && (
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] gap-3 items-end">
          <div className="space-y-1.5 min-w-0">
            <Label htmlFor="pga-group">Grupo</Label>
            <Select value={groupId} onValueChange={setGroupId}>
              <SelectTrigger id="pga-group">
                <SelectValue
                  placeholder={available.length ? "Selecione" : "Nenhum grupo disponível"}
                />
              </SelectTrigger>
              <SelectContent>
                {available.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pga-role">Papel</Label>
            <Select value={role} onValueChange={(v) => setRole(v as Role)}>
              <SelectTrigger id="pga-role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <WorkAction resource="techprojects.members" action="manage">
            <Button size="sm" disabled={!groupId || addM.isPending} onClick={() => addM.mutate()}>
              <Plus className="h-4 w-4 mr-2" /> Adicionar grupo
            </Button>
          </WorkAction>
        </div>
      )}
      {q.isLoading ? (
        <div className="text-sm text-muted-foreground">Carregando…</div>
      ) : q.isError ? (
        <div className="text-sm text-destructive">
          Não foi possível carregar os grupos.{" "}
          <button className="underline" onClick={() => q.refetch()}>
            Tentar novamente
          </button>
        </div>
      ) : access.length === 0 ? (
        <div className="text-sm text-muted-foreground">Nenhum grupo com acesso.</div>
      ) : (
        <ul className="divide-y rounded-md border">
          {access.map((a) => (
            <li
              key={a.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] sm:flex items-center gap-3 px-3 py-2"
            >
              <span className="min-w-0 truncate text-sm sm:flex-1">
                {nameOf.get(a.group_id) ?? "Grupo"}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <Select
                  value={a.role_in_project}
                  disabled={!canManage}
                  onValueChange={(v) => updM.mutate({ id: a.id, role: v as Role })}
                >
                  <SelectTrigger className="h-8 w-36" aria-label="Papel do grupo">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                      <SelectItem key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {canManage && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label="Remover grupo">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remover o acesso do grupo?</AlertDialogTitle>
                        <AlertDialogDescription>
                          Os membros do grupo perdem o acesso ao projeto, exceto quem tiver acesso
                          individual.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={() => rmM.mutate(a.id)}>
                          Remover
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
