/**
 * Regra do Resumo IA: no máximo 1 resumo por usuário em cada registro.
 * Gerar outro (de qualquer tipo ou período) substitui o anterior.
 * As colunas espelham o índice único ai_summaries_one_per_user_uidx (0568).
 */
export const SUMMARY_UNIQUE_COLUMNS = ["workspace_id", "owner_id", "entity", "entity_id"] as const;

export const SUMMARY_UPSERT_CONFLICT = SUMMARY_UNIQUE_COLUMNS.join(",");

type SummaryKey = Record<(typeof SUMMARY_UNIQUE_COLUMNS)[number], string> & { kind?: string };

/** Dois resumos ocupam a mesma vaga quando são da mesma pessoa no mesmo registro. */
export function sameSummarySlot(a: SummaryKey, b: SummaryKey): boolean {
  return SUMMARY_UNIQUE_COLUMNS.every((c) => a[c] === b[c]);
}
