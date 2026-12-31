import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { CANONICAL_APP_ORIGIN } from "@/lib/platform-domains";
import { signTrackedUrl, OPEN_PIXEL_SCOPE } from "@/lib/email-tracking.server";
import { retain } from "@/lib/migration/retain.server";
import "@/routes/api/public/email/click.$messageId";
import "@/routes/api/public/email/pixel.$messageId";
type Get = (arg: { request: Request; params: { messageId: string } }) => Promise<Response>;
const state = vi.hoisted(() => ({
  handlers: new Map<string, Get>(),
  record: vi.fn(),
  gate: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: state.gate },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (name: string) => (options: { server: { handlers: { GET: Get } } }) => {
    state.handlers.set(name.split("/")[4], options.server.handlers.GET);
    return options;
  },
}));
vi.mock("@/lib/email-tracking.server", async (original) => ({
  ...(await original<typeof import("@/lib/email-tracking.server")>()),
  recordTrackingEvent: state.record,
}));
const id = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
  other = "bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb",
  target = "https://test.invalid";
const now = 1798317231210,
  holdKey = "synthetic".repeat(5);
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubEnv("EMAIL_TRACKING_SECRET", "synthetic-signing");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("P2_EMAIL_SECRET", holdKey);
  vi.stubGlobal("fetch", state.post);
  vi.stubEnv("P2_CAPTURE_ONLY", "0");
  state.gate.mockReset().mockResolvedValue({ data: true, error: null });
  state.post.mockReset();
  state.record.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
function get(route: string, sig: string) {
  const url = new URL("https://app.invalid/");
  url.searchParams.set("u", target);
  url.searchParams.set("s", sig);
  return state.handlers.get(route)!({
    request: new Request(url),
    params: { messageId: route === "pixel" ? id + ".gif" : id },
  });
}
async function denied(click: string, pixel: string) {
  expect((await get("click", click)).headers.get("Location")).toBe(CANONICAL_APP_ORIGIN);
  expect((await get("pixel", pixel)).headers.get("Content-Type")).toBe("image/gif");
  expect(state.record).not.toHaveBeenCalled();
  expect(state.post).not.toHaveBeenCalled();
}
it("retains only signed clicks and opens with matching receipt", async () => {
  state.post.mockImplementation(
    async (_: string, o: RequestInit) =>
      new Response(null, {
        status: 200,
        headers: { "x-hold-receipt": JSON.parse(String(o.body)).id },
      }),
  );
  expect((await get("click", signTrackedUrl(id, target))).headers.get("Location")).toBe(
    target + "/",
  );
  expect((await get("pixel", signTrackedUrl(id, OPEN_PIXEL_SCOPE))).status).toBe(200);
  expect(state.post).toHaveBeenCalledTimes(2);
  for (const [url, o] of state.post.mock.calls) {
    expect(url).toBe("https://techerp-hold8.wk-technology.workers.dev/email-tracking");
    expect(o.redirect).toBe("manual");
    expect(o.headers["x-p2-signature"]).toBe(
      createHmac("sha256", holdKey).update(o.body).digest("hex"),
    );
    expect(JSON.parse(o.body).messageId).toBe(id);
  }
  expect(state.record).not.toHaveBeenCalled();
});
it("no capability prevents both relay and local tracking", async () => {
  await denied("", "");
  expect(state.post).not.toHaveBeenCalled();
});
it("cross-purpose signatures cannot redirect or retain", async () => {
  await denied(signTrackedUrl(id, OPEN_PIXEL_SCOPE), signTrackedUrl(id, target));
  expect(state.post).not.toHaveBeenCalled();
});
it("foreign message cannot enter either retention path", async () => {
  await denied(signTrackedUrl(other, target), signTrackedUrl(other, OPEN_PIXEL_SCOPE));
  expect(state.post).not.toHaveBeenCalled();
});
it("rotated signing key stops old click and open links", async () => {
  const click = signTrackedUrl(id, target),
    pixel = signTrackedUrl(id, OPEN_PIXEL_SCOPE);
  vi.stubEnv("EMAIL_TRACKING_SECRET", "synthetic-rotated");
  await denied(click, pixel);
  expect(state.post).not.toHaveBeenCalled();
});
it("uncertain relay does not write locally but 422 explicitly routes to source", async () => {
  state.post
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(new Response(null, { status: 422 }));
  expect((await get("click", signTrackedUrl(id, target))).status).toBe(503);
  expect(state.record).not.toHaveBeenCalled();
  expect((await get("pixel", signTrackedUrl(id, OPEN_PIXEL_SCOPE))).status).toBe(200);
  expect(state.record).toHaveBeenCalledOnce();
});
it("WhatsApp hold window refuses an unsigned acknowledgement and rejects expired intake", async () => {
  vi.stubEnv("P2_CAPTURE_ONLY", "0");
  vi.stubEnv("P2_WA_WINDOW_MS", now + ":" + (now + 1000));
  vi.stubEnv(
    "P2_HOLD_CONFIG",
    JSON.stringify({
      endpoint: "https://techerp-hold8.wk-technology.workers.dev/private/hold8/v1",
      routes: [
        {
          provider: "whatsapp",
          resource: "test",
          workspace: id,
          channel: other,
          encryption: "aa".repeat(32),
          authentication: "bb".repeat(32),
        },
      ],
    }),
  );
  state.post.mockResolvedValue(new Response(null, { status: 204 }));
  expect((await retain("whatsapp", "test", "id", "sample")).status).toBe(503);
  vi.mocked(Date.now).mockReturnValue(now + 1000);
  expect((await retain("whatsapp", "test", "id", "sample")).status).toBe(503);
  expect(state.post).toHaveBeenCalledOnce();
});
it("every signed 3xx is rejected without forwarding the encrypted delivery", async () => {
  const endpoint = "https://techerp-hold8.wk-technology.workers.dev/private/hold8/v1";
  const authentication = "bb".repeat(32);
  vi.stubEnv("P2_CAPTURE_ONLY", "1");
  vi.stubEnv(
    "P2_HOLD_CONFIG",
    JSON.stringify({
      endpoint,
      routes: [
        {
          provider: "forsign",
          resource: id,
          workspace: id,
          channel: other,
          encryption: "aa".repeat(32),
          authentication,
        },
      ],
    }),
  );
  for (let status = 300; status < 400; status++) {
    state.post.mockReset();
    state.post.mockImplementation(async (_: string, o: RequestInit) => {
      const mac = createHmac("sha256", Buffer.from(authentication, "hex"))
        .update("held\n" + String(o.body))
        .digest("hex");
      return new Response(null, {
        status,
        headers: { Location: "https://foreign.invalid/", "x-hold-receipt": mac },
      });
    });
    expect((await retain("forsign", id, "test", "fixture")).status).toBe(503);
    expect(state.post).toHaveBeenCalledOnce();
    expect(state.post).toHaveBeenCalledWith(
      endpoint,
      expect.objectContaining({ method: "POST", redirect: "manual" }),
    );
  }
});

