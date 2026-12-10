/** Cadastros que podem ser mesclados e os campos comparados na janela de mesclagem. */
export type MergeEntity = "contacts" | "companies" | "leads" | "deals";

export const MERGE_ENTITIES: readonly MergeEntity[] = ["contacts", "companies", "leads", "deals"];

export type MergeField = { key: string; label: string };

export type MergeEntityConfig = {
  singular: string;
  plural: string;
  /** Colunas usadas na busca por texto. */
  searchColumns: string[];
  fields: MergeField[];
};

export const MERGE_CONFIG: Record<MergeEntity, MergeEntityConfig> = {
  contacts: {
    singular: "contato",
    plural: "contatos",
    searchColumns: ["first_name", "last_name", "email", "phone"],
    fields: [
      { key: "first_name", label: "Nome" },
      { key: "last_name", label: "Sobrenome" },
      { key: "email", label: "E-mail" },
      { key: "phone", label: "Telefone" },
      { key: "mobile_phone", label: "Celular" },
      { key: "job_title", label: "Cargo" },
      { key: "company_id", label: "Empresa" },
      { key: "linkedin_url", label: "LinkedIn" },
      { key: "city", label: "Cidade" },
      { key: "state", label: "UF" },
      { key: "assigned_to", label: "Responsável" },
      { key: "notes", label: "Observações" },
    ],
  },
  companies: {
    singular: "empresa",
    plural: "empresas",
    searchColumns: ["name", "domain", "cnpj", "legal_name"],
    fields: [
      { key: "name", label: "Nome" },
      { key: "legal_name", label: "Razão social" },
      { key: "trade_name", label: "Nome fantasia" },
      { key: "cnpj", label: "CNPJ" },
      { key: "domain", label: "Domínio" },
      { key: "website", label: "Site" },
      { key: "phone", label: "Telefone" },
      { key: "industry", label: "Setor" },
      { key: "city", label: "Cidade" },
      { key: "state", label: "UF" },
      { key: "assigned_to", label: "Responsável" },
      { key: "description", label: "Descrição" },
    ],
  },
  leads: {
    singular: "lead",
    plural: "leads",
    searchColumns: ["first_name", "last_name", "email", "phone", "company_name"],
    fields: [
      { key: "first_name", label: "Nome" },
      { key: "last_name", label: "Sobrenome" },
      { key: "email", label: "E-mail" },
      { key: "phone", label: "Telefone" },
      { key: "mobile_phone", label: "Celular" },
      { key: "company_name", label: "Empresa" },
      { key: "job_title", label: "Cargo" },
      { key: "source", label: "Origem" },
      { key: "status", label: "Status" },
      { key: "linkedin_url", label: "LinkedIn" },
      { key: "assigned_to", label: "Responsável" },
      { key: "notes", label: "Observações" },
    ],
  },
  deals: {
    singular: "negócio",
    plural: "negócios",
    searchColumns: ["name"],
    fields: [
      { key: "name", label: "Nome" },
      { key: "value", label: "Valor" },
      { key: "stage", label: "Etapa" },
      { key: "company_id", label: "Empresa" },
      { key: "primary_contact_id", label: "Contato principal" },
      { key: "expected_close_date", label: "Previsão de fechamento" },
      { key: "source", label: "Origem" },
      { key: "assigned_to", label: "Responsável" },
      { key: "description", label: "Descrição" },
    ],
  },
};

export function mergeRecordTitle(entity: MergeEntity, row: Record<string, unknown> | null): string {
  if (!row) return "";
  if (entity === "companies" || entity === "deals") return String(row["name"] ?? "Sem nome");
  const name = [row["first_name"], row["last_name"]].filter(Boolean).join(" ").trim();
  return name || String(row["email"] ?? "Sem nome");
}

export function mergeRecordSubtitle(entity: MergeEntity, row: Record<string, unknown>): string {
  const parts =
    entity === "companies"
      ? [row["domain"], row["cnpj"]]
      : entity === "deals"
        ? [row["stage"]]
        : [row["email"], row["phone"]];
  return parts.filter(Boolean).map(String).join(" · ");
}

const empty = (v: unknown) => v === null || v === undefined || v === "";

/**
 * Escolha inicial por campo (padrão HubSpot): fica o valor do principal; quando ele
 * está vazio e o secundário tem valor, usa o do secundário.
 */
export function defaultFieldChoices(
  entity: MergeEntity,
  primary: Record<string, unknown>,
  secondary: Record<string, unknown>,
): Record<string, "primary" | "secondary"> {
  const out: Record<string, "primary" | "secondary"> = {};
  for (const f of MERGE_CONFIG[entity].fields)
    out[f.key] = empty(primary[f.key]) && !empty(secondary[f.key]) ? "secondary" : "primary";
  return out;
}

/** Campos que devem receber o valor do secundário (enviados ao servidor). */
export function fieldsFromSecondary(
  entity: MergeEntity,
  choices: Record<string, "primary" | "secondary">,
  primary: Record<string, unknown>,
  secondary: Record<string, unknown>,
): string[] {
  const allowed = new Set(MERGE_CONFIG[entity].fields.map((f) => f.key));
  return Object.entries(choices)
    .filter(([k, v]) => v === "secondary" && allowed.has(k) && primary[k] !== secondary[k])
    .map(([k]) => k);
}

/** Sinais de duplicidade entre dois registros (para ordenar sugestões). */
export function similarityScore(
  entity: MergeEntity,
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): number {
  const norm = (v: unknown) =>
    String(v ?? "")
      .trim()
      .toLowerCase();
  const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
  let s = 0;
  if (entity === "companies") {
    if (digits(a["cnpj"]) && digits(a["cnpj"]) === digits(b["cnpj"])) s += 5;
    if (norm(a["domain"]) && norm(a["domain"]) === norm(b["domain"])) s += 4;
  } else if (entity !== "deals") {
    if (norm(a["email"]) && norm(a["email"]) === norm(b["email"])) s += 5;
    if (digits(a["phone"]).length >= 8 && digits(a["phone"]) === digits(b["phone"])) s += 3;
  }
  if (
    norm(mergeRecordTitle(entity, a)) &&
    norm(mergeRecordTitle(entity, a)) === norm(mergeRecordTitle(entity, b))
  )
    s += 2;
  return s;
}
