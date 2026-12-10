/** Projeto conta como arquivado quando ele próprio ou seu espaço estão arquivados. */
export function isProjectEffectivelyArchived(
  project: { archived_at?: string | null; space_id?: string | null },
  archivedSpaceIds: ReadonlySet<string>,
): boolean {
  return (
    Boolean(project.archived_at) ||
    Boolean(project.space_id && archivedSpaceIds.has(project.space_id))
  );
}

export type ArchivedView = "active" | "archived" | "all";

export function matchesArchivedView(isArchived: boolean, view: ArchivedView): boolean {
  if (view === "active") return !isArchived;
  if (view === "archived") return isArchived;
  return true;
}
