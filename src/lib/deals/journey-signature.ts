/** Commercial display only: never replaces the TechHire execution/signature gate. */
export function journeySignatureReason(context: {
  reason: string | null;
  journey_reason?: string | null;
}): string | null {
  return context.journey_reason === undefined ? context.reason : context.journey_reason;
}
