import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ rpc: vi.fn(), engine: vi.fn() }));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: state.rpc }));
vi.mock("./engine-runtime.server", () => ({ tickWorkflows: state.engine }));
import { tickTechnicalScopeNotifications } from "./technical-scope-tick.server";
const W = "aaaaaaaa-0000-4000-8000-00000000000a",
  E = "aaaaaaaa-0000-4000-8000-00000000000e",
  F = "aaaaaaaa-0000-4000-8000-00000000000f";
beforeEach(() => {
  vi.clearAllMocks();
  state.rpc.mockImplementation(async (_client, name) =>
    name === "deal_technical_scope_due_tick"
      ? { enqueued: 1, delegated: 0, tasks_synced: 1 }
      : [{ workspaceId: W, eventIds: [E], workflowIds: [F] }],
  );
  state.engine.mockResolvedValue({ processed: 1 });
});
it("technical tick proves due occurrences before its bounded existing-engine priority slice", async () => {
  const client = {} as never;
  expect(await tickTechnicalScopeNotifications(client)).toEqual({
    enqueued: 1,
    delegated: 0,
    tasks_synced: 1,
    processed: 1,
  });
  expect(state.rpc.mock.calls.map((c) => c[1])).toEqual([
    "deal_technical_scope_due_tick",
    "deal_technical_scope_notification_batches",
  ]);
  expect(state.engine).toHaveBeenCalledWith(client, 1, {
    workspaceId: W,
    eventIds: [E],
    workflowIds: [F],
  });
});
it("technical tick refuses forged unbounded priority batches", async () => {
  state.rpc.mockImplementation(async (_client, name) =>
    name === "deal_technical_scope_due_tick"
      ? { enqueued: 0, delegated: 0, tasks_synced: 0 }
      : [
          { workspaceId: W, eventIds: Array(10).fill(E), workflowIds: [F] },
          { workspaceId: W, eventIds: [E], workflowIds: [F] },
        ],
  );
  await expect(tickTechnicalScopeNotifications({} as never)).rejects.toThrow(/excedeu/);
  expect(state.engine).not.toHaveBeenCalled();
});