it("prevents 422, expired or missing links falling back during maintenance", async () => {
  state.gate.mockResolvedValue({ data: false, error: null });
  state.post.mockImplementation(async () => new Response(null, { status: 422 }));
  for (const reason of ["unknown", "expired", "unset"]) {
    if (reason === "expired") vi.mocked(Date.now).mockReturnValue(1798830240000);
    if (reason === "unset") vi.stubEnv("P2_EMAIL_SECRET", undefined);
    expect((await get("click", signTrackedUrl(id, target))).status).toBe(503);
    expect((await get("pixel", signTrackedUrl(id, OPEN_PIXEL_SCOPE))).status).toBe(503);
  }
  expect(state.post).toHaveBeenCalledTimes(2);
  expect(state.gate).toHaveBeenCalledTimes(6);
  expect(state.gate).toHaveBeenCalledWith("migration_p2_gate", undefined);
  expect(state.record).not.toHaveBeenCalled();
});
it("rejects uncertain gate and capture only while preserving verified external receipts", async () => {
  vi.stubEnv("P2_EMAIL_SECRET", undefined);
  state.gate.mockRejectedValueOnce(new Error("offline"));
  const signature = signTrackedUrl(id, target);
  expect((await get("click", signature)).status).toBe(503);
  vi.stubEnv("P2_CAPTURE_ONLY", "1");
  expect((await get("click", signature)).status).toBe(503);
  vi.stubEnv("P2_EMAIL_SECRET", holdKey);
  state.post.mockImplementation(
    async (_url, options) =>
      new Response(null, {
        status: 200,
        headers: { "x-hold-receipt": JSON.parse(options.body).id },
      }),
  );
  expect((await get("click", signature)).status).toBe(302);
  expect((await get("pixel", signTrackedUrl(id, OPEN_PIXEL_SCOPE))).status).toBe(200);
  expect(state.gate).toHaveBeenCalledOnce();
  expect(state.record).not.toHaveBeenCalled();
});

it("January retention stops before the absolute deadline without reopening the source", async () => {
  const until = Date.parse("2027-01-31T19:04:00Z");
  vi.stubEnv("TECHERP_EMAIL_UNTIL_MS", String(until));
  vi.stubEnv("P2_CAPTURE_ONLY", "1");
  vi.mocked(Date.now).mockReturnValue(until - 30_000);
  state.post.mockImplementation(
    async (_url, options) =>
      new Response(null, {
        status: 200,
        headers: { "x-hold-receipt": JSON.parse(options.body).id },
      }),
  );
  expect((await get("click", signTrackedUrl(id, target))).status).toBe(302);
  expect((await get("pixel", signTrackedUrl(id, OPEN_PIXEL_SCOPE))).status).toBe(200);
  vi.mocked(Date.now).mockReturnValue(until - 15_000);
  expect((await get("click", signTrackedUrl(id, target))).status).toBe(503);
  expect((await get("pixel", signTrackedUrl(id, OPEN_PIXEL_SCOPE))).status).toBe(503);
  vi.mocked(Date.now).mockReturnValue(until + 1);
  expect((await get("click", signTrackedUrl(id, target))).status).toBe(503);
  expect(state.post).toHaveBeenCalledTimes(2);
  expect(state.record).not.toHaveBeenCalled();
  expect(state.gate).not.toHaveBeenCalled();
});
it("January retention rejects a configured deadline beyond the fixed cap", async () => {
  vi.stubEnv("TECHERP_EMAIL_UNTIL_MS", String(Date.parse("2027-02-01T00:00:00Z")));
  vi.stubEnv("P2_CAPTURE_ONLY", "1");
  expect((await get("click", signTrackedUrl(id, target))).status).toBe(503);
  expect((await get("pixel", signTrackedUrl(id, OPEN_PIXEL_SCOPE))).status).toBe(503);
  expect(state.post).not.toHaveBeenCalled();
  expect(state.record).not.toHaveBeenCalled();
});
