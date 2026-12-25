import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Recebimento do WhatsApp pela conexão Lovable. A verificação da assinatura é
// a real (@lovable.dev/webhooks-js); banco e processamento são fictícios.
const mock = vi.hoisted(() => ({
  upsert: vi.fn(),
  gate: vi.fn(),
  processEvent: vi.fn(),
  processPending: vi.fn(),
  media: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: mock.gate,
    from: () => ({
      upsert: mock.upsert,
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: {
              id: "evento-ficticio",
              event: "message",
              payload: {},
              attempts: 0,
              processed_at: null,
            },
            error: null,
          }),
        }),
      }),
    }),
  },
}));
vi.mock("@/lib/whatsapp/webhook-processor.server", () => ({
  processEvent: mock.processEvent,
  processPending: mock.processPending,
}));
vi.mock("@/lib/whatsapp/inbound-media.server", () => ({ processPendingInboundMedia: mock.media }));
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
  expect(mock.processEvent).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WHATSAPP_API_KEY", SECRET);
  mock.upsert.mockResolvedValue({ error: null });
  mock.gate.mockResolvedValue({ data: true, error: null });
  mock.processPending.mockResolvedValue(undefined);
  mock.media.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("WhatsApp receiver of the Lovable connection", () => {
  it("connection webhook accepts a signed delivery, stores it once and processes it", async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(mock.upsert).toHaveBeenCalledWith(
      {
        delivery_id: "entrega-ficticia-1",
        event: "message",
        payload: { texto: "mensagem fictícia" },
      },
      { onConflict: "delivery_id", ignoreDuplicates: true },
    );
    expect(mock.processEvent).toHaveBeenCalledTimes(1);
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

  it("with the write barrier active the delivery is stored, deduplicated and not processed", async () => {
    mock.gate.mockResolvedValue({ data: false, error: null });
    const response = await post();
    expect(response.status).toBe(200);
    expect(mock.gate).toHaveBeenCalledWith("migration_p2_gate", undefined);
    expect(mock.upsert).toHaveBeenCalledTimes(1);
    expect(mock.processEvent).not.toHaveBeenCalled();
    expect(mock.processPending).not.toHaveBeenCalled();
    expect(mock.media).not.toHaveBeenCalled();
  });
});
