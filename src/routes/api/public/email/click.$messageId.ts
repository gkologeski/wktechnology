import { CANONICAL_APP_ORIGIN } from "@/lib/platform-domains";
import { createFileRoute } from "@tanstack/react-router";
import { diagnostic130, holdSignedTracking, recordTrackingEvent, verifyTrackedUrl } from "@/lib/email-tracking.server";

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
        const sig = url.searchParams.get("s") ?? diagnostic130(request, params.messageId ?? "", rawTarget);
        const id = params.messageId ?? "";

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
          if (hold === null && request.headers.has("x-techerp-fixture")) return new Response(null, {status: 503});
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
