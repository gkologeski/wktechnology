import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
  activeWorkspace: vi.fn(),
  templates: vi.fn(),
  workRpc: vi.fn(),
}));

vi.mock("@/lib/active-workspace.server", () => ({
  resolveActiveWorkspace: mocks.activeWorkspace,
}));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: mocks.workRpc }));
vi.mock("./proposal-sales-template.server", () => ({
  listEligibleSalesTemplateIds: mocks.templates,
}));

import { buildProposalDraft } from "./proposal-draft.server";
import { proposalFromQuote } from "@/lib/sales-flow.server";

const W = "aaaaaaaa-0000-4000-8000-000000000001";
const U = "10000000-0000-4000-8000-000000000001";
const Q = "50000000-0000-4000-8000-000000000001";
const CANCELED = "20000000-0000-4000-8000-000000000001";
const ACTIVE = "20000000-0000-4000-8000-000000000002";
const CREATED = "20000000-0000-4000-8000-000000000003";

type Row = Record<string, unknown>;

function quoteRow() {
  return {
    id: Q,
    number: "COT-1",
    title: "Cotação comercial",
    deal_id: null,
    contact_id: null,
    company_id: null,
    currency: "BRL",
    total: 900,
    terms: null,
    notes: null,
    valid_until: null,
    service_line: null,
    assigned_to: null,
    payment_terms: {},
    legal_entity_id: null,
  };
}

function fakeDatabase(tables: Record<string, Row[]>) {
  const inserted: Array<{ table: string; row: Row }> = [];
  const from = vi.fn((table: string) => {
    let rows = [...(tables[table] ?? [])];
    let rowLimit: number | null = null;
    let pendingInsert: Row | null = null;

    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((field: string, value: unknown) => {
        rows = rows.filter((row) => row[field] === value);
        return query;
      }),
      neq: vi.fn((field: string, value: unknown) => {
        rows = rows.filter((row) => row[field] !== value);
        return query;
      }),
      limit: vi.fn((value: number) => {
        rowLimit = value;
        return query;
      }),
      order: vi.fn(async () => ({
        data: rowLimit === null ? rows : rows.slice(0, rowLimit),
        error: null,
      })),
      maybeSingle: vi.fn(async () => ({ data: pendingInsert ?? rows[0] ?? null, error: null })),
      single: vi.fn(async () => ({ data: pendingInsert ?? rows[0] ?? null, error: null })),
      insert: vi.fn((row: Row) => {
        pendingInsert = { ...row, id: CREATED, version: 1 };
        inserted.push({ table, row });
        return query;
      }),
    };
    return query;
  });

  return { client: { from } as unknown as SupabaseClient, inserted };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activeWorkspace.mockResolvedValue(W);
  mocks.templates.mockResolvedValue([]);
  mocks.workRpc.mockResolvedValue({ workspace: W });
});

describe("reutilização de proposta por cotação", () => {
  it("abre um novo rascunho quando a única proposta da cotação está cancelada", async () => {
    const { client } = fakeDatabase({
      proposals: [{ id: CANCELED, quote_id: Q, status: "canceled" }],
      quotes: [quoteRow()],
      quote_line_items: [],
    });

    const result = await buildProposalDraft(client, { quoteId: Q });

    expect(result.reused).toBe(false);
    if (!result.reused) expect(result.draft.quote_id).toBe(Q);
  });

  it("continua reutilizando uma proposta não cancelada da cotação", async () => {
    const { client } = fakeDatabase({
      proposals: [
        { id: CANCELED, quote_id: Q, status: "canceled" },
        { id: ACTIVE, quote_id: Q, status: "draft" },
      ],
      quotes: [quoteRow()],
      quote_line_items: [],
    });

    await expect(buildProposalDraft(client, { quoteId: Q })).resolves.toEqual({
      reused: true,
      existingId: ACTIVE,
    });
  });

  it("grava uma nova proposta pela conversão direta quando a anterior está cancelada", async () => {
    const { client, inserted } = fakeDatabase({
      proposals: [{ id: CANCELED, quote_id: Q, status: "canceled" }],
      quotes: [quoteRow()],
      quote_line_items: [],
    });

    await expect(proposalFromQuote(client, U, Q)).resolves.toEqual({
      id: CREATED,
      reused: false,
    });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.row).toMatchObject({ quote_id: Q, workspace_id: W, owner_id: U });
  });

  it("não duplica uma proposta ativa na conversão direta", async () => {
    const { client, inserted } = fakeDatabase({
      proposals: [{ id: ACTIVE, quote_id: Q, status: "sent" }],
      quotes: [quoteRow()],
      quote_line_items: [],
    });

    await expect(proposalFromQuote(client, U, Q)).resolves.toEqual({
      id: ACTIVE,
      reused: true,
    });
    expect(inserted).toHaveLength(0);
  });
});
