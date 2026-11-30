import { beforeEach, expect, it, vi } from "vitest";
import { emptyRegularizationData } from "./purchase-regularization";
const m = vi.hoisted(() => ({ record: vi.fn(), rpc: vi.fn(), middleware: [] as string[] }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: { parse: (input: unknown) => unknown };
    const chain = {
      middleware: () => chain,
      inputValidator: (v: typeof validator) => {
        validator = v;
        return chain;
      },
      handler: (fn: (args: unknown) => unknown) => (args: { data: unknown; context: unknown }) =>
        fn({ ...args, data: validator.parse(args.data) }),
    };
    return chain;
  },
}));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: (resource: string, action: string) => {
    m.middleware.push(`${resource}:${action}`);
    return {};
  },
}));
vi.mock("@/lib/access-control/work-core.server", () => ({
  assertWorkRecord: m.record,
  workRpc: m.rpc,
}));
import {
  getPurchaseRegularization,
  savePurchaseRegularization,
} from "./purchase-regularization.functions";
const id = "10000000-0000-4000-8000-000000000001";
const client = { from: vi.fn() };
const context = { userId: id, supabase: client };
const input = {
  contractId: id,
  expectedRevision: 0,
  expectedSourceStamp: "a".repeat(64),
  requestId: id,
  reason: "Condições conferidas na origem",
  confirmed: false,
  data: emptyRegularizationData(),
};
const invoke = (fn: unknown, data: unknown) =>
  Promise.resolve().then(() => (fn as (args: unknown) => unknown)({ context, data }));
beforeEach(() => {
  m.record.mockReset().mockResolvedValue(undefined);
  m.rpc.mockReset().mockResolvedValue({ revision: 1 });
  client.from.mockClear();
});
it("keeps ordinary contract read and update middleware", () => {
  expect(m.middleware).toEqual(["techcontracts.contracts:view", "techcontracts.contracts:update"]);
});
it("reads only the authenticated source-scoped RPC", async () => {
  await invoke(getPurchaseRegularization, { contractId: id });
  expect(m.record).toHaveBeenCalledExactlyOnceWith(client, "techcontracts.contracts", id, "view");
  expect(m.rpc).toHaveBeenCalledExactlyOnceWith(
    client,
    "contract_purchase_regularization_context",
    { p_contract: id },
  );
  expect(client.from).not.toHaveBeenCalled();
});
it("requires both source read and update before recording", async () => {
  await invoke(savePurchaseRegularization, input);
  expect(m.record.mock.calls.map((c) => c[3])).toEqual(["view", "update"]);
  expect(m.rpc).toHaveBeenCalledExactlyOnceWith(client, "contract_purchase_regularization_save", {
    p_contract: id,
    p_expected_revision: 0,
    p_expected_source_stamp: "a".repeat(64),
    p_request: id,
    p_reason: input.reason,
    p_confirmed: false,
    p_data: input.data,
  });
  expect(client.from).not.toHaveBeenCalled();
});
it("stops before RPC when the source record is denied", async () => {
  m.record.mockRejectedValue(Error("Denied"));
  await expect(invoke(savePurchaseRegularization, input)).rejects.toThrow("Denied");
  expect(m.rpc).not.toHaveBeenCalled();
});
it("rejects actor, workspace, payment, signature and approval injection", async () => {
  for (const extra of [
    { workspaceId: id },
    { actorId: id },
    { sign: true },
    { approve: true },
    { createPayment: true },
  ])
    await expect(invoke(savePurchaseRegularization, { ...input, ...extra })).rejects.toThrow();
  expect(m.rpc).not.toHaveBeenCalled();
});
it("propagates the atomic RPC conflict without an alternate administrative write", async () => {
  m.rpc.mockRejectedValue(Error("Source changed"));
  await expect(invoke(savePurchaseRegularization, input)).rejects.toThrow("Source changed");
  expect(m.rpc).toHaveBeenCalledTimes(1);
  expect(client.from).not.toHaveBeenCalled();
});
