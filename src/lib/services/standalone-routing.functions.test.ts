import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  permission: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let parse = (input: unknown): unknown => input;
    const builder = {
      middleware: () => builder,
      inputValidator: (
        validator: ((input: unknown) => unknown) | { parse: (input: unknown) => unknown },
      ) => {
        parse = (input) =>
          typeof validator === "function" ? validator(input) : validator.parse(input);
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
  requireWorkPermission: vi.fn(),
}));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: mocks.active }));
vi.mock("@/lib/access-control/enforce.server", () => ({ assertAnyPermission: mocks.permission }));
import { activateService, getService } from "../services.functions";
const ID = "10000000-0000-4000-8000-000000000001";
const CONTRACT = "20000000-0000-4000-8000-000000000001";
const EXECUTION = {
  entry: {
    requestId: ID,
    reason: "Serviço combinado antes da formalização.",
    actorId: "actor",
    createdAt: "2026-11-27T12:00:00Z",
    originDealId: null,
    role: "provider",
  },
  start: null,
  financialMode: "manual",
};
const client = { rpc: mocks.rpc, from: mocks.from };
const invoke = async (fn: unknown) =>
  (fn as (input: unknown) => Promise<unknown>)({
    data: { id: ID },
    context: { supabase: client, userId: "actor" },
  });
beforeEach(() => {
  mocks.permission.mockReset().mockResolvedValue(undefined);
  mocks.active.mockReset().mockResolvedValue("workspace");
  mocks.rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === "service_bill_checked" ? { service: { id: ID, status: "active" } } : null,
    error: null,
  }));
  mocks.from.mockReset().mockImplementation((table: string) => {
    const chain = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({
        data:
          table === "services"
            ? { id: ID, contract_id: CONTRACT, status: "pending", starts_at: "2026-11-27" }
            : { payment_terms: {}, total_value: 100, signed_at: "2026-11-27T12:00:00Z" },
        error: null,
      }),
    };
    chain.select.mockReturnValue(chain);
    chain.eq.mockReturnValue(chain);
    return chain;
  });
});

it("returns the authoritative operational context separately from the service's completion", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === "service_execution_context" ? EXECUTION : null,
    error: null,
  }));
  expect(await invoke(getService)).toMatchObject({
    id: ID,
    execution_context: EXECUTION,
    execution_completion: null,
  });
  expect(mocks.rpc).toHaveBeenCalledWith("service_execution_context", { p_service: ID });
  expect(mocks.rpc.mock.contexts[0]).toBe(client);
});
it("does not misclassify unavailable private provenance as an ordinary contracted service", async () => {
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: null,
    error:
      name === "service_execution_context" ? { message: "Operational origin unavailable" } : null,
  }));
  await expect(invoke(getService)).rejects.toThrow("Operational origin unavailable");
});
it("rejects billing activation of an operational service before reading a contract or invoking billing", async () => {
  mocks.rpc.mockResolvedValue({ data: EXECUTION, error: null });
  await expect(invoke(activateService)).rejects.toThrow("Iniciar execução sem contrato");
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("service_execution_context", { p_service: ID });
  expect(mocks.from).not.toHaveBeenCalled();
});
it.each([
  "Missing permission",
  "Explicit deny",
  "Foreign workspace",
  "Inactive member",
  "Read-only session",
])("does not fall back to billing after a rejected context: %s", async (message) => {
  mocks.rpc.mockResolvedValue({ data: null, error: { message } });
  await expect(invoke(activateService)).rejects.toThrow(message);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("service_execution_context", { p_service: ID });
  expect(mocks.from).not.toHaveBeenCalled();
});
it("preserves ordinary activation when the guarded getter confirms there is no operational entry", async () => {
  expect(await invoke(activateService)).toEqual({ id: ID, status: "active" });
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
    "service_execution_context",
    "service_bill_checked",
  ]);
  expect(mocks.rpc.mock.calls[1][1]).toEqual({ p_service: ID, p_mode: "activate", p_starts: null });
});
