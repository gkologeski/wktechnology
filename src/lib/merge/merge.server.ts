import type { SupabaseClient } from "@supabase/supabase-js";
import type { MergeEntity } from "@/lib/merge/merge-config";
import { getActiveWorkspaceId } from "@/lib/access-control/enforce.server";

/**
 * Barreira de servidor: exige workspace ativo e admin ativo ou chave
 * techsales.<cadastro>.merge.workspace (deny prevalece). O banco repete a checagem
 * em cada função de mesclagem.
 */
export async function assertMergeAllowed(
  supabase: unknown,
  userId: string,
  entity: MergeEntity,
): Promise<void> {
  const client = supabase as SupabaseClient;
  await getActiveWorkspaceId(client, userId);
  const { data, error } = await client.rpc(
    "record_merge_can" as never,
    { p_entity: entity } as never,
  );
  if (error || data !== true) throw new Error("Sem permissão para mesclar.");
}
