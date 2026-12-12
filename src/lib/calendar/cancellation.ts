/** Google IDs are base32hex; only the timestamp suffix identifies an instance. */
export function calendarMasterId(id: string): string | null {
  const match = /^([a-v0-9]+)_\d{8}(?:T\d{6}Z)?$/.exec(id);
  return match?.[1] ?? null;
}
export function calendarCancellationFilter(id: string): string {
  if (!/^[a-v0-9]+(?:_\d{8}(?:T\d{6}Z)?)?$/.test(id))
    throw new Error("Identificador de evento inválido.");
  // A cancelled exception must never cancel its still-live siblings.
  return calendarMasterId(id)
    ? `provider_event_id.eq.${id}`
    : `provider_event_id.eq.${id},recurring_event_id.eq.${id},provider_event_id.like.${id}\\_%`;
}
export function isConfirmedCalendarAbsence(
  calendarStatus: number,
  eventStatus: number,
  status?: string,
) {
  return (
    calendarStatus === 200 &&
    (eventStatus === 404 || eventStatus === 410 || (eventStatus === 200 && status === "cancelled"))
  );
}
