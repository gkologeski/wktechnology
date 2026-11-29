import { beforeEach, describe, expect, it, vi } from "vitest";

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
  getPurchaseProjectAllocations,
  searchPurchaseAllocationProjects,
  searchPurchaseAllocationDeals,
  savePurchaseProjectAllocations,
  getProjectPurchaseAllocations,
} from "./purchase-project-allocations.functions";

const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const purchaseId = uuid(1),
  projectId = uuid(2),
  requestId = uuid(3),
  dealId = uuid(4);
const reason = "Distribuição interna conferida, sem alterar os documentos das partes.";
const command = {
  purchaseId,
  expectedRevision: 0,
  requestId,
  reason,
  items: [{ projectId, basisPoints: 2500, deals: [] as { dealId: string; basisPoints: number }[] }],
};

const userClient = { identity: "actual user client", from: vi.fn() };
const context = { supabase: userClient, userId: uuid(8) };
const response = { available: true, revision: 0, items: [], canManage: false };
const endpoints = [
  {
    label: "context",
    fn: getPurchaseProjectAllocations,
    data: { purchaseId },
    resource: "techcontracts.contracts",
    source: purchaseId,
    rpc: "contract_purchase_allocation_context",
    args: { p_purchase: purchaseId },
  },
  {
    label: "project candidates",
    fn: searchPurchaseAllocationProjects,
    data: { purchaseId, search: "Projeto" },
    resource: "techcontracts.contracts",
    source: purchaseId,
    rpc: "contract_purchase_allocation_projects",
    args: { p_purchase: purchaseId, p_query: "Projeto" },
  },
  {
    label: "deal candidates",
    fn: searchPurchaseAllocationDeals,
    data: { purchaseId, projectId, search: "Negócio" },
    resource: "techcontracts.contracts",
    source: purchaseId,
    rpc: "contract_purchase_allocation_deals",
    args: { p_purchase: purchaseId, p_project: projectId, p_query: "Negócio" },
  },
  {
    label: "save",
    fn: savePurchaseProjectAllocations,
    data: command,
    resource: "techcontracts.contracts",
    source: purchaseId,
    rpc: "contract_purchase_allocation_save",
    args: {
      p_purchase: purchaseId,
      p_expected_revision: 0,
      p_request: requestId,
      p_reason: reason,
      p_items: command.items,
    },
  },
  {
    label: "project reverse",
    fn: getProjectPurchaseAllocations,
    data: { projectId },
    resource: "techprojects.projects",
    source: projectId,
    rpc: "project_purchase_allocations",
    args: { p_project: projectId },
  },
];
const invoke = (endpoint: (typeof endpoints)[number], data: unknown = endpoint.data) =>
  Promise.resolve().then(() =>
    (endpoint.fn as unknown as (args: unknown) => unknown)({ context, data }),
  );

beforeEach(() => {
  mocks.record.mockReset().mockResolvedValue(undefined);
  mocks.rpc.mockReset().mockResolvedValue(response);
  userClient.from.mockClear();
});

describe("purchase allocation server boundary", () => {
  it("keeps ordinary source view and update gates in addition to the SQL-specific keys", () => {
    expect(mocks.areas).toContainEqual({ resource: "techcontracts.contracts", action: "view" });
    expect(mocks.areas).toContainEqual({ resource: "techcontracts.contracts", action: "update" });
    expect(mocks.areas).toContainEqual({ resource: "techprojects.projects", action: "view" });
  });

  for (const endpoint of endpoints) {
    it(`${endpoint.label}: uses only the source-scoped current-user RPC without hydration`, async () => {
      expect(await invoke(endpoint)).toBe(response);
      expect(mocks.record).toHaveBeenCalledWith(
        userClient,
        endpoint.resource,
        endpoint.source,
        "view",
      );
      if (endpoint.label === "save")
        expect(mocks.record).toHaveBeenCalledWith(
          userClient,
          endpoint.resource,
          endpoint.source,
          "update",
        );
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(userClient, endpoint.rpc, endpoint.args);
      expect(userClient.from).not.toHaveBeenCalled();
    });

    it(`${endpoint.label}: source denial stops target lookup and mutation`, async () => {
      mocks.record.mockRejectedValue(Error("source unavailable"));
      await expect(invoke(endpoint)).rejects.toThrow("source unavailable");
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(userClient.from).not.toHaveBeenCalled();
    });

    it(`${endpoint.label}: rejects supplied workspace, actor and economic projection flags`, async () => {
      for (const field of [
        "actorId",
        "workspaceId",
        "canManage",
        "includeCosts",
        "amount",
        "generateFinance",
      ])
        await expect(invoke(endpoint, { ...endpoint.data, [field]: true })).rejects.toThrow();
      expect(mocks.record).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it(`${endpoint.label}: preserves RPC errors instead of using a privileged fallback`, async () => {
      mocks.rpc.mockRejectedValue(Error("current RLS denied"));
      await expect(invoke(endpoint)).rejects.toThrow("current RLS denied");
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(userClient, endpoint.rpc, endpoint.args);
      expect(userClient.from).not.toHaveBeenCalled();
    });
  }

  it("does not save when the source update scope is denied after its view check", async () => {
    mocks.record.mockImplementation(
      async (_client: unknown, _resource: unknown, _id: unknown, action: string) => {
        if (action === "update") throw Error("update denied");
      },
    );
    await expect(invoke(endpoints[3])).rejects.toThrow("update denied");
    expect(mocks.record).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("passes every one of the 200 authorized links to the transactional RPC", async () => {
    const items = Array.from({ length: 4 }, (_, i) => ({
      projectId: uuid(i + 100),
      basisPoints: 0,
      deals: Array.from({ length: 50 }, (_, j) => ({ dealId: uuid(j + 200), basisPoints: 0 })),
    }));
    expect(await invoke(endpoints[3], { ...command, items })).toBe(response);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      userClient,
      "contract_purchase_allocation_save",
      { ...endpoints[3].args, p_items: items },
    );
    expect(userClient.from).not.toHaveBeenCalled();
  });

  it("rejects the 201st link before source checks or RPC calls", async () => {
    const items = Array.from({ length: 4 }, (_, i) => ({
      projectId: uuid(i + 100),
      basisPoints: 0,
      deals: Array.from({ length: 50 }, (_, j) => ({ dealId: uuid(j + 200), basisPoints: 0 })),
    }));
    await expect(
      invoke(endpoints[3], {
        ...command,
        items: [...items, { projectId, basisPoints: 0, deals: [{ dealId, basisPoints: 0 }] }],
      }),
    ).rejects.toThrow("200");
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(userClient.from).not.toHaveBeenCalled();
  });

  it.each([
    "missing allocation key",
    "explicit deny",
    "foreign workspace",
    "inactive member",
    "read-only session",
    "stale revision",
    "changed graph",
  ])("preserves the transactional save rejection: %s", async (message) => {
    mocks.rpc.mockRejectedValue(Error(message));
    await expect(invoke(endpoints[3])).rejects.toThrow(message);
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(userClient.from).not.toHaveBeenCalled();
  });
});
