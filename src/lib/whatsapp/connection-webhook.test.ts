import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Recebimento do WhatsApp pela conexão Lovable. A verificação da assinatura é
// a real (@lovable.dev/webhooks-js), assim como a admissão. Banco e efeitos são fictícios.
const mock = vi.hoisted(() => ({
  upsert: vi.fn(),
  gate: vi.fn(),
  update: vi.fn(),
  read: vi.fn(),
  media: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: mock.gate,
    from: (table: string) => {
      if (table !== "whatsapp_webhook_events") throw Error("unexpected table");
      return { upsert: mock.upsert, update: mock.update, select: mock.read };
    },
  },
}));
vi.mock("@/lib/whatsapp/inbound-media.server", () => ({ storeInboundMedia: mock.media }));
import { Route } from "@/routes/api/public/whatsapp/webhook";

const handler = (
  Route as unknown as {
    server: { handlers: { POST: (a: { request: Request }) => Promise<Response> } };
  }
).server.handlers.POST;
const SECRET = "segredo-ficticio-do-teste";
const BODY = JSON.stringify({ texto: "mensagem fictícia" });
async function sign(secret: string, timestamp: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
  return "sha256=" + [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function post(
  opts: { secret?: string | null; body?: string; sentBody?: string; age?: number } = {},
) {
  const timestamp = String(Math.floor((Date.now() - (opts.age ?? 0)) / 1000));
  const headers: Record<string, string> = {
    "x-lovable-timestamp": timestamp,
    "x-lovable-delivery": "entrega-ficticia-1",
    "x-lovable-event": "message",
  };
  if (opts.secret !== null)
    headers["x-lovable-signature"] = await sign(
      opts.secret ?? SECRET,
      timestamp,
      opts.body ?? BODY,
    );
  return handler({
    request: new Request("http://localhost/api/public/whatsapp/webhook", {
      method: "POST",
      headers,
      body: opts.sentBody ?? opts.body ?? BODY,
    }),
  });
}
const nothingStored = () => {
  expect(mock.upsert).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WHATSAPP_API_KEY", SECRET);
  const stamp = "2026-11-21T12:00:00Z";
  mock.upsert.mockImplementation((delivery) => ({
    select: async () => ({
      data: [
        {
          ...delivery,
          id: "evento-ficticio",
          attempts: 0,
          processed_at: null,
          received_at: stamp,
          processing_error: null,
        },
      ],
      error: null,
    }),
  }));
  const ack = {
    eq: () => ack,
    is: () => ack,
    select: async () => ({ data: [{ id: "evento-ficticio" }], error: null }),
  };
  mock.update.mockReturnValue(ack);
  mock.gate.mockResolvedValue({ data: true, error: null });
  mock.media.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("WhatsApp receiver of the Lovable connection", () => {
  it("connection webhook stores a signed unknown event once and holds it for review", async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(mock.upsert).toHaveBeenCalledWith(
      {
        delivery_id: "entrega-ficticia-1",
        event: "message",
        next_attempt_at: "infinity",
        payload: { texto: "mensagem fictícia" },
      },
      { onConflict: "delivery_id", ignoreDuplicates: true },
    );
    expect(mock.update).toHaveBeenCalledExactlyOnceWith({
      next_attempt_at: "infinity",
      processing_error: "P2_REVIEW_REQUIRED",
    });
    expect(mock.read).not.toHaveBeenCalled();
  });

  it("connection webhook rejects a delivery without signature before storing anything", async () => {
    expect((await post({ secret: null })).status).toBe(401);
    nothingStored();
  });

  it("connection webhook rejects a tampered body before storing anything", async () => {
    expect((await post({ sentBody: JSON.stringify({ texto: "alterada" }) })).status).toBe(401);
    nothingStored();
  });

  it("connection webhook rejects a delivery signed with another connection's secret", async () => {
    expect((await post({ secret: "segredo-de-outra-conexao" })).status).toBe(401);
    nothingStored();
  });

  it("connection webhook stays closed when the connection is not configured or the delivery is stale", async () => {
    expect((await post({ age: 10 * 60 * 1000 })).status).toBe(401);
    vi.stubEnv("WHATSAPP_API_KEY", "");
    expect((await post()).status).toBe(503);
    nothingStored();
  });

  it.each([
    { attempts: 1, processing_error: null },
    { attempts: 0, processing_error: "P2_REVIEW_REQUIRED" },
  ])("does not resume an already attempted or held delivery", async (flags) => {
    mock.upsert.mockImplementationOnce((delivery) => ({
      select: async () => ({
        data: [
          {
            ...delivery,
            id: "evento-ficticio",
            ...flags,
            processed_at: null,
            received_at: "2026-11-21T12:00:00Z",
          },
        ],
        error: null,
      }),
    }));
    expect((await post()).status).toBe(200);
    expect(mock.gate).toHaveBeenCalledExactlyOnceWith("migration_p2_gate", undefined);
    expect(mock.gate).toHaveBeenCalledBefore(mock.upsert);
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.read).not.toHaveBeenCalled();
  });

  it("rejects a response missing the permanent hold before any effect", async () => {
    mock.upsert.mockImplementationOnce((delivery) => ({
      select: async () => ({
        data: [
          {
            ...delivery,
            id: "evento-ficticio",
            attempts: 0,
            processing_error: null,
            processed_at: null,
            received_at: "2026-11-21T12:00:00Z",
            next_attempt_at: "2026-11-21T12:00:00Z",
          },
        ],
        error: null,
      }),
    }));
    expect((await post()).status).toBe(503);
    expect(mock.gate).toHaveBeenCalledExactlyOnceWith("migration_p2_gate", undefined);
    expect(mock.gate).toHaveBeenCalledBefore(mock.upsert);
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.read).not.toHaveBeenCalled();
  });
  it.each(["closed", "unavailable", "ambiguous"])(
    "rejects a new delivery before any write with a %s gate and no independent hold",
    async (mode) => {
      if (mode === "unavailable") mock.gate.mockRejectedValueOnce(Error("unavailable"));
      else mock.gate.mockResolvedValueOnce({ data: mode === "closed" ? false : null, error: null });
      expect((await post()).status).toBe(503);
      expect(mock.gate).toHaveBeenCalledExactlyOnceWith("migration_p2_gate", undefined);
      nothingStored();
      expect(mock.read).not.toHaveBeenCalled();
      expect(mock.media).not.toHaveBeenCalled();
    },
  );
  it("retains at infinity without processing if the gate closes after journal admission", async () => {
    mock.gate.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({
      data: false,
      error: null,
    });
    expect((await post()).status).toBe(200);
    expect(mock.gate).toHaveBeenCalledBefore(mock.upsert);
    expect(mock.upsert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ next_attempt_at: "infinity" }),
      { onConflict: "delivery_id", ignoreDuplicates: true },
    );
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.read).not.toHaveBeenCalled();
    expect(mock.media).not.toHaveBeenCalled();
  });
  it("refuses a delivery if the independent receiver cannot confirm capture", async () => {
    vi.stubEnv("P2_CAPTURE_ONLY", "1");
    vi.stubEnv("P2_HOLD_CONFIG", "{}");
    expect((await post()).status).toBe(503);
    expect(mock.gate).not.toHaveBeenCalled();
    nothingStored();
  });
});
