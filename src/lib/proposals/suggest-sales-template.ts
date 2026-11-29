import { tryParseVisualDesign } from "./visual-design";

type SalesTemplateCandidate = {
  id: string;
  services: readonly string[];
  layout_kind: "rich_text" | "visual";
  design_json: unknown;
};

function usable(template: SalesTemplateCandidate): boolean {
  return template.layout_kind !== "visual" || tryParseVisualDesign(template.design_json) !== null;
}

/** Receives only the catalogue already authorized for the current sale. */
export function suggestSalesTemplate<T extends SalesTemplateCandidate>(
  templates: readonly T[],
  serviceIds: readonly string[],
): T | null {
  const requested = new Set(serviceIds);
  let best: T | null = null;
  let bestCoverage = 0;
  let bestUnrelated = 0;
  for (const template of templates) {
    if (!usable(template)) continue;
    const linked = new Set(template.services);
    const coverage = [...linked].filter((id) => requested.has(id)).length;
    if (!coverage) continue;
    const unrelated = linked.size - coverage;
    const visual = template.layout_kind === "visual";
    const bestVisual = best?.layout_kind === "visual";
    if (
      best === null ||
      coverage > bestCoverage ||
      (coverage === bestCoverage &&
        (unrelated < bestUnrelated ||
          (unrelated === bestUnrelated &&
            ((visual && !bestVisual) || (visual === bestVisual && template.id < best.id)))))
    ) {
      best = template;
      bestCoverage = coverage;
      bestUnrelated = unrelated;
    }
  }
  return best;
}

/** Keep the existing catalogue order when no service has a matching model. */
export function firstUsableSalesTemplate<T extends SalesTemplateCandidate>(
  templates: readonly T[],
): T | null {
  return templates.find(usable) ?? null;
}
