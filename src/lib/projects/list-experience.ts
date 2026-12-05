export const LIST_VIEWS = ["list", "board", "calendar", "table", "timeline", "workload"] as const;
export type ListViewMode = (typeof LIST_VIEWS)[number];

export function listViewMode(value: unknown): ListViewMode {
  return LIST_VIEWS.find((view) => view === value) ?? "list";
}

export function listViewPreferenceKey(userId: string, workspaceId: string, listId: string) {
  return `project-list-view:${workspaceId}:${userId}:${listId}`;
}

export function parseEstimatedHours(value: string): number | null {
  if (!value.trim()) return null;
  const hours = Number(value.trim().replace(",", "."));
  if (!Number.isFinite(hours) || hours < 0) throw new Error("Informe horas estimadas válidas.");
  return hours;
}
