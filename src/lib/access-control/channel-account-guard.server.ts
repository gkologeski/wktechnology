import type { SupabaseClient } from "@supabase/supabase-js";
import { getActiveWorkspaceId, PermissionDeniedError } from "@/lib/access-control/enforce.server";

/**
 * CONTA-PROPRIA: contas de e-mail e agendas conectadas só podem ser lidas ou
 * alteradas pelo dono ou por um administrador ativo do workspace. A leitura
 * usa o cliente do usuário, então a política restritiva
 * `*_owner_or_admin_*` decide; registro invisível = negado.
 */
export async function assertChannelAccountOwnerOrAdmin(
  client: SupabaseClient,
  table: "email_accounts" | "calendar_accounts",
  id: string,
  userId: string,
) {
  const workspaceId = await getActiveWorkspaceId(client, userId);
  const { data, error } = await client
    .from(table)
    .select("id")
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error || !data)
    throw new PermissionDeniedError([
      table === "email_accounts"
        ? "Você só pode gerenciar a sua própria conta de e-mail."
        : "Você só pode gerenciar a sua própria agenda.",
    ]);
}
