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
        const capture = process.env.P2_CAPTURE_ONLY === "1" ? request.clone() : null;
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
          const { retain } = await import("@/lib/migration/retain.server");
          const raw = await capture.text();
          return retain(
            "whatsapp",
            process.env.P2_WHATSAPP_RESOURCE ?? "",
            deliveryId,
            JSON.stringify({ event, id: deliveryId, raw }),
          );
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { processEvent, processPending } =
          await import("@/lib/whatsapp/webhook-processor.server");
        const admin = supabaseAdmin as any;

        const { error: insErr } = await admin
          .from("whatsapp_webhook_events")
          .upsert(
            { delivery_id: deliveryId, event, payload },
            { onConflict: "delivery_id", ignoreDuplicates: true },
          );
        if (insErr) {
          console.error("[whatsapp-webhook] falha ao gravar", insErr.message);
          return new Response("storage error", { status: 500 });
        }
        const { data: row, error: selErr } = await admin
          .from("whatsapp_webhook_events")
          .select("id, event, payload, attempts, processed_at")
          .eq("delivery_id", deliveryId)
          .single();
        if (selErr || !row) return new Response("storage error", { status: 500 });

        // Migração P2: com a barreira de escrita ativa a entrada fica gravada
        // (deduplicada) e o processamento é retomado depois, sem automações agora.
        if (!(await inlineProcessingAllowed(supabaseAdmin)))
          return new Response("ok", { status: 200 });

        if (!row.processed_at) await processEvent(admin, row);
        // Recuperação de pendências antigas (limitada para caber no prazo).
        await processPending(admin, 5).catch(() => {});
        const { processPendingInboundMedia } = await import("@/lib/whatsapp/inbound-media.server");
        await processPendingInboundMedia(admin, 2).catch(() => {});
        // Recebimento durável garantido; pendências são retomadas depois.
        return new Response("ok", { status: 200 });
      },
    },
  },
});
