export function isProjectQuickCreateShortcut(
  event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey">,
) {
  return event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLocaleLowerCase() === "n";
}
