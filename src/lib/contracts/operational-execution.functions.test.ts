import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  record: vi.fn(),
  rpc: vi.fn(),
  areas: [] as { resource: string; action: string }[],
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: { parse: (input: unknown) => unknown };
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
vi.mock("@/lib/access-control/work-core.server", () => ({
  assertWorkRecord: mocks.record,
  workRpc: mocks.rpc,
}));

import {
  getOperationalExecution,
  searchOperationalResponsibles,
  transitionOperationalExecution,
} from "./operational-execution.functions";
import { operationalTransitionSchema } from "./operational-execution";
const id = "10000000-0000-4000-8000-000000000001",
  request = "10000000-0000-4000-8000-000000000002";
const command = {
  contractId: id,
  timeZone: "America/Sao_Paulo",
  expectedRevision: 0,
  expectedSource: "a".repeat(64),
  requestId: request,
  action: "release" as const,
  effectiveOn: "2026-11-29",
  responsibleId: id,
  reason: "Explicit and reviewed operational decision.",
};
const client = { from: vi.fn() },
  context = { supabase: client, userId: id };
const endpoints = [
  {
    fn: getOperationalExecution,
    data: { contractId: id, timeZone: command.timeZone },
    rpc: "contract_operational_context",
    args: { p_contract: id, p_timezone: command.timeZone },
  },
  {
    fn: searchOperationalResponsibles,
    data: { contractId: id, search: "Resp" },
    rpc: "contract_operational_responsibles",
    args: { p_contract: id, p_query: "Resp" },
  },
  {
    fn: transitionOperationalExecution,
    data: command,
    rpc: "contract_operational_transition",
    args: {
      p_contract: id,
      p_timezone: command.timeZone,
      p_expected_revision: 0,
      p_expected_source: command.expectedSource,
      p_request: request,
      p_action: "release",
      p_effective: command.effectiveOn,
      p_responsible: id,
      p_reason: command.reason,
    },
  },
];
const invoke = (endpoint: (typeof endpoints)[number], data: unknown = endpoint.data) =>
  Promise.resolve().then(() =>
    (endpoint.fn as unknown as (args: unknown) => unknown)({ data, context }),
  );
beforeEach(() => {
  mocks.record.mockReset().mockResolvedValue(undefined);
  mocks.rpc.mockReset().mockResolvedValue({ revision: 1 });
  client.from.mockClear();
});
for (const endpoint of endpoints) {
  it(
    endpoint.rpc + ": uses only the authenticated RLS client and exact record authority",
    async () => {
      expect(await invoke(endpoint)).toEqual({ revision: 1 });
      expect(mocks.record).toHaveBeenCalledWith(client, "techcontracts.contracts", id, "view");
      if (endpoint.fn !== getOperationalExecution)
        expect(mocks.record).toHaveBeenCalledWith(client, "techcontracts.contracts", id, "update");
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(client, endpoint.rpc, endpoint.args);
      expect(client.from).not.toHaveBeenCalled();
    },
  );
  it(endpoint.rpc + ": refuses source denial without RPC fallback", async () => {
    mocks.record.mockRejectedValue(new Error("denied"));
    await expect(invoke(endpoint)).rejects.toThrow("denied");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it(endpoint.rpc + ": rejects extra actor, workspace, money and schedule inputs", async () => {
    for (const key of [
      "actorId",
      "workspaceId",
      "amount",
      "canManage",
      "scheduleSnapshot",
      "activateService",
      "signature",
    ])
      await expect(invoke(endpoint, { ...endpoint.data, [key]: true })).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it(endpoint.rpc + ": preserves actual SQL refusal instead of bypassing", async () => {
    mocks.rpc.mockRejectedValue(Error("current RLS denied"));
    await expect(invoke(endpoint)).rejects.toThrow("current RLS denied");
    expect(client.from).not.toHaveBeenCalled();
  });
}
it("registers ordinary scoped record gates in addition to dedicated SQL keys", () => {
  expect(mocks.areas).toContainEqual({ resource: "techcontracts.contracts", action: "view" });
  expect(mocks.areas).toContainEqual({ resource: "techcontracts.contracts", action: "update" });
});
it.each([
  { effectiveOn: "2026-02-30" },
  { effectiveOn: "0000-01-01" },
  { reason: "short" },
  { expectedRevision: -1 },
  { expectedSource: "invalid" },
  { responsibleId: "" },
  { action: "activate" },
  { timeZone: "" },
])("rejects invalid action/date/identity commands before SQL: %j", async (patch) => {
  expect(operationalTransitionSchema.safeParse({ ...command, ...patch }).success).toBe(false);
  await expect(invoke(endpoints[2], { ...command, ...patch })).rejects.toThrow();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
