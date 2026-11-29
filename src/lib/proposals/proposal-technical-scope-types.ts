import { z } from "zod";
import type { ProposalServiceScope } from "./proposal-service-scope";

export const proposalTechnicalScopeReferenceSchema = z
  .object({ requestId: z.string().uuid(), responseVersion: z.number().int().positive() })
  .strict();
export const proposalTechnicalScopeCommercialCompletionSchema = z
  .object({ reason: z.string().trim().min(10).max(2000) })
  .strict();
export type ProposalTechnicalScopeReference = z.infer<typeof proposalTechnicalScopeReferenceSchema>;
export type ProposalTechnicalScopeReview = {
  state: "commercial" | "technical" | "requires_review";
  actorName: string;
  authorKind: "commercial" | "technical";
  sourceActorName: string | null;
  requestId: string | null;
  responseVersion: number | null;
  reviewedScope: ProposalServiceScope | null;
  updatedAt: string;
  changedFields: string[];
};

/** Technical fields only. Document wording, pricing and recombined display labels are separate. */
export function technicalScopeProjection(scope: ProposalServiceScope | null | undefined): unknown {
  if (!scope) return null;
  return {
    general: scope.general,
    services: [...scope.services]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(
        ({
          id,
          origin,
          service_catalog_id,
          serviceType,
          modality,
          answers,
          freeNotes,
          modalityNotes,
        }) => ({
          id,
          origin,
          service_catalog_id,
          serviceType,
          modality,
          answers,
          freeNotes,
          modalityNotes,
        }),
      ),
  };
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ":" + stable(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}

export function changedTechnicalScopeFields(
  baseline: ProposalServiceScope | null | undefined,
  candidate: ProposalServiceScope | null | undefined,
): string[] {
  if (stable(technicalScopeProjection(baseline)) === stable(technicalScopeProjection(candidate)))
    return [];
  const fields: string[] = [];
  if (stable(baseline?.general) !== stable(candidate?.general)) fields.push("Escopo técnico geral");
  const a = technicalScopeProjection(baseline) as { services?: unknown } | null;
  const b = technicalScopeProjection(candidate) as { services?: unknown } | null;
  if (stable(a?.services) !== stable(b?.services)) fields.push("Detalhamento técnico dos serviços");
  return fields;
}
