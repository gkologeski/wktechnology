import { beforeEach, expect, it, vi } from "vitest";
import { buildInitialServiceScope } from "@/lib/proposals/proposal-service-scope";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  auth: {},
  middleware: [] as unknown[][],
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let parse: (value: unknown) => unknown = (value) => value;
    const builder = {
      middleware: (middleware: unknown[]) => {
        m.middleware.push(middleware);
        return builder;
      },
      inputValidator: (
        validator: { parse(value: unknown): unknown } | ((value: unknown) => unknown),
      ) => {
        parse = typeof validator === "function" ? validator : (value) => validator.parse(value);
        return builder;
      },
      handler:
        (handler: (input: unknown) => unknown) => (input: { data: unknown; context: unknown }) =>
          handler({ ...input, data: parse(input.data) }),
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: m.auth }));
import {
  configureDealTechnicalScope,
  createDealTechnicalScopeRequest,
  getDealTechnicalScope,
  getTechnicalScopeMembers,
  getTechnicalScopeQueue,
  getTechnicalScopeHistory,
  manageDealTechnicalScopeRequest,
} from "./technical-scope.functions";

const deal = "00000000-0000-4000-8000-000000000001";
const quote = "00000000-0000-4000-8000-000000000002";
const assignee = "00000000-0000-4000-8000-000000000003";
const operation = "00000000-0000-4000-8000-000000000004";
const item = "00000000-0000-4000-8000-000000000005";
const client = { rpc: m.rpc, from: m.from };
const invoke = async (fn: unknown, data: unknown) =>
  (fn as (input: unknown) => Promise<unknown>)({
    data,
    context: { supabase: client, userId: assignee },
  });
const scope = () =>
  buildInitialServiceScope([{ id: item, name: "Fábrica de Software", service_catalog_id: null }]);
const creation = () => ({
  dealId: deal,
  quoteId: quote,
  operationId: operation,
  title: "Definir entregáveis",
  question: "Precisamos conferir as entregas e os critérios de aceite.",
  assigneeId: assignee,
  firstResponseDueAt: "2026-12-01T10:00:00-03:00",
  deliveryDueAt: "2026-12-02T17:00:00-03:00",
  urgent: false,
  initialScope: scope(),
});

beforeEach(() => {
  m.rpc.mockReset();
  m.from.mockReset();
  m.rpc.mockResolvedValue({ data: [], error: null });
});

