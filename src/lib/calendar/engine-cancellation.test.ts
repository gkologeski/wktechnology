import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  current: null as unknown,
  workspace: vi.fn(),
  job: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return mocks.current;
  },
}));
vi.mock("@/lib/workspace-source.server", () => ({ workspaceOfSource: mocks.workspace }));
vi.mock("@/lib/access-control/sales-account-job.server", () => ({
  assertSalesAccountJob: mocks.job,
}));

import { syncCalendarAccount } from "./engine.server";

type FutureRow = {
  id: string;
  provider_event_id: string;
  recurring_event_id: string | null;
};

type State = {
  account: {
    id: string;
    owner_id: string;
    provider: string;
    email: string;
    primary_calendar_id: string;
    access_token: string;
    refresh_token: null;
    expires_at: string;
    sync_token: null;
    sync_page_token: null;
    sync_enabled: boolean;
    last_synced_at: null;
  };
  items: { id: string; status: string }[];
  futureRows: FutureRow[];
  eventStatus: number;
  accountUpdates: Record<string, unknown>[];
  eventUpdates: { value: Record<string, unknown>; ids: string[] }[];
  deleteCalls: { providerId: string | null; orFilter: string | null }[];
};

function fixture(): State {
  return {
    account: {
      id: "account",
      owner_id: "owner",
      provider: "google",
      email: "owner@example.test",
      primary_calendar_id: "primary",
      access_token: "token",
      refresh_token: null,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      sync_token: null,
      sync_page_token: null,
      sync_enabled: true,
      last_synced_at: null,
    },
    items: [],
    futureRows: [],
    eventStatus: 200,
    accountUpdates: [],
    eventUpdates: [],
    deleteCalls: [],
  };
}

function installDatabase(state: State) {
  const from = vi.fn((table: string) => {
    let operation = "";
    let columns = "";
    let value: Record<string, unknown> = {};
    const eqValues = new Map<string, string>();
    const inValues = new Map<string, string[]>();
    let orFilter: string | null = null;

    const execute = () => {
      if (table === "calendar_accounts" && operation === "update") {
        state.accountUpdates.push(value);
        return { data: null, error: null };
      }
      if (table === "calendar_events" && operation === "update") {
        state.eventUpdates.push({ value, ids: inValues.get("id") ?? [] });
        return { data: null, error: null };
      }
      if (table === "calendar_events" && operation === "delete") {
        state.deleteCalls.push({
          providerId: eqValues.get("provider_event_id") ?? null,
          orFilter,
        });
        return { data: [{ id: "deleted" }], error: null };
      }
      if (
        table === "calendar_events" &&
        operation === "select" &&
        columns.includes("provider_event_id") &&
        columns.includes("recurring_event_id")
      ) {
        return { data: state.futureRows, error: null };
      }
      if (operation === "select") return { data: [], error: null };
      return { data: null, error: null };
    };

    const q = {
      select: vi.fn((selected: string) => {
        columns = selected;
        if (!operation) operation = "select";
        return q;
      }),
      update: vi.fn((next: Record<string, unknown>) => {
        operation = "update";
        value = next;
        return q;
      }),
      delete: vi.fn(() => {
        operation = "delete";
        return q;
      }),
      upsert: vi.fn(() => {
        operation = "upsert";
        return q;
      }),
      eq: vi.fn((column: string, next: string) => {
        eqValues.set(column, next);
        return q;
      }),
      in: vi.fn((column: string, next: string[]) => {
        inValues.set(column, next);
        return q;
      }),
      or: vi.fn((next: string) => {
        orFilter = next;
        return q;
      }),
      gt: vi.fn(() => q),
      gte: vi.fn(() => q),
      lte: vi.fn(() => q),
      is: vi.fn(() => q),
      not: vi.fn(() => q),
      order: vi.fn(() => q),
      limit: vi.fn(() => q),
      single: vi.fn(async () => ({ data: state.account, error: null })),
      maybeSingle: vi.fn(async () => ({ data: state.account, error: null })),
      then: (resolve: (result: unknown) => unknown) => Promise.resolve(execute()).then(resolve),
    };
    return q;
  });
  mocks.current = { from };
}

function installGoogle(state: State) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/events?")) {
        return Response.json({ items: state.items, nextSyncToken: "next-sync" });
      }
      if (url.includes("/calendars/primary/events/")) {
        return state.eventStatus === 200
          ? Response.json({ status: "confirmed" })
          : new Response(null, { status: state.eventStatus });
      }
      if (url.endsWith("/calendars/primary")) return Response.json({});
      throw new Error(`Unexpected Google request: ${url}`);
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.workspace.mockResolvedValue("workspace");
  mocks.job.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("calendar sync cancellation resilience", () => {
  it("removes an externally formatted cancelled ID exactly and saves sync progress", async () => {
    const state = fixture();
    const externalId = "Outlook_ABC,owner_id.neq.y";
    state.items = [{ id: externalId, status: "cancelled" }];
    installDatabase(state);
    installGoogle(state);

    const result = await syncCalendarAccount("account");

    expect(result.deleted).toBe(1);
    expect(state.deleteCalls).toEqual([{ providerId: externalId, orFilter: null }]);
    expect(state.accountUpdates).toContainEqual(
      expect.objectContaining({ sync_token: "next-sync", last_status: "ok" }),
    );
  });

  it("rotates a probe after a rate-limit response without deleting or failing the sync", async () => {
    const state = fixture();
    state.futureRows = [{ id: "row-1", provider_event_id: "abc123", recurring_event_id: null }];
    state.eventStatus = 429;
    installDatabase(state);
    installGoogle(state);

    const result = await syncCalendarAccount("account");

    expect(result.deleted).toBe(0);
    expect(state.deleteCalls).toEqual([]);
    expect(state.eventUpdates).toEqual([
      { value: { last_synced_at: expect.any(String) }, ids: ["row-1"] },
    ]);
    expect(state.accountUpdates).toContainEqual(expect.objectContaining({ last_status: "ok" }));
  });

  it("uses exact deletion when a nonstandard stored ID is definitively absent", async () => {
    const state = fixture();
    const externalId = "_Outlook/ABC";
    state.futureRows = [{ id: "row-1", provider_event_id: externalId, recurring_event_id: null }];
    state.eventStatus = 404;
    installDatabase(state);
    installGoogle(state);

    const result = await syncCalendarAccount("account");

    expect(result.deleted).toBe(1);
    expect(state.deleteCalls).toEqual([{ providerId: externalId, orFilter: null }]);
    expect(state.accountUpdates).toContainEqual(expect.objectContaining({ last_status: "ok" }));
  });
});
