/** Janela fixa de suspensão de envios de 23/12/2026 (horário de Brasília). Relógio inválido fecha. */
export function uploadWindowClosed(now: number): boolean {
  return (
    !Number.isFinite(now) ||
    (now >= Date.parse("2026-12-23T17:22:00-03:00") &&
      now < Date.parse("2026-12-23T23:59:00-03:00"))
  );
}

export function checkUploadWindow() {
  if (uploadWindowClosed(Date.now())) {
    throw new Error("Emissão de upload temporariamente suspensa para migração.");
  }
}