it("technical scope endpoints all register the authenticated middleware", () => {
  expect(m.middleware).toHaveLength(7);
  expect(m.middleware.every((chain) => chain.includes(m.auth))).toBe(true);
});
it("technical scope context uses the caller RPC and builds only the projected scope", async () => {
  m.rpc.mockResolvedValue({
    data: {
      dealId: deal,
      items: [
        {
          id: item,
          name: "Fábrica de Software",
          quantity: 50,
          unit: "h",
          service_catalog_id: null,
        },
      ],
      initialScope: null,
      requests: [],
    },
    error: null,
  });
  const result = (await invoke(getDealTechnicalScope, { dealId: deal, quoteId: quote })) as {
    initialScope: ReturnType<typeof scope>;
  };
  expect(m.rpc).toHaveBeenCalledWith("deal_technical_scope_context", {
    p_deal: deal,
    p_quote: quote,
    p_proposal: null,
    p_request: null,
    p_offset: 0,
  });
  expect(m.rpc.mock.contexts[0]).toBe(client);
  expect(result.initialScope.services[0]).toMatchObject({
    id: item,
    origin: "item",
    name: "Fábrica de Software",
    serviceType: "fabrica_software",
  });
  expect(m.from).not.toHaveBeenCalled();
});
it("technical scope creation strips archived answers and keeps its operation separate", async () => {
  const data = creation();
  data.initialScope.archivedServices = [
    {
      ...data.initialScope.services[0]!,
      id: "00000000-0000-4000-8000-000000000099",
      freeNotes: "PRIVATE_ARCHIVED",
    },
  ];
  await invoke(createDealTechnicalScopeRequest, data);
  const [name, args] = m.rpc.mock.calls[0]!;
  expect(name).toBe("deal_technical_scope_create");
  expect(args.p_operation).toBe(operation);
  expect(args.p_data).not.toHaveProperty("operationId");
  expect(args.p_data.initialScope.archivedServices).toEqual([]);
  expect(JSON.stringify(args)).not.toContain("PRIVATE_ARCHIVED");
  expect(args.p_data).not.toHaveProperty("actorId");
  expect(args.p_data).not.toHaveProperty("workspaceId");
});
it("technical scope creation rejects caller actor or workspace injection", async () => {
  await expect(
    invoke(createDealTechnicalScopeRequest, { ...creation(), actorId: assignee }),
  ).rejects.toThrow();
  await expect(
    invoke(createDealTechnicalScopeRequest, { ...creation(), workspaceId: deal }),
  ).rejects.toThrow();
  expect(m.rpc).not.toHaveBeenCalled();
});
it("technical scope revision forwards only a validated parent ID without caller authorship", async () => {
  await invoke(createDealTechnicalScopeRequest, { ...creation(), parentRequestId: quote });
  expect(m.rpc.mock.calls[0]![1].p_data.parentRequestId).toBe(quote);
  m.rpc.mockClear();
  await expect(
    invoke(createDealTechnicalScopeRequest, { ...creation(), parentRequestId: "not-a-uuid" }),
  ).rejects.toThrow();
  await expect(
    invoke(createDealTechnicalScopeRequest, {
      ...creation(),
      parentRequestId: quote,
      parentAuthorKind: "technical",
    }),
  ).rejects.toThrow();
  expect(m.rpc).not.toHaveBeenCalled();
});
it("technical scope rejects financial metadata nested in a technical scope", async () => {
  const data = creation();
  const contaminated = { ...data, initialScope: { ...data.initialScope, totalAmount: 99999 } };
  await expect(invoke(createDealTechnicalScopeRequest, contaminated)).rejects.toThrow();
  expect(m.rpc).not.toHaveBeenCalled();
});
it("technical scope validates dates and text limits before calling the database", async () => {
  await expect(
    invoke(createDealTechnicalScopeRequest, { ...creation(), firstResponseDueAt: "01/12/2026" }),
  ).rejects.toThrow();
  await expect(
    invoke(createDealTechnicalScopeRequest, { ...creation(), question: "x".repeat(6001) }),
  ).rejects.toThrow();
  await expect(
    invoke(createDealTechnicalScopeRequest, { ...creation(), title: "  " }),
  ).rejects.toThrow();
  expect(m.rpc).not.toHaveBeenCalled();
});
it("technical scope response sends the expected version and no forged authorship", async () => {
  await invoke(manageDealTechnicalScopeRequest, {
    id: deal,
    version: 3,
    operationId: operation,
    action: "respond_technical",
    message: "Escopo técnico conferido para os marcos.",
    responseScope: scope(),
  });
  expect(m.rpc).toHaveBeenCalledWith(
    "deal_technical_scope_manage",
    expect.objectContaining({
      p_id: deal,
      p_version: 3,
      p_operation: operation,
      p_action: "respond_technical",
    }),
  );
  const payload = m.rpc.mock.calls[0]![1].p_data;
  expect(payload.responseScope.archivedServices).toEqual([]);
  expect(payload).not.toHaveProperty("respondedBy");
  expect(payload).not.toHaveProperty("authorKind");
});
it("technical scope response rejects unsupported actions and author overrides", async () => {
  const input = {
    id: deal,
    version: 1,
    operationId: operation,
    action: "respond_commercial",
    message: "Concluído pelo Comercial autorizado.",
  };
  await expect(
    invoke(manageDealTechnicalScopeRequest, { ...input, action: "approve_contract" }),
  ).rejects.toThrow();
  await expect(
    invoke(manageDealTechnicalScopeRequest, { ...input, authorKind: "technical" }),
  ).rejects.toThrow();
  await expect(invoke(manageDealTechnicalScopeRequest, { ...input, version: 0 })).rejects.toThrow();
  expect(m.rpc).not.toHaveBeenCalled();
});
it("technical scope propagates database denial without privileged fallback reads", async () => {
  m.rpc.mockResolvedValue({ data: null, error: { message: "Sem permissão para escopo técnico." } });
  await expect(invoke(getDealTechnicalScope, { dealId: deal })).rejects.toThrow("Sem permissão");
  expect(m.rpc).toHaveBeenCalledTimes(1);
  expect(m.from).not.toHaveBeenCalled();
});
it("technical scope queue does not accept a workspace or actor from the caller", async () => {
  await invoke(getTechnicalScopeQueue, {});
  expect(m.rpc).toHaveBeenCalledWith("deal_technical_scope_queue", { p_offset: 0 });
  await expect(invoke(getTechnicalScopeQueue, { workspaceId: deal })).rejects.toThrow();
  expect(m.rpc).toHaveBeenCalledTimes(1);
});
it("technical scope member search is bounded and uses the authenticated RPC", async () => {
  await invoke(getTechnicalScopeMembers, { search: "  Gestor  " });
  expect(m.rpc).toHaveBeenCalledWith("deal_technical_scope_members", { p_search: "Gestor" });
  await expect(invoke(getTechnicalScopeMembers, { search: "x".repeat(121) })).rejects.toThrow();
  expect(m.rpc).toHaveBeenCalledTimes(1);
});
it("technical scope routing configuration contains only named responsibilities", async () => {
  await invoke(configureDealTechnicalScope, {
    managerId: assignee,
    substituteId: null,
    operationId: operation,
  });
  expect(m.rpc).toHaveBeenCalledWith("deal_technical_scope_configure", {
    p_manager: assignee,
    p_substitute: null,
    p_operation: operation,
  });
  await expect(
    invoke(configureDealTechnicalScope, {
      managerId: assignee,
      substituteId: null,
      operationId: operation,
      activateSubstitute: true,
    }),
  ).rejects.toThrow();
  expect(m.rpc).toHaveBeenCalledTimes(1);
});

it("technical scope history binds pagination to a request and optional version ceiling", async () => {
  await invoke(getTechnicalScopeHistory, { id: deal, offset: 20, version: 5 });
  expect(m.rpc).toHaveBeenCalledWith("deal_technical_scope_history", {
    p_id: deal,
    p_offset: 20,
    p_version: 5,
  });
  await expect(invoke(getTechnicalScopeHistory, { id: deal, offset: -1 })).rejects.toThrow();
  await expect(
    invoke(getTechnicalScopeHistory, { id: deal, offset: 0, actorId: assignee }),
  ).rejects.toThrow();
  expect(m.rpc).toHaveBeenCalledTimes(1);
});
