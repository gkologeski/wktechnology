import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  auth: vi.fn(),
  technical: vi.fn(),
  workflows: vi.fn(),
  handoffs: vi.fn(),
  deliveries: vi.fn(),
  cleanup: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/cron-auth.server", () => ({ requireCronAuth: state.auth }));
vi.mock("@/lib/workflows/technical-scope-tick.server", () => ({
  tickTechnicalScopeNotifications: state.technical,
}));
vi.mock("@/lib/workflows/engine.server", () => ({ tickWorkflows: state.workflows }));
vi.mock("@/lib/notifications/delivery-worker.server", () => ({
  tickNotificationDeliveries: state.deliveries,
}));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: state.handoffs }));
vi.mock("@/lib/view-as.server", () => ({ cleanupExpiredRoleViews: state.cleanup }));
vi.mock("@/lib/cron-observability.server", () => ({
  runCronWithLogging: async (_name: string, run: () => Promise<unknown>) => {
    try {
      return { status: "success", duration_ms: 1, metrics: await run() };
    } catch (e) {
      return { status: "error", error: (e as Error).message };
    }
  },
}));
import { Route } from "@/routes/api/public/hooks/workflows-tick";
const invoke = () =>
  (
    Route as unknown as {
      server: { handlers: { POST: (input: { request: Request }) => Promise<Response> } };
    }
  ).server.handlers.POST({
    request: new Request("https://example.test/api/public/hooks/workflows-tick", {
      method: "POST",
    }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  state.auth.mockReturnValue(null);
  state.cleanup.mockResolvedValue({ blocked: 0 });
  state.technical.mockResolvedValue({ enqueued: 0 });
  state.workflows.mockResolvedValue({ processed: 0 });
  state.handoffs.mockResolvedValue({});
  state.deliveries.mockResolvedValue({ claimed: 0 });
});
it("workflow cron rejects unauthorized calls before technical or established queues", async () => {
  state.auth.mockReturnValue(new Response("Unauthorized", { status: 401 }));
  expect((await invoke()).status).toBe(401);
  for (const spy of [
    state.technical,
    state.workflows,
    state.handoffs,
    state.deliveries,
    state.cleanup,
  ])
    expect(spy).not.toHaveBeenCalled();
});
it("workflow cron drains established queues when technical domain processing fails", async () => {
  state.technical.mockRejectedValue(new Error("private domain error"));
  const response = await invoke();
  expect(response.status).toBe(500);
  for (const spy of [state.workflows, state.handoffs, state.deliveries])
    expect(spy).toHaveBeenCalledOnce();
  expect(JSON.stringify(await response.json())).not.toContain("private domain error");
});
it("workflow cron produces technical events before consuming workflows and reports real counters", async () => {
  const order: string[] = [];
  state.technical.mockImplementation(async () => {
    order.push("technical");
    return { enqueued: 2 };
  });
  state.workflows.mockImplementation(async () => {
    order.push("workflows");
    return { processed: 1 };
  });
  const response = await invoke();
  expect(order).toEqual(["technical", "workflows"]);
  expect(await response.json()).toMatchObject({
    ok: true,
    processed: 1,
    technical_scope: { enqueued: 2 },
  });
});
