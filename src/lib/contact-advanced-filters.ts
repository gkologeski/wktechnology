import { z } from "zod";
import {
  isAllowedFilter,
  MAX_AUDIENCE_GROUPS,
  MAX_FILTERS_PER_GROUP,
  type FilterFieldCatalog,
} from "./whatsapp/campaign-audience";

const filterSchema = z
  .object({
    entity: z.enum(["contacts", "companies", "leads", "deals"]).optional(),
    column: z.string().min(1).max(80),
    op: z.enum(["eq", "neq", "ilike", "not_ilike", "gte", "lte", "is_null", "is_not_null"]),
    value: z.string().max(200),
    values: z.array(z.string().max(100)).max(20).optional(),
  })
  .strict();

export const contactAdvancedSchema = z
  .object({
    groups: z
      .array(
        z
          .object({
            logic: z.enum(["and", "or"]),
            filters: z.array(filterSchema).min(1).max(MAX_FILTERS_PER_GROUP),
          })
          .strict(),
      )
      .max(MAX_AUDIENCE_GROUPS),
    groupsLogic: z.enum(["and", "or"]),
  })
  .strict();
export type ContactAdvancedFilters = z.infer<typeof contactAdvancedSchema>;
export const EMPTY_CONTACT_ADVANCED: ContactAdvancedFilters = { groups: [], groupsLogic: "or" };
export const CONTACT_ADVANCED_LIMIT = 5000;

/** Invalid URL input never silently turns into an unfiltered list. */
export function parseContactAdvanced(raw: string): ContactAdvancedFilters {
  if (!raw) return EMPTY_CONTACT_ADVANCED;
  try {
    return contactAdvancedSchema.parse(JSON.parse(raw));
  } catch {
    throw new Error("Filtros avançados inválidos. Limpe os filtros e tente novamente.");
  }
}

export function validContactAdvanced(
  input: ContactAdvancedFilters,
  fields: FilterFieldCatalog,
): boolean {
  const parsed = contactAdvancedSchema.safeParse(input);
  return (
    parsed.success &&
    parsed.data.groups.every((g) => g.filters.every((f) => isAllowedFilter("contacts", f, fields)))
  );
}

/** Small caller/RLS reads stay below URI limits, without partial success. */
export async function readContactIdBatches<T>(
  ids: string[],
  read: (batch: string[]) => Promise<T[]>,
): Promise<T[]> {
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += 150) batches.push(ids.slice(i, i + 150));
  const results: T[][] = [];
  for (let i = 0; i < batches.length; i += 6) {
    results.push(...(await Promise.all(batches.slice(i, i + 6).map(read))));
  }
  return results.flat();
}

/** Global stable ordering across small batches; nulls last in both directions. */
export function sortContactFilterRows<T extends { id: string }>(
  rows: T[],
  key: string,
  ascending: boolean,
): T[] {
  const collator = new Intl.Collator("pt-BR");
  return [...rows].sort((a, b) => {
    const av = (a as Record<string, unknown>)[key];
    const bv = (b as Record<string, unknown>)[key];
    if (av == null && bv != null) return 1;
    if (bv == null && av != null) return -1;
    const cmp =
      typeof av === "number" && typeof bv === "number"
        ? av - bv
        : collator.compare(String(av ?? ""), String(bv ?? ""));
    return (ascending ? cmp : -cmp) || a.id.localeCompare(b.id);
  });
}
