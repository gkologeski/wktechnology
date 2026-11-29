import { describe, expect, it } from "vitest";
import {
  purchaseAllocationIdentitySchema,
  purchaseAllocationProjectSearchSchema,
  purchaseAllocationDealSearchSchema,
  purchaseProjectAllocationSaveSchema,
  projectPurchaseAllocationIdentitySchema,
} from "./purchase-project-allocations";

const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const purchaseId = uuid(1),
  projectId = uuid(2),
  requestId = uuid(3),
  dealId = uuid(4);
const reason = "Distribuição interna conferida, sem alterar os documentos das partes.";
const command = {
  purchaseId,
  expectedRevision: 0,
  requestId,
  reason,
  items: [{ projectId, basisPoints: 2500, deals: [] as { dealId: string; basisPoints: number }[] }],
};

describe("purchase-project allocation command boundary", () => {
  it("retains explicit partial distribution and does not invent the missing percentage", () => {
    const input = {
      ...command,
      reason: ` ${reason} `,
      items: [...command.items, { projectId: uuid(5), basisPoints: null, deals: [] }],
    };
    const result = purchaseProjectAllocationSaveSchema.parse(input);
    expect(result.reason).toBe(reason);
    expect(result.items).toEqual(input.items);
    expect(result.items[1].basisPoints).toBeNull();
    expect(result.expectedRevision).toBe(0);
  });

  it.each([null, 0, 10_000])("preserves the explicitly entered project share %s", (value) => {
    const items = [{ projectId, basisPoints: value, deals: [] }];
    expect(purchaseProjectAllocationSaveSchema.parse({ ...command, items }).items).toEqual(items);
  });

  it("can clear links with a new explicit revision without rewriting the old history", () => {
    expect(purchaseProjectAllocationSaveSchema.parse({ ...command, items: [] }).items).toEqual([]);
  });

  it("keeps optional deal percentages relative to the project parcel", () => {
    const items = [
      {
        projectId,
        basisPoints: 2500,
        deals: [
          { dealId, basisPoints: 4000 },
          { dealId: uuid(5), basisPoints: 6000 },
        ],
      },
    ];
    expect(purchaseProjectAllocationSaveSchema.parse({ ...command, items }).items).toEqual(items);
  });

  it("rejects an overallocated project total without silently normalizing it", () => {
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [
          { projectId, basisPoints: 6000, deals: [] },
          { projectId: uuid(5), basisPoints: 6000, deals: [] },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects a deal total above its project parcel's 100%", () => {
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [
          {
            projectId,
            basisPoints: 2500,
            deals: [
              { dealId, basisPoints: 6000 },
              { dealId: uuid(5), basisPoints: 6000 },
            ],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("requires an explicit project parcel before allocating it among deals", () => {
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [{ projectId, basisPoints: null, deals: [{ dealId, basisPoints: 1000 }] }],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate project and per-project deal references", () => {
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [command.items[0], command.items[0]],
      }).success,
    ).toBe(false);
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [
          {
            projectId,
            basisPoints: 2500,
            deals: [
              { dealId, basisPoints: 1000 },
              { dealId, basisPoints: 1000 },
            ],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("treats UUID case variants as the same project or deal", () => {
    const mixed = uuid(0xabc);
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [
          { projectId: mixed, basisPoints: 1000, deals: [] },
          { projectId: mixed.toUpperCase(), basisPoints: 1000, deals: [] },
        ],
      }).success,
    ).toBe(false);
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [
          {
            projectId,
            basisPoints: 2500,
            deals: [
              { dealId: mixed, basisPoints: 1000 },
              { dealId: mixed.toUpperCase(), basisPoints: 1000 },
            ],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("allows the same deal in different project groups for canonical SQL validation", () => {
    const items = [
      { projectId, basisPoints: 2500, deals: [{ dealId, basisPoints: 1000 }] },
      { projectId: uuid(5), basisPoints: 2500, deals: [{ dealId, basisPoints: 2000 }] },
    ];
    expect(purchaseProjectAllocationSaveSchema.parse({ ...command, items }).items).toEqual(items);
  });

  it.each([-1, 10_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid project and deal basis points %s",
    (value) => {
      expect(
        purchaseProjectAllocationSaveSchema.safeParse({
          ...command,
          items: [{ projectId, basisPoints: value, deals: [] }],
        }).success,
      ).toBe(false);
      expect(
        purchaseProjectAllocationSaveSchema.safeParse({
          ...command,
          items: [{ projectId, basisPoints: 2500, deals: [{ dealId, basisPoints: value }] }],
        }).success,
      ).toBe(false);
    },
  );

  it("bounds both row dimensions, including zero-share rows", () => {
    const items = Array.from({ length: 50 }, (_, i) => ({
      projectId: uuid(i + 100),
      basisPoints: 0,
      deals: [],
    }));
    expect(purchaseProjectAllocationSaveSchema.safeParse({ ...command, items }).success).toBe(true);
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [...items, { projectId, basisPoints: null, deals: [] }],
      }).success,
    ).toBe(false);
    const deals = Array.from({ length: 50 }, (_, i) => ({ dealId: uuid(i + 200), basisPoints: 0 }));
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [{ projectId, basisPoints: 0, deals }],
      }).success,
    ).toBe(true);
    expect(
      purchaseProjectAllocationSaveSchema.safeParse({
        ...command,
        items: [{ projectId, basisPoints: 0, deals: [...deals, { dealId, basisPoints: 0 }] }],
      }).success,
    ).toBe(false);
  });

  it("preserves all 500 project-deal links at the global boundary", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      projectId: uuid(i + 100),
      basisPoints: 0,
      deals: Array.from({ length: 50 }, (_, j) => ({ dealId: uuid(j + 200), basisPoints: 0 })),
    }));
    const result = purchaseProjectAllocationSaveSchema.parse({ ...command, items });
    expect(result.items).toEqual(items);
    expect(result.items.reduce((count, item) => count + item.deals.length, 0)).toBe(500);
  });

  it("rejects the 501st project-deal link without truncation, even for repeated targets", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      projectId: uuid(i + 100),
      basisPoints: 0,
      deals: Array.from({ length: 50 }, (_, j) => ({ dealId: uuid(j + 200), basisPoints: 0 })),
    }));
    const result = purchaseProjectAllocationSaveSchema.safeParse({
      ...command,
      items: [...items, { projectId, basisPoints: 0, deals: [{ dealId, basisPoints: 0 }] }],
    });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues).toContainEqual(
        expect.objectContaining({ path: ["items"], message: expect.stringContaining("500") }),
      );
  });

  it("requires bounded reason, stable request UUID and an exact nonnegative CAS revision", () => {
    for (const bad of [
      { reason: "curto" },
      { reason: " ".repeat(20) },
      { reason: "x".repeat(2001) },
      { requestId: "request" },
      { requestId: undefined },
      { expectedRevision: -1 },
      { expectedRevision: 0.5 },
      { expectedRevision: Number.POSITIVE_INFINITY },
      { expectedRevision: 2_147_483_648 },
    ])
      expect(purchaseProjectAllocationSaveSchema.safeParse({ ...command, ...bad }).success).toBe(
        false,
      );
  });

  it("rejects financial, origin, lifecycle and identity injection at every command level", () => {
    for (const field of [
      "actorId",
      "workspaceId",
      "amount",
      "currency",
      "hours",
      "price",
      "contract_id",
      "signed_at",
      "metadata",
      "generateFinance",
    ]) {
      expect(
        purchaseProjectAllocationSaveSchema.safeParse({ ...command, [field]: "injected" }).success,
      ).toBe(false);
      expect(
        purchaseProjectAllocationSaveSchema.safeParse({
          ...command,
          items: [{ ...command.items[0], [field]: "injected" }],
        }).success,
      ).toBe(false);
      expect(
        purchaseProjectAllocationSaveSchema.safeParse({
          ...command,
          items: [
            { ...command.items[0], deals: [{ dealId, basisPoints: 1000, [field]: "injected" }] },
          ],
        }).success,
      ).toBe(false);
    }
  });

  it("trims bounded searches without an ID, workspace or authorization override", () => {
    expect(
      purchaseAllocationProjectSearchSchema.parse({ purchaseId, search: "  Projeto  " }).search,
    ).toBe("Projeto");
    expect(
      purchaseAllocationDealSearchSchema.parse({ purchaseId, projectId, search: "" }).search,
    ).toBe("");
    expect(
      purchaseAllocationProjectSearchSchema.safeParse({ purchaseId, search: "x".repeat(161) })
        .success,
    ).toBe(false);
    expect(
      purchaseAllocationDealSearchSchema.safeParse({
        purchaseId,
        projectId,
        search: "Teste",
        selected: dealId,
      }).success,
    ).toBe(false);
    expect(
      projectPurchaseAllocationIdentitySchema.safeParse({ projectId, includeCosts: true }).success,
    ).toBe(false);
    expect(
      purchaseAllocationIdentitySchema.safeParse({ purchaseId, workspaceId: uuid(7) }).success,
    ).toBe(false);
  });
});
