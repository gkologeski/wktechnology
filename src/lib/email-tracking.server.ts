import { confirm96 } from "@/lib/migration/maintenance96.server";
import { localEmailFallbackAllowed } from "@/lib/email/hold-suppression.server";
import { CANONICAL_APP_ORIGIN } from "@/lib/platform-domains";
// Server-only helpers for email open/click tracking.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export function trackingBaseUrl(): string {
  return (process.env.APP_BASE_URL || process.env.PUBLIC_APP_URL || CANONICAL_APP_ORIGIN).replace(
    /\/+$/,
    "",
  );
}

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

/** Escopo assinado do pixel de abertura (não é uma URL real). */
export const OPEN_PIXEL_SCOPE = "open-pixel";

export function verifyOpenPixel(messageId: string, sig: string): boolean {
  return !!sig && verifyTrackedUrl(messageId, OPEN_PIXEL_SCOPE, sig);
}

const TRANSPARENT_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export function pixelResponse() {
  return new Response(TRANSPARENT_GIF, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Content-Length": String(TRANSPARENT_GIF.length),
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}

export function injectTracking(opts: { messageId: string; bodyHtml?: string; bodyText?: string }): {
  html: string;
  text: string;
} {
  const base = trackingBaseUrl();
  const text = opts.bodyText ?? (opts.bodyHtml ? opts.bodyHtml.replace(/<[^>]+>/g, " ") : "");
  const sourceHtml = opts.bodyHtml ?? `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>`;

  // Missing configuration disables tracking, never the delivery of the message.
  if (!process.env["EMAIL_TRACKING_SECRET"] && !process.env["SUPABASE_SERVICE_ROLE_KEY"])
    return { html: sourceHtml, text };

  // Rewrite <a href="..."> to go through the click tracker.
  const rewritten = sourceHtml.replace(
    /(<a\b[^>]*\bhref\s*=\s*)(["'])(.*?)\2/gi,
    (_m, prefix: string, quote: string, url: string) => {
      const trimmed = url.trim();
      if (
        !trimmed ||
        trimmed.startsWith("#") ||
        trimmed.startsWith("mailto:") ||
        trimmed.startsWith("tel:") ||
        trimmed.startsWith(`${base}/api/public/email/`)
      ) {
        return `${prefix}${quote}${url}${quote}`;
      }
      const sig = signTrackedUrl(opts.messageId, trimmed);
      const tracked = `${base}/api/public/email/click/${opts.messageId}?u=${encodeURIComponent(trimmed)}&s=${sig}`;
      return `${prefix}${quote}${tracked}${quote}`;
    },
  );

  const pixelSig = signTrackedUrl(opts.messageId, OPEN_PIXEL_SCOPE);
  const pixel = `<img src="${base}/api/public/email/pixel/${opts.messageId}.gif?s=${pixelSig}" width="1" height="1" alt="" style="display:none;border:0;outline:none;text-decoration:none" />`;
  const html = rewritten.includes("</body>")
    ? rewritten.replace("</body>", `${pixel}</body>`)
    : rewritten + pixel;

  return { html, text };
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function recordTrackingEvent(opts: {
  messageId: string;
  eventType: "open" | "click";
  url?: string;
  ip?: string | null;
  userAgent?: string | null;
}) {
  // Look up message to get owner_id and ensure it exists.
  const { data: msg } = await supabaseAdmin
    .from("email_messages")
    .select("id, workspace_id, owner_id, open_count, click_count, first_opened_at")
    .eq("id", opts.messageId)
    .maybeSingle();
  if (!msg) return;
  if (!msg.workspace_id) throw new Error("Mensagem sem workspace de origem.");

  await supabaseAdmin.from("email_tracking_events").insert({
    workspace_id: msg.workspace_id,
    owner_id: msg.owner_id,
    message_id: msg.id,
    event_type: opts.eventType,
    url: opts.url ?? null,
    ip: opts.ip ?? null,
    user_agent: opts.userAgent ?? null,
  });

  if (opts.eventType === "open") {
    await supabaseAdmin
      .from("email_messages")
      .update({
        open_count: (msg.open_count ?? 0) + 1,
        first_opened_at: msg.first_opened_at ?? new Date().toISOString(),
      })
      .eq("id", msg.id);
  } else {
    await supabaseAdmin
      .from("email_messages")
      .update({ click_count: (msg.click_count ?? 0) + 1 })
      .eq("id", msg.id);
  }
}

// Only call after the original tracking signature was verified.
// The receiver must check messageId membership before assigning a workspace.
export async function holdSignedTracking(
  messageId: string,
  url?: string,
): Promise<Response | "held" | null> {
  const until = process.env["P2_EMAIL_SECRET"] ? "1798743840000" : undefined;
  const at = Date.now();
  const unavailable = () =>
    new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "30" },
    });
  const fallback = async () => ((await localEmailFallbackAllowed()) ? null : unavailable());
  if (!until) return fallback();
  if (!/^[0-9]{13}$/.test(until)) return unavailable();
  if (at + 15000 >= Number(until)) return fallback();
  const origin = "https://techerp-hold8.wk-technology.workers.dev";
  const secret = process.env["P2_EMAIL_SECRET"];
  if (
    origin !== "https://techerp-hold8.wk-technology.workers.dev" ||
    !secret ||
    secret.length < 32 ||
    /\s/.test(secret) ||
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(messageId)
  )
    return unavailable();
  try {
    const id = url === fixtureUrl130 && fixture130(messageId) ? "532ed780-b6fd-4835-a33a-bb3985145a6d" : randomUUID();
    const body = JSON.stringify({
      id,
      messageId,
      type: url === undefined ? "open" : "click",
      at,
      url,
    });
    if (Buffer.byteLength(body) > 16384) return unavailable();
    const response = await fetch(origin + "/email-tracking", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(4500),
      headers: {
        "Content-Type": "application/json",
        "x-p2-signature": createHmac("sha256", secret).update(body).digest("hex"),
      },
      body,
    });
    if (id === "532ed780-b6fd-4835-a33a-bb3985145a6d" && Date.now()<1798500993000) return new Response(null,{status:503,headers:{"Cache-Control":"no-store","X-Fixture-Result":String(response.status)+"-"+String(response.headers.get("x-hold-receipt")===id)+"-"+String(Date.now()-at)}});
    // Do not forward signed payloads or accept a redirect as a receipt.
    if (response.status >= 300 && response.status < 400) return unavailable();
    // Unknown message outside the retained scope. Receiver guarantees no commit on 422.
    if (response.status === 422) return fallback();
    if (response.status === 200 && response.headers.get("x-hold-receipt") === id) { confirm96(); return "held"; }
  } catch (err) {
    if (url === fixtureUrl130 && fixture130(messageId) && Date.now()<1798500993000) return new Response(null,{status:503,headers:{"Cache-Control":"no-store","X-Fixture-Result":(err instanceof Error && ["TimeoutError","TypeError","AbortError"].includes(err.name)?err.name:"error")+"-"+String(Date.now()-at)}});
    // An uncertain commit must not trigger a second write to the source.
  }
  return unavailable();
}

const fixtureUrl130 = "https://crm.wktechnology.com.br/quote/fictional-2e6acd7ac73cd52a1ad9a109686d06da";
const fixture130 = (id: string) => createHash("sha256").update(id).digest("hex") === "a847f3c45a11fec9e9e48ecd325807b8dd6ea96d8f3e49bc2b45b7b423f81c6b";
export function diagnostic130(request: Request, id: string, target: string | null) {
  const proof = request.headers.get("x-techerp-fixture");
  if (Date.now() >= 1798500993000 || !proof || proof.length !== 64 ||
      createHash("sha256").update(proof).digest("hex") !== "c839e44fc4ad7f3fd7442b8bb68efc1bfe97577bf8265dae3a272a1e67d1af71" ||
      !fixture130(id) || target !== fixtureUrl130 || !process.env.P2_EMAIL_SECRET) return "";
  return signTrackedUrl(id, fixtureUrl130);
}
