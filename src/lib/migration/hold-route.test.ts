import { it, expect, vi, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import { Route } from "../../routes/api/public/payments/webhook";
const { retain, write, gate, read } = vi.hoisted(() => ({
  retain: vi.fn(),
  write: vi.fn(),
  gate: vi.fn(),
  read: vi.fn(async () => ({
    data: { workspace_id: "00000000-0000-4000-8000-000000000002" },
    error: null,
  })),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (o: unknown) => o }));
vi.mock("./retain.server", () => ({ retain }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({ select: () => ({ eq: () => ({ single: read }) }), update: write }),
    rpc: gate,
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
const body = JSON.stringify({
  id: "evt",
  type: "checkout.session.completed",
  data: {
    object: { payment_status: "paid", client_reference_id: "00000000-0000-4000-8000-000000000001" },
  },
});
function receive(valid: boolean, capture = true) {
  vi.stubEnv("PAYMENTS_SANDBOX_WEBHOOK_SECRET", "fixture");
  vi.stubEnv("P2_CAPTURE_ONLY", capture ? "1" : "0");
  const t = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", valid ? "fixture" : "wrong")
    .update(t + "." + body)
    .digest("hex");
  const route = Route as unknown as {
    server: { handlers: { POST: (ctx: { request: Request }) => Promise<Response> } };
  };
  return route.server.handlers.POST({
    request: new Request("https://example.invalid/", {
      method: "POST",
      headers: { "stripe-signature": "t=" + t + ",v1=" + signature },
      body,
    }),
  });
}
it("does not accept a signed payment into a closed local writer", async () => {
  gate.mockResolvedValueOnce({ data: false, error: null });
  expect((await receive(true, false)).status).toBe(503);
  expect(gate).toHaveBeenCalledWith("migration_p2_gate", undefined);
  expect(write).not.toHaveBeenCalled();
  expect(retain).not.toHaveBeenCalled();
});
it("rejects payment forgery before retention", async () => {
  expect((await receive(false)).status).toBe(401);
  expect(retain).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});
it("does not mark paid on missing durable receipt", async () => {
  retain.mockResolvedValue(new Response(null, { status: 503 }));
  expect((await receive(true)).status).toBe(503);
  expect(retain).toHaveBeenCalledWith(
    "payments",
    "sandbox:00000000-0000-4000-8000-000000000002",
    "evt",
    body,
  );
  expect(write).not.toHaveBeenCalled();
});
