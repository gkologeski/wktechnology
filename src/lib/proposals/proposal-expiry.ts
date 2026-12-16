const PROPOSAL_TIME_ZONE = "America/Sao_Paulo";

/** Dia civil gravado pela proposta. O seletor salva YYYY-MM-DD como meia-noite UTC. */
export function proposalExpiryDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function saoPauloDay(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PROPOSAL_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** A validade inclui todo o dia escolhido no calendário de São Paulo. */
export function isProposalExpired(
  value: string | null | undefined,
  now: Date = new Date(),
): boolean {
  const expiryDay = proposalExpiryDay(value);
  return expiryDay !== null && expiryDay < saoPauloDay(now);
}

export function formatProposalExpiry(value: string | null | undefined): string {
  const expiryDay = proposalExpiryDay(value);
  if (!expiryDay) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(`${expiryDay}T00:00:00.000Z`));
}
