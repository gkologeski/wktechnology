import { beforeEach, afterEach, vi, it, expect } from "vitest";
import { createHmac, createHash } from "node:crypto";
import { Route as campaign } from "@/routes/api/public/email/unsubscribe.$token";
import { Route as notification } from "@/routes/lovable/email/events";
import { tickEmailBroadcasts } from "@/lib/email-broadcast/engine.server";
const spies = vi.hoisted(() => ({
  rpc: vi.fn(),
  gate: vi.fn(),
  db: vi.fn(),
  post: vi.fn(),
  gmail: vi.fn(),
  legacy: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: (name: string, args?: unknown) =>
      name === "migration_p2_gate" ? spies.gate(name, args) : spies.rpc(name, args),
    from: spies.db,
  },
}));
vi.mock("@/lib/gmail.server", () => ({ gmailSendRaw: spies.gmail }));
vi.mock("@/lib/email/events-record.server", () => ({ recordTerminalEmailEvent: spies.legacy }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
const project = "68dcfa85-b6da-4030-a825-b896ca621e0c",
  key = "e".repeat(84),
  legacyKey = "fake-source-webhook",
  until = Date.parse("2026-12-30T19:04:00Z");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const mac = (s: string, k = key) => createHmac("sha256", k).update(s).digest("hex");
const tokens = Array.from({ length: 18 }, (_, i) => hash("fictional-link-" + i));
const links = tokens.map((token, i) => [
  mac("v1.lookup." + hash("v1.link." + token)),
  mac("v1.terminal." + hash(JSON.stringify(["terminal", null, i + "@example.invalid"]))),
]);
const cfg = { key, project, until, links };
const fresh = "c".repeat(32);
type Port = {
  options: {
    server: {
      handlers: Record<
        string,
        (x: { params: { token: string }; request: Request }) => Promise<Response>
      >;
    };
  };
};
function route(r: unknown, token: string, request: Request) {
  return (r as Port).options.server.handlers[request.method]({ params: { token }, request });
}
function link(token = fresh, method = "GET") {
  return route(
    campaign,
    token,
    new Request("https://unit.invalid/api/public/email/unsubscribe/" + token, { method }),
  );
}
function history(token: string, confirm: boolean) {
  return route(
    campaign,
    "transactional",
    new Request("https://unit.invalid/api/public/email/unsubscribe/transactional", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, confirm }),
    }),
  );
}
function callback(extra: Record<string, unknown> = {}, key = legacyKey) {
  const ts = String(Math.floor(Date.now() / 1000));
  const msg = JSON.stringify({
    version: "1",
    type: "email.unsubscribed",
    project_id: project,
    environment: "prod",
    event_id: "test",
    data: { event: "email.unsubscribed", recipient: "0@example.invalid" },
    ...extra,
  });
  return route(
    notification,
    "",
    new Request("https://unit.invalid/lovable/email/events", {
      method: "POST",
      headers: {
        "x-lovable-signature": "sha256=" + mac(ts + "." + msg, key),
        "x-lovable-timestamp": ts,
      },
      body: msg,
    }),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("P2_CAPTURE_ONLY", "0");
  spies.gate.mockResolvedValue({ data: true, error: null });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T05:21:00Z"));
  vi.stubEnv("P2_SUPPRESSION_MODE", "hold");
  vi.stubEnv("TECHERP_LEGACY_PROJECT_ID", project);
  vi.stubEnv("P2_SUPPRESSION_SECRET", JSON.stringify(cfg));
  vi.stubEnv("LOVABLE_API_KEY", legacyKey);
  vi.stubGlobal("fetch", spies.post);
  spies.post.mockImplementation(async (url, options) => {
    expect(url).toBe("https://techerp-hold8.wk-technology.workers.dev/email-suppression");
    expect(options.redirect).toBe("manual");
    const t = options.headers["x-p2-time"],
      proof = options.headers["x-p2-proof"];
    expect(proof).toEqual(mac("v1.request." + t + "." + options.body));
    return new Response(null, {
      status: 200,
      headers: { "x-p2-commit": mac("v1.committed." + proof) },
    });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("retains valid opaque links only after explicit confirmation", async () => {
  for (const token of tokens)
    expect(await (await history(token, false)).json()).toEqual({ valid: true });
  expect(spies.post).not.toHaveBeenCalled();
  for (const [i, token] of tokens.entries()) {
    expect(await (await history(token, true)).json()).toEqual({ success: true });
    const body = spies.post.mock.calls[i][1].body;
    expect(JSON.parse(body).ref).toBe(links[i][1]);
    expect(body).not.toContain(token);
    expect(body).not.toContain("@");
  }
  expect((await link()).status).toBe(200);
  expect((await link(fresh, "POST")).status).toBe(200);
  expect(spies.post.mock.calls[18][1].body).toBe(spies.post.mock.calls[19][1].body);
  expect((await callback()).status).toBe(200);
  expect(JSON.parse(spies.post.mock.calls[20][1].body).ref).toBe(links[0][1]);
  expect(spies.rpc).not.toHaveBeenCalled();
  expect(spies.legacy).not.toHaveBeenCalled();
});
it("missing proof or configuration cannot change delivery state", async () => {
  expect((await callback({}, "wrong")).status).toBe(401);
  vi.stubEnv("P2_SUPPRESSION_SECRET", "");
  expect((await link()).status).toBe(503);
  expect((await history(tokens[0], true)).status).toBe(503);
  expect(spies.post).not.toHaveBeenCalled();
  expect(spies.rpc).not.toHaveBeenCalled();
});
it("unconfirmed remote result never falls back to the primary", async () => {
  for (const status of [200, 301, 307, 403, 503]) {
    spies.post.mockResolvedValueOnce(new Response(null, { status }));
    expect((await link()).status).toBe(503);
  }
  spies.post.mockRejectedValueOnce(new Error("timeout"));
  expect((await history(tokens[0], true)).status).toBe(503);
  expect(spies.post).toHaveBeenCalledTimes(6);
  expect(spies.rpc).not.toHaveBeenCalled();
});
it("foreign project and unknown or ambiguous link are rejected", async () => {
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await callback({ project_id: "another" })).status).toBe(500);
  expect((await callback({ environment: "dev" })).status).toBe(500);
  expect((await callback({ replay_id: "replay" })).status).toBe(500);
  expect((await history("a".repeat(64), true)).status).toBe(503);
  vi.stubEnv(
    "P2_SUPPRESSION_SECRET",
    JSON.stringify({ ...cfg, links: [...links.slice(1), links[1]] }),
  );
  expect((await history(tokens[1], true)).status).toBe(503);
  expect(spies.post).not.toHaveBeenCalled();
  expect(spies.legacy).not.toHaveBeenCalled();
  err.mockRestore();
});
it("expired retention refuses requests and campaign delivery", async () => {
  vi.setSystemTime(new Date(until));
  expect((await link()).status).toBe(503);
  await expect(tickEmailBroadcasts()).rejects.toThrow("Campaigns suspended");
  expect(spies.db).not.toHaveBeenCalled();
  expect(spies.gmail).not.toHaveBeenCalled();
  expect(spies.post).not.toHaveBeenCalled();
});
it("off uses only the original authority and requires a database receipt", async () => {
  vi.stubEnv("P2_SUPPRESSION_MODE", "off");
  expect(await (await history(tokens[0], true)).json()).toEqual({ mode: "off" });
  spies.rpc
    .mockResolvedValueOnce({ data: "confirmed" })
    .mockResolvedValueOnce({ data: "invalid" })
    .mockResolvedValueOnce({ error: true });
  expect((await link()).status).toBe(200);
  expect((await link()).status).toBe(404);
  expect((await link()).status).toBe(503);
  expect(spies.rpc).toHaveBeenCalledWith("p2_campaign_unsubscribe_v1", { p_token: fresh });
  expect(spies.post).not.toHaveBeenCalled();
});
it("resubscription events stay in review and never enable delivery", async () => {
  expect(
    (
      await callback({
        type: "email.resubscribed",
        data: { event: "email.resubscribed", recipient: "0@example.invalid" },
      })
    ).status,
  ).toBe(200);
  expect(JSON.parse(spies.post.mock.calls[0][1].body).reason).toBe("resubscribed_review");
  expect(spies.rpc).not.toHaveBeenCalled();
  expect(spies.legacy).not.toHaveBeenCalled();
});

it("does not enable the legacy browser path, acknowledge or write when gated", async () => {
  vi.stubEnv("P2_SUPPRESSION_MODE", "off");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const mode of ["closed", "error", "capture"]) {
      if (mode === "closed") spies.gate.mockResolvedValue({ data: false, error: null });
      if (mode === "error") spies.gate.mockRejectedValue(new Error("offline"));
      if (mode === "capture") {
        spies.gate.mockResolvedValue({ data: true, error: null });
        vi.stubEnv("P2_CAPTURE_ONLY", "1");
      }
      for (const confirm of [false, true]) {
        const res = await history(tokens[0], confirm);
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ success: false });
      }
      expect((await link()).status).toBe(503);
      expect((await link(fresh, "POST")).status).toBe(503);
      expect((await callback()).status).toBe(500);
    }
    expect(spies.rpc).not.toHaveBeenCalled();
    expect(spies.db).not.toHaveBeenCalled();
    expect(spies.legacy).not.toHaveBeenCalled();
    expect(spies.post).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
it("retains consent, campaign and signed callbacks even with a closed source", async () => {
  vi.stubEnv("P2_CAPTURE_ONLY", "1");
  spies.gate.mockRejectedValue(new Error("offline"));
  expect(await (await history(tokens[0], false)).json()).toEqual({ valid: true });
  expect(spies.post).not.toHaveBeenCalled();
  expect(await (await history(tokens[0], true)).json()).toEqual({ success: true });
  expect((await link(fresh, "POST")).status).toBe(200);
  expect((await callback()).status).toBe(200);
  expect(spies.post).toHaveBeenCalledTimes(3);
  expect(spies.gate).not.toHaveBeenCalled();
  expect(spies.rpc).not.toHaveBeenCalled();
  expect(spies.legacy).not.toHaveBeenCalled();
});
it("uses the original authority when the gate is open", async () => {
  vi.stubEnv("P2_SUPPRESSION_MODE", "off");
  expect((await callback()).status).toBe(200);
  expect(spies.gate).toHaveBeenCalledOnce();
  expect(spies.legacy).toHaveBeenCalledOnce();
  expect(spies.post).not.toHaveBeenCalled();
});

it("missing server project binding refuses retention without fallback", async () => {
  vi.stubEnv("TECHERP_LEGACY_PROJECT_ID", undefined);
  expect((await history(tokens[0], true)).status).toBe(503);
  expect(spies.post).not.toHaveBeenCalled();
  expect(spies.rpc).not.toHaveBeenCalled();
});
it("a foreign configured project cannot accept an existing retained capability", async () => {
  vi.stubEnv("TECHERP_LEGACY_PROJECT_ID", "00000000-0000-4000-8000-000000000001");
  expect((await history(tokens[0], true)).status).toBe(503);
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect((await callback()).status).toBe(500);
  } finally {
    err.mockRestore();
  }
  expect(spies.post).not.toHaveBeenCalled();
  expect(spies.rpc).not.toHaveBeenCalled();
});
