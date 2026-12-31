import { captureOnly96, confirm96 } from "@/lib/migration/maintenance96.server";
// Somente servidor. Habilitar em janela de manutenção com os envios já suspensos.
import { Buffer } from "node:buffer";
import { inlineProcessingAllowed } from "@/lib/migration/write-barrier.server";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

type Event =
  | { kind: "historical"; token: string; confirm: boolean }
  | { kind: "campaign"; token: string }
  | {
      kind: "terminal";
      recipient: string;
      reason: "bounce" | "complaint" | "unsubscribe" | "resubscribed_review";
      messageId?: string | null;
      eventId?: string | null;
    };
const endpoint = "https://techerp-hold8.wk-technology.workers.dev/email-suppression";
function invalid(): never {
  throw new Error("Confirmation unavailable");
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

// Server-owned, explicit project binding; absence never widens retention scope.
export function configuredLegacyProject(): string {
  const expected = process.env["TECHERP_LEGACY_PROJECT_ID"];
  if (!expected || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(expected)) invalid();
  return expected;
}

// A retenção confirmada independe do banco. Só o retorno à origem exige a barreira aberta.
export async function localEmailFallbackAllowed(): Promise<boolean> {
  if (captureOnly96()) return false;
  const capture = process.env.P2_CAPTURE_ONLY;
  if (capture !== undefined && capture !== "0") return false;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return await inlineProcessingAllowed(supabaseAdmin);
  } catch {
    return false;
  }
}

export function suppressionMode() {
  const mode = process.env["P2_SUPPRESSION_MODE"];
  if (mode === "off" || (mode === undefined && process.env["P2_SUPPRESSION_SECRET"] === undefined))
    return "off";
  if (mode !== "hold") invalid();
  return mode;
}
function activeConfig() {
  const s = process.env["P2_SUPPRESSION_SECRET"];
  if (!s || s.length > 4096) invalid();
  let c;
  try {
    c = JSON.parse(s);
  } catch {
    invalid();
  }
  if (
    !c ||
    c.project !== configuredLegacyProject() ||
    typeof c.key !== "string" ||
    !/^[a-f0-9]{84}$/.test(c.key) ||
    (c.until !== Date.parse("2026-12-30T19:04:00Z") &&
      c.until !== Date.parse("2026-12-31T19:04:00Z") &&
      c.until !== Date.parse("2027-01-01T19:04:00Z") &&
      !(
        Number.isSafeInteger(c.until) &&
        String(c.until) === process.env.TECHERP_EMAIL_UNTIL_MS &&
        c.until > 1798830240000 &&
        c.until <= 1801422240000
      )) ||
    Date.now() + 5000 >= c.until ||
    !Array.isArray(c.links) ||
    c.links.length !== 18 ||
    c.links.some(
      (e: unknown) =>
        !Array.isArray(e) ||
        e.length !== 2 ||
        e.some((x) => typeof x !== "string" || !/^[a-f0-9]{64}$/.test(x)),
    ) ||
    new Set(c.links.flat()).size !== 36
  )
    invalid();
  return c as { key: string; links: [string, string][] };
}
/** O cron exige um modo explícito e só registra a pausa com configuração vigente. */
export function campaignHoldActive(): boolean {
  if (process.env["P2_SUPPRESSION_MODE"] === undefined) invalid();
  if (suppressionMode() === "off") return false;
  activeConfig();
  return true;
}

export async function retainSuppression(event: Event): Promise<boolean> {
  if (suppressionMode() === "off") {
    if (!(await localEmailFallbackAllowed())) invalid();
    return false;
  }
  const { key, links } = activeConfig();
  const sign = (s: string) => createHmac("sha256", key).update(s).digest("hex");
  let packet;
  if (event.kind === "historical") {
    if (!/^[0-9a-f]{64}$/.test(event.token)) invalid();
    const lookup = sign("v1.lookup." + hash("v1.link." + event.token));
    const matches = links.filter(([id]) => timingSafeEqual(Buffer.from(id), Buffer.from(lookup)));
    if (matches.length !== 1) invalid();
    if (!event.confirm) {
      confirm96();
      return true;
    }
    packet = {
      kind: "terminal",
      id: sign("v1.legacy." + lookup),
      ref: matches[0][1],
      reason: "unsubscribe",
    };
  } else if (event.kind === "campaign") {
    if (!/^[0-9a-f]{32}$/.test(event.token)) invalid();
    const ref = hash(JSON.stringify(["campaign", event.token]));
    packet = { kind: event.kind, id: ref, ref, reason: "unsubscribe" };
  } else {
    if (
      typeof event.eventId !== "string" ||
      !event.eventId ||
      typeof event.recipient !== "string" ||
      !event.recipient ||
      (event.messageId != null && (typeof event.messageId !== "string" || !event.messageId))
    )
      invalid();
    const ref = sign(
      "v1.terminal." +
        hash(JSON.stringify(["terminal", event.messageId ?? null, event.recipient.toLowerCase()])),
    );
    packet = {
      kind: event.kind,
      id: hash(JSON.stringify(["terminal", event.eventId])),
      ref,
      reason: event.reason,
    };
  }
  const body = JSON.stringify(packet);
  const ts = String(Date.now());
  const mac = sign("v1.request." + ts + "." + body);
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(4500),
      headers: { "content-type": "application/json", "x-p2-time": ts, "x-p2-proof": mac },
      body,
    });
  } catch {
    invalid();
  }
  const proof = response.headers.get("x-p2-commit") ?? "";
  if (
    response.status !== 200 ||
    !/^[a-f0-9]{64}$/.test(proof) ||
    !timingSafeEqual(Buffer.from(proof), Buffer.from(sign("v1.committed." + mac)))
  )
    invalid();
  confirm96();
  return true;
}

export async function handleHistorical(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  const reply = (status: number, body: object) => Response.json(body, { status, headers });
  try {
    if (
      request.method !== "POST" ||
      new URL(request.url).search ||
      request.headers.get("content-type") !== "application/json" ||
      (request.headers.has("origin") &&
        request.headers.get("origin") !== new URL(request.url).origin) ||
      !request.body
    )
      return reply(400, {});
    const reader = request.body.getReader(),
      parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((total += value.length) > 240) {
        await reader.cancel();
        return reply(413, {});
      }
      parts.push(value);
    }
    const x = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)));
    if (
      !x ||
      Object.keys(x).sort().join(",") !== "confirm,token" ||
      typeof x.confirm !== "boolean" ||
      typeof x.token !== "string" ||
      !/^[0-9a-f]{64}$/.test(x.token)
    )
      return reply(400, {});
    const held = await retainSuppression({
      kind: "historical",
      token: x.token,
      confirm: x.confirm,
    });
    if (!held) return reply(200, { mode: "off" });
    return reply(200, x.confirm ? { success: true } : { valid: true });
  } catch {
    return reply(503, { success: false });
  }
}
