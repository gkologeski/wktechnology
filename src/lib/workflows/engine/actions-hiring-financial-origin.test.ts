import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { RunCtx } from "./run-context";

const dependencies = vi.hoisted(() => ({
  createContract: vi.fn(),
  workRpc: vi.fn(),
}));

vi.mock("../engine-shared.server", () => ({ renderTokens: (value: unknown) => value }));
vi.mock("@/lib/contracts/contract-create.server", () => ({
  createContractShared: dependencies.createContract,
}));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: dependencies.workRpc }));

import { handleHiringAction } from "./actions-hiring.server";

const SOURCE_ID = "12345678-1234-4123-8123-123456789001";
const PERSON_ID = "12345678-1234-4123-8123-123456789002";
const CONTRACT_ID = "12345678-1234-4123-8123-123456789003";
const ENTRY_ID = "12345678-1234-4123-8123-123456789004";

type EntryPayload = Record<string, unknown> & { metadata?: Record<string, unknown> };

/** Capture the actual insert, including the first-row and child-row execution paths. */
function financialClient() {
  const inserts: EntryPayload[] = [];
  const sourceFilters: Array<[string, unknown]> = [];
  const from = vi.fn((table: string) => {
    if (table !== "financial_entries") throw new Error(`Unexpected write/read: ${table}`);
    const result = { data: null, error: null, count: 0 };
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn((key: string, value: unknown) => {
        sourceFilters.push([key, value]);
        return query;
      }),
      like: vi.fn().mockReturnThis(),
      insert: vi.fn((payload: EntryPayload | EntryPayload[]) => {
        inserts.push(...structuredClone(Array.isArray(payload) ? payload : [payload]));
        return query;
      }),
      single: vi.fn().mockResolvedValue({ data: { id: ENTRY_ID }, error: null }),
      then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
    };
    return query;
  });
  return { client: { from } as unknown as SupabaseClient, inserts, sourceFilters };
}

describe("hiring payable schedule financial source provenance", () => {
  it.each([
    { label: "with a hiring contract", contractId: CONTRACT_ID },
    { label: "without a hiring contract", contractId: undefined },
  ])(
    "persists the workflow source on both financial installments $label",
    async ({ contractId }) => {
      dependencies.createContract.mockClear();
      dependencies.workRpc.mockClear();
      const { client, inserts, sourceFilters } = financialClient();
      const context: RunCtx = {
        ownerId: "run-owner",
        workspaceId: "source-workspace",
        workflowId: "hiring-workflow",
        entity: "services",
        entityId: SOURCE_ID,
        after: { id: SOURCE_ID },
        before: null,
        vars: {
          contratacao: { person_id: PERSON_ID, ...(contractId && { contract_id: contractId }) },
        },
      };

      const result = await handleHiringAction(
        client,
        {
          type: "create_payable_schedule",
          amount: "1500",
          installments: 2,
          day_of_month: 10,
          starts_at: "2026-11-01",
          description: "Prestação de serviços",
        },
        context,
        "2026-11-29T12:00:00.000Z",
      );

      expect(result).toMatchObject({ ok: true, detail: { entries: 2, parent_entry_id: ENTRY_ID } });
      expect(sourceFilters).toContainEqual(["workspace_id", "source-workspace"]);
      expect(inserts).toHaveLength(2);
      for (const row of inserts) {
        expect(row).toMatchObject({
          workspace_id: "source-workspace",
          owner_id: "run-owner",
          direction: "payable",
          origin_type: contractId ? "contract" : "manual",
          contract_id: contractId ?? null,
          origin_id: contractId ?? null,
          amount: 1500,
          metadata: {
            person_id: PERSON_ID,
            origin: "workflow_hiring",
            workflow_id: "hiring-workflow",
            source_entity: "services",
            source_id: SOURCE_ID,
          },
        });
      }
      expect(inserts[0]).toMatchObject({ installment_number: 1, due_date: "2026-11-10" });
      expect(inserts[0]).not.toHaveProperty("parent_entry_id");
      expect(inserts[1]).toMatchObject({
        installment_number: 2,
        due_date: "2026-12-10",
        parent_entry_id: ENTRY_ID,
      });
      expect(dependencies.createContract).not.toHaveBeenCalled();
      expect(dependencies.workRpc).not.toHaveBeenCalled();
    },
  );
});
