import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WorkAction } from "@/components/work-action";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import {
  addSpaceAccess,
  listSpaceAccess,
  removeSpaceAccess,
  updateSpaceAccess,
} from "@/lib/projects/space-access.functions";

type Role = "manager" | "contributor" | "viewer";
const ROLE_LABEL: Record<Role, string> = {
  manager: "Gestor",
  contributor: "Colaborador",
  viewer: "Observador",
};
const ROLES = Object.keys(ROLE_LABEL) as Role[];

export function SpaceAccessDialog({
  spaceId,
  spaceName,
  open,
  onOpenChange,
}: {
  spaceId: string;
  spaceName: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const key = ["project-space-access", spaceId];
  const list = useServerFn(listSpaceAccess);
  const add = useServerFn(addSpaceAccess);
  const upd = useServerFn(updateSpaceAccess);
  const rm = useServerFn(removeSpaceAccess);
  const q = useQuery({ queryKey: key, queryFn: () => list({ data: { spaceId } }), enabled: open });
  const [target, setTarget] = useState("");
  const [role, setRole] = useState<Role>("contributor");
  const onErr = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : "Não foi possível salvar.");
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const addM = useMutation({
    mutationFn: () => {
      const [kind, id] = target.split(":");
      return add({ data: { spaceId, role, ...(kind === "g" ? { groupId: id } : { userId: id }) } });
    },
    onSuccess: () => {
      setTarget("");
      toast.success("Acesso adicionado ao espaço.");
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

  const d = q.data;
  const canManage = !!d?.canManage;
  const groupName = new Map((d?.groups ?? []).map((g) => [g.id, g.name]));
  const personName = new Map((d?.people ?? []).map((p) => [p.id, p.name]));
  const usedU = new Set((d?.access ?? []).map((a) => a.user_id).filter(Boolean));
  const usedG = new Set((d?.access ?? []).map((a) => a.group_id).filter(Boolean));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Acesso ao espaço {spaceName}</DialogTitle>
          <DialogDescription>
            Quem for convidado aqui acessa todos os projetos do espaço. Se também tiver acesso no
            projeto, vale o nível mais alto.
          </DialogDescription>
        </DialogHeader>
        {canManage && (
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] gap-3 items-end">
            <div className="space-y-1.5 min-w-0">
              <Label htmlFor="sa-target">Pessoa ou grupo</Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger id="sa-target">
                  <SelectValue placeholder="Selecione" />
                </SelectTrigger>
                <SelectContent>
                  {(d?.groups ?? [])
                    .filter((g) => !usedG.has(g.id))
                    .map((g) => (
                      <SelectItem key={g.id} value={`g:${g.id}`}>
                        Grupo · {g.name}
                      </SelectItem>
                    ))}
                  {(d?.people ?? [])
                    .filter((p) => !usedU.has(p.id))
                    .map((p) => (
                      <SelectItem key={p.id} value={`u:${p.id}`}>
                        {p.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sa-role">Papel</Label>
              <Select value={role} onValueChange={(v) => setRole(v as Role)}>
                <SelectTrigger id="sa-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <WorkAction resource="techprojects.members" action="manage">
              <Button size="sm" disabled={!target || addM.isPending} onClick={() => addM.mutate()}>
                <Plus className="h-4 w-4 mr-2" /> Adicionar
              </Button>
            </WorkAction>
          </div>
        )}
        {q.isLoading ? (
          <div className="text-sm text-muted-foreground">Carregando…</div>
        ) : q.isError ? (
          <div className="text-sm text-destructive">
            {q.error instanceof Error && /permiss/i.test(q.error.message)
              ? "Você não tem permissão para ver os acessos deste espaço."
              : "Não foi possível carregar os acessos."}{" "}
            <button className="underline" onClick={() => q.refetch()}>
              Tentar novamente
            </button>
          </div>
        ) : !d?.access.length ? (
          <div className="text-sm text-muted-foreground">
            Ninguém convidado neste espaço. Admins do workspace sempre têm acesso.
          </div>
        ) : (
          <ul className="divide-y rounded-md border max-h-80 overflow-auto">
            {d.access.map((a) => (
              <li
                key={a.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] sm:flex items-center gap-3 px-3 py-2"
              >
                <span className="min-w-0 truncate text-sm sm:flex-1">
                  {a.group_id
                    ? `Grupo · ${groupName.get(a.group_id) ?? "Grupo"}`
                    : (personName.get(a.user_id ?? "") ?? "Pessoa")}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <Select
                    value={a.role_in_project}
                    disabled={!canManage}
                    onValueChange={(v) => updM.mutate({ id: a.id, role: v as Role })}
                  >
                    <SelectTrigger className="h-8 w-36" aria-label="Papel no espaço">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ROLES.map((r) => (
                        <SelectItem key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Remover acesso"
                      onClick={async () => {
                        if (
                          await confirmDialog(
                            "Remover este acesso ao espaço? Quem tiver convite direto no projeto continua com ele.",
                          )
                        )
                          rmM.mutate(a.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
