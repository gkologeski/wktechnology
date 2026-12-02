import type { FieldMode, FieldRulesMap } from "./field-rules.functions";
import { SALES_TABLE_RESOURCES, type SalesTable } from "./sales-resources";
import { SHARED_FIELD_DEPENDENCIES, SHARED_FIELD_RESOURCES } from "./shared-field-catalog";

export const HIDDEN_BY_PERMISSION_LABEL = "Oculto pela sua permissão";

const MODE_RANK: Record<FieldMode, number> = {
  readonly: 1,
  masked: 2,
  hidden: 3,
};

function strictestMode(a: FieldMode | null, b: FieldMode | null): FieldMode | null {
  if (!a) return b;
  if (!b) return a;
  return MODE_RANK[b] > MODE_RANK[a] ? b : a;
}

export function fieldResourceForTable(table: string): string | null {
  if (Object.hasOwn(SHARED_FIELD_RESOURCES, table)) {
    return SHARED_FIELD_RESOURCES[table as keyof typeof SHARED_FIELD_RESOURCES];
  }
  if (Object.hasOwn(SALES_TABLE_RESOURCES, table)) {
    return SALES_TABLE_RESOURCES[table as SalesTable];
  }
  return null;
}

/**
 * Resolve o modo efetivo de um campo de uma tabela considerando também colunas
 * derivadas/dependentes (ex.: `contacts.whatsapp_e164` herda restrição de
 * `phone` ou `mobile_phone`, igual à visão `shared_fields_contacts` no banco).
 */
export function effectiveFieldMode(
  table: string,
  field: string,
  rules: FieldRulesMap | undefined,
  isPrivileged: boolean,
): FieldMode | null {
  if (isPrivileged || !rules) return null;
  const resource = fieldResourceForTable(table);
  if (!resource) return null;
  const bucket = rules[resource];
  if (!bucket) return null;

  let mode: FieldMode | null = (bucket[field] as FieldMode | undefined) ?? null;

  if (Object.hasOwn(SHARED_FIELD_DEPENDENCIES, table)) {
    const depsMap = SHARED_FIELD_DEPENDENCIES[
      table as keyof typeof SHARED_FIELD_DEPENDENCIES
    ] as Record<string, readonly string[] | null>;
    const deps = depsMap[field];
    if (deps === null) {
      for (const m of Object.values(bucket)) {
        mode = strictestMode(mode, m);
      }
    } else if (Array.isArray(deps)) {
      for (const dep of deps) {
        mode = strictestMode(mode, (bucket[dep] as FieldMode | undefined) ?? null);
      }
    }
  }

  return mode;
}

export function isFieldHiddenByPermission(mode: FieldMode | null): boolean {
  return mode === "hidden" || mode === "masked";
}
