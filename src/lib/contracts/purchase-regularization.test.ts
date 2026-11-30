import { describe, expect, it } from "vitest";
import {
  emptyRegularizationData,
  regularizationDataSchema,
  regularizationPending,
  purchaseRegularizationSaveSchema,
} from "./purchase-regularization";
const id = "10000000-0000-4000-8000-000000000001";
const valid = () => ({
  ...emptyRegularizationData(),
  hours: 170,
  businessDays: 20,
  startsOn: "2026-11-17",
  endsOn: "2026-12-15",
  sourceReference: "Condições confirmadas pelo responsável",
  payments: [
    { id, basisPoints: 5000, expectedOn: "2026-12-04" },
    { id: id.replace(/1$/, "2"), basisPoints: 5000, expectedOn: "2026-12-21" },
  ],
});
describe("purchase preparation", () => {
  it("keeps unknown conditions absent rather than zero", () => {
    expect(emptyRegularizationData().hours).toBeNull();
    expect(regularizationPending(emptyRegularizationData()).length).toBeGreaterThan(0);
  });
  it("accepts explicit own-purchase conditions without sale prices", () => {
    expect(regularizationDataSchema.parse(valid())).toEqual(valid());
    expect(regularizationPending(valid())).toEqual([]);
  });
  it("rejects 135 percent rather than redistributing it", () => {
    const data = valid();
    data.payments[1].basisPoints = 8500;
    expect(regularizationDataSchema.safeParse(data).success).toBe(false);
  });
  it("rejects impossible dates, fractional business days and inverted dates", () => {
    for (const change of [
      { startsOn: "2026-02-30" },
      { endsOn: "2026-11-16" },
      { businessDays: 20.5 },
    ])
      expect(regularizationDataSchema.safeParse({ ...valid(), ...change }).success).toBe(false);
  });
  it("rejects duplicate installments and injected financial fields", () => {
    const data = valid();
    data.payments[1].id = id;
    expect(regularizationDataSchema.safeParse(data).success).toBe(false);
    expect(regularizationDataSchema.safeParse({ ...valid(), clientPrice: 10 }).success).toBe(false);
  });
  it("requires a dated source and complete distribution for review", () => {
    expect(regularizationPending({ ...valid(), sourceReference: "", payments: [] })).toHaveLength(
      2,
    );
  });
  it("requires optimistic revision, source and meaningful reason", () => {
    const command = {
      contractId: id,
      requestId: id,
      expectedRevision: 0,
      expectedSourceStamp: "a".repeat(64),
      reason: "Fontes conferidas para preparação",
      confirmed: false,
      data: valid(),
    };
    expect(purchaseRegularizationSaveSchema.parse(command)).toEqual(command);
    expect(purchaseRegularizationSaveSchema.safeParse({ ...command, reason: "ok" }).success).toBe(
      false,
    );
  });
});
