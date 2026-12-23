export function checkUploadWindow() {
  const now = Date.now();
  if (!Number.isFinite(now) || (now >= Date.parse("2026-12-23T17:22:00-03:00") &&
      now < Date.parse("2026-12-23T23:59:00-03:00"))) {
    throw new Error("Emissão de upload temporariamente suspensa para migração.");
  }
}
