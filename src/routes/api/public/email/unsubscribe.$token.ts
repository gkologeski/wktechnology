// Endpoint público de cancelamento de inscrição.
// GET: confirma e cancela (também aceita POST para clientes "one-click").
import { createFileRoute } from "@tanstack/react-router";
import { recordUnsubscribe } from "@/lib/email-broadcast/engine.server";

function html(body: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"/><title>Cancelar inscrição</title><meta name="viewport" content="width=device-width,initial-scale=1"/><style>body{font-family:system-ui,sans-serif;max-width:520px;margin:64px auto;padding:24px;color:#111}h1{font-size:22px}p{color:#555;line-height:1.5}</style></head><body>${body}</body></html>`,
    {
      status,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/html; charset=utf-8" },
    },
  );
}

export const Route = createFileRoute("/api/public/email/unsubscribe/$token")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const r = await recordUnsubscribe(params.token).catch(() => undefined);
        if (r === undefined)
          return new Response("Não foi possível confirmar. Tente novamente.", {
            status: 503,
            headers: { "Cache-Control": "no-store", "Retry-After": "30" },
          });
        if (!r)
          return html(
            `<h1>Link inválido</h1><p>Este link de cancelamento não é válido ou já expirou.</p>`,
            404,
          );
        return html(`<h1>Pedido recebido</h1><p>Seu pedido de cancelamento foi registrado.</p>`);
      },
      POST: async ({ params, request }) => {
        if (params.token === "transactional") {
          const { handleHistorical } = await import("@/lib/email/hold-suppression.server");
          return handleHistorical(request);
        }
        const r = await recordUnsubscribe(params.token).catch(() => undefined);
        if (r === undefined)
          return new Response("Não foi possível confirmar. Tente novamente.", {
            status: 503,
            headers: { "Cache-Control": "no-store", "Retry-After": "30" },
          });
        if (!r) return new Response("invalid", { status: 404 });
        return new Response("ok");
      },
    },
  },
});
