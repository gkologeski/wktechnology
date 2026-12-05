export function assertSubtaskParent(
  parent: { list_id: string | null; project_id: string } | null,
  destination: { listId: string; projectId: string },
): void {
  if (
    !parent ||
    parent.list_id !== destination.listId ||
    parent.project_id !== destination.projectId
  ) {
    throw new Error("A subtarefa deve usar a mesma lista e o mesmo projeto da tarefa principal.");
  }
}
