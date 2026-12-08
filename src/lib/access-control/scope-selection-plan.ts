import { dependencyViolations } from "./permission-dependencies";

/** Valida revogar→conceder sobre as chaves efetivas atuais, na mesma ordem da gravação. */
export function planScopeSelection(
  current: ReadonlySet<string>,
  grant: string[],
  revoke: string[],
): { error: string | null } {
  const cur = new Set(current);
  if (revoke.length) {
    const v = dependencyViolations(cur, revoke, false);
    if (v.length)
      return {
        error: `Revogue antes as permissões que dependem desta: ${v.map((x) => x.key).join(", ")}.`,
      };
    for (const k of revoke) cur.delete(k);
  }
  if (grant.length) {
    const v = dependencyViolations(cur, grant, true);
    if (v.length)
      return {
        error: `Conceda antes a permissão-base: ${v.map((x) => `${x.key} exige ${x.requires}`).join("; ")}.`,
      };
  }
  return { error: null };
}
