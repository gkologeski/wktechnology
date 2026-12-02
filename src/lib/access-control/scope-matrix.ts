// Helper puro da matriz de permissões por escopo (/settings/permissions).
// Agrupa o catálogo `permissions` por (módulo, recurso, ação) e resolve, para
// cada célula (cargo × funcionalidade), qual escopo está concedido e quais
// chaves precisam ser concedidas/removidas ao trocar o escopo.
// Sem React, sem Supabase — testável isoladamente.

import { ACTION_LABELS_PT, ACTION_ORDER, permissionMatrixAction } from "./action-matrix";
import { RESOURCE_LABELS_PT } from "./resource-labels";

export type ScopeValue = "own" | "team" | "workspace";
export const NONE_VALUE = "__none__";
export const MIXED_VALUE = "__mixed__";

export type ScopePermissionRow = {
  key: string;
  module: string;
  resource: string;
  action: string;
  scope: string;
  label_pt: string | null;
};

/** Rótulos curtos exibidos no combo de cada célula. */
export const SCOPE_SELECT_LABELS: Record<ScopeValue, string> = {
  own: "Meu(s)/Minha(s)",
  team: "Da minha equipe",
  workspace: "Todos",
};

export const NONE_LABEL = "Nenhuma";
export const MIXED_LABEL = "Misto";

/** Do mais amplo para o mais restrito. */
const SCOPE_PRIORITY: ScopeValue[] = ["workspace", "team", "own"];

/**
 * Ações cujo escopo não faz sentido ser escolhido:
 * - criar: o registro nasce do próprio usuário;
 * - exportar: exporta o que o usuário já consegue ver;
 * - acesso total / atribuir: existem apenas no escopo amplo.
 */
export const FIXED_SCOPE_BY_ACTION: Record<string, ScopeValue> = {
  create: "own",
  export: "workspace",
  manage: "workspace",
  assign: "workspace",
};

export type ScopeMatrixRow = {
  /** Identificador estável da linha: `modulo.recurso.acao`. */
  id: string;
  module: string;
  resource: string;
  /** Rótulo legível do recurso (último segmento do slug). */
  resourceLabel: string;
  action: string;
  actionLabel: string;
  /** Descrição vinda do catálogo (label_pt da chave mais ampla). */
  description: string;
  /** Explicação curta exibida ao passar o mouse na funcionalidade. */
  tooltip: string;
  /** Escopos disponíveis para escolha, do mais amplo ao mais restrito. */
  options: ScopeValue[];
  /** Quando definido, o combo mostra este escopo e não permite trocá-lo. */
  lockedScope: ScopeValue | null;
  /** Escopo → chave de permissão. Inclui escopos legados fora do trio padrão. */
  keysByScope: Record<string, string>;
  /** Todas as chaves da ação/recurso (usado para revogar). */
  allKeys: string[];
};

export type ScopeResourceGroup = {
  /** Identificador estável do grupo: `modulo.recurso`. */
  id: string;
  module: string;
  resource: string;
  resourceLabel: string;
  rows: ScopeMatrixRow[];
  /** União dos escopos disponíveis no recurso, do mais amplo ao mais restrito. */
  options: ScopeValue[];
};

function isScopeValue(scope: string): scope is ScopeValue {
  return scope === "own" || scope === "team" || scope === "workspace";
}

