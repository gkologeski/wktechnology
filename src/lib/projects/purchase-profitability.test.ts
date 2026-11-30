import { describe, expect, it } from "vitest";
import {
  purchaseProfitabilityInput,
  PURCHASE_PROFITABILITY_LIMITS,
} from "./purchase-profitability";
const projectId = "10000000-0000-4000-8000-000000000001";
const dealId = "10000000-0000-4000-8000-000000000002";
const input = { projectId, from: "2026-11-01", to: "2026-11-30", currency: "BRL" };
describe("explicit profitability scope", () => {
  it("accepts project or deal with a finite date range and ISO currency", () => {
    expect(purchaseProfitabilityInput.parse(input)).toEqual(input);
    expect(
      purchaseProfitabilityInput.parse({ ...input, projectId: undefined, dealId }).dealId,
    ).toBe(dealId);
  });
  it.each([
    { ...input, dealId },
    { ...input, projectId: undefined },
    { ...input, from: "2026-02-30" },
    { ...input, to: "2026-10-31" },
    { ...input, from: "2025-01-01" },
    { ...input, currency: "BR" },
    { ...input, currency: "brl" },
  ])("rejects ambiguous or impossible input %#", (value) => {
    expect(purchaseProfitabilityInput.safeParse(value).success).toBe(false);
  });
  it.each([
    "workspaceId",
    "actorId",
    "includeHidden",
    "canViewCost",
    "rate",
    "amount",
    "generateFinance",
  ])("rejects caller-supplied authority or inference flag %s", (field) => {
    expect(purchaseProfitabilityInput.safeParse({ ...input, [field]: true }).success).toBe(false);
  });
  it("keeps the existing allocation budgets finite", () => {
    expect(PURCHASE_PROFITABILITY_LIMITS).toEqual({ purchases: 50, projects: 50, deals: 200 });
  });
});
