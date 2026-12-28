import { it, expect, vi, beforeEach } from "vitest";
import { scheduledResponse } from "./scheduled-response.server";
const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: db }));
beforeEach(() => {
  vi.resetAllMocks();
  db.rpc.mockResolvedValue({ data: { admitted: true, log_id: "fixture" }, error: null });
});
function stub(missing = false) {
  const update = vi.fn(),
    insert = vi.fn();
  const q = {
    eq: () => q,
    is: () => q,
    select: () => q,
    update,
    insert,
    single: async () =>
      missing
        ? { data: null, error: {} }
        : {
            error: null,
            data: {
              ...update.mock.calls[0][0],
              id: "fixture",
              job_name: "forsign-sync",
              workspace_id: null,
              receipt: update.mock.calls[0][0].metrics._p2_receipt,
            },
          },
  };
  update.mockReturnValue(q);
  db.from.mockReturnValue(q);
  return { update, insert };
}
it("redacts provider exception before persistence", async () => {
  const { insert, update } = stub();
  const work = vi.fn(async () => {
    throw new Error("private-fixture");
  });
  const response = await scheduledResponse("forsign-sync", work);
  expect(response.status).toBe(503);
  expect(work).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][0].status).toBe("error");
  expect(
    JSON.stringify([insert.mock.calls, update.mock.calls, await response.text()]),
  ).not.toContain("private-fixture");
});
it("does not repeat side effect on lost receipt", async () => {
  const { insert } = stub(true);
  const work = vi.fn(async () => Response.json({ ok: true }));
  const response = await scheduledResponse("forsign-sync", work);
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ retry: false });
  expect(work).toHaveBeenCalledTimes(1);
  expect(insert).not.toHaveBeenCalled();
});
it("rejects before callback during maintenance", async () => {
  db.rpc.mockResolvedValue({ data: { admitted: false, reason: "barrier_active" }, error: null });
  const work = vi.fn();
  const response = await scheduledResponse("forsign-sync", work);
  expect(await response.json()).toMatchObject({ skipped: "write_barrier" });
  expect(work).not.toHaveBeenCalled();
  expect(db.from).not.toHaveBeenCalled();
});
