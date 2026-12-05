import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, MessageCircle, Pencil, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { formatDateTime } from "@/lib/crm";
import { useWorkspaceMembers } from "@/hooks/use-workspace-members";
import {
  createTaskComment,
  deleteTaskComment,
  listTaskComments,
  updateTaskComment,
} from "@/lib/project-task-comments.functions";

type Comment = {
  id: string;
  task_id: string;
  author_id: string;
  body: string;
  created_at: string;
  updated_at: string;
};

const scopes = ["own", "team", "workspace"] as const;
const keys = (action: string) =>
  scopes.map((scope) => `techprojects.task_comments.${action}.${scope}`);

export function TaskCommentsSection({ taskId }: { taskId: string }) {
  const { user } = useAuth();
  const permissions = usePermissions();
  const members = useWorkspaceMembers();
  const listFn = useServerFn(listTaskComments);
  const createFn = useServerFn(createTaskComment);
  const updateFn = useServerFn(updateTaskComment);
  const deleteFn = useServerFn(deleteTaskComment);
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const readOnly = Boolean(readViewAs()?.readOnly);
  const canView = permissions.canAny(keys("view"));
  const canCreate = !readOnly && permissions.canAny(keys("create"));
  const canUpdateOwn = !readOnly && permissions.canAny(keys("update"));
  const canDeleteOwn = !readOnly && permissions.canAny(keys("delete"));
  const canUpdateAny = !readOnly && permissions.can("techprojects.task_comments.update.workspace");
  const canDeleteAny = !readOnly && permissions.can("techprojects.task_comments.delete.workspace");
  const queryKey = ["project-task-comments", taskId];

  const query = useQuery({
    queryKey,
    queryFn: () => listFn({ data: { taskId } }),
    enabled: canView && !permissions.isLoading && !permissions.isError,
  });
  const comments = (query.data ?? []) as Comment[];
  const invalidate = () => qc.invalidateQueries({ queryKey });
  const createMutation = useMutation({
    mutationFn: () => createFn({ data: { taskId, body: draft.trim() } }),
    onSuccess: () => {
      setDraft("");
      toast.success("Comentário adicionado");
      void invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: string }) => updateFn({ data: { id, body } }),
    onSuccess: () => {
      setEditingId(null);
      setEditDraft("");
      toast.success("Comentário atualizado");
      void invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Comentário excluído");
      void invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  if (permissions.isLoading) {
    return <p className="text-sm text-muted-foreground">Verificando permissões…</p>;
  }
  if (permissions.isError || !canView) {
    return (
      <p className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground" role="alert">
        Seu perfil não tem acesso aos comentários desta tarefa.
      </p>
    );
  }

  return (
    <section className="space-y-5" aria-label="Comentários da tarefa">
      <div className="flex items-center gap-2">
        <MessageCircle className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Comentários</h3>
        <span className="text-xs text-muted-foreground">{comments.length}</span>
      </div>

      {canCreate ? (
        <div className="space-y-2">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={3}
            maxLength={5000}
            placeholder="Escreva um comentário para a equipe…"
            aria-label="Novo comentário"
            disabled={createMutation.isPending}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{draft.length}/5000</span>
            <Button
              size="sm"
              disabled={!draft.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-2 h-4 w-4" />
              )}
              Comentar
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Seu perfil pode ler, mas não adicionar comentários.
        </p>
      )}

      {query.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Carregando comentários">
          {[0, 1].map((item) => (
            <div key={item} className="flex gap-3">
              <div className="h-8 w-8 animate-pulse rounded-full bg-muted" />
              <div className="h-16 flex-1 animate-pulse rounded-lg bg-muted" />
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <div className="rounded-lg border border-destructive/30 p-4" role="alert">
          <p className="text-sm text-destructive">Não foi possível carregar os comentários.</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => void query.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : comments.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center">
          <MessageCircle className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">Nenhum comentário ainda</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Registre decisões e combine os próximos passos com a equipe.
          </p>
        </div>
      ) : (
        <div className="space-y-4" aria-live="polite">
          {comments.map((comment) => {
            const mine = comment.author_id === user?.id;
            const canEdit = canUpdateAny || (mine && canUpdateOwn);
            const canRemove = canDeleteAny || (mine && canDeleteOwn);
            const editing = editingId === comment.id;
            return (
              <article key={comment.id} className="flex gap-3">
                <Avatar className="h-8 w-8 shrink-0">
                  <AvatarFallback className="text-[10px]">
                    {members.initialsFor(comment.author_id)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 rounded-lg border bg-card p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-medium">
                        {members.nameFor(comment.author_id)}
                      </span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {formatDateTime(comment.created_at)}
                        {comment.updated_at !== comment.created_at && " · editado"}
                      </span>
                    </div>
                    {(canEdit || canRemove) && !editing && (
                      <div className="flex gap-1">
                        {canEdit && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            aria-label="Editar comentário"
                            onClick={() => {
                              setEditingId(comment.id);
                              setEditDraft(comment.body);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canRemove && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-destructive"
                            aria-label="Excluir comentário"
                            disabled={deleteMutation.isPending}
                            onClick={async () => {
                              if (await confirmDialog("Excluir este comentário?")) {
                                deleteMutation.mutate(comment.id);
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  {editing ? (
                    <div className="mt-3 space-y-2">
                      <Textarea
                        value={editDraft}
                        onChange={(event) => setEditDraft(event.target.value)}
                        rows={3}
                        maxLength={5000}
                        aria-label="Editar comentário"
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={!editDraft.trim() || updateMutation.isPending}
                          onClick={() =>
                            updateMutation.mutate({ id: comment.id, body: editDraft.trim() })
                          }
                        >
                          Salvar
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm">{comment.body}</p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
