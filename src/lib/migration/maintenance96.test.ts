import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import * as domains from "../platform-domains";
import * as signature from "../tracked-signature.server";

// Evaluate the server module without replacing its routing/retention decisions.
const realRequire = createRequire(import.meta.url);
interface LegacyModule {
  route96: (req: Request, run: () => Promise<Response>) => Promise<Response>;
  confirm96: () => void;
  maintenanceResponse: (now?: number) => Response | undefined;
  maintenanceFetch: typeof fetch;
}
const mod = {} as LegacyModule;
const source = readFileSync(new URL("./maintenance96.server.ts", import.meta.url), "utf8");

new Function(
  "exports",
  "require",
  ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }),
)(mod, (key: string) =>
  key === "@tanstack/react-start"
    ? { createServerOnlyFn: (fn: unknown) => fn }
    : key === "@/lib/platform-domains"
      ? domains
      : key === "@/lib/tracked-signature.server"
        ? signature
        : realRequire(key),
);
const { route96, confirm96, maintenanceResponse, maintenanceFetch } = mod;
const origin = "https://wktechnology.lovable.app";
const id = "00000000-0000-4000-8000-000000000001";
const token = "synthetic-token-for-isolated-testing";
const make = (path: string, method = "GET", base = origin) => new Request(base + path, { method });
beforeEach(() => {
  vi.stubEnv("TECHERP_CUTOVER_UTC", "2026-12-28T19:04:00.000Z/2026-12-31T19:04:00.000Z");
  vi.stubEnv("TECHERP_LEGACY_MODE", "retention-only");
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-02T00:00:00Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("legacy navigation permits the fixed canonical destination without running the old app", async () => {
  const run = vi.fn();
  const r = await route96(make("/contacts?return=https%3A%2F%2Fevil.invalid"), run);
  expect(r.status).toBe(302);
  expect(r.headers.get("Location")).toBe(
    domains.CANONICAL_APP_ORIGIN + "/contacts?return=https%3A%2F%2Fevil.invalid",
  );
  expect(r.headers.get("Cache-Control")).toBe("no-store");
  expect(r.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(run).not.toHaveBeenCalled();
});
it("legacy navigation without the deployment mode remains blocked", async () => {
  vi.stubEnv("TECHERP_LEGACY_MODE", "");
  const run = vi.fn();
  expect((await route96(make("/login"), run)).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
});
it("legacy navigation denies mutating requests even for an allowed page", async () => {
  const run = vi.fn();
  expect((await route96(make("/contacts", "POST"), run)).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
});
it("legacy navigation rejects a foreign host", async () => {
  const run = vi.fn();
  expect((await route96(make("/login", "GET", "https://foreign.invalid"), run)).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
});
it("legacy navigation never reopens a retired write barrier after expiry", async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse("2027-02-01T00:00:00Z"));
  expect(maintenanceResponse()?.status).toBe(503);
  const run = vi.fn();
  expect((await route96(make("/api/private/update", "POST"), run)).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
});
for (const host of [origin, "https://crm.wktechnology.com.br", "https://ats.wktechnology.com.br"]) {
  for (const path of [
    "/",
    "/login",
    "/careers/synthetic-job",
    "/settings/integrations",
    `/quote/${token}`,
    `/proposal/${token}`,
    `/minuta/${token}`,
    `/contract-acceptance/${token}`,
    `/sign/${token}`,
    `/api/public/quotes/${token}/pdf`,
    `/api/public/proposals/${token}/pdf`,
    `/api/public/contract-drafts/${token}/proposal-pdf`,
    `/api/public/contract-acceptance/${token}/attachments/${id}`,
    `/api/public/files/${token}`,
  ]) {
    it(`redirects only navigation/read ${host}${path}`, async () => {
      const run = vi.fn();
      const r = await route96(make(path, "GET", host), run);
      expect(r.status).toBe(302);
      expect(r.headers.get("Location")).toBe(domains.CANONICAL_APP_ORIGIN + path);
      expect(run).not.toHaveBeenCalled();
    });
  }
}
it("HEAD navigation does not render or track", async () => {
  const run = vi.fn();
  const r = await route96(make("/proposal/" + token, "HEAD"), run);
  expect(r.status).toBe(302);
  expect(await r.text()).toBe("");
  expect(run).not.toHaveBeenCalled();
});
for (const path of [
  "/api/public/forsign/sync",
  "/_serverFn/fixture",
  "/.mcp/invoke-tool/fixture",
  "/.well-known/oauth-protected-resource",
  "/lovable/email/events",
  "/mcp",
  "/unknown-page",
  "/contacts//fixture",
  "/contacts/%2Fapi",
  "/contacts/%5cfixture",
  "/contacts/%00",
  "/api/public/quotes/x/pdf/extra",
]) {
  it(`fails closed for unlisted transport ${path}`, async () => {
    const run = vi.fn();
    expect((await route96(make(path), run)).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
  });
}
for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
  it(`never redirects method ${method}`, async () => {
    const run = vi.fn();
    expect((await route96(make("/proposal/" + token, method), run)).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
  });
it("canonical requests do not redirect to themselves", async () => {
  const run = vi.fn();
  expect((await route96(make("/login", "GET", domains.CANONICAL_APP_ORIGIN), run)).status).toBe(
    503,
  );
  expect(run).not.toHaveBeenCalled();
});
for (const path of [
  `/api/public/email/click/${id}?u=synthetic&s=synthetic`,
  `/api/public/email/pixel/${id}.gif?s=synthetic`,
  "/api/public/email/unsubscribe/synthetic-token",
]) {
  it(`keeps historic validation and durable retention for ${path}`, async () => {
    const handler = vi.fn(async () => {
      confirm96();
      return new Response("held");
    });
    expect((await route96(make(path), handler)).status).toBe(200);
    expect(handler).toHaveBeenCalledOnce();
  });
  it(`never confirms before durable retention for ${path}`, async () => {
    const handler = vi.fn(async () => new Response("unconfirmed"));
    expect((await route96(make(path), handler)).status).toBe(503);
    expect(handler).toHaveBeenCalledOnce();
  });
}
it("retention failure does not navigate or acknowledge a click", async () => {
  const run = vi.fn(async () => {
    throw Error("synthetic storage unavailable");
  });
  const r = await route96(make(`/api/public/email/click/${id}`), run);
  expect(r.status).toBe(503);
  expect(r.headers.has("Location")).toBe(false);
});
it("confirmed old quote click is canonicalized only after the handler", async () => {
  const run = vi.fn(async () => {
    confirm96();
    return new Response(null, {
      status: 302,
      headers: { Location: "https://crm.wktechnology.com.br/quote/" + token },
    });
  });
  const r = await route96(make(`/api/public/email/click/${id}`), run);
  expect(r.status).toBe(302);
  expect(r.headers.get("Location")).toBe("https://techerp-prod.pages.dev/quote/" + token);
  expect(run).toHaveBeenCalledOnce();
});
it("invalid tracking signature response remains rejected", async () => {
  const r = await route96(
    make(`/api/public/email/click/${id}`),
    async () => new Response("invalid", { status: 401 }),
  );
  expect(r.status).toBe(401);
  expect(r.headers.has("Location")).toBe(false);
});
it("expiry of the retention service is never hidden by navigation", async () => {
  const r = await route96(
    make(`/api/public/email/pixel/${id}.gif`),
    async () => new Response("expired", { status: 410 }),
  );
  expect(r.status).toBe(410);
});
it("webhook retention does not reopen database writes", async () => {
  vi.stubEnv("SUPABASE_URL", "https://synthetic-db.invalid");
  const r = await route96(make("/api/public/forsign/webhook", "POST"), async () => {
    await expect(
      maintenanceFetch("https://synthetic-db.invalid/rest/v1/forsign_connections", {
        method: "POST",
        body: "{}",
      }),
    ).rejects.toThrow("TECHERP_MAINTENANCE");
    confirm96();
    return new Response("held");
  });
  expect(r.status).toBe(200);
});
it("normal primary operation is unchanged when the cutover fence is absent", async () => {
  vi.stubEnv("TECHERP_CUTOVER_UTC", undefined);
  vi.stubEnv("TECHERP_MAINTENANCE_UTC", undefined);
  const run = vi.fn(async () => new Response("normal"));
  expect(await (await route96(make("/contacts"), run)).text()).toBe("normal");
  expect(run).toHaveBeenCalledOnce();
});

it("navigation-only preserves the original signed institutional root destination", async () => {
  vi.stubEnv("TECHERP_LEGACY_MODE", "navigation-only");
  vi.stubEnv("EMAIL_TRACKING_SECRET", "synthetic-isolated-signing");
  const target = "https://wktechnology.com.br/";
  const query = new URLSearchParams({ u: target, s: signature.signTrackedUrl(id, target) });
  const run = vi.fn();
  const r = await route96(make(`/api/public/email/click/${id}?${query}`), run);
  expect(r.status).toBe(302);
  expect(r.headers.get("Location")).toBe(target);
  expect(run).not.toHaveBeenCalled();
});
it("navigation-only retains the original institutional host restriction", async () => {
  vi.stubEnv("TECHERP_LEGACY_MODE", "navigation-only");
  vi.stubEnv("EMAIL_TRACKING_SECRET", "synthetic-isolated-signing");
  const target = "https://www.wktechnology.com.br/";
  const query = new URLSearchParams({ u: target, s: signature.signTrackedUrl(id, target) });
  const run = vi.fn();
  const r = await route96(make(`/api/public/email/click/${id}?${query}`), run);
  expect(r.status).toBe(503);
  expect(r.headers.has("Location")).toBe(false);
  expect(run).not.toHaveBeenCalled();
});
