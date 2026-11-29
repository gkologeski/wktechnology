import { describe, expect, it } from "vitest";
import { assertPurchaseSourceSeparation, contractEntryReason } from "./contract-entry";

describe("manual commercial contract entry", () => {
  it("requires a meaningful internal reason for a sale without predecessors", () => {
    expect(() => contractEntryReason({ kind: "provider" })).toThrow();
    expect(() =>
      contractEntryReason({ kind: "provider", standaloneReason: "  curto  " }),
    ).toThrow();
    expect(
      contractEntryReason({
        kind: "provider",
        standaloneReason: "  Regularização de serviço já combinado.  ",
      }),
    ).toBe("Regularização de serviço já combinado.");
    expect(() =>
      contractEntryReason({ kind: "provider", standaloneReason: "x".repeat(2001) }),
    ).toThrow();
  });

  it("keeps proposal-based contracts in their original draft approval path", () => {
    expect(
      contractEntryReason({ kind: "provider", proposalId: "accepted-proposal" }),
    ).toBeUndefined();
    expect(() =>
      contractEntryReason({
        kind: "provider",
        proposalId: "accepted-proposal",
        standaloneReason: "Ignorar a minuta pendente.",
      }),
    ).toThrow();
  });

  it("preserves purchase and amendment flows without a new exemption", () => {
    for (const kind of ["client", "amendment"] as const) {
      expect(contractEntryReason({ kind })).toBeUndefined();
      expect(() =>
        contractEntryReason({ kind, standaloneReason: "Motivo que não se aplica." }),
      ).toThrow();
    }
  });
});

describe("customer and supplier separation", () => {
  it.each([
    { dealId: "customer-deal" },
    { proposalId: "customer-proposal" },
    { quoteId: "customer-quote" },
    { itemsFromSale: true },
  ])("refuses a supplier contract carrying customer sales sources: %j", (source) => {
    expect(() => assertPurchaseSourceSeparation({ role: "client", ...source })).toThrow(
      "prestadora",
    );
  });

  it("permits an independent supplier document and the ordinary customer sales sources", () => {
    expect(() => assertPurchaseSourceSeparation({ role: "client" })).not.toThrow();
    expect(() =>
      assertPurchaseSourceSeparation({
        role: "provider",
        dealId: "deal",
        proposalId: "proposal",
        itemsFromSale: true,
      }),
    ).not.toThrow();
  });
});
