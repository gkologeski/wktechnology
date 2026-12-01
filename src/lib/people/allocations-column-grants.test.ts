import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hrRecordAccess: vi.fn(),
  mergeHrPrivate: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const chain = {
      middleware: () => chain,
      inputValidator: () => chain,
      handler: (fn: unknown) => fn,
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/hr-records.server", () => ({
  assertHrChildMutation: vi.fn(),
  assertHrRecordAccess: mocks.hrRecordAccess,
}));
vi.mock("@/lib/access-control/hr-private.server", () => ({
  mergeHrPrivate: mocks.mergeHrPrivate,
  protectHrPrivatePayload: vi.fn(),
}));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: vi.fn(),
}));

import { listAllocationsByPerson } from "./allocations.functions";

const PERSON_ID = "2f02a5f4-a38c-4915-886e-26d80b015517";
const MIGRATION_PATH = resolve(
  process.cwd(),
  "drizzle/migrations/0522_people_allocations_public_column_select_grants.sql",
);

function callListAllocations(personId: string) {
  const client = { from: mocks.from };
  return (listAllocationsByPerson as unknown as (args: unknown) => Promise<unknown>)({
    data: { person_id: personId },
    context: { supabase: client, userId: "actor-id" },
  });
}

function stripSqlComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}

describe("0522 people_allocations and people public column SELECT grants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.order.mockResolvedValue({ data: [], error: null });
    mocks.eq.mockReturnValue({ order: mocks.order });
    mocks.select.mockReturnValue({ eq: mocks.eq });
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.mergeHrPrivate.mockImplementation(
      async (_client, _resource, rows: Array<{ id: string }>) =>
        rows.map((row) => ({ ...row, can_view_private: false, can_update_private: false })),
    );
  });

  it("grants SELECT only on the missing public columns to authenticated and keeps private columns revoked", () => {
    const rawSql = readFileSync(MIGRATION_PATH, "utf8");
    const sql = stripSqlComments(rawSql);

    expect(sql).not.toMatch(/\bTO\s+(?:anon|PUBLIC)\b/i);
    expect(sql).not.toMatch(/GRANT\s+SELECT\s+ON\s+TABLE/i);

    const allocMatch =
      /GRANT\s+SELECT\s*\(([^)]+)\)\s*ON\s+TABLE\s+public\.people_allocations\s+TO\s+authenticated\s*;/i.exec(
        sql,
      );
    expect(allocMatch).not.toBeNull();
    const allocCols = (allocMatch?.[1] ?? "")
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    expect(allocCols).toEqual([
      "hiring_engagement_id",
      "period_override_reason",
      "lifecycle_request_id",
      "lifecycle_predecessor_id",
    ]);
    expect(allocCols).not.toContain("billable_rate");
    expect(allocCols).not.toContain("cost_rate");

    const peopleMatch =
      /GRANT\s+SELECT\s*\(([^)]+)\)\s*ON\s+TABLE\s+public\.people\s+TO\s+authenticated\s*;/i.exec(
        sql,
      );
    expect(peopleMatch).not.toBeNull();
    const peopleCols = (peopleMatch?.[1] ?? "")
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    expect(peopleCols).toEqual(["hiring_legal_entity_id", "legal_entity_id"]);
    for (const sensitive of [
      "cost_hour",
      "monthly_cost",
      "personal_doc",
      "bank",
      "bank_agency",
      "bank_account",
      "pix_key",
      "address",
    ]) {
      expect(peopleCols).not.toContain(sensitive);
    }
  });

  it("allows an active member with allocations view permission to read public columns and keeps financial rates gated", async () => {
    mocks.hrRecordAccess.mockResolvedValue(undefined);
    mocks.order.mockResolvedValue({
      data: [
        {
          id: "alloc-1",
          person_id: PERSON_ID,
          hiring_engagement_id: "eng-1",
          period_override_reason: "Prorrogação aprovada",
          contract: { title: "Contrato NexID", number: "C-202611-3015" },
          purchase_contract: null,
          projects: { name: "CT/NexID - 10/2026" },
          manager: { full_name: "Anderson Caldas" },
        },
      ],
      error: null,
    });

    const result = (await callListAllocations(PERSON_ID)) as Array<Record<string, unknown>>;

    expect(mocks.hrRecordAccess).toHaveBeenCalledWith(
      expect.anything(),
      "person_allocations",
      "view",
      PERSON_ID,
    );
    expect(mocks.from).toHaveBeenCalledWith("people_allocations");
    const selectArg = String(mocks.select.mock.calls[0]?.[0] ?? "");
    expect(selectArg).toContain("hiring_engagement_id");
    expect(selectArg).toContain("period_override_reason");
    expect(selectArg).not.toContain("billable_rate");
    expect(selectArg).not.toContain("cost_rate");
    expect(mocks.mergeHrPrivate).toHaveBeenCalledWith(
      expect.anything(),
      "allocations_financial",
      expect.any(Array),
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.["can_view_financials"]).toBe(false);
    expect(result[0]?.["project_name"]).toBe("CT/NexID - 10/2026");
  });

  it("denies a member missing allocations view permission before querying people_allocations", async () => {
    mocks.hrRecordAccess.mockRejectedValue(
      new Error("Você está sem permissão para visualizar alocações desta pessoa."),
    );

    await expect(callListAllocations(PERSON_ID)).rejects.toThrow("sem permissão");
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("denies an actor with an explicit deny override before querying people_allocations", async () => {
    mocks.hrRecordAccess.mockRejectedValue(
      new Error("Acesso negado explicitamente (deny) para techpeople.allocations.view."),
    );

    await expect(callListAllocations(PERSON_ID)).rejects.toThrow("negado");
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("denies a person belonging to a foreign workspace before querying people_allocations", async () => {
    mocks.hrRecordAccess.mockRejectedValue(
      new Error("Registro indisponível fora do workspace ativo."),
    );

    await expect(callListAllocations(PERSON_ID)).rejects.toThrow("workspace ativo");
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("denies an inactive workspace member before querying people_allocations", async () => {
    mocks.hrRecordAccess.mockRejectedValue(
      new Error("Membro inativo sem permissão de acesso ao workspace."),
    );

    await expect(callListAllocations(PERSON_ID)).rejects.toThrow("inativo");
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
