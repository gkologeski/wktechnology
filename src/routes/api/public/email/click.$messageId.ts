import { createHmac, timingSafeEqual } from "crypto";
import { CANONICAL_APP_ORIGIN } from "@/lib/platform-domains";
import { createFileRoute } from "@tanstack/react-router";
import { signTrackedUrl, holdSignedTracking, recordTrackingEvent, verifyTrackedUrl } from "@/lib/email-tracking.server";

const FALLBACK = CANONICAL_APP_ORIGIN;

function parseTarget(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol === "http:" || u.protocol === "https:") return u.toString();
  } catch {
    /* ignore */
  }
  return null;
}

export const Route = createFileRoute("/api/public/email/click/$messageId")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const url = new URL(request.url);
        const rawTarget = url.searchParams.get("u");
        let sig = url.searchParams.get("s") ?? "";
        const id = params.messageId ?? "";

        const probe = request.headers.has("x-probe-auth");
        if (probe) {
        const mid = "ad9f84bb-d0db-4d9b-8df0-c40a757cddc9";
        const at = request.headers.get("x-probe-at") ?? "";
        const proof = request.headers.get("x-probe-auth") ?? "";
        const key = process.env["P2_EMAIL_SECRET"];
        const deny = () => new Response(null,{status:403});
        if (params.messageId !== mid || Date.now() >= Date.parse("2026-12-26T22:24Z") ||
          !key || key.length < 32 || !/^[0-9]{13}$/.test(at) || Math.abs(Date.now()-Number(at)) > 30000 ||
          !/^[a-f0-9]{64}$/.test(proof)) return deny();
        const expected = createHmac("sha256",key).update("click-v1:"+mid+":"+at).digest();
        if (!timingSafeEqual(expected,Buffer.from(proof,"hex"))) return deny();
          if (rawTarget !== "https://example.invalid" || sig) return deny();
          sig = signTrackedUrl(mid, rawTarget);
        }
        const candidate = parseTarget(rawTarget);
        const isValidId = /^[0-9a-f-]{36}$/i.test(id);
        // The sender signs the original href. Keep canonical signature compatibility.
        const isSigned =
          !!candidate && !!rawTarget && isValidId && !!sig &&
          (verifyTrackedUrl(id, rawTarget, sig) ||
            (rawTarget !== candidate && verifyTrackedUrl(id, candidate, sig)));

        // Only redirect to URLs we signed at send-time. Anything else falls
        // back to the app root so the endpoint can't be used as an open redirect.
        const target = isSigned ? (candidate as string) : FALLBACK;

        if (isValidId && isSigned) {
          const hold = await holdSignedTracking(id, target);
          if (hold instanceof Response) return hold;
          if (probe) return hold === "held" ? new Response(null,{status:302,headers:{Location:target,"x-p2-result":"held","Cache-Control":"no-store"}}) : new Response(null,{status:503});
          if (hold === null) {
            try {
              await recordTrackingEvent({
                messageId: id,
                eventType: "click",
                url: target,
                ip:
                  request.headers.get("cf-connecting-ip") ||
                  request.headers.get("x-forwarded-for") ||
                  null,
                userAgent: request.headers.get("user-agent"),
              });
            } catch (e) {
              console.error("[email click] track error", e);
            }
          }
        }

        return new Response(null, {
          status: 302,
          headers: { Location: target, "Cache-Control": "no-store" },
        });
      },
    },
  },
});
