import { createEmailWebhookHandler } from "@lovable.dev/email-js";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/lovable/email/events")({
  server: {
    handlers: {
      POST: ({ request }) => {
        const apiKey = process.env["LOVABLE_API_KEY"];
        if (!apiKey) {
          console.error("Missing required environment variables");
          return Response.json({ error: "Server configuration error" }, { status: 500 });
        }
        const handler = createEmailWebhookHandler({
          apiKey,
          on: {
            "email.resubscribed": async (event) => {
              // Only retain for manual review. Never enable delivery from a webhook.
              await keepNotification(event);
            },
            "email.bounced": async (event) => {
              if (await keepNotification(event)) return;
              const { recordTerminalEmailEvent } = await import("@/lib/email/events-record.server");
              await recordTerminalEmailEvent({
                recipient: event.data.recipient,
                reason: "bounce",
                messageId: event.data.message_id ?? null,
                eventId: event.event_id,
              });
            },
            "email.complaint": async (event) => {
              if (await keepNotification(event)) return;
              const { recordTerminalEmailEvent } = await import("@/lib/email/events-record.server");
              await recordTerminalEmailEvent({
                recipient: event.data.recipient,
                reason: "complaint",
                messageId: event.data.message_id ?? null,
                eventId: event.event_id,
              });
            },
            "email.unsubscribed": async (event) => {
              if (await keepNotification(event)) return;
              const { recordTerminalEmailEvent } = await import("@/lib/email/events-record.server");
              await recordTerminalEmailEvent({
                recipient: event.data.recipient,
                reason: "unsubscribe",
                messageId: event.data.message_id ?? null,
                eventId: event.event_id,
              });
            },
          },
        });
        return handler(request);
      },
    },
  },
});

async function keepNotification(event: {
  type: string;
  project_id: string;
  environment: string;
  event_id: string;
  replay_id?: string;
  data: { event: string; message_id?: string; recipient: string };
}): Promise<boolean> {
  const mode = process.env["P2_SUPPRESSION_MODE"];
  if (
    mode === "off" ||
    (mode === undefined && process.env["P2_SUPPRESSION_SECRET"] === undefined)
  ) {
    const { localEmailFallbackAllowed } = await import("@/lib/email/hold-suppression.server");
    if (!(await localEmailFallbackAllowed())) throw new Error("Confirmation unavailable");
    return false;
  }
  const { configuredLegacyProject } = await import("@/lib/email/hold-suppression.server");
  if (
    event.project_id !== configuredLegacyProject() ||
    event.environment !== "prod" ||
    event.data?.event !== event.type ||
    event.replay_id !== undefined
  )
    throw new Error("Invalid retention scope");
  const kind = new Map<string, "bounce" | "complaint" | "unsubscribe" | "resubscribed_review">([
    ["email.bounced", "bounce"],
    ["email.complaint", "complaint"],
    ["email.unsubscribed", "unsubscribe"],
    ["email.resubscribed", "resubscribed_review"],
  ]).get(event.type);
  if (!kind) throw new Error("Unsupported event");
  const { retainSuppression } = await import("@/lib/email/hold-suppression.server");
  return retainSuppression({
    kind: "terminal",
    eventId: event.event_id,
    reason: kind,
    messageId: event.data.message_id ?? null,
    recipient: event.data.recipient,
  });
}
