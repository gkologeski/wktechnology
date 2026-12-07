/** Status de Lead aceitos pelo banco (enum `lead_status`), com rótulos PT-BR. */
export const LEAD_STATUS_LABELS: Record<string, string> = {
  new: "Novo",
  contacted: "Contatado",
  qualified: "Qualificado",
  disqualified: "Desqualificado",
  nurturing: "Em nutrição",
};

/**
 * Mantém só status válidos do filtro de uma fila. Valor inexistente faria o
 * banco recusar a consulta inteira (fila vazia). Retorna null quando não sobra
 * nenhum, para o chamador aplicar o filtro padrão.
 */
export function sanitizeLeadStatusFilter(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const valid = value.filter(
    (s): s is string => typeof s === "string" && s in LEAD_STATUS_LABELS,
  );
  return valid.length > 0 ? valid : null;
}
