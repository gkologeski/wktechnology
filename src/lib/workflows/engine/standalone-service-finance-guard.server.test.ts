import { beforeEach, expect, it, vi } from "vitest";
import type { WorkflowAction, WorkflowWritableTable } from "../types";
import type { RunCtx } from "./run-context";
import { authorizeWorkflowStep } from "./authorization.server";
import { runActions } from "../engine-actions.server";
import { isServiceWorkflowFinancialAction } from "./standalone-service-finance-guard.server";

const dispatch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/notification-dispatch.server", () => ({ dispatchWorkflowNotification: dispatch }));

const SOURCE = "10000000-0000-4000-8000-000000000001";
const WORKSPACE = "20000000-0000-4000-8000-000000000001";
const CONTRACT = "30000000-0000-4000-8000-000000000001";
const source = (after: Record<string, unknown> = {}): RunCtx => ({
  entity: "services",
  entityId: SOURCE,
  workspaceId: WORKSPACE,
  ownerId: "actor-1",
  workflowId: "workflow-1",
  workflowVersion: 2,
  runId: "run-1",
  before: null,
  after: { id: SOURCE, workspace_id: WORKSPACE, ...after },
});
const create: WorkflowAction = {
  type: "create_record",
  table: "financial_entries",
  values: { amount: 50, direction: "receivable", description: "Explicit financial step" },
};
const notify: WorkflowAction = { type: "send_notification", title: "Service prepared" };

function client(
  options: {
    allowed?: boolean;
    contract?: string | null;
    row?: Record<string, unknown> | null;
    error?: { message: string };
    reconciled?: boolean;
    reconciliationFailure?: boolean;
  } = {},
) {
  const effects: unknown[] = [];
  const order: string[] = [];
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    order.push(name);
    if (name === "finance_source_automation_blocked")
      return options.reconciliationFailure
        ? { data: null, error: { message: "private database diagnostic" } }
        : { data: options.reconciled ?? false, error: null };
    if (name === "sales_workflow_record" || name === "sales_workflow_record_reconciled") {
      effects.push(args.p_payload);
      return { data: { id: "created-entry" }, error: null };
    }
    return { data: options.allowed !== false, error: null };
  });
  const row =
    options.row === undefined
      ? { id: SOURCE, workspace_id: WORKSPACE, contract_id: options.contract ?? null }
      : options.row;
  const chain = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(async () => {
      order.push("source-read");
      return { data: row, error: options.error ?? null };
    }),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  const from = vi.fn(() => chain);
  return { db: { rpc, from } as never, rpc, from, chain, effects, order };
}

beforeEach(() => dispatch.mockReset().mockResolvedValue({ created: true }));

it("allows canonical authorization but stops standalone-service finance with an auditable step error before writes", async () => {
  const c = client();
  const result = await runActions(c.db, [create], source({ contract_id: CONTRACT }));
  expect(result.hadError).toBe(true);
  expect(result.log).toMatchObject([
    {
      action: "create_record",
      ok: false,
      step_path: "1",
      error: expect.stringContaining("financeiro manual"),
    },
  ]);
  expect(c.order).toEqual(["sales_worker_authorize", "source-read"]);
  expect(c.effects).toEqual([]);
  expect(c.from).toHaveBeenCalledExactlyOnceWith("services");
  expect(c.chain.select).toHaveBeenCalledExactlyOnceWith("id,workspace_id,contract_id");
  expect(c.chain.eq.mock.calls).toEqual([
    ["id", SOURCE],
    ["workspace_id", WORKSPACE],
  ]);
  expect(c.rpc.mock.calls[0][1]).toMatchObject({
    p_refs: [{ workflow_version: 2 }, { record_table: "services", id: SOURCE }],
  });
});

