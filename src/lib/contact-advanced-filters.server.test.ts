import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertContactFilterAccess,
  resolveContactFilterIds,
  contactExportRows,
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

const EXPORT_ID = "10000000-0000-4000-8000-000000000001";
function exportClient(
  options: {
    exportDenied?: string;
    viewDenied?: boolean;
    workspace?: string;
    inactive?: boolean;
    rowDenied?: boolean;
    hidden?: boolean;
    readFailure?: boolean;
  } = {},
) {
  const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) => {
    if (name === "work_access_context")
      return {
        data: options.inactive ? {} : { workspace: options.workspace ?? "wk", actor: "user" },
        error: null,
      };
    if (name === "sales_area_authorize")
      return {
        data: true,
        error:
          options.viewDenied || (args?.a === "export" && options.exportDenied)
            ? { message: options.exportDenied || "Missing contact view" }
            : null,
      };
    return {
      data: options.hidden
        ? []
        : (args?.ids as string[]).map((id) => ({
            id,
            can_view: true,
            can_export: !options.rowDenied,
          })),
      error: null,
    };
  });
  const select = vi.fn(),
    eq = vi.fn(),
    inIds = vi.fn(async (_column: string, ids: string[]) => ({
      data: ids.map((id) => ({ id, first_name: "Contato legível", email: null, phone: null })),
      error: options.readFailure ? { message: "Read policy changed" } : null,
    }));
  const query = { select, eq, in: inIds };
  select.mockReturnValue(query);
  eq.mockReturnValue(query);
  const from = vi.fn(() => query);
  return { db: { rpc, from } as unknown as SupabaseClient, rpc, from, select, eq, inIds };
}

describe("contact export authorization", () => {
  it("requires both view and export and each row's canonical export scope before reading the masked projection", async () => {
    const h = exportClient();
    expect(await contactExportRows(h.db, "user", "wk", [EXPORT_ID, EXPORT_ID])).toEqual([
      { id: EXPORT_ID, first_name: "Contato legível", email: null, phone: null },
    ]);
    expect(h.rpc).toHaveBeenCalledWith("sales_area_authorize", {
      r: "techsales.contacts",
      a: "export",
      t: null,
      i: null,
    });
    expect(h.rpc).toHaveBeenCalledWith("sales_capabilities", { t: "contacts", ids: [EXPORT_ID] });
    expect(h.from).toHaveBeenCalledWith("contacts");
    expect(h.from.mock.contexts[0]).toBe(h.db);
    expect(h.eq).toHaveBeenCalledWith("workspace_id", "wk");
    expect(h.eq).toHaveBeenCalledWith("audience", "sales");
    expect(h.select.mock.calls[0]![0]).not.toMatch(/custom_fields|hs_raw|external_ids|token/);
  });
  it("rejects a missing export key for a user who can view contacts", async () => {
    const h = exportClient({ exportDenied: "Missing export key" });
    await expect(contactExportRows(h.db, "user", "wk", [EXPORT_ID])).rejects.toThrow(
      "Missing export key",
    );
    expect(h.from).not.toHaveBeenCalled();
    expect(h.rpc.mock.calls.some(([name]) => name === "sales_capabilities")).toBe(false);
  });
  it("preserves explicit export deny for a user who can view contacts", async () => {
    const h = exportClient({ exportDenied: "Explicit export deny" });
    await expect(contactExportRows(h.db, "user", "wk", [EXPORT_ID])).rejects.toThrow(
      "Explicit export deny",
    );
    expect(h.from).not.toHaveBeenCalled();
    expect(h.rpc.mock.calls.some(([name]) => name === "sales_capabilities")).toBe(false);
  });
  it("does not treat an export grant as permission to view contacts", async () => {
    const h = exportClient({ viewDenied: true });
    await expect(contactExportRows(h.db, "user", "wk", [EXPORT_ID])).rejects.toThrow(
      "Missing contact view",
    );
    expect(h.from).not.toHaveBeenCalled();
  });
  it("rejects a different active workspace before looking up export scopes", async () => {
    const h = exportClient({ workspace: "other" });
    await expect(contactExportRows(h.db, "user", "wk", [EXPORT_ID])).rejects.toThrow("workspace");
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.from).not.toHaveBeenCalled();
  });
  it("rejects an inactive member before reading values", async () => {
    const h = exportClient({ inactive: true });
    await expect(contactExportRows(h.db, "user", "wk", [EXPORT_ID])).rejects.toThrow(
      "Membro ativo",
    );
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.from).not.toHaveBeenCalled();
  });
  it.each([{ rowDenied: true }, { hidden: true }])(
    "rejects a restricted or foreign row without returning a partial export: %j",
    async (options) => {
      const h = exportClient(options);
      await expect(contactExportRows(h.db, "user", "wk", [EXPORT_ID])).rejects.toThrow(
        "sem permissão para exportar",
      );
      expect(h.from).not.toHaveBeenCalled();
    },
  );
  it("propagates a caller/RLS read failure instead of exporting cached browser rows", async () => {
    const h = exportClient({ readFailure: true });
    await expect(contactExportRows(h.db, "user", "wk", [EXPORT_ID])).rejects.toThrow(
      "Read policy changed",
    );
  });
  it("rejects incomplete results after visibility changes during the export", async () => {
    const h = exportClient();
    h.inIds.mockResolvedValueOnce({ data: [], error: null });
    await expect(contactExportRows(h.db, "user", "wk", [EXPORT_ID])).rejects.toThrow(
      "Atualize a lista",
    );
  });
  it("validates IDs and the operation limit before any query", async () => {
    const h = exportClient();
    for (const ids of [[], ["injected-column"], Array(5001).fill(EXPORT_ID)])
      await expect(contactExportRows(h.db, "user", "wk", ids)).rejects.toThrow();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.from).not.toHaveBeenCalled();
  });
});
