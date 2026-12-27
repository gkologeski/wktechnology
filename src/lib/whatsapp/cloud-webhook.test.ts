import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
const state = vi.hoisted(() => ({
  enabled: true,
  verified: true,
  missingAck: false,
  metadata: vi.fn(),
  processed: false,
  history: false,
  confirm: vi.fn(),
  insert: vi.fn(),
  gate: vi.fn(),
  workflow: vi.fn(),
  available: true,
  calls: [] as any[],
  storage: [] as any[],
}));
vi.mock("@/lib/workflows/whatsapp-inbound.server", () => ({
  recordWorkflowWhatsAppReceived: state.workflow,
}));
vi.mock("@/lib/prospecting/sdr/ingest.server", () => ({ ingestInboundForSdr: vi.fn() }));
vi.mock("@/lib/inbox/ai-suggestions.server", () => ({ suggestCompanyLeft: vi.fn() }));
vi.mock("./inbound-media.server", () => ({ storeInboundMedia: vi.fn() }));
vi.mock("@/lib/ai/provider-resolver.server", () => ({
  decryptApiKey: async () =>
    JSON.stringify({ appSecret: "test-app-secret", verifyToken: "verify-test" }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: state.gate,
    from(table: string) {
      if (table === "whatsapp_webhook_events") {
        const journal = {
          upsert: (delivery: unknown) => {
            state.storage.push(delivery);
            return {
              select: async () => ({
                error: null,
                data: state.processed
                  ? []
                  : [
                      {
                        ...state.storage.at(-1),
                        id: "event",
                        processed_at: null,
                        attempts: 0,
                        processing_error: null,
                        received_at: "2026-01-01T00:00:00Z",
                      },
                    ],
              }),
            };
          },
          select: () => journal,
          neq: () => journal,
          contains: () => journal,
          limit: async () => ({ error: null, data: state.history ? [{ id: "prior" }] : [] }),
          eq: (key: string, value: unknown) => {
            state.calls.push([table, key, value]);
            return journal;
          },
          maybeSingle: async () => ({ data: state.storage.at(-1), error: null }),
          update: (patch: unknown) => {
            state.confirm(patch);
            const ack = {
              eq: () => ack,
              is: () => ack,
              select: async () => ({ data: [{ id: "event" }], error: null }),
            };
            return ack;
          },
        };
        return journal;
      }
      if (table === "whatsapp_messages" || table === "whatsapp_conversations") {
        const q = {
          select: () => q,
          eq: () => q,
          in: () => q,
          order: () => q,
          limit: () => q,
          upsert: () => q,
          insert: (value: unknown) => {
            state.insert(value);
            return q;
          },
          maybeSingle: async () => ({
            data: table === "whatsapp_messages" ? null : { identity_status: "manual" },
            error: null,
          }),
          single: async () => ({ data: { id: "row", assigned_to: "owner" }, error: null }),
        };
        return q;
      }
      let updating = false;
      let singleNumber = false;
      const query: any = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          state.calls.push([table, key, value]);
          return query;
        },
        update: (patch: unknown) => {
          state.metadata(patch);
          updating = true;
          return query;
        },
        maybeSingle: () => {
          singleNumber = true;
          return query;
        },
        then: (resolve: any) =>
          resolve({
            error: null,
            data: updating
              ? state.missingAck
                ? null
                : { id, ...state.metadata.mock.calls.at(-1)?.[0] }
              : table === "wa_cloud_connections"
                ? {
                    id: "cc000000-0000-4000-8000-000000000001",
                    workspace_id: "wk",
                    waba_id: "123456",
                    enabled: state.enabled,
                    webhook_verified_at: state.verified ? "2026-01-01T00:00:00Z" : null,
                    credentials_ciphertext: "cipher",
                  }
                : table === "wa_cloud_numbers"
                  ? singleNumber
                    ? { connection_id: id, workspace_id: "wk", available: state.available }
                    : [{ phone_number_id: "654321", available: state.available }]
                  : null,
          }),
      };
      return query;
    },
  },
}));
import { handleCloudWebhook } from "./cloud-webhook.server";
const id = "cc000000-0000-4000-8000-000000000001";
const base = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "123456",
      changes: [
        {
          field: "messages",
          value: {
            metadata: { phone_number_id: "654321" },
            messages: [
              { id: "message", from: "5548991104003", type: "text", text: { body: "oi" } },
            ],
          },
        },
      ],
    },
  ],
};
async function signed(payload: unknown) {
  const body = JSON.stringify(payload);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("test-app-secret"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)),
  );
  const signature = `sha256=${Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  return new Request("https://example.test/webhook", {
    method: "POST",
    body,
    headers: { "x-hub-signature-256": signature },
  });
}
beforeEach(() => {
  state.enabled = true;
  state.verified = true;
  state.missingAck = false;
  state.available = true;
  state.processed = false;
  state.calls = [];
  state.storage = [];
  state.history = false;
  vi.clearAllMocks();
  state.gate.mockResolvedValue({ data: true, error: null });
});
describe("cloud webhook boundary", () => {
  it("cloud webhook allows signed mapped workspace", async () => {
    expect((await handleCloudWebhook(await signed(base), id)).status).toBe(200);
    expect(state.insert).toHaveBeenCalledTimes(1);
    expect(state.confirm).toHaveBeenCalledExactlyOnceWith({
      processed_at: expect.any(String),
      processing_error: null,
      workspace_id: "wk",
    });
    expect(state.storage[0].payload.entry[0].changes[0].value._verified_workspace_id).toBe("wk");
  });
  it("overrides supplied workspace and connection markers with the signed route capability", async () => {
    const payload = structuredClone(base);
    Object.assign(payload.entry[0].changes[0].value, {
      _verified_workspace_id: "foreign-workspace",
      _verified_connection_id: "foreign-connection",
    });
    expect((await handleCloudWebhook(await signed(payload), id)).status).toBe(200);
    expect(state.storage[0].payload.entry[0].changes[0].value).toMatchObject({
      _verified_workspace_id: "wk",
      _verified_connection_id: id,
    });
    expect(state.storage[0].delivery_id).toMatch(new RegExp(`^cloud:${id}:`));
    expect(state.calls).toContainEqual(["wa_cloud_numbers", "workspace_id", "wk"]);
    expect(state.calls).toContainEqual(["wa_cloud_numbers", "connection_id", id]);
    expect(state.workflow).toHaveBeenCalledExactlyOnceWith(expect.anything(), "row", "event");
  });
  it("cloud webhook rejects missing signature", async () => {
    expect(
      (
        await handleCloudWebhook(
          new Request("https://example.test", { method: "POST", body: JSON.stringify(base) }),
          id,
        )
      ).status,
    ).toBe(401);
    expect(state.insert).not.toHaveBeenCalled();
    expect(state.confirm).not.toHaveBeenCalled();
  });
  it("cloud webhook rejects invalid verification token", async () => {
    expect(
      (
        await handleCloudWebhook(
          new Request(
            "https://example.test/?hub.mode=subscribe&hub.challenge=1&hub.verify_token=wrong",
          ),
          id,
        )
      ).status,
    ).toBe(403);
    expect(state.storage).toHaveLength(0);
  });
  it("cloud webhook rejects foreign account", async () => {
    const payload = structuredClone(base);
    payload.entry[0].id = "foreign";
    expect((await handleCloudWebhook(await signed(payload), id)).status).toBe(403);
    expect(state.storage).toHaveLength(0);
  });
  it("cloud webhook keeps disabled connection dormant", async () => {
    state.enabled = false;
    expect((await handleCloudWebhook(await signed(base), id)).status).toBe(200);
    expect(state.storage).toHaveLength(1);
    expect(state.insert).not.toHaveBeenCalled();
    expect(state.confirm).not.toHaveBeenCalled();
  });
  it("cloud webhook rejects a phone belonging to another connection", async () => {
    const payload = structuredClone(base);
    payload.entry[0].changes[0].value.metadata.phone_number_id = "other";
    expect((await handleCloudWebhook(await signed(payload), id)).status).toBe(403);
  });
  it("cloud webhook does not reprocess completed delivery", async () => {
    state.processed = true;
    expect((await handleCloudWebhook(await signed(base), id)).status).toBe(200);
    expect(state.insert).not.toHaveBeenCalled();
    expect(state.confirm).not.toHaveBeenCalled();
  });
  it("holds a known message under a second envelope without resuming it", async () => {
    state.history = true;
    expect((await handleCloudWebhook(await signed(base), id)).status).toBe(200);
    expect(state.storage).toHaveLength(1);
    expect(state.insert).not.toHaveBeenCalled();
    expect(state.workflow).not.toHaveBeenCalled();
    expect(state.confirm).toHaveBeenCalledExactlyOnceWith({
      next_attempt_at: "infinity",
      processing_error: "P2_REVIEW_REQUIRED",
    });
  });
  it("cloud webhook returns exact challenge for valid capability", async () => {
    const response = await handleCloudWebhook(
      new Request(
        "https://example.test/?hub.mode=subscribe&hub.challenge=123&hub.verify_token=verify-test",
      ),
      id,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("123");
  });
});

it("cloud webhook holds signed historical statuses after a sender becomes unavailable", async () => {
  state.available = false;
  state.enabled = false;
  const p = structuredClone(base) as any;
  p.entry[0].changes[0].value.messages = [];
  p.entry[0].changes[0].value.statuses = [
    { id: "wamid.history", recipient_id: "5548999990001", status: "read" },
  ];
  expect((await handleCloudWebhook(await signed(p), id)).status).toBe(200);
  expect(state.confirm).toHaveBeenCalledExactlyOnceWith({
    next_attempt_at: "infinity",
    processing_error: "P2_REVIEW_REQUIRED",
  });
  expect(state.insert).not.toHaveBeenCalled();
  expect(state.gate).toHaveBeenCalledTimes(3);
  expect(state.gate).toHaveBeenCalledBefore(state.metadata);
  expect(state.gate).toHaveBeenLastCalledWith("migration_p2_gate", undefined);
  expect(state.storage[0].event).toBe("whatsapp.status");
  expect(state.storage[0].payload.entry[0].changes[0].value._verified_connection_id).toBe(id);
});
it("cloud webhook keeps inbound unavailable senders blocked", async () => {
  state.available = false;
  expect((await handleCloudWebhook(await signed(base), id)).status).toBe(403);
  expect(state.insert).not.toHaveBeenCalled();
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.storage).toHaveLength(0);
});

describe("Cloud maintenance boundary", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it.each([true, false])(
    "independent capture requires a valid signed receipt (%s)",
    async (valid) => {
      const authentication = "ab".repeat(32);
      vi.stubEnv("P2_CAPTURE_ONLY", "1");
      vi.stubEnv(
        "P2_HOLD_CONFIG",
        JSON.stringify({
          endpoint: "https://example.invalid/private/hold8/v1",
          routes: [
            {
              provider: "whatsapp",
              resource: "meta:" + id,
              workspace: id,
              channel: "dd000000-0000-4000-8000-000000000001",
              encryption: "cd".repeat(32),
              authentication,
            },
          ],
        }),
      );
      const receiver = vi.fn(async (_endpoint: string, init: { body: string }) => {
        const receipt = createHmac("sha256", Buffer.from(authentication, "hex"))
          .update("held\n" + init.body)
          .digest("hex");
        return new Response(null, {
          status: 204,
          headers: { "x-hold-receipt": valid ? receipt : "00".repeat(32) },
        });
      });
      vi.stubGlobal("fetch", receiver);
      expect((await handleCloudWebhook(await signed(base), id)).status).toBe(valid ? 200 : 503);
      expect(receiver).toHaveBeenCalledTimes(1);
      expect(state.gate).not.toHaveBeenCalled();
      expect(state.metadata).not.toHaveBeenCalled();
      expect(state.storage).toHaveLength(0);
      expect(state.workflow).not.toHaveBeenCalled();
    },
  );
  const challenge = () =>
    new Request(
      "https://example.test/?hub.mode=subscribe&hub.challenge=123&hub.verify_token=verify-test",
    );
  it("echoes an authenticated existing verification without writing during maintenance", async () => {
    state.gate.mockResolvedValueOnce({ data: false, error: null });
    const result = await handleCloudWebhook(challenge(), id);
    expect(result.status).toBe(200);
    expect(result.headers.get("X-Webhook-Verification")).toBe("previously-verified");
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.text()).toBe("123");
    expect(state.metadata).not.toHaveBeenCalled();
  });
  it.each(["disabled", "unverified"])("does not activate a %s connection", async (mode) => {
    state.gate.mockResolvedValueOnce({ data: false, error: null });
    state.enabled = mode !== "disabled";
    state.verified = mode !== "unverified";
    expect((await handleCloudWebhook(challenge(), id)).status).toBe(503);
    expect(state.metadata).not.toHaveBeenCalled();
  });
  it("never confirms a verification update without its receipt", async () => {
    state.verified = false;
    state.missingAck = true;
    expect((await handleCloudWebhook(challenge(), id)).status).toBe(503);
    expect(state.metadata).toHaveBeenCalledTimes(1);
  });
  it.each(["closed", "unavailable"])("refuses writes with the %s gate", async (mode) => {
    if (mode === "closed") state.gate.mockResolvedValueOnce({ data: false, error: null });
    else state.gate.mockRejectedValueOnce(Error("offline"));
    expect((await handleCloudWebhook(await signed(base), id)).status).toBe(503);
    expect(state.metadata).not.toHaveBeenCalled();
    expect(state.storage).toHaveLength(0);
    expect(state.insert).not.toHaveBeenCalled();
    expect(state.workflow).not.toHaveBeenCalled();
  });
  it("rechecks the gate between the metadata and the event", async () => {
    state.gate
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null });
    expect((await handleCloudWebhook(await signed(base), id)).status).toBe(503);
    expect(state.metadata).toHaveBeenCalledTimes(1);
    expect(state.storage).toHaveLength(0);
    expect(state.confirm).not.toHaveBeenCalled();
  });
});
