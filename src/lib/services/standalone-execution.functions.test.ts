import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ work: vi.fn(), sales: vi.fn(), rpc: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let parse = (input: unknown): unknown => input;
    const builder = {
      middleware: () => builder,
      inputValidator: (validator: { parse: (input: unknown) => unknown }) => {
        parse = (input) => validator.parse(input);
        return builder;
      },
      handler:
        (handler: (input: unknown) => unknown) => (input: { data: unknown; context: unknown }) =>
          handler({ ...input, data: parse(input.data) }),
    };
    return builder;
  },
}));
vi.mock("@/lib/access-control/work-permission.middleware", () => ({
  requireWorkPermission: mocks.work,
}));
vi.mock("@/lib/access-control/sales-permission.middleware", () => ({
  requireSalesPermission: mocks.sales,
}));
import {
  createStandaloneService,
  startStandaloneServiceExecution,
  getServiceExecutionContext,
  listStandaloneServicesForDeal,
} from "./standalone-execution.functions";
const ID = "10000000-0000-4000-8000-000000000001";
const REASON = "Prestação autorizada antes da formalização documental.";
const FIELDS = {
  name: "Serviço operacional",
  type: "usage_based",
  quantity: 170,
  role: "provider",
  deal_id: ID,
};
const client = { rpc: mocks.rpc };
const endpoints = [
  {
    name: "create",
    fn: createStandaloneService,
    data: { requestId: ID, fields: FIELDS, reason: REASON },
    rpc: "service_standalone_create",
    args: { p_request: ID, p_fields: FIELDS, p_reason: REASON },
  },
  {
    name: "start",
    fn: startStandaloneServiceExecution,
    data: { serviceId: ID, startsOn: "2026-11-27", reason: REASON },
    rpc: "service_execution_start",
    args: { p_service: ID, p_starts: "2026-11-27", p_reason: REASON },
  },
  {
    name: "context",
    fn: getServiceExecutionContext,
    data: { serviceId: ID },
    rpc: "service_execution_context",
    args: { p_service: ID },
  },
  {
    name: "deal list",
    fn: listStandaloneServicesForDeal,
    data: { dealId: ID },
    rpc: "service_standalone_for_deal",
    args: { p_deal: ID },
  },
];
const invoke = async (endpoint: (typeof endpoints)[number], data: unknown = endpoint.data) =>
  (endpoint.fn as unknown as (input: unknown) => Promise<unknown>)({
    data,
    context: { supabase: client },
  });
beforeEach(() => {
  mocks.rpc.mockReset().mockResolvedValue({
    data: { created: true, duplicate: false, service: { id: ID } },
    error: null,
  });
});

it("retains ordinary create, update and view gates in addition to the dedicated RPC checks", () => {
  expect(mocks.work).toHaveBeenCalledWith("techservice.services", "create");
  expect(mocks.work).toHaveBeenCalledWith("techservice.services", "update");
  expect(mocks.work).toHaveBeenCalledWith("techservice.services", "view");
  expect(mocks.sales).toHaveBeenCalledWith("techsales.deals", "view");
});
for (const endpoint of endpoints) {
  it(`${endpoint.name}: sends only its validated command through the actual user client`, async () => {
    await invoke(endpoint);
    expect(mocks.rpc).toHaveBeenCalledWith(endpoint.rpc, endpoint.args);
    expect(mocks.rpc.mock.contexts[0]).toBe(client);
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });
  it.each([
    "missing action permission",
    "explicit deny",
    "foreign workspace",
    "inactive member",
    "read-only session",
  ])(`${endpoint.name}: preserves the RPC's %s without a fallback`, async (message) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message } });
    await expect(invoke(endpoint)).rejects.toThrow(message);
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });
  it(`${endpoint.name}: rejects injected actor, workspace, signature, finance and lifecycle claims`, async () => {
    for (const claim of [
      { actorId: ID },
      { workspaceId: ID },
      { contractId: ID },
      { signed_at: "2026-11-27" },
      { status: "active" },
      { generateFinance: true },
    ])
      await expect(invoke(endpoint, { ...endpoint.data, ...claim })).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
}
it("does not accept prices, cadence or sale inheritance in a supplier operation", async () => {
  for (const fields of [
    { ...FIELDS, unit_price: 100 },
    { ...FIELDS, unitPrice: 100 },
    { ...FIELDS, currency: "BRL" },
    { ...FIELDS, cadence: "monthly" },
    { ...FIELDS, metadata: { finance: true } },
    { ...FIELDS, owner_id: ID },
    { ...FIELDS, workspace_id: ID },
    { ...FIELDS, role: "client" },
  ])
    await expect(invoke(endpoints[0], { ...endpoints[0].data, fields })).rejects.toThrow();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("preserves an independent supplier operation without a customer deal", async () => {
  const fields = { ...FIELDS, role: "client", deal_id: null };
  await invoke(endpoints[0], { ...endpoints[0].data, fields });
  expect(mocks.rpc).toHaveBeenCalledWith("service_standalone_create", {
    p_request: ID,
    p_fields: fields,
    p_reason: REASON,
  });
});
it("preserves an explicitly entered zero quantity instead of inventing effort or a price", async () => {
  const fields = { ...FIELDS, quantity: 0 };
  await invoke(endpoints[0], { ...endpoints[0].data, fields });
  expect(mocks.rpc).toHaveBeenCalledWith("service_standalone_create", {
    p_request: ID,
    p_fields: fields,
    p_reason: REASON,
  });
});
it("preserves four decimal places and rejects excess precision instead of rounding the requested work", async () => {
  await expect(
    invoke(endpoints[0], { ...endpoints[0].data, fields: { ...FIELDS, quantity: 1.12345 } }),
  ).rejects.toThrow("quatro casas");
  expect(mocks.rpc).not.toHaveBeenCalled();
  const fields = { ...FIELDS, quantity: 1.2345 };
  await invoke(endpoints[0], { ...endpoints[0].data, fields });
  expect(mocks.rpc).toHaveBeenCalledWith("service_standalone_create", {
    p_request: ID,
    p_fields: fields,
    p_reason: REASON,
  });
});
it("validates reason bounds, actual calendar dates, chronology and finite nonnegative quantities", async () => {
  for (const reason of ["curto", " ".repeat(30), "x".repeat(2001)])
    await expect(invoke(endpoints[0], { ...endpoints[0].data, reason })).rejects.toThrow();
  for (const startsOn of ["2026-02-30", "2026-13-01", "0000-01-01", "27/11/2026"])
    await expect(invoke(endpoints[1], { ...endpoints[1].data, startsOn })).rejects.toThrow();
  for (const quantity of [-1, Number.NaN, Number.POSITIVE_INFINITY, 10_000_000_000])
    await expect(
      invoke(endpoints[0], { ...endpoints[0].data, fields: { ...FIELDS, quantity } }),
    ).rejects.toThrow();
  await expect(
    invoke(endpoints[0], {
      ...endpoints[0].data,
      fields: { ...FIELDS, starts_at: "2026-11-27", ends_at: "2026-11-26" },
    }),
  ).rejects.toThrow();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