it("rejects missing permission before reading the service or reaching financial actions", async () => {
  const c = client({ allowed: false, contract: CONTRACT });
  const result = await runActions(c.db, [create], source());
  expect(result.hadError).toBe(true);
  expect(result.log[0].error).toContain("Execução suspensa");
  expect(c.from).not.toHaveBeenCalled();
  expect(c.effects).toEqual([]);
});
it("preserves explicit deny before reading the service or reaching financial actions", async () => {
  const c = client({ allowed: false, contract: CONTRACT });
  const result = await runActions(c.db, [create], source());
  expect(result.hadError).toBe(true);
  expect(result.log[0].error).toContain("Execução suspensa");
  expect(c.from).not.toHaveBeenCalled();
  expect(c.effects).toEqual([]);
});
it("isolates a foreign workspace through canonical source proof before the additional service read", async () => {
  const c = client({ allowed: false, contract: CONTRACT });
  const result = await runActions(c.db, [create], { ...source(), workspaceId: "foreign" });
  expect(result.hadError).toBe(true);
  expect(result.log[0].error).toContain("Execução suspensa");
  expect(c.from).not.toHaveBeenCalled();
  expect(c.effects).toEqual([]);
});
it("rejects inactive membership before reading the service or reaching financial actions", async () => {
  const c = client({ allowed: false, contract: CONTRACT });
  const result = await runActions(c.db, [create], source());
  expect(result.hadError).toBe(true);
  expect(result.log[0].error).toContain("Execução suspensa");
  expect(c.from).not.toHaveBeenCalled();
  expect(c.effects).toEqual([]);
});
it("preserves a read-only executor denial before reading the service or reaching financial actions", async () => {
  const c = client({ allowed: false, contract: CONTRACT });
  const result = await runActions(c.db, [create], source());
  expect(result.hadError).toBe(true);
  expect(result.log[0].error).toContain("Execução suspensa");
  expect(c.from).not.toHaveBeenCalled();
  expect(c.effects).toEqual([]);
});

it("preserves an authorized contracted service's financial step despite a stale null snapshot", async () => {
  const c = client({ contract: CONTRACT });
  const result = await runActions(c.db, [create], source({ contract_id: null }));
  expect(result.hadError).toBe(false);
  expect(c.effects).toEqual([create.values]);
  expect(c.order).toEqual([
    "sales_worker_authorize",
    "source-read",
    "finance_source_automation_blocked",
    "sales_workflow_record_reconciled",
  ]);
});

it.each([
  { type: "create_payable_schedule", amount: "50" },
  { type: "create_receivable_invoice", amount: "50" },
  { type: "cancel_payable_schedules", person_id: "person-1" },
] satisfies WorkflowAction[])(
  "blocks the named financial action $type for an operational service",
  async (action) => {
    const c = client();
    const result = await runActions(c.db, [action], source());
    expect(result.hadError).toBe(true);
    expect(result.log[0].error).toContain("financeiro manual");
    expect(c.from).toHaveBeenCalledExactlyOnceWith("services");
    expect(c.effects).toEqual([]);
  },
);

for (const table of [
  "financial_entries",
  "bank_payments",
  "recurring_plans",
  "subscription_invoices",
  "customer_invoices",
] satisfies WorkflowWritableTable[]) {
  it.each([
    { type: "create_record", table, values: {} },
    { type: "update_record", table, target_id: "entry-1", values: { description: "change" } },
    { type: "delete_record", table, target_id: "entry-1" },
  ] satisfies WorkflowAction[])(
    `blocks $type on ${table} even when the financial payload omits service_id`,
    async (action) => {
      const c = client();
      await expect(authorizeWorkflowStep(c.db, source(), action)).rejects.toThrow(
        "financeiro manual",
      );
      expect(isServiceWorkflowFinancialAction(action)).toBe(true);
      expect(c.effects).toEqual([]);
    },
  );
}

it.each([
  { row: null },
  { error: { message: "statement timeout; sensitive internal detail" } },
  { row: { id: SOURCE, workspace_id: "foreign", contract_id: CONTRACT } },
  { row: { id: "other-service", workspace_id: WORKSPACE, contract_id: CONTRACT } },
  { row: { id: SOURCE, workspace_id: WORKSPACE } },
])("fails closed when the proved source cannot be read or matched: %j", async (options) => {
  const c = client(options);
  await expect(authorizeWorkflowStep(c.db, source(), create)).rejects.toThrow(
    "confirmar a origem atual",
  );
  expect(c.effects).toEqual([]);
});

