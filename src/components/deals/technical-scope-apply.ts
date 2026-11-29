import {
  parseProposalServiceScope,
  type ProposalServiceScope,
} from "@/lib/proposals/proposal-service-scope";
import type {
  DealTechnicalScopeRequest,
  TechnicalScopeSource,
} from "@/lib/deals/technical-scope-types";

/** Stable item and source identities only: labels and catalogue IDs never substitute for a line ID. */
export function applyTechnicalScopeResponse(
  current: ProposalServiceScope,
  request: DealTechnicalScopeRequest,
  source: TechnicalScopeSource,
): ProposalServiceScope {
  if (
    request.status !== "ready" ||
    !request.capabilities.canApply ||
    request.dealId !== source.dealId ||
    (request.quoteId ?? null) !== (source.quoteId ?? null) ||
    (request.proposalId !== null && request.proposalId !== source.proposalId)
  )
    throw new Error("A resposta não está disponível para esta origem de proposta.");
  const response = parseProposalServiceScope(request.responseScope);
  if (!response || response.services.length !== current.services.length)
    throw new Error(
      "Os itens da proposta mudaram. Solicite um escopo compatível com os itens atuais.",
    );
  const indexed = new Map(response.services.map((item) => [item.id, item]));
  const services = current.services.map((item) => {
    const answer = indexed.get(item.id);
    if (
      !answer ||
      item.origin !== answer.origin ||
      item.service_catalog_id !== answer.service_catalog_id ||
      item.serviceType !== answer.serviceType ||
      item.modality !== answer.modality
    )
      throw new Error(
        "O vínculo ou a família de um item mudou. Confira a origem antes de usar a resposta.",
      );
    return {
      ...item,
      answers: answer.answers,
      freeNotes: answer.freeNotes,
      modalityNotes: answer.modalityNotes,
    };
  });
  return { ...current, general: response.general, services };
}
