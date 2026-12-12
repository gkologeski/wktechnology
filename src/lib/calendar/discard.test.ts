import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { discardCalendarEventAsUser } from "./discard.server";
type Scenario = "allowed" | "missing" | "deny" | "foreign" | "inactive" | "colleague" | "zero";
function setup(scenario: Scenario = "allowed", past = false) {
  const removed = vi.fn();
  const event = {
    id: "event",
    calendar_account_id: "account",
    provider_event_id: "abc123",
    start_at: past ? "2020-01-01T00:00:00Z" : "2090-01-01T00:00:00Z",
  };
  const client = {
    rpc: async () => ({ data: !["missing", "deny", "inactive"].includes(scenario), error: null }),
    from: (table: string) => {
      let deleting = false;
      const q = {
        eq: (_key: string, _value: unknown) => q,
        gt: (_key: string, _value: unknown) => q,
        delete: () => {
          deleting = true;
          return q;
        },
        select: () => {
          if (deleting) {
            removed();
            return Promise.resolve({
              data: scenario === "zero" ? [] : [{ id: "event" }],
              error: null,
            });
          }
          return q;
        },
        maybeSingle: async () => ({
          data:
            table === "profiles"
              ? { active_workspace_id: scenario === "foreign" ? "ws2" : "ws" }
              : table === "calendar_accounts"
                ? scenario === "colleague"
                  ? null
                  : { id: "account" }
                : scenario === "foreign"
                  ? null
                  : event,
          error: null,
        }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  const effects = {
    confirmRemoved: vi.fn(async () => true),
    audit: vi.fn(async () => ({ error: null })),
  };
  return {
    removed,
    effects,
    run: () =>
      discardCalendarEventAsUser({ id: "event" }, { supabase: client, userId: "owner" }, effects),
  };
}
describe("calendar discard authorization", () => {
  it("discard allows authorized owner after confirmed Google removal", async () => {
    const s = setup();
    await expect(s.run()).resolves.toEqual({ ok: true });
    expect(s.removed).toHaveBeenCalledOnce();
    expect(s.effects.audit).toHaveBeenCalledOnce();
  });
  it("discard rejects missing permission", async () => {
    const s = setup("missing");
    await expect(s.run()).rejects.toThrow();
    expect(s.removed).not.toHaveBeenCalled();
    expect(s.effects.confirmRemoved).not.toHaveBeenCalled();
  });
  it("discard rejects explicit deny", async () => {
    const s = setup("deny");
    await expect(s.run()).rejects.toThrow();
    expect(s.removed).not.toHaveBeenCalled();
    expect(s.effects.confirmRemoved).not.toHaveBeenCalled();
  });
  it("discard rejects foreign workspace", async () => {
    const s = setup("foreign");
    await expect(s.run()).rejects.toThrow();
    expect(s.removed).not.toHaveBeenCalled();
    expect(s.effects.confirmRemoved).not.toHaveBeenCalled();
  });
  it("discard rejects inactive membership", async () => {
    const s = setup("inactive");
    await expect(s.run()).rejects.toThrow();
    expect(s.removed).not.toHaveBeenCalled();
    expect(s.effects.confirmRemoved).not.toHaveBeenCalled();
  });
  it("discard rejects another account owner", async () => {
    const s = setup("colleague");
    await expect(s.run()).rejects.toThrow();
    expect(s.removed).not.toHaveBeenCalled();
    expect(s.effects.confirmRemoved).not.toHaveBeenCalled();
  });
  it("preserves past meetings", async () => {
    const s = setup("allowed", true);
    await expect(s.run()).rejects.toThrow("passadas");
    expect(s.removed).not.toHaveBeenCalled();
  });
  it("preserves a still-live Google event", async () => {
    const s = setup();
    s.effects.confirmRemoved.mockResolvedValue(false);
    await expect(s.run()).rejects.toThrow("ainda existe");
    expect(s.removed).not.toHaveBeenCalled();
  });
  it("refuses deletion when audit cannot be saved", async () => {
    const s = setup();
    s.effects.audit.mockResolvedValue({ error: { message: "failed" } } as never);
    await expect(s.run()).rejects.toThrow("registrar");
    expect(s.removed).not.toHaveBeenCalled();
  });
  it("RLS zero rows is never reported as successful deletion", async () => {
    const s = setup("zero");
    await expect(s.run()).rejects.toThrow("Não foi possível remover");
  });
});
