import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: vi.fn() }));
vi.mock("@/lib/access-control/enforce.server", () => ({ assertAnyPermission: vi.fn() }));

import { listPurchaseSalesFor, type PurchaseSaleRow } from "./purchase-from-sale.server";

type Response = { table: string; data: unknown; error?: { message: string } | null };
type Query = { table: string; selection: string; filters: [string, string, unknown][] };
function clientFor(responses: Response[]) {
  const queries: Query[] = [];
  const queue = [...responses];
  const from = vi.fn((table: string) => {
    const response = queue.shift();
    if (!response || response.table !== table) throw Error(`Unexpected table: ${table}`);
    const query: Query = { table, selection: "", filters: [] };
    queries.push(query);
    const builder = {
      select: (selection: string) => {
        query.selection = selection;
        return builder;
      },
      eq: (field: string, value: unknown) => {
        query.filters.push(["eq", field, value]);
        return builder;
      },
      is: (field: string, value: unknown) => {
        query.filters.push(["is", field, value]);
        return builder;
      },
      in: (field: string, value: unknown) => {
        query.filters.push(["in", field, value]);
        return builder;
      },
      maybeSingle: () => Promise.resolve(response),
      then: (resolve: (result: Response) => unknown) => Promise.resolve(response).then(resolve),
    };
    return builder;
  });
  return { client: { from } as unknown as SupabaseClient, queries, queue };
}
const workspace = "workspace-current";
const source = {
  id: "purchase",
  workspace_id: workspace,
  role: "client",
  parent_contract_id: "primary-sale",
};
const row = (id: string, dealId: string | null = null) => ({
  id,
  workspace_id: workspace,
  number: id,
  title: `Contrato ${id}`,
  status: "active",
  starts_at: "2026-01-01",
  ends_at: "2026-12-31",
  deal_id: dealId,
  total_value: "PRIVATE_PRICE",
  monthly_value: "PRIVATE_MONTHLY",
  currency: "PRIVATE_CURRENCY",
  body_html: "PRIVATE_BODY",
  metadata: { secret: "PRIVATE_METADATA" },
});

it("projects only internal non-economic relationships and masks hidden CRM references", async () => {
  const { client, queries, queue } = clientFor([
    { table: "contracts", data: source },
    {
      table: "contract_purchase_sales",
      data: [
        { sale_contract_id: "primary-sale" },
        { sale_contract_id: "extra-sale" },
        { sale_contract_id: "hidden-sale" },
      ],
    },
    {
      table: "contracts",
      data: [row("extra-sale", "hidden-deal"), row("primary-sale", "visible-deal")],
    },
    { table: "deals", data: [{ id: "visible-deal", name: "Negócio visível" }] },
  ]);
  const result = await listPurchaseSalesFor(client, "purchase");
  expect(result.role).toBe("client");
  expect(result.redacted).toBe(true);
  expect(result.rows.map((r: PurchaseSaleRow) => [r.id, r.primary])).toEqual([
    ["primary-sale", true],
    ["extra-sale", false],
  ]);
  expect(result.rows[0]).toMatchObject({ deal_id: "visible-deal", deal_title: "Negócio visível" });
  expect(result.rows[1]).toMatchObject({ deal_id: null, deal_title: null });
  expect(JSON.stringify(result)).not.toContain("hidden-deal");
  expect(JSON.stringify(result)).not.toContain("hidden-sale");
  expect(JSON.stringify(result)).not.toContain("PRIVATE_");
  for (const query of queries.filter((q) => q.table === "contracts")) {
    const columns = query.selection.split(",");
    expect(columns).not.toContain("*");
    for (const column of ["total_value", "monthly_value", "currency", "body_html", "metadata"])
      expect(columns).not.toContain(column);
  }
  expect(queries[0].filters).toContainEqual(["eq", "id", "purchase"]);
  expect(queries[1].filters).toContainEqual(["eq", "workspace_id", workspace]);
  expect(queries[1].filters).toContainEqual(["eq", "purchase_contract_id", "purchase"]);
  expect(queries[2].filters).toContainEqual(["eq", "workspace_id", workspace]);
  expect(queries[2].filters).toContainEqual([
    "in",
    "id",
    ["primary-sale", "extra-sale", "hidden-sale"],
  ]);
  expect(queries[3].filters).toContainEqual(["eq", "workspace_id", workspace]);
  expect(queries[3].filters).toContainEqual(["is", "deleted_at", null]);
  expect(queries[3].selection).toBe("id,name");
  expect(queue).toHaveLength(0);
});

it("keeps missing purchase access explicit on the sale's reverse view", async () => {
  const { client, queries } = clientFor([
    {
      table: "contracts",
      data: { ...source, id: "sale", role: "provider", parent_contract_id: null },
    },
    {
      table: "contract_purchase_sales",
      data: [
        { purchase_contract_id: "visible-purchase" },
        { purchase_contract_id: "hidden-purchase" },
      ],
    },
    { table: "contracts", data: [row("visible-purchase")] },
  ]);
  const result = await listPurchaseSalesFor(client, "sale");
  expect(result).toMatchObject({ role: "provider", redacted: true });
  expect(result.rows).toHaveLength(1);
  expect(result.rows[0].id).toBe("visible-purchase");
  expect(JSON.stringify(result)).not.toContain("hidden-purchase");
  expect(JSON.stringify(result)).not.toContain("PRIVATE_");
  expect(queries[1].filters).toContainEqual(["eq", "workspace_id", workspace]);
  expect(queries[1].filters).toContainEqual(["eq", "sale_contract_id", "sale"]);
  expect(queries[2].filters).toContainEqual(["eq", "workspace_id", workspace]);
  expect(queries).toHaveLength(3);
});

it("does not turn a CRM lookup failure into absent relationships or privileged data", async () => {
  const { client, queries } = clientFor([
    { table: "contracts", data: source },
    { table: "contract_purchase_sales", data: [] },
    { table: "contracts", data: [row("primary-sale", "visible-deal")] },
    { table: "deals", data: null, error: { message: "PRIVATE_QUERY_DIAGNOSTIC" } },
  ]);
  await expect(listPurchaseSalesFor(client, "purchase")).rejects.toThrow(
    "Não foi possível conferir os negócios vinculados.",
  );
  expect(queries).toHaveLength(4);
  expect(queries[3].filters).toContainEqual(["eq", "workspace_id", workspace]);
  expect(queries[3].filters).toContainEqual(["is", "deleted_at", null]);
});
