import type { TechnicalScopeStatus } from "./technical-scope-types";

export type TechnicalScopeDeadlineState =
  | "pending"
  | "overdue"
  | "met"
  | "late"
  | "closed"
  | "unavailable";
export type TechnicalScopeDeadline = { state: TechnicalScopeDeadlineState; label: string };
export type TechnicalScopeDeadlineInput = {
  status: TechnicalScopeStatus;
  firstResponseDueAt: string;
  deliveryDueAt: string;
  firstRespondedAt: string | null;
  respondedAt?: string | null;
};

/** Display only. Reading or advancing this clock never changes request state or delivery receipts. */
export function technicalScopeDeadlines(request: TechnicalScopeDeadlineInput, now: number) {
  const firstDue = Date.parse(request.firstResponseDueAt);
  const deliveryDue = Date.parse(request.deliveryDueAt);
  const firstResponse = request.firstRespondedAt ? Date.parse(request.firstRespondedAt) : null;
  const closed = request.status === "ready" || request.status === "cancelled";
  let first: TechnicalScopeDeadline;
  if (request.status === "cancelled") first = { state: "closed", label: "Encerrada" };
  else if (firstResponse !== null) {
    first =
      !Number.isFinite(firstResponse) || !Number.isFinite(firstDue)
        ? { state: "unavailable", label: "Registro de resposta indisponível" }
        : firstResponse > firstDue
          ? { state: "late", label: "Primeira resposta após o prazo" }
          : { state: "met", label: "Primeira resposta registrada" };
  } else if (closed) first = { state: "closed", label: "Encerrada" };
  else if (!Number.isFinite(firstDue) || !Number.isFinite(now))
    first = { state: "unavailable", label: "Prazo indisponível" };
  else
    first =
      firstDue <= now
        ? { state: "overdue", label: "Primeira resposta atrasada" }
        : { state: "pending", label: "Aguardando primeira resposta" };

  let delivery: TechnicalScopeDeadline;
  if (request.status === "cancelled")
    delivery = { state: "closed", label: "Solicitação cancelada" };
  else if (request.status === "ready") {
    const responded = request.respondedAt ? Date.parse(request.respondedAt) : null;
    delivery =
      responded !== null &&
      Number.isFinite(responded) &&
      Number.isFinite(deliveryDue) &&
      responded > deliveryDue
        ? { state: "late", label: "Escopo concluído após o prazo" }
        : { state: "closed", label: "Escopo concluído" };
  } else if (!Number.isFinite(deliveryDue) || !Number.isFinite(now))
    delivery = { state: "unavailable", label: "Prazo indisponível" };
  else
    delivery =
      deliveryDue <= now
        ? { state: "overdue", label: "Entrega do escopo atrasada" }
        : { state: "pending", label: "Escopo dentro do prazo" };
  return { first, delivery };
}
