import { vi, it, expect } from "vitest";
const admin = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
import { runCronWithLogging } from "./cron-observability.server";
import { acceptWebhookDelivery } from "./whatsapp/webhook-processor.server";
it("retains pending inbound without attempts on unavailable gate", async () => {
  const delivery = { delivery_id: "synthetic", event: "whatsapp.message", payload: {} };
  const insert = vi.fn().mockReturnValue({
    select: async () => ({
      error: null,
      data: [
        {
          ...delivery,
          id: "held",
          attempts: 0,
          processed_at: null,
          received_at: new Date(0).toISOString(),
          next_attempt_at: "infinity",
          processing_error: null,
        },
      ],
    }),
  });
  const db = { rpc: vi.fn().mockRejectedValue(Error()), from: vi.fn(() => ({ upsert: insert })) };
  expect(await acceptWebhookDelivery(db, delivery, async () => true)).toBeNull();
  expect(db.from).toHaveBeenCalledExactlyOnceWith("whatsapp_webhook_events");
  expect(insert).toHaveBeenCalledWith(
    { ...delivery, next_attempt_at: "infinity" },
    { onConflict: "delivery_id", ignoreDuplicates: true },
  );
  expect(db.rpc).toHaveBeenCalledWith("migration_p2_gate", undefined);
});
it.each(["missing", "lost", "wrong", "confirmed"])("cron %s", async (mode) => {
  admin.rpc.mockResolvedValue({
    data: mode === "missing" ? null : { admitted: true, log_id: "fake" },
    error: null,
  });
  const q = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: async (): Promise<unknown> => {
      if (mode === "lost") throw Error();
      return {
        data: {
          id: mode === "wrong" ? "other" : "fake",
          status: "success",
          job_name: "fake",
          workspace_id: null,
          duration_ms: q.update.mock.calls[0][0].duration_ms,
          finished_at: q.update.mock.calls[0][0].finished_at,
          receipt: q.update.mock.calls[0][0].metrics._p2_receipt,
        },
        error: null,
      };
    },
  };
  admin.from.mockReturnValue(q);
  const fn = vi.fn(async () => ({ count: 0 }));
  const result = await runCronWithLogging("fake", fn);
  expect(fn).toHaveBeenCalledTimes(mode === "missing" ? 0 : 1);
  expect(result.status).toBe(mode === "confirmed" ? "success" : "error");
});
