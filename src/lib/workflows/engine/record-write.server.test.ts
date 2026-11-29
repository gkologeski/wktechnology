import { expect, it, vi } from "vitest";
import { workflowRecord } from "./record-write.server";
import type { RunCtx } from "./run-context";

const context: RunCtx = {
  workflowId: "10000000-0000-4000-8000-000000000001",
  workflowVersion: 7,
  workspaceId: "20000000-0000-4000-8000-000000000001",
  entity: "contracts",
  entityId: "30000000-0000-4000-8000-000000000001",
  ownerId: "40000000-0000-4000-8000-000000000001",
  before: null,
  after: { contract_id: "stale-snapshot", workspace_id: "another-workspace" },
};

for (const entity of [
  "contracts",
  "services",
  "financial_entries",
  "projects",
  "project_tasks",
  "project_milestones",
] as const) {
  it.each(["create", "update", "delete"] as const)(
    `carries proved ${entity} source into the same atomic financial %s RPC`,
    async (action) => {
      const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({
        data: { id: "result" },
        error: null,
      }));
      const source = { ...context, entity };
      await expect(
        workflowRecord(
          { rpc } as never,
          source,
          "financial_entries",
          action,
          action === "create" ? null : context.entityId,
          {},
        ),
      ).resolves.toEqual({ id: "result" });
      expect(rpc).toHaveBeenCalledExactlyOnceWith("sales_workflow_record_reconciled", {
        p_workflow: source.workflowId,
        p_version: 7,
        p_table: "financial_entries",
        p_action: action,
        p_id: action === "create" ? null : context.entityId,
        p_payload: {},
        p_source_table: entity,
        p_source_id: source.entityId,
      });
    },
  );
}

it("does not treat financial payload or a stale event snapshot as source proof", async () => {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({
    data: { id: "result" },
    error: null,
  }));
  const payload = { p_source_table: "leads", p_source_id: "spoofed", workspace_id: "spoofed" };
  await workflowRecord({ rpc } as never, context, "financial_entries", "create", null, payload);
  expect(rpc.mock.calls[0]).toEqual([
    "sales_workflow_record_reconciled",
    expect.objectContaining({
      p_source_table: "contracts",
      p_source_id: context.entityId,
      p_payload: payload,
    }),
  ]);
});

it("preserves the original writer for nonfinancial and unrelated source actions", async () => {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({
    data: { id: "result" },
    error: null,
  }));
  await workflowRecord({ rpc } as never, context, "activities", "create", null, {
    subject: "Nota",
  });
  await workflowRecord(
    { rpc } as never,
    { ...context, entity: "leads" },
    "financial_entries",
    "create",
    null,
    {},
  );
  expect(rpc.mock.calls.map((call) => call[0])).toEqual([
    "sales_workflow_record",
    "sales_workflow_record",
  ]);
  for (const call of rpc.mock.calls) expect(call[1]).not.toHaveProperty("p_source_id");
});

it("fails closed before invoking financial transport when source context is absent", async () => {
  const rpc = vi.fn();
  await expect(
    workflowRecord(
      { rpc } as never,
      { ...context, entityId: "" },
      "financial_entries",
      "create",
      null,
    ),
  ).rejects.toThrow("origem atual");
  await expect(
    workflowRecord(
      { rpc } as never,
      { ...context, workflowId: undefined },
      "activities",
      "create",
      null,
    ),
  ).rejects.toThrow("origem de autorização");
  expect(rpc).not.toHaveBeenCalled();
});
