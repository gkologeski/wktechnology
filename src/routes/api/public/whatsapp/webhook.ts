// Recebe mensagens e avisos de status do WhatsApp pela conexão Lovable.
import { createFileRoute } from "@tanstack/react-router";
import { verifyWebhookRequest } from "@lovable.dev/webhooks-js";
import { inlineProcessingAllowed } from "@/lib/migration/write-barrier.server";

export const Route = createFileRoute("/api/public/whatsapp/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.WHATSAPP_API_KEY;
        if (!secret) return new Response("not configured", { status: 503 });
        const { whatsappHold, retain } = await import("@/lib/migration/retain.server");
        const unavailable = () =>
          new Response("Retention unavailable", { status: 503, headers: { "Retry-After": "30" } });
        let capture: Request | null;
        try {
          capture = whatsappHold() ? request.clone() : null;
        } catch {
          return unavailable();
        }
        let payload: unknown;
        try {
          ({ payload } = await verifyWebhookRequest({
            req: request,
            secret,
            maxBodyBytes: 4 * 1024 * 1024,
          }));
        } catch {
          return new Response("invalid signature", { status: 401 });
        }
        const deliveryId = request.headers.get("x-lovable-delivery")?.trim();
        const event = request.headers.get("x-lovable-event")?.trim();
        if (!deliveryId || !event) return new Response("missing headers", { status: 400 });

        if (capture) {
          const raw = await capture.text();
          return retain(
            "whatsapp",
            process.env.P2_WHATSAPP_RESOURCE ?? "",
            deliveryId,
            JSON.stringify({ event, id: deliveryId, raw }),
          );
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { acceptWebhookDelivery } = await import("@/lib/whatsapp/webhook-processor.server");
        // O verificador já consumiu o corpo. Se a janela abriu durante a
        // autenticação, não reconstruir os bytes nem gravar na origem.
        try {
          if (!(await inlineProcessingAllowed(supabaseAdmin)) || whatsappHold())
            return unavailable();
        } catch {
          return unavailable();
        }
        const refusal = await acceptWebhookDelivery(
          supabaseAdmin,
          { delivery_id: deliveryId, event, payload },
          async () => (await inlineProcessingAllowed(supabaseAdmin)) && !whatsappHold(),
        );
        return refusal ?? new Response("ok", { status: 200 });
      },
    },
  },
});
