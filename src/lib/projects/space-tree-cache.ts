/** Atualização imediata (otimista) do cache da árvore Espaços → Projetos → Listas. */
export type SpaceTreeChange =
  | { kind: "space" | "project"; id: string; archived: boolean; at?: string }
  | { kind: "space" | "list" | "folder"; id: string; deleted: true }
  | { kind: "project"; id: string; moveTo: string };

type Row = {
  id: string;
  archived_at?: string | null;
  space_id?: string | null;
  project_id?: string | null;
  folder_id?: string | null;
};
export type SpaceTreeData = {
  spaces?: Row[];
  folders?: Row[];
  projects?: Row[];
  lists?: Row[];
};

/** `showArchived` = cache que inclui arquivados ("all"); senão o item arquivado sai da visão. */
export function applySpaceTreeChange<T extends SpaceTreeData>(
  data: T | undefined,
  change: SpaceTreeChange,
  showArchived: boolean,
): T | undefined {
  if (!data) return data;
  const next = { ...data };
  if ("moveTo" in change) {
    const to = change.moveTo;
    next.projects = data.projects?.map((p) =>
      p.id === change.id ? { ...p, space_id: to, folder_id: null } : p,
    );
    next.lists = data.lists?.map((l) => (l.project_id === change.id ? { ...l, space_id: to } : l));
    return next;
  }
  if ("deleted" in change) {
    if (change.kind === "space") {
      next.spaces = data.spaces?.filter((s) => s.id !== change.id);
      // Projetos do espaço removido não são excluídos: a recarga os mostra em "Sem espaço".
      next.lists = data.lists?.filter((l) => l.space_id !== change.id);
    } else if (change.kind === "list") next.lists = data.lists?.filter((l) => l.id !== change.id);
    else next.folders = data.folders?.filter((f) => f.id !== change.id);
    return next;
  }
  const at = change.archived ? (change.at ?? new Date().toISOString()) : null;
  const hide = change.archived && !showArchived;
  if (change.kind === "project") {
    next.projects = hide
      ? data.projects?.filter((p) => p.id !== change.id)
      : data.projects?.map((p) => (p.id === change.id ? { ...p, archived_at: at } : p));
    if (hide) next.lists = data.lists?.filter((l) => l.project_id !== change.id);
  } else {
    next.spaces = hide
      ? data.spaces?.filter((s) => s.id !== change.id)
      : data.spaces?.map((s) => (s.id === change.id ? { ...s, archived_at: at } : s));
    if (hide) {
      next.projects = data.projects?.filter((p) => p.space_id !== change.id);
      next.lists = data.lists?.filter((l) => l.space_id !== change.id);
    }
  }
  return next;
}
