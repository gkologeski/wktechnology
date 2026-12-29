import { createHmac, timingSafeEqual } from "crypto";
function trackingSecret(): string {
  const secret = process.env["EMAIL_TRACKING_SECRET"] || process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!secret) throw new Error("Rastreamento de e-mail não configurado");
  return secret;
}

export function signTrackedUrl(messageId: string, url: string): string {
  return createHmac("sha256", trackingSecret())
    .update(`${messageId}:${url}`)
    .digest("hex")
    .slice(0, 32);
}

export function verifyTrackedUrl(messageId: string, url: string, sig: string): boolean {
  try {
    const expected = signTrackedUrl(messageId, url);
    if (sig.length !== expected.length) return false;
    return timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}
