import { createHmac, timingSafeEqual } from "crypto";
import { signTrackedUrl, OPEN_PIXEL_SCOPE } from "@/lib/email-tracking.server";
import { createFileRoute } from "@tanstack/react-router";
import { pixelResponse, holdSignedTracking, recordTrackingEvent, verifyOpenPixel } from "@/lib/email-tracking.server";

export const Route = createFileRoute("/api/public/email/pixel/$messageId")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const mid = "ad9f84bb-d0db-4d9b-8df0-c40a757cddc9";
        const at = request.headers.get("x-probe-at") ?? "";
        const proof = request.headers.get("x-probe-auth") ?? "";
        const key = process.env["P2_EMAIL_SECRET"];
        const deny = () => new Response(null,{status:403});
        if (params.messageId !== mid + ".gif" || Date.now() >= Date.parse("2026-12-26T22:05Z") ||
          !key || key.length < 32 || !/^[0-9]{13}$/.test(at) || Math.abs(Date.now()-Number(at)) > 30000 ||
          !/^[a-f0-9]{64}$/.test(proof)) return deny();
        const expected = createHmac("sha256",key).update("probe-v1:"+mid+":"+at).digest();
        if (!timingSafeEqual(expected,Buffer.from(proof,"hex"))) return deny();
        if (!verifyOpenPixel(mid,signTrackedUrl(mid,OPEN_PIXEL_SCOPE))) return deny();
        let stage="initial";
        const result = await holdSignedTracking(mid, undefined, (step) => { stage=step; });
        return result === "held" ? new Response(null,{status:204,headers:{"x-p2-result":"held","cache-control":"no-store"}}) : new Response(null,{status:503,headers:{"x-p2-stage":stage}});
      },
      GET: async ({ request, params }) => {
        const raw = params.messageId ?? "";
        const id = raw.replace(/\.gif$/i, "");
        const sig = new URL(request.url).searchParams.get("s") ?? "";
        // Só conta abertura de pixel assinado no envio; IDs adivinhados não alteram contadores.
        if (/^[0-9a-f-]{36}$/i.test(id) && verifyOpenPixel(id, sig)) {
          const hold = await holdSignedTracking(id);
          if (hold instanceof Response) return hold;
          if (hold === null) {
            try {
              await recordTrackingEvent({
                messageId: id,
                eventType: "open",
                ip:
                  request.headers.get("cf-connecting-ip") ||
                  request.headers.get("x-forwarded-for") ||
                  null,
                userAgent: request.headers.get("user-agent"),
              });
            } catch (e) {
              console.error("[email pixel] track error", e);
            }
          }
        }
        return pixelResponse();
      },
    },
  },
});
