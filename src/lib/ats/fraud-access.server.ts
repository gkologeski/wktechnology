import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { PermissionDeniedError } from "@/lib/access-control/enforce.server";

const contextSchema = z.object({
  actor: z.string(),
  workspace: z.string(),
  keys: z.record(z.boolean()),
  team: z.record(z.boolean()),
  read_only: z.boolean(),
});
export type FraudAccess = z.infer<typeof contextSchema>;
type Action = "view" | "create" | "update" | "delete";
const key = (action: Action, scope: string) => `techhire.fraud_flags.${action}.${scope}`;

export function fraudFlagAllowed(access: FraudAccess, action: Action, ownerId: string): boolean {
  return (
    (action === "view" || !access.read_only) &&
    (access.keys[key(action, "workspace")] === true ||
      (ownerId === access.actor && access.keys[key(action, "own")] === true) ||
      ((ownerId === access.actor || access.team[ownerId] === true) &&
        access.keys[key(action, "team")] === true))
  );
}

export function requireFraudAction(access: FraudAccess, action: Action, workspace = false): void {
  const scopes = workspace
    ? ["workspace"]
    : action === "create" || action === "delete"
      ? ["workspace", "own"]
      : ["workspace", "team", "own"];
  if (
    (action !== "view" && access.read_only) ||
    !scopes.some((scope) => access.keys[key(action, scope)] === true)
  )
    throw new PermissionDeniedError(scopes.map((scope) => key(action, scope)));
}

/** Caller-bound canonical context checks active membership and resolves denies in SQL. */
export async function loadFraudAccess(
  context: { supabase: SupabaseClient; userId: string },
  action: Action,
): Promise<FraudAccess> {
  const { data, error } = await context.supabase.rpc("work_access_context");
  if (error) throw new Error(error.message);
  const parsed = contextSchema.safeParse(data);
  if (!parsed.success || parsed.data.actor !== context.userId) {
    throw new PermissionDeniedError([key(action, "workspace")]);
  }
  requireFraudAction(parsed.data, "view");
  requireFraudAction(parsed.data, action);
  return parsed.data;
}

export function fraudVisibleOwners(access: FraudAccess): string[] | null {
  if (access.keys[key("view", "workspace")] === true) return null;
  return [...new Set([access.actor, ...Object.keys(access.team)])].filter((owner) =>
    fraudFlagAllowed(access, "view", owner),
  );
}
