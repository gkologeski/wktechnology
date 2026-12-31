import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { Route } from "@/routes/api/public/forsign/webhook";

const mock = vi.hoisted(() => ({ gate: vi.fn(), sync: vi.fn(), secret: vi.fn(), post: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mock.gate } }));
vi.mock("@/lib/integrations/forsign/forsign-service.server", () => ({
  webhookSecretFor: mock.secret,
  handleWebhookEvent: mock.sync,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
const workspace = "11111111-1111-4111-8111-111111111111";
const channel = "22222222-2222-4222-8222-222222222222";
const key = "synthetic-forsign-key";
const raw = JSON.stringify({ OperationId: 1, Action: 2 });
const endpoint = "https://techerp-hold8.wk-technology.workers.dev/private/hold8/v1";
const authentication = "2".repeat(64);
function event(w = workspace, secret = key, age = 0) {
  const route = Route as unknown as {
    options: { server: { handlers: { POST: (input: { request: Request }) => Promise<Response> } } };
  };
  return route.options.server.handlers.POST({
    request: new Request("https://app.invalid/api/public/forsign/webhook?w=" + w, {
      method: "POST",
      body: raw,
      headers: {
        "x-forsign-signature": createHmac("sha256", secret).update(raw).digest("hex"),
        "x-forsign-timestamp": String(Math.floor(Date.now() / 1000) - age),
      },
    }),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("P2_CAPTURE_ONLY", "0");
  vi.stubEnv(
    "P2_HOLD_CONFIG",
    JSON.stringify({
      endpoint,
      routes: [
        {
          workspace,
          provider: "forsign",
          resource: workspace,
          channel,
          authentication,
          encryption: "1".repeat(64),
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", mock.post);
  mock.secret.mockResolvedValue(key);
  mock.gate.mockResolvedValue({ data: true, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("preserves the normal path and denies local effects on a closed or unknown gate", async () => {
  expect((await event()).status).toBe(200);
  expect(mock.sync).toHaveBeenCalledExactlyOnceWith(workspace, JSON.parse(raw));
  mock.gate
    .mockResolvedValueOnce({ data: false, error: null })
    .mockRejectedValueOnce(new Error("offline"));
  expect((await event()).status).toBe(503);
  expect((await event()).status).toBe(503);
  expect(mock.sync).toHaveBeenCalledOnce();
  expect(mock.post).not.toHaveBeenCalled();
});
it("checks signature, timestamp and scope before accepting held deliveries", async () => {
  vi.stubEnv("P2_CAPTURE_ONLY", "1");
  expect((await event(workspace, "bad")).status).toBe(401);
  expect((await event(workspace, key, 7200)).status).toBe(401);
  expect((await event(channel)).status).toBe(503);
  expect(mock.post).not.toHaveBeenCalled();
  mock.post.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await event()).status).toBe(503);
  mock.post.mockImplementationOnce(async (_url, opts) => {
    const receipt = createHmac("sha256", Buffer.from(authentication, "hex"))
      .update("held\n" + opts.body)
      .digest("hex");
    return new Response(null, { status: 204, headers: { "x-hold-receipt": receipt } });
  });
  expect((await event()).status).toBe(200);
  expect(mock.post).toHaveBeenCalledWith(endpoint, expect.objectContaining({ redirect: "manual" }));
  expect(mock.gate).not.toHaveBeenCalled();
  expect(mock.sync).not.toHaveBeenCalled();
});
