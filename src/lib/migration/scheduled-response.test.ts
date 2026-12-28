import { it, vi, expect } from "vitest";
import { scheduledResponse } from "./scheduled-response.server";
const run = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cron-observability.server", () => ({ runCronWithLogging: run }));
for (const name of [
  "recurrences-tick",
  "channel-health",
  "dunning-tick",
  "forsign-sync",
] as const) {
  it(name + " rejects unavailable, skips held and resumes once", async () => {
    const action = vi.fn(async () => Response.json({ fixture: true }));
    run.mockResolvedValueOnce({ status: "error", metrics: {} });
    expect((await scheduledResponse(name, action)).status).toBe(503);
    run.mockResolvedValueOnce({ status: "success", metrics: { skipped: "write_barrier" } });
    expect(await (await scheduledResponse(name, action)).json()).toMatchObject({
      skipped: "write_barrier",
    });
    expect(action).not.toHaveBeenCalled();
    run.mockImplementationOnce(async (_, fn) => ({ status: "success", metrics: await fn() }));
    expect(await (await scheduledResponse(name, action)).json()).toEqual({ fixture: true });
    expect(action).toHaveBeenCalledTimes(1);
  });
}
import { afterEach, beforeEach } from "vitest";
import { requireCronAuth } from "@/lib/cron-auth.server";
import { requireFinanceCronAuth } from "@/lib/access-control/finance-cron-auth.server";
const verify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/access-control/finance-records.server", () => ({ financeRpc: verify }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "fixture");
});
afterEach(() => {
  vi.unstubAllEnvs();
});
const req = (key: string) =>
  new Request("http://localhost/", { headers: { authorization: "Bearer " + key } });
it("accepts configured scheduler", () => {
  expect(requireCronAuth(req("fixture"))).toBeNull();
});
it("rejects missing scheduler", () => {
  expect(requireCronAuth(req(""))?.status).toBe(401);
});
it("rejects held work", async () => {
  run.mockResolvedValueOnce({ status: "success", metrics: { skipped: "write_barrier" } });
  const action = vi.fn();
  await scheduledResponse("channel-health", action);
  expect(action).not.toHaveBeenCalled();
});
it("rejects user workspace token", () => {
  expect(requireCronAuth(req("workspace-user"))?.status).toBe(401);
});
it("rejects revoked finance credential", async () => {
  verify.mockResolvedValueOnce(false);
  expect((await requireFinanceCronAuth(req("a".repeat(64)), "dunning"))?.status).toBe(401);
});
