import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { probeTwilioVoiceCredentials } from "./twilio-voice-probe.server";
import { getVoiceAccessToken } from "./twilio-voice.functions";
vi.mock("@/lib/access-control/sales-permission.middleware", () => ({
  requireSalesPermission: () => ({}),
}));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({ upsert: vi.fn() }) },
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware() {
      return this;
    },
    inputValidator() {
      return this;
    },
    handler(f: unknown) {
      return f;
    },
  }),
}));
const ac = "AC" + "a".repeat(32),
  ap = "AP" + "b".repeat(32);
const request = vi.fn();
const issue = () =>
  (getVoiceAccessToken as unknown as (x: unknown) => Promise<{ ok: boolean; token?: string }>)({
    context: { userId: "fixture" },
  });
beforeEach(() => {
  vi.stubGlobal("fetch", request.mockReset());
  for (const [k, v] of Object.entries({
    ACCOUNT_SID: ac,
    API_KEY_SID: "SK" + "c".repeat(32),
    API_KEY_SECRET: "fixture",
    TWIML_APP_SID: ap,
  }))
    vi.stubEnv("TWILIO_" + k, v);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("confere conta e app nos dois fluxos sem POST", async () => {
  request.mockImplementation(async () => Response.json({ sid: ap, account_sid: ac }));
  expect((await probeTwilioVoiceCredentials()).ok).toBe(true);
  expect((await issue()).ok).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
  for (const [url, options] of request.mock.calls) {
    expect(url).toBe(
      "https://api.twilio.com/2010-04-01/Accounts/" + ac + "/Applications/" + ap + ".json",
    );
    expect(options).toMatchObject({ method: "GET", redirect: "manual" });
  }
});
it.each([301, 302, 307, 308, 401, 403, 404, 500])("recusa %s sem emitir token", async (status) => {
  request.mockImplementation(async () => new Response("private", { status }));
  const r = await issue();
  expect(r.ok).toBe(false);
  expect(r.token).toBeUndefined();
  expect(JSON.stringify(r)).not.toContain("private");
});
it.each([{ sid: ap, account_sid: "wrong" }, { sid: "wrong", account_sid: ac }, {}])(
  "recusa vínculo divergente",
  async (body) => {
    request.mockResolvedValue(Response.json(body));
    expect((await issue()).ok).toBe(false);
  },
);
it("não acessa URL inválida", async () => {
  vi.stubEnv("TWILIO_TWIML_APP_SID", "AP../Calls");
  expect((await issue()).ok).toBe(false);
  expect(request).not.toHaveBeenCalled();
});
it("timeout", async () => {
  request.mockRejectedValue(new Error());
  expect(await probeTwilioVoiceCredentials()).toMatchObject({ ok: false, transient: true });
});
it("sem configuração completa a sonda não consulta a Twilio", async () => {
  vi.stubEnv("TWILIO_API_KEY_SECRET", "");
  const r = await probeTwilioVoiceCredentials();
  expect(r).toMatchObject({ ok: false, transient: false });
  expect(request).not.toHaveBeenCalled();
});
it("recusa da Twilio nunca vira canal pronto nem emite token", async () => {
  request.mockImplementation(async () => new Response("private", { status: 401 }));
  expect(await probeTwilioVoiceCredentials()).toMatchObject({ ok: false, transient: false });
  const r = await issue();
  expect(r.ok).toBe(false);
  expect(r.token).toBeUndefined();
});
it("aplicativo de outra conta não é confirmado", async () => {
  request.mockImplementation(async () =>
    Response.json({ sid: ap, account_sid: "AC" + "f".repeat(32) }),
  );
  expect((await probeTwilioVoiceCredentials()).ok).toBe(false);
  expect((await issue()).ok).toBe(false);
});
