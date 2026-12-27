import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  from: vi.fn(),
  upsert: vi.fn(),
  gate: vi.fn(),
  eq: vi.fn(),
  is: vi.fn(),
  prior: vi.fn(),
  project: vi.fn(),
  confirm: vi.fn(),
  workflow: vi.fn(),
  media: vi.fn(),
  duplicate: false,
  completed: false,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mock.from, rpc: mock.gate },
}));
vi.mock("@/lib/workflows/whatsapp-inbound.server", () => ({
  recordWorkflowWhatsAppReceived: mock.workflow,
}));
vi.mock("@/lib/prospecting/sdr/ingest.server", () => ({ ingestInboundForSdr: vi.fn() }));
vi.mock("@/lib/inbox/ai-suggestions.server", () => ({ suggestCompanyLeft: vi.fn() }));
vi.mock("./inbound-media.server", () => ({ storeInboundMedia: mock.media }));

// The route imports the installed Lovable verifier unchanged. These tests sign
// timestamp + exact body bytes and exercise its real HMAC/replay-window checks.
import { Route } from "@/routes/api/public/whatsapp/webhook";

const SECRET = "synthetic-lovable-webhook-key";
const deliveryId = "synthetic-lovable-delivery";
const payload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "1234567890",
      changes: [
        {
          field: "messages",
          value: {
            metadata: { phone_number_id: "9876543210" },
            messages: [
              {
                id: "wamid.synthetic",
                from: "10000000000",
                type: "text",
                text: { body: "synthetic" },
              },
            ],
          },
        },
      ],
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WHATSAPP_API_KEY", SECRET);
  mock.completed = mock.duplicate = false;
  const stamp = "2026-11-21T12:00:00Z";
  const id = "synthetic-webhook-event";
  mock.gate.mockResolvedValue({ data: true, error: null });
  mock.upsert.mockImplementation((delivery) => ({
    select: async () => ({
      data: mock.duplicate
        ? []
        : [
            {
              ...delivery,
              id,
              attempts: 0,
              processed_at: null,
              received_at: stamp,
              processing_error: null,
            },
          ],
      error: null,
    }),
  }));
  mock.prior.mockResolvedValue({ data: [], error: null });
  mock.from.mockImplementation((table: string) => {
    if (table === "whatsapp_webhook_events") {
      const journal = {
        upsert: mock.upsert,
        update: mock.confirm,
        select: () => journal,
        neq: () => journal,
        contains: () => journal,
        limit: mock.prior,
        eq: mock.eq,
        maybeSingle: async () => ({
          data: {
            delivery_id: deliveryId,
            event: "whatsapp.message",
            payload,
            processed_at: mock.completed ? stamp : null,
          },
          error: null,
        }),
      };
      mock.eq.mockReturnValue(journal);
      const ack = {
        eq: mock.eq,
        is: mock.is,
        select: async () => ({ data: [{ id }], error: null }),
      };
      mock.confirm.mockImplementation(() => {
        mock.eq.mockReturnValue(ack);
        mock.is.mockReturnValue(ack);
        return ack;
      });
      return journal;
    }
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({
        data:
          table === "wa_cloud_numbers"
            ? { workspace_id: "wk" }
            : table === "whatsapp_conversations"
              ? { identity_status: "manual" }
              : null,
        error: null,
      }),
      upsert: () => query,
      insert: mock.project,
      single: async () => ({ data: { id: "synthetic-row", assigned_to: "owner" }, error: null }),
    };
    mock.project.mockReturnValue(query);
    return query;
  });
});
afterEach(() => vi.unstubAllEnvs());

async function signedRequest(
  options: {
    body?: string;
    signatureBody?: string;
    secret?: string;
    timestamp?: string;
    omit?: string[];
  } = {},
) {
  const body = options.body ?? JSON.stringify(payload);
  const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", options.secret ?? SECRET)
    .update(`${timestamp}.${options.signatureBody ?? body}`)
    .digest("hex");
  const headers = new Headers({
    "x-lovable-signature": `sha256=${signature}`,
    "x-lovable-timestamp": timestamp,
    "x-lovable-delivery": deliveryId,
    "x-lovable-event": "whatsapp.message",
  });
  for (const header of options.omit ?? []) headers.delete(header);
  return new Request("https://example.test/api/public/whatsapp/webhook", {
    method: "POST",
    body,
    headers,
  });
}
async function receive(options: Parameters<typeof signedRequest>[0] = {}) {
  return (
    Route as unknown as {
      server: { handlers: { POST: (context: { request: Request }) => Promise<Response> } };
    }
  ).server.handlers.POST({ request: await signedRequest(options) });
}
function expectNoPersistenceOrProcessing() {
  expect(mock.from).not.toHaveBeenCalled();
  expect(mock.upsert).not.toHaveBeenCalled();
  expect(mock.gate).not.toHaveBeenCalled();
  expect(mock.confirm).not.toHaveBeenCalled();
  expect(mock.project).not.toHaveBeenCalled();
  expect(mock.workflow).not.toHaveBeenCalled();
  expect(mock.media).not.toHaveBeenCalled();
}

