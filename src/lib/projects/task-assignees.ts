export function normalizeAssigneeIds(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

export function buildAssigneePatch(ids: readonly string[]): {
  assignee_ids: string[];
  assignee_id: string | null;
} {
  const normalized = normalizeAssigneeIds(ids);
  return { assignee_ids: normalized, assignee_id: normalized[0] ?? null };
}

export function assertActiveAssignees(
  ids: readonly string[],
  activeIds: ReadonlySet<string>,
): void {
  if (ids.some((id) => !activeIds.has(id))) {
    throw new Error("Todos os responsáveis devem ser membros ativos deste workspace.");
  }
}
