/** Sugestões de duplicados para a listagem (função pura, sem acesso ao banco). */
import { mergeRecordTitle, type MergeEntity } from "@/lib/merge/merge-config";

export type SuggestionRow = Record<string, unknown> & { id: string };
export type MergeSuggestion = { a: SuggestionRow; b: SuggestionRow; reasons: string[] };

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const lower = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase();

const SUFFIXES = /\b(ltda|ltd|s\.?a|s\/a|me|epp|eireli|inc|llc|co|corp|grupo)\b\.?/g;

/** Nome normalizado: sem acentos, pontuação e sufixos societários. */
export function normalizeName(v: unknown): string {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(SUFFIXES, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function domainOf(row: Record<string, unknown>): string {
  const raw = lower(row["domain"]) || lower(row["website"]);
  return raw
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0]!;
}

/** Chaves de duplicidade por cadastro: [rótulo do motivo, valor normalizado]. */
export function duplicateKeys(
  entity: MergeEntity,
  row: Record<string, unknown>,
): Array<[string, string]> {
  const keys: Array<[string, string]> = [];
  const name = normalizeName(mergeRecordTitle(entity, row));
  if (entity === "companies") {
    const cnpj = digits(row["cnpj"]);
    if (cnpj.length === 14) keys.push(["Mesmo CNPJ", cnpj]);
    const d = domainOf(row);
    if (d.includes(".")) keys.push(["Mesmo domínio", d]);
    if (name.length >= 3) keys.push(["Nome igual", name]);
  } else if (entity === "deals") {
    const company = String(row["company_id"] ?? "");
    if (company && name.length >= 3) keys.push(["Mesma empresa e nome", `${company}|${name}`]);
  } else {
    const email = lower(row["email"]);
    if (email.includes("@")) keys.push(["Mesmo e-mail", email]);
    const phone = digits(row["phone"]);
    if (phone.length >= 8) keys.push(["Mesmo telefone", phone.slice(-11)]);
    if (name.length >= 3 && name.includes(" ")) keys.push(["Nome igual", name]);
  }
  return keys;
}

/** Agrupa os registros por chave e devolve pares (a = mais antigo na lista recebida). */
export function findDuplicatePairs(
  entity: MergeEntity,
  rows: SuggestionRow[],
  limit = 200,
): MergeSuggestion[] {
  const groups = new Map<string, { reason: string; rows: SuggestionRow[] }>();
  // A mesma linha pode chegar duas vezes (páginas sobrepostas); nunca sugerir um registro com ele mesmo.
  const unique = [...new Map(rows.map((r) => [r.id, r])).values()];
  for (const row of unique)
    for (const [reason, value] of duplicateKeys(entity, row)) {
      const k = `${reason}::${value}`;
      const g = groups.get(k) ?? { reason, rows: [] };
      g.rows.push(row);
      groups.set(k, g);
    }
  const pairs = new Map<string, MergeSuggestion>();
  for (const g of groups.values()) {
    // Grupos enormes (nomes genéricos) não são duplicidade útil.
    if (g.rows.length < 2 || g.rows.length > 10) continue;
    const [first, ...rest] = g.rows;
    for (const other of rest) {
      if (other.id === first!.id) continue;
      const key = [first!.id, other.id].sort().join("|");
      const cur = pairs.get(key);
      if (cur) {
        if (!cur.reasons.includes(g.reason)) cur.reasons.push(g.reason);
      } else pairs.set(key, { a: first!, b: other, reasons: [g.reason] });
    }
  }
  const weight = (r: string) =>
    r === "Mesmo CNPJ" || r === "Mesmo e-mail" ? 3 : r === "Nome igual" ? 1 : 2;
  return [...pairs.values()]
    .sort(
      (x, y) =>
        y.reasons.reduce((s, r) => s + weight(r), 0) - x.reasons.reduce((s, r) => s + weight(r), 0),
    )
    .slice(0, limit);
}