it("does not suppress source eligibility, notifications or non-financial steps", async () => {
  const c = client();
  await authorizeWorkflowStep(c.db, source());
  const result = await runActions(
    c.db,
    [
      notify,
      { type: "format_data", op: "template_string", template: "prepared", target_var: "ready" },
    ],
    source(),
  );
  expect(result.hadError).toBe(false);
  expect(result.log.map((step) => step.action)).toEqual(["send_notification", "format_data"]);
  expect(dispatch).toHaveBeenCalledOnce();
  expect(c.from).not.toHaveBeenCalled();
});

it("checks a nested financial step after preserving an earlier notification", async () => {
  const c = client();
  const result = await runActions(
    c.db,
    [notify, { type: "branch_if", filters: [], then: [create], else: [] }],
    source(),
  );
  expect(dispatch).toHaveBeenCalledOnce();
  expect(result.hadError).toBe(true);
  expect(
    result.log.some(
      (step) =>
        step.action === "create_record" &&
        step.ok === false &&
        step.error?.includes("financeiro manual"),
    ),
  ).toBe(true);
  expect(c.effects).toEqual([]);
});

it("preserves independently authorized financial workflows when no later reconciliation exists", async () => {
  const c = client();
  const result = await runActions(c.db, [create], { ...source(), entity: "financial_entries" });
  expect(result.hadError).toBe(false);
  expect(c.effects).toEqual([create.values]);
  expect(c.from).not.toHaveBeenCalled();
  expect(c.rpc).toHaveBeenCalledWith("finance_source_automation_blocked", {
    p_table: "financial_entries",
    p_source: SOURCE,
    p_workspace: WORKSPACE,
  });
});

it.each([
  "contracts",
  "financial_entries",
  "projects",
  "project_tasks",
  "project_milestones",
] as const)(
  "blocks reconciled %s financial steps even when their payload omits every relationship",
  async (entity) => {
    const c = client({ reconciled: true });
    const result = await runActions(c.db, [create], { ...source(), entity });
    expect(result.hadError).toBe(true);
    expect(result.log[0].error).toContain("Contrato conciliado usa financeiro manual");
    expect(c.order).toEqual(["sales_worker_authorize", "finance_source_automation_blocked"]);
    expect(c.effects).toEqual([]);
    expect(c.rpc.mock.calls[1]).toEqual([
      "finance_source_automation_blocked",
      {
        p_table: entity,
        p_source: SOURCE,
        p_workspace: WORKSPACE,
      },
    ]);
  },
);

it("blocks reconciled contracted service finance without confusing it with original standalone provenance", async () => {
  const c = client({ contract: CONTRACT, reconciled: true });
  await expect(authorizeWorkflowStep(c.db, source(), create)).rejects.toThrow(
    "Contrato conciliado",
  );
  expect(c.order).toEqual([
    "sales_worker_authorize",
    "source-read",
    "finance_source_automation_blocked",
  ]);
  expect(c.effects).toEqual([]);
});

it.each([
  { type: "increment_field", field: "amount", amount: 10 },
  { type: "set_field", field: "description", value: "alterado" },
  { type: "clear_field", field: "notes" },
] satisfies WorkflowAction[])(
  "blocks direct $type writes on a reconciled financial source",
  async (action) => {
    const c = client({ reconciled: true });
    await expect(
      authorizeWorkflowStep(c.db, { ...source(), entity: "financial_entries" }, action),
    ).rejects.toThrow("Contrato conciliado");
    expect(c.effects).toEqual([]);
  },
);

it("fails closed without disclosing private diagnostics when reconciliation cannot be confirmed", async () => {
  const c = client({ reconciliationFailure: true });
  await expect(
    authorizeWorkflowStep(c.db, { ...source(), entity: "contracts" }, create),
  ).rejects.toThrow("Não foi possível conferir a conciliação atual");
  expect(c.effects).toEqual([]);
});

it("never uses a later-reconciliation predicate as a replacement for current canonical worker authority", async () => {
  const c = client({ allowed: false, reconciled: false });
  await expect(
    authorizeWorkflowStep(c.db, { ...source(), entity: "contracts" }, create),
  ).rejects.toThrow("Execução suspensa");
  expect(c.order).toEqual(["sales_worker_authorize"]);
  expect(c.effects).toEqual([]);
});