describe("Lovable webhook HTTP boundary using the real installed HMAC verifier", () => {
  it("persists and processes an authenticated delivery through the durable journal", async () => {
    expect((await receive()).status).toBe(200);
    expect(mock.from).toHaveBeenCalledWith("whatsapp_webhook_events");
    expect(mock.upsert).toHaveBeenCalledExactlyOnceWith(
      { delivery_id: deliveryId, event: "whatsapp.message", payload, next_attempt_at: "infinity" },
      { onConflict: "delivery_id", ignoreDuplicates: true },
    );
    expect(mock.project).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ wa_message_id: "wamid.synthetic", workspace_id: "wk" }),
    );
    expect(mock.workflow).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "synthetic-row",
      "synthetic-webhook-event",
    );
    expect(mock.confirm).toHaveBeenCalledExactlyOnceWith({
      processed_at: expect.any(String),
      processing_error: null,
      workspace_id: "wk",
    });
    expect(mock.eq).toHaveBeenCalledWith("id", "synthetic-webhook-event");
    expect(mock.eq).toHaveBeenCalledWith("next_attempt_at", "infinity");
    expect(mock.eq).toHaveBeenCalledWith("attempts", 0);
    expect(mock.is).toHaveBeenCalledWith("processed_at", null);
    expect(mock.is).toHaveBeenCalledWith("processing_error", null);
    expect(mock.media).not.toHaveBeenCalled();
  });

  it.each(["second entry", "second change", "ambiguous message"])(
    "retains %s without projecting beyond the 0405 binding",
    async (mode) => {
      const batch = structuredClone(payload);
      const entry = batch.entry[0];
      const messages = entry.changes[0].value.messages;
      if (mode === "second entry") batch.entry.push(structuredClone(entry));
      else if (mode === "second change") entry.changes.push(structuredClone(entry.changes[0]));
      else messages.push(structuredClone(messages[0]));
      expect((await receive({ body: JSON.stringify(batch) })).status).toBe(200);
      expect(mock.confirm).toHaveBeenCalledExactlyOnceWith({
        next_attempt_at: "infinity",
        processing_error: "P2_REVIEW_REQUIRED",
      });
      expect(mock.project).not.toHaveBeenCalled();
      expect(mock.workflow).not.toHaveBeenCalled();
      expect(mock.media).not.toHaveBeenCalled();
    },
  );
  it("preserves a new message in a single change while holding a historical occurrence", async () => {
    const batch = structuredClone(payload);
    const messages = batch.entry[0].changes[0].value.messages;
    messages.push({ ...messages[0], id: "wamid.new" });
    mock.prior.mockResolvedValueOnce({ data: [{ id: "already-held" }], error: null });
    expect((await receive({ body: JSON.stringify(batch) })).status).toBe(200);
    expect(mock.project).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ wa_message_id: "wamid.new" }),
    );
    expect(mock.workflow).toHaveBeenCalledTimes(1);
    expect(mock.confirm).toHaveBeenCalledExactlyOnceWith({
      next_attempt_at: "infinity",
      processing_error: "P2_REVIEW_REQUIRED",
    });
  });

  it("rejects altered body bytes before persistence or processing", async () => {
    expect(
      (
        await receive({
          body: JSON.stringify({ ...payload, altered: true }),
          signatureBody: JSON.stringify(payload),
        })
      ).status,
    ).toBe(401);
    expectNoPersistenceOrProcessing();
  });

  it.each(["x-lovable-signature", "x-lovable-timestamp"])(
    "rejects a missing %s before persistence or processing",
    async (header) => {
      expect((await receive({ omit: [header] })).status).toBe(401);
      expectNoPersistenceOrProcessing();
    },
  );

  it("rejects a signature from a different secret before persistence or processing", async () => {
    expect((await receive({ secret: "different-synthetic-key" })).status).toBe(401);
    expectNoPersistenceOrProcessing();
  });

  it("rejects a correctly signed delivery outside the SDK replay window", async () => {
    expect((await receive({ timestamp: String(Math.floor(Date.now() / 1000) - 301) })).status).toBe(
      401,
    );
    expectNoPersistenceOrProcessing();
  });

  it.each(["x-lovable-delivery", "x-lovable-event"])(
    "rejects a verified delivery missing %s before persistence or processing",
    async (header) => {
      expect((await receive({ omit: [header] })).status).toBe(400);
      expectNoPersistenceOrProcessing();
    },
  );

  it("does not process a completed duplicate delivery again", async () => {
    mock.completed = mock.duplicate = true;
    expect((await receive()).status).toBe(200);
    expect(mock.upsert).toHaveBeenCalledExactlyOnceWith(
      { delivery_id: deliveryId, event: "whatsapp.message", payload, next_attempt_at: "infinity" },
      { onConflict: "delivery_id", ignoreDuplicates: true },
    );
    expect(mock.eq).toHaveBeenCalledWith("delivery_id", deliveryId);
    expect(mock.gate).toHaveBeenCalledExactlyOnceWith("migration_p2_gate", undefined);
    expect(mock.gate).toHaveBeenCalledBefore(mock.upsert);
    expect(mock.confirm).not.toHaveBeenCalled();
    expect(mock.project).not.toHaveBeenCalled();
  });

  it("acknowledges an existing unfinished delivery without resuming it", async () => {
    mock.duplicate = true;
    expect((await receive()).status).toBe(200);
    expect(mock.eq).toHaveBeenCalledWith("delivery_id", deliveryId);
    expect(mock.gate).toHaveBeenCalledExactlyOnceWith("migration_p2_gate", undefined);
    expect(mock.gate).toHaveBeenCalledBefore(mock.upsert);
    expect(mock.project).not.toHaveBeenCalled();
    expect(mock.confirm).not.toHaveBeenCalled();
  });

  it("refuses a signed collision on delivery_id without changing the prior delivery", async () => {
    mock.duplicate = true;
    expect((await receive({ body: JSON.stringify({ ...payload, altered: true }) })).status).toBe(
      503,
    );
    expect(mock.eq).toHaveBeenCalledWith("delivery_id", deliveryId);
    expect(mock.gate).toHaveBeenCalledExactlyOnceWith("migration_p2_gate", undefined);
    expect(mock.gate).toHaveBeenCalledBefore(mock.upsert);
    expect(mock.project).not.toHaveBeenCalled();
    expect(mock.confirm).not.toHaveBeenCalled();
  });
});
