import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), areas: [] as unknown[] }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: { parse: (value: unknown) => unknown };
    const builder = {
      middleware: () => builder,
      inputValidator: (value: typeof validator) => {
        validator = value;
        return builder;
      },
      handler:
        (fn: (args: { data: unknown; context: unknown }) => unknown) =>
        (args: { data: unknown; context: unknown }) =>
          fn({ ...args, data: validator.parse(args.data) }),
    };
    return builder;
  },
}));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: (resource: string, action: string) => {
    mocks.areas.push({ resource, action });
    return {};
  },
}));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: mocks.rpc }));
import { getPurchaseProfitability } from "./purchase-profitability.functions";
const projectId = "10000000-0000-4000-8000-000000000001";
const data = { projectId, from: "2026-11-01", to: "2026-11-30", currency: "BRL" };
const client = { from: vi.fn(), identity: "current user" };
const invoke = (value: unknown = data) =>
  Promise.resolve().then(() =>
    (getPurchaseProfitability as unknown as (args: unknown) => Promise<unknown>)({
      data: value,
      context: { supabase: client },
    }),
  );
beforeEach(() => {
  mocks.rpc.mockReset().mockResolvedValue({ available: true });
  client.from.mockClear();
});
it("keeps the existing profitability read gate and only delegates to the caller RPC", async () => {
  expect(mocks.areas).toContainEqual({ resource: "techprojects.profitability", action: "view" });
  await expect(invoke()).resolves.toEqual({ available: true });
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
    client,
    "project_finance_purchase_profitability",
    {
      p_project: projectId,
      p_from: data.from,
      p_to: data.to,
      p_currency: "BRL",
    },
  );
  expect(client.from).not.toHaveBeenCalled();
});
it.each([
  "missing key",
  "explicit deny",
  "foreign workspace",
  "inactive member",
  "restricted finance",
  "masked field",
])("preserves SQL denial %s without a privileged fallback", async (message) => {
  mocks.rpc.mockRejectedValue(Error(message));
  await expect(invoke()).rejects.toThrow(message);
  expect(mocks.rpc).toHaveBeenCalledOnce();
  expect(client.from).not.toHaveBeenCalled();
});
it("rejects authority parameters before dispatch", async () => {
  await expect(invoke({ ...data, workspaceId: projectId })).rejects.toThrow();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("keeps the original deal profitability path separate from the project-only finance wrapper", async () => {
  await invoke({ dealId: projectId, from: data.from, to: data.to, currency: "BRL" });
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(client, "purchase_profitability", {
    p_project: null,
    p_deal: projectId,
    p_from: data.from,
    p_to: data.to,
    p_currency: "BRL",
  });
});
