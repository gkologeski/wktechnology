import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertContactFilterAccess,
  resolveContactFilterIds,
} from "./contact-advanced-filters.server";
import { FILTER_FIELDS } from "./whatsapp/campaign-audience";

vi.mock("./whatsapp/campaign-audience.server", () => ({
  loadServerFilterFields: async () => structuredClone(FILTER_FIELDS),
}));
function client(ctx: Record<string, unknown>, denied = false) {
  const rpc = vi.fn(async (name: string) => {
    if (name === "work_access_context") return { data: ctx, error: null };
    if (name === "sales_area_authorize")
      return { data: true, error: denied ? { message: "denied" } : null };
    return { data: ["contact-1"], error: null };
  });
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}
const input = {
  groupsLogic: "or" as const,
  groups: [
    {
      logic: "and" as const,
      filters: [
        {
          entity: "contacts" as const,
          column: "whatsapp_e164",
          op: "is_not_null" as const,
          value: "",
        },
      ],
    },
  ],
};
describe("contact filter authorization", () => {
  it("permite leitura autorizada no workspace ativo", async () => {
    const { db, rpc } = client({ workspace: "wk", actor: "user" });
    expect(await resolveContactFilterIds(db, "user", "wk", input)).toEqual(["contact-1"]);
    expect(rpc).toHaveBeenCalledWith(
      "wa_campaign_audience_ids",
      expect.objectContaining({ p_workspace: "wk", p_base: "contacts" }),
    );
  });
  it("nega sem chave de leitura antes da consulta", async () => {
    const { db, rpc } = client({ workspace: "wk", actor: "user" }, true);
    await expect(resolveContactFilterIds(db, "user", "wk", input)).rejects.toThrow("denied");
    expect(rpc.mock.calls.some(([name]) => name === "wa_campaign_audience_ids")).toBe(false);
  });
  it("nega deny explícito sem fallback de dados", async () => {
    const { db, rpc } = client({ workspace: "wk", actor: "user", keys: {}, deny: true }, true);
    await expect(resolveContactFilterIds(db, "user", "wk", input)).rejects.toThrow("denied");
    expect(rpc.mock.calls.some(([name]) => name === "wa_campaign_audience_ids")).toBe(false);
  });
  it("nega outro workspace", async () => {
    const { db, rpc } = client({ workspace: "other", actor: "user" });
    await expect(assertContactFilterAccess(db, "user", "wk")).rejects.toThrow("workspace");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("nega membro inativo", async () => {
    const { db, rpc } = client({});
    await expect(resolveContactFilterIds(db, "user", "wk", input)).rejects.toThrow("Membro ativo");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("recusa resultados acima do limite sem truncar", async () => {
    const { db, rpc } = client({ workspace: "wk", actor: "user" });
    rpc.mockImplementation(async (name) => ({
      data:
        name === "work_access_context"
          ? { workspace: "wk", actor: "user" }
          : name === "sales_area_authorize"
            ? true
            : Array(5001).fill("id"),
      error: null,
    }));
    await expect(resolveContactFilterIds(db, "user", "wk", input)).rejects.toThrow("mais de 5.000");
  });
});
