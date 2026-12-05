import { expect, it } from "vitest";
import { initialBillingPeriod, billingPeriodDates } from "./billing-period";
it("uses the same three complete months for sales and allocated purchase views", () => {
  const p = initialBillingPeriod(new Date(2026, 11, 5, 12));
  expect(p).toEqual({ fromMonth: "2026-10", toMonth: "2026-12", currency: "BRL" });
  expect(billingPeriodDates(p)).toEqual({ from: "2026-10-01", to: "2026-12-31" });
});
it("keeps leap days and year boundaries without shifting date-only limits", () => {
  expect(billingPeriodDates({ fromMonth: "2028-02", toMonth: "2028-02", currency: "USD" })).toEqual(
    { from: "2028-02-01", to: "2028-02-29" },
  );
  expect(initialBillingPeriod(new Date(2027, 0, 5, 12)).fromMonth).toBe("2026-11");
});
it("does not invent a date for an invalid month", () => {
  expect(billingPeriodDates({ fromMonth: "2026-13", toMonth: "2026-12", currency: "BRL" })).toEqual(
    { from: null, to: null },
  );
});
