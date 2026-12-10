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

/** Nomes legíveis para responsável, empresa e contato exibidos na comparação. */
export async function resolveMergeLabels(
  supabase: unknown,
  rows: Array<Record<string, unknown>>,
): Promise<Record<string, string>> {
  const client = supabase as SupabaseClient;
  const ids = (key: string) =>
    Array.from(
      new Set(rows.map((r) => r[key]).filter((v): v is string => typeof v === "string" && !!v)),
    );
  const users = ids("assigned_to");
  const companies = ids("company_id");
  const contacts = ids("primary_contact_id");
  const out: Record<string, string> = {};
  const [u, c, p] = await Promise.all([
    users.length
      ? client.from("profiles").select("id, full_name").in("id", users)
      : Promise.resolve({ data: [] }),
    companies.length
      ? client.from("companies").select("id, name").in("id", companies)
      : Promise.resolve({ data: [] }),
    contacts.length
      ? client.from("contacts").select("id, first_name, last_name").in("id", contacts)
      : Promise.resolve({ data: [] }),
  ]);
  for (const r of (u.data ?? []) as Array<{ id: string; full_name: string | null }>)
    if (r.full_name) out[r.id] = r.full_name;
  for (const r of (c.data ?? []) as Array<{ id: string; name: string | null }>)
    if (r.name) out[r.id] = r.name;
  for (const r of (p.data ?? []) as Array<{
    id: string;
    first_name: string | null;
    last_name: string | null;
  }>) {
    const n = [r.first_name, r.last_name].filter(Boolean).join(" ");
    if (n) out[r.id] = n;
  }
  return out;
}

/** Converte erros do banco em mensagens em português para a janela de mesclagem. */
export const SAME_RECORD_MESSAGE = "Selecione dois registros diferentes para mesclar.";

export function mergeErrorMessage(
  error: { code?: string; message: string },
  clean: (m: string) => string,
): string {
  if (error.code === "23505" && /duplicate key/i.test(error.message))
    return "Já existe outro registro ativo com os mesmos dados únicos (por exemplo, CNPJ ou e-mail). Ajuste o outro registro e tente de novo.";
  if (error.code === "57014" || /statement timeout/i.test(error.message))
    return "A mesclagem tem vínculos demais para uma vez só e foi cancelada sem alterar nada. Inverta o principal para mover menos vínculos ou tente de novo em instantes.";
  return clean(error.message);
}