/** "task_queues" → "Task queues"; "marketing.landing_pages" → "Landing pages". */
export function prettyResource(resource: string): string {
  const last = resource.split(".").pop() ?? resource;
  const mapped = RESOURCE_LABELS_PT[resource] ?? RESOURCE_LABELS_PT[last];
  if (mapped) return mapped;
  const words = last.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function actionRank(action: string): number {
  const i = ACTION_ORDER.indexOf(action as (typeof ACTION_ORDER)[number]);
  return i === -1 ? 99 : i;
}

/**
 * Constrói as linhas da matriz (uma por módulo/recurso/funcionalidade).
 * A ordenação é: recurso (alfabética) → ação (ordem canônica).
 */
export function buildScopeMatrixRows(catalog: ScopePermissionRow[]): ScopeMatrixRow[] {
  const byId = new Map<string, ScopePermissionRow[]>();
  for (const p of catalog) {
    const action = permissionMatrixAction(p);
    const id = `${p.module}.${p.resource}.${action}`;
    const arr = byId.get(id) ?? [];
    arr.push({ ...p, action });
    byId.set(id, arr);
  }

  const rows: ScopeMatrixRow[] = [];
  for (const [id, perms] of byId) {
    const first = perms[0];
    const keysByScope: Record<string, string> = {};
    for (const p of perms) keysByScope[p.scope] = p.key;

    const available = SCOPE_PRIORITY.filter((s) => keysByScope[s] !== undefined);
    // Escopos legados (ex.: "org") entram como equivalentes a "Todos".
    const legacy = perms.find((p) => !isScopeValue(p.scope));
    if (legacy && !available.includes("workspace")) {
      available.unshift("workspace");
      keysByScope["workspace"] = legacy.key;
    }

    const fixed = FIXED_SCOPE_BY_ACTION[first.action];
    let options = available;
    let lockedScope: ScopeValue | null = null;
    if (fixed && available.includes(fixed)) {
      options = [fixed];
      lockedScope = fixed;
    } else if (available.length === 1) {
      options = available;
      lockedScope = available[0];
    }

    const widest = available[0];
    const description =
      perms.find((p) => p.scope === widest)?.label_pt ?? first.label_pt ?? first.action;

    rows.push({
      id,
      module: first.module,
      resource: first.resource,
      resourceLabel: prettyResource(first.resource),
      action: first.action,
      actionLabel: ACTION_LABELS_PT[first.action] ?? first.action,
      description,
      tooltip: describeFunctionality(first.action, prettyResource(first.resource)),
      options,
      lockedScope,
      keysByScope,
      allKeys: perms.map((p) => p.key),
    });
  }

  rows.sort(
    (a, b) =>
      a.resource.localeCompare(b.resource) ||
      actionRank(a.action) - actionRank(b.action) ||
      a.action.localeCompare(b.action),
  );
  return rows;
}

/** Escopo mais amplo efetivamente concedido nesta linha, ou null. */
export function effectiveScope(
  row: ScopeMatrixRow,
  grantedKeys: ReadonlySet<string>,
): ScopeValue | null {
  for (const scope of SCOPE_PRIORITY) {
    const key = row.keysByScope[scope];
    if (key && grantedKeys.has(key)) return scope;
  }
  // Chave legada concedida conta como acesso total.
  const legacy = row.allKeys.find((k) => grantedKeys.has(k));
  return legacy ? "workspace" : null;
}

/** Valor atual do combo (escopo ou "sem acesso"). */
export function selectValue(row: ScopeMatrixRow, grantedKeys: ReadonlySet<string>): string {
  return effectiveScope(row, grantedKeys) ?? NONE_VALUE;
}

/**
 * Chaves a conceder/remover para deixar a linha exatamente no escopo pedido.
 * `scope === null` remove todo o acesso da ação/recurso.
 */
export function keysForSelection(
  row: ScopeMatrixRow,
  scope: ScopeValue | null,
): { grant: string[]; revoke: string[] } {
  const target = scope ? row.keysByScope[scope] : undefined;
  return {
    grant: target ? [target] : [],
    revoke: row.allKeys.filter((k) => k !== target),
  };
}

export function scopeSelectLabel(value: string): string {
  if (value === NONE_VALUE) return NONE_LABEL;
  if (value === MIXED_VALUE) return MIXED_LABEL;
  return SCOPE_SELECT_LABELS[value as ScopeValue] ?? value;
}

/** Agrupa linhas da matriz por (módulo, recurso), preservando a ordem já ordenada. */
export function groupRowsByResource(rows: ScopeMatrixRow[]): ScopeResourceGroup[] {
  const map = new Map<string, ScopeResourceGroup>();
  for (const row of rows) {
    const id = `${row.module}.${row.resource}`;
    const existing = map.get(id);
    if (existing) {
      existing.rows.push(row);
    } else {
      map.set(id, {
        id,
        module: row.module,
        resource: row.resource,
        resourceLabel: row.resourceLabel,
        rows: [row],
        options: [],
      });
    }
  }
  const groups = [...map.values()];
  for (const group of groups) {
    const available = new Set<ScopeValue>();
    for (const row of group.rows) {
      for (const opt of row.options) available.add(opt);
    }
    group.options = SCOPE_PRIORITY.filter((s) => available.has(s));
  }
  return groups;
}

/**
 * Resolve qual escopo efetivo uma ação deve receber ao aplicar um escopo em massa
 * no recurso:
 * - `null` revoga tudo;
 * - ações com escopo fixo mantêm seu escopo fixo;
 * - ações que não oferecem o escopo pedido recebem o maior escopo disponível abaixo dele
 *   (ou `null` se não houver escopo igual ou inferior, evitando elevar acesso).
 */
export function resolveScopeForRow(
  row: ScopeMatrixRow,
  requested: ScopeValue | null,
): ScopeValue | null {
  if (requested === null) return null;
  if (row.lockedScope !== null) return row.lockedScope;
  if (row.options.includes(requested)) return requested;
  const idx = SCOPE_PRIORITY.indexOf(requested);
  for (let i = idx + 1; i < SCOPE_PRIORITY.length; i += 1) {
    const candidate = SCOPE_PRIORITY[i];
    if (candidate && row.options.includes(candidate)) return candidate;
  }
  return null;
}

/**
 * Valor exibido no combo em massa do recurso para um cargo:
 * - `NONE_VALUE` quando nenhuma ação do recurso está concedida;
 * - um `ScopeValue` comum quando todas as ações refletem aquele escopo;
 * - `MIXED_VALUE` ("Misto") quando há combinação diferente entre ações.
 */
export function resourceSelectValue(
  rows: ScopeMatrixRow[],
  grantedKeys: ReadonlySet<string>,
): string {
  if (rows.length === 0) return NONE_VALUE;
  const actuals = rows.map((row) => effectiveScope(row, grantedKeys));
  if (actuals.every((s) => s === null)) return NONE_VALUE;

  const available = new Set<ScopeValue>();
  for (const row of rows) {
    for (const opt of row.options) available.add(opt);
  }
  const candidates = SCOPE_PRIORITY.filter((s) => available.has(s));
  for (const candidate of candidates) {
    if (rows.every((row, idx) => resolveScopeForRow(row, candidate) === actuals[idx])) {
      return candidate;
    }
  }
  return MIXED_VALUE;
}

/**
 * Chaves a conceder e remover ao aplicar um escopo em massa em todas as ações
 * de um recurso, respeitando `lockedScope` e `options` de cada linha.
 */
export function keysForResourceSelection(
  rows: ScopeMatrixRow[],
  scope: ScopeValue | null,
): { grant: string[]; revoke: string[] } {
  const grantSet = new Set<string>();
  const revokeSet = new Set<string>();
  for (const row of rows) {
    const target = resolveScopeForRow(row, scope);
    const { grant, revoke } = keysForSelection(row, target);
    for (const k of grant) grantSet.add(k);
    for (const k of revoke) revokeSet.add(k);
  }
  for (const k of grantSet) revokeSet.delete(k);
  return {
    grant: [...grantSet],
    revoke: [...revokeSet],
  };
}

const SCOPE_HINT =
  "O escopo escolhido define quais: os próprios, os da equipe ou todos do workspace.";

/** Texto curto (PT-BR) explicando o que a funcionalidade libera no recurso. */
export function describeFunctionality(action: string, resourceLabel: string): string {
  const r = resourceLabel.toLowerCase();
  switch (action) {
    case "view":
      return `Permite visualizar registros de ${r} em listas, fichas e relatórios. ${SCOPE_HINT}`;
    case "create":
      return `Permite cadastrar novos registros de ${r}. O escopo é fixo: o registro nasce vinculado a quem o cria.`;
    case "create_without_contract":
      return "Permite criar serviço sem contrato, com justificativa e acesso de criação e leitura. Não gera cobranças ou pagamentos automaticamente.";
    case "start_without_contract":
      return "Permite iniciar serviço sem contrato, com data real, justificativa e acesso à execução e edição do registro. Não libera faturamento ou pagamentos.";
    case "associate_contract":
      return "Permite vincular internamente um serviço avulso a um contrato visível, com justificativa e histórico. Preserva execução, assinatura e financeiro manual; exige também leitura e edição do serviço.";
    case "reconcile_contract":
      return "Permite associar um lançamento manual existente a um contrato visível, com justificativa. Exige leitura e edição do lançamento, preserva valores e baixas e bloqueia geração automática no contrato para evitar duplicidade.";
    case "update":
      return `Permite alterar registros de ${r}. ${SCOPE_HINT}`;
    case "delete":
      return `Permite excluir registros de ${r}. ${SCOPE_HINT}`;
    case "export":
      return `Permite exportar registros de ${r}. O escopo é fixo: exporta apenas o que a pessoa já consegue ver.`;
    case "approve":
      return `Permite aprovar ou recusar itens de ${r} pendentes de aprovação, da equipe ou de todo o workspace.`;
    case "assign":
      return `Permite trocar o responsável por registros de ${r}. Existe somente no escopo do workspace.`;
    case "manage":
      return `Acesso total a ${r}: inclui todas as ações, inclusive editar e excluir registros de outros usuários. Para limitar ao responsável, use Exibir/Criar/Editar/Excluir com escopo próprio.`;
    default:
      return `Permissão "${action}" sobre ${r}.`;
  }
}
