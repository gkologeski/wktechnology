// Helper puro que traduz as chaves técnicas de permissão
// (`modulo.recurso.acao.escopo`) em uma matriz legível de ações por
// funcionalidade: Exibir, Criar, Editar, Excluir, Aprovar, Mesclar...
// Sem React, sem Supabase — testável isoladamente.
import { STANDALONE_ENTRY_PERMISSIONS } from "@/lib/sales/standalone-entry";
import { STANDALONE_SERVICE_PERMISSIONS } from "@/lib/services/standalone-execution";
import { SERVICE_CONTRACT_ASSOCIATION_PERMISSION } from "@/lib/services/contract-association";
import { FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION } from "@/lib/finance/contract-reconciliation";

export type PermissionCatalogRow = {
  key: string;
  module: string;
  resource: string;
  action: string;
  scope: string;
  label_pt: string | null;
};

export type PermissionScope = "workspace" | "team" | "own";

const STANDALONE_MATRIX_ACTIONS: Record<string, string> = {
  [STANDALONE_ENTRY_PERMISSIONS.proposal]: "create_without_quote",
  [STANDALONE_ENTRY_PERMISSIONS.draft]: "create_without_proposal",
  [STANDALONE_ENTRY_PERMISSIONS.contract]: "create_without_origin",
  [STANDALONE_SERVICE_PERMISSIONS.create]: "create_without_contract",
  [STANDALONE_SERVICE_PERMISSIONS.start]: "start_without_contract",
  [SERVICE_CONTRACT_ASSOCIATION_PERMISSION]: "associate_contract",
  [FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION]: "reconcile_contract",
};

/** The database's action enum stays compatible; exact exception keys get separate matrix rows. */
export function permissionMatrixAction(row: Pick<PermissionCatalogRow, "key" | "action">): string {
  return STANDALONE_MATRIX_ACTIONS[row.key] ?? row.action;
}

/** Rótulos em PT-BR das ações do catálogo. */
export const ACTION_LABELS_PT: Record<string, string> = {
  view: "Exibir",
  create: "Criar",
  create_without_quote: "Criar proposta sem cotação",
  create_without_proposal: "Preparar minuta sem proposta",
  create_without_origin: "Criar contrato sem etapas anteriores",
  create_without_contract: "Criar serviço sem contrato",
  start_without_contract: "Iniciar execução sem contrato",
  associate_contract: "Associar contrato posteriormente",
  reconcile_contract: "Conciliar lançamento com contrato",
  update: "Editar",
  delete: "Excluir",
  merge: "Mesclar",
  approve: "Aprovar",
  export: "Exportar",
  assign: "Atribuir",
  manage: "Acesso total",
};

/** Ordem fixa de exibição das linhas da matriz. */
export const ACTION_ORDER = [
  "view",
  "create",
  "create_without_quote",
  "create_without_proposal",
  "create_without_origin",
  "create_without_contract",
  "update",
  "start_without_contract",
  "associate_contract",
  "reconcile_contract",
  "delete",
  "merge",
  "approve",
  "export",
  "assign",
  "manage",
] as const;

/** Rótulos em PT-BR dos escopos de acesso. */
export const SCOPE_LABELS_PT: Record<string, string> = {
  workspace: "Todos os registros",
  team: "Registros da minha equipe",
  own: "Apenas os meus registros",
};

export const NO_ACCESS_LABEL = "Sem acesso";

/** Do mais amplo para o mais restrito. */
const SCOPE_PRIORITY: PermissionScope[] = ["workspace", "team", "own"];

export type ActionMatrixRow = {
  action: string;
  label: string;
  /** Escopos existentes no catálogo para esta ação (ordenados do mais amplo). */
  scopesAvailable: PermissionScope[];
  /** Escopo mais amplo efetivamente concedido, ou null quando não há acesso. */
  effectiveScope: PermissionScope | null;
  /** Chave concedida que originou o escopo efetivo. */
  grantedKey: string | null;
};

function sortScopes(scopes: Iterable<string>): PermissionScope[] {
  const set = new Set([...scopes]);
  return SCOPE_PRIORITY.filter((s) => set.has(s));
}

/**
 * Descobre os recursos (`modulo.recurso`) referenciados por um item de menu,
 * a partir das chaves declaradas em `permissionAny`.
 * Usa o catálogo quando a chave existe nele; caso contrário faz um parse
 * tolerante (algumas chaves legadas não têm segmento de escopo).
 */
export function resolveResources(
  permissionAny: readonly string[],
  catalog: PermissionCatalogRow[],
): string[] {
  const byKey = new Map(catalog.map((r) => [r.key, r]));
  const resources = new Set<string>();

  for (const key of permissionAny) {
    const row = byKey.get(key);
    if (row) {
      resources.add(`${row.module}.${row.resource}`);
      continue;
    }
    const parts = key.split(".");
    if (parts.length < 3) continue;
    let end = parts.length;
    if (SCOPE_LABELS_PT[parts[end - 1]]) end -= 1;
    if (end > 2 && ACTION_LABELS_PT[parts[end - 1]]) end -= 1;
    if (end >= 2) resources.add(parts.slice(0, end).join("."));
  }

  return [...resources].sort();
}

/**
 * Monta a matriz de ações de um conjunto de recursos, considerando as chaves
 * que o usuário efetivamente possui.
 */
export function buildActionMatrix(
  resources: readonly string[],
  catalog: PermissionCatalogRow[],
  grantedKeys: ReadonlySet<string>,
): ActionMatrixRow[] {
  const wanted = new Set(resources);
  const rowsForResource = catalog.filter((r) => wanted.has(`${r.module}.${r.resource}`));
  if (rowsForResource.length === 0) return [];

  const byAction = new Map<string, PermissionCatalogRow[]>();
  for (const row of rowsForResource) {
    const action = permissionMatrixAction(row);
    if (!byAction.has(action)) byAction.set(action, []);
    byAction.get(action)!.push(row);
  }

  const actions = [...byAction.keys()].sort((a, b) => {
    const ia = ACTION_ORDER.indexOf(a as (typeof ACTION_ORDER)[number]);
    const ib = ACTION_ORDER.indexOf(b as (typeof ACTION_ORDER)[number]);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
  });

  return actions.map((action) => {
    const rows = byAction.get(action)!;
    const scopesAvailable = sortScopes(rows.map((r) => r.scope));
    let effectiveScope: PermissionScope | null = null;
    let grantedKey: string | null = null;
    for (const scope of SCOPE_PRIORITY) {
      const hit = rows.find((r) => r.scope === scope && grantedKeys.has(r.key));
      if (hit) {
        effectiveScope = scope;
        grantedKey = hit.key;
        break;
      }
    }
    // Escopos fora do trio padrão (ex.: chaves legadas) contam como acesso total.
    if (!effectiveScope) {
      const other = rows.find((r) => !SCOPE_LABELS_PT[r.scope] && grantedKeys.has(r.key));
      if (other) {
        effectiveScope = "workspace";
        grantedKey = other.key;
      }
    }
    return {
      action,
      label: ACTION_LABELS_PT[action] ?? action,
      scopesAvailable,
      effectiveScope,
      grantedKey,
    };
  });
}

/** Rótulo em PT-BR do escopo efetivo de uma linha da matriz. */
export function scopeLabel(scope: PermissionScope | null): string {
  return scope ? (SCOPE_LABELS_PT[scope] ?? scope) : NO_ACCESS_LABEL;
}
