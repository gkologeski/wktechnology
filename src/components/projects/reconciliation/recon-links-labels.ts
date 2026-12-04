// Rótulos da aba de vínculos (apresentação pura).
export const CRITERION_LABEL: Record<string, string> = {
  name_exact: "Mesmo nome",
  email_ambiguous: "E-mail repetido (ambíguo)",
  source_conflict: "Origem e mapeamento divergem",
};
export const BATCH_LABEL: Record<string, string> = {
  apply_exact: "Vínculos exatos",
  confirm_suggestion: "Sugestões confirmadas",
  reject_suggestion: "Sugestões recusadas",
  revert: "Desvinculação",
};
export const COUNT_LABEL: Record<string, string> = {
  company_links: "empresas ligadas",
  person_links: "apontamentos com pessoa",
  allocation_links: "com alocação",
  suggestions_new: "novas sugestões",
  company_conflicts_new: "conflitos de empresa",
  person_exact_subjects: "usuários com e-mail único",
  person_ambiguous_subjects: "usuários ambíguos",
  confirmed: "confirmadas",
  rows_linked: "registros ligados",
  blocked: "bloqueadas",
  rejected: "recusadas",
  reverted: "desfeitos",
  skipped_changed_since: "mantidos (mudaram depois)",
  changed: "registros alterados",
};
export const MEMBER_LABEL: Record<string, string> = {
  active: "Ativo",
  inactive: "Histórico (sem acesso)",
};

export function formatIsoDateBr(iso: string | null): string | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatAliasSummary(alias: {
  userName: string | null;
  entries: number;
  minDate: string | null;
  maxDate: string | null;
  totalAccounts: number;
}): string {
  const parts: string[] = [alias.userName ?? "Outra conta"];
  parts.push(`${alias.entries.toLocaleString("pt-BR")} apontamentos`);
  const minBr = formatIsoDateBr(alias.minDate);
  const maxBr = formatIsoDateBr(alias.maxDate);
  if (minBr && maxBr) {
    parts.push(minBr === maxBr ? minBr : `${minBr} a ${maxBr}`);
  } else if (minBr || maxBr) {
    parts.push(minBr ?? maxBr ?? "");
  }
  if (alias.totalAccounts > 1) {
    const extra = alias.totalAccounts - 1;
    parts.push(`+${extra} ${extra === 1 ? "outra conta" : "outras contas"}`);
  }
  return parts.join(" · ");
}

export function formatBatchCounts(counts: Record<string, unknown> | null | undefined): string {
  if (!counts) return "";
  const hasRowsLinked = typeof counts.rows_linked === "number";
  return Object.entries(counts)
    .filter(([k, v]) => {
      if (typeof v !== "number" || !Number.isFinite(v)) return false;
      if (k === "changed" && hasRowsLinked) return false;
      if (k === "blocked" && v === 0) return false;
      return true;
    })
    .map(([k, v]) => `${(v as number).toLocaleString("pt-BR")} ${COUNT_LABEL[k] ?? k}`)
    .join(" · ");
}
