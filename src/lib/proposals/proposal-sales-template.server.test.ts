import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.admin } }));
import { listEligibleSalesTemplateIds } from "./proposal-sales-template.server";

const W = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "aaaaaaaa-0000-4000-8000-000000000002";
const P = "20000000-0000-4000-8000-000000000001";
let visible: Array<{ id: string; contract_template_id: string | null }>;
let contracts: Array<{ id: string; role: string | null; workspace_id: string }>;
let hiddenCurrent: { id: string; contract_template_id: string | null } | null;
let pointer: string | null;
let catalogueError: { code: string; message: string } | null;
const rpc = vi.fn(),
  from = vi.fn();
const userSelect = vi.fn(),
  adminSelect = vi.fn(),
  adminEq = vi.fn(),
  adminIn = vi.fn();
const client = { from, rpc } as unknown as SupabaseClient;

function query(data: () => unknown, privileged = false, catalogue = false) {
  const filters = new Map<string, unknown>();
  const q = {
    select: (columns: string) => {
      (privileged ? adminSelect : userSelect)(columns);
      return q;
    },
    eq: (key: string, value: unknown) => {
      filters.set(key, value);
      if (privileged) adminEq(key, value);
      return q;
    },
    in: (key: string, value: unknown) => {
      filters.set(key, value);
      if (privileged) adminIn(key, value);
      return q;
    },
    maybeSingle: async () => ({
      data: filters.get("workspace_id") === W ? data() : null,
      error: null,
    }),
    then: (resolve: (value: unknown) => unknown) =>
      resolve({
        data: filters.get("workspace_id") === W ? data() : [],
        error: catalogue ? catalogueError : null,
      }),
  };
  return q;
}
beforeEach(() => {
  vi.resetAllMocks();
  pointer = null;
  catalogueError = null;
  hiddenCurrent = null;
  visible = [
    { id: "unlinked", contract_template_id: null },
    { id: "sale", contract_template_id: "provider" },
    { id: "purchase", contract_template_id: "client" },
    { id: "unknown", contract_template_id: "unknown" },
    { id: "missing", contract_template_id: "missing" },
    { id: "foreign", contract_template_id: "foreign" },
  ];
  contracts = [
    { id: "provider", role: "provider", workspace_id: W },
    { id: "client", role: "client", workspace_id: W },
    { id: "unknown", role: null, workspace_id: W },
    { id: "foreign", role: "provider", workspace_id: B },
  ];
  rpc.mockImplementation(async (name: string) => ({
    data: name === "sales_record_access" ? true : null,
    error: null,
  }));
  from.mockImplementation((table: string) =>
    table === "proposals"
      ? query(() => ({ proposal_template_id: pointer }))
      : query(() => visible, false, true),
  );
  mocks.admin.mockImplementation((table: string) =>
    table === "proposal_templates"
      ? query(() => hiddenCurrent, true)
      : query(() => contracts.filter((contract) => contract.workspace_id === W), true),
  );
});

it("sales template lookup allows an authorized active member", async () => {
  expect(await listEligibleSalesTemplateIds(client, W)).toEqual(["unlinked", "sale"]);
  expect(adminSelect).toHaveBeenCalledWith("id,role");
  expect(adminEq).toHaveBeenCalledWith("workspace_id", W);
  expect(rpc).toHaveBeenCalledWith("sales_area_authorize", {
    r: "techsales.proposals",
    a: "create",
    t: null,
    i: null,
  });
});
it("sales template lookup rejects missing permission", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Missing proposal permission" } });
  await expect(listEligibleSalesTemplateIds(client, W)).rejects.toThrow("Missing proposal");
  expect(from).not.toHaveBeenCalled();
  expect(mocks.admin).not.toHaveBeenCalled();
});
it("sales template lookup respects explicit deny", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Explicit deny" } });
  await expect(listEligibleSalesTemplateIds(client, W)).rejects.toThrow("Explicit deny");
  expect(mocks.admin).not.toHaveBeenCalled();
});
it("sales template lookup isolates another workspace", async () => {
  expect(await listEligibleSalesTemplateIds(client, B)).toEqual([]);
  expect(mocks.admin).not.toHaveBeenCalled();
});
it("sales template lookup rejects inactive membership", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "Inactive member" } });
  await expect(listEligibleSalesTemplateIds(client, W)).rejects.toThrow("Inactive member");
  expect(from).not.toHaveBeenCalled();
});
it("sales template lookup accepts update authority without granting contract visibility", async () => {
  rpc.mockImplementation(async (_name: string, args: { a?: string }) => ({
    data: null,
    error: args.a === "create" ? { message: "No create permission" } : null,
  }));
  expect(await listEligibleSalesTemplateIds(client, W)).toEqual(["unlinked", "sale"]);
  expect(rpc.mock.calls.every((call) => !JSON.stringify(call).includes("techcontracts"))).toBe(
    true,
  );
  expect(from.mock.calls.every((call) => call[0] !== "contract_templates")).toBe(true);
});
it("sales template lookup cannot use hidden catalogue IDs as new choices", async () => {
  visible = [];
  expect(await listEligibleSalesTemplateIds(client, W)).toEqual([]);
  expect(mocks.admin).not.toHaveBeenCalled();
});
it("sales template lookup retains only the current provider pointer from an authorized proposal", async () => {
  visible = [];
  pointer = "hidden-sale";
  hiddenCurrent = { id: pointer, contract_template_id: "provider" };
  expect(await listEligibleSalesTemplateIds(client, W, P)).toEqual([pointer]);
  expect(rpc).toHaveBeenCalledWith("sales_record_access", { t: "proposals", i: P, a: "update" });
  expect(adminSelect.mock.calls.map((call) => call[0])).toEqual([
    "id,contract_template_id",
    "id,role",
  ]);
});
it("sales template lookup never retains a current supplier purchasing pointer", async () => {
  visible = [];
  pointer = "hidden-purchase";
  hiddenCurrent = { id: pointer, contract_template_id: "client" };
  expect(await listEligibleSalesTemplateIds(client, W, P)).toEqual([]);
});
it("sales template lookup requires current-proposal authorization before privileged fallback", async () => {
  rpc.mockImplementation(async (name: string) => ({
    data: name === "sales_record_access" ? false : null,
    error: null,
  }));
  await expect(listEligibleSalesTemplateIds(client, W, P)).rejects.toThrow("Registro indisponível");
  expect(mocks.admin).not.toHaveBeenCalled();
});
it("sales template lookup keeps manual authoring available without catalogue read permission", async () => {
  catalogueError = { code: "42501", message: "Catalogue read denied" };
  expect(await listEligibleSalesTemplateIds(client, W)).toEqual([]);
  expect(mocks.admin).not.toHaveBeenCalled();
});
it("sales template lookup does not disguise unexpected catalogue failures as an empty list", async () => {
  catalogueError = { code: "XX000", message: "Unexpected database failure" };
  await expect(listEligibleSalesTemplateIds(client, W)).rejects.toThrow("Unexpected database");
  expect(mocks.admin).not.toHaveBeenCalled();
});
