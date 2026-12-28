import { vi, it, expect, afterEach, beforeEach } from "vitest";
import { createHmac, createDecipheriv } from "node:crypto";
import { retain } from "./retain.server";
const workspace = "00000000-0000-4000-8000-000000000001",
  channel = "00000000-0000-4000-8000-000000000002";
const route = {
  provider: "forsign",
  resource: workspace,
  workspace,
  channel,
  encryption: "ab".repeat(32),
  authentication: "cd".repeat(32),
};
const endpoint = "https://techerp-hold8.wk-technology.workers.dev/private/hold8/v1";
const post = vi.fn();
beforeEach(() => {
  vi.stubEnv("P2_CAPTURE_ONLY", "1");
  vi.stubEnv("P2_HOLD_CONFIG", JSON.stringify({ endpoint, routes: [route] }));
  vi.stubGlobal("fetch", post);
  post.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const send = () => retain("forsign", workspace, "fixture-id", "private fixture");
it("holds signed encrypted delivery", async () => {
  post.mockImplementation(async (url, { body, headers, redirect }) => {
    const mac = (label: string) =>
      createHmac("sha256", Buffer.from(route.authentication, "hex"))
        .update(label + "\n" + body)
        .digest("hex");
    expect(url).toBe(endpoint);
    // Manual keeps redirects visible to the Worker. Only a signed 204 is accepted.
    expect(redirect).toBe("manual");
    expect(headers["x-hold-mac"]).toBe(mac("request"));
    const [w, p, c, , , id, h, data] = JSON.parse(body);
    const packet = Buffer.from(data, "base64");
    const d = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(route.encryption, "hex"),
      packet.subarray(0, 12),
    );
    d.setAAD(Buffer.from(JSON.stringify([w, p, c, id, h])));
    d.setAuthTag(packet.subarray(-16));
    expect(Buffer.concat([d.update(packet.subarray(12, -16)), d.final()]).toString()).toBe(
      "private fixture",
    );
    return new Response(null, { status: 204, headers: { "x-hold-receipt": mac("held") } });
  });
  expect((await send()).status).toBe(200);
  expect(post).toHaveBeenCalledOnce();
});
it("rejects missing route", async () => {
  vi.stubEnv("P2_HOLD_CONFIG", "");
  expect((await send()).status).toBe(503);
  expect(post).not.toHaveBeenCalled();
});
it("rejects unsigned confirmation", async () => {
  post.mockResolvedValue(new Response(null, { status: 204 }));
  expect((await send()).status).toBe(503);
});
it("rejects foreign workspace", async () => {
  vi.stubEnv(
    "P2_HOLD_CONFIG",
    JSON.stringify({ endpoint, routes: [{ ...route, workspace: channel }] }),
  );
  expect((await send()).status).toBe(503);
  expect(post).not.toHaveBeenCalled();
});
it("rejects inactive route", async () => {
  vi.stubEnv("P2_CAPTURE_ONLY", "0");
  expect((await send()).status).toBe(503);
  expect(post).not.toHaveBeenCalled();
});
it("fails closed on lost confirmation", async () => {
  post.mockRejectedValue(Error("timeout"));
  expect((await send()).status).toBe(503);
  expect(post).toHaveBeenCalledOnce();
});
