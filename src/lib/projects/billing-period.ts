import { format, startOfMonth, endOfMonth, subMonths, parseISO } from "date-fns";

export type BillingPeriod = { fromMonth: string; toMonth: string; currency: string };

/** Both financial panels compare the same three complete calendar months by default. */
export function initialBillingPeriod(now = new Date(), currency = "BRL"): BillingPeriod {
  return {
    fromMonth: format(subMonths(now, 2), "yyyy-MM"),
    toMonth: format(now, "yyyy-MM"),
    currency,
  };
}

export function billingPeriodDates(period: BillingPeriod) {
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(period.fromMonth) ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(period.toMonth)
  )
    return { from: null, to: null };
  return {
    from: format(startOfMonth(parseISO(`${period.fromMonth}-01`)), "yyyy-MM-dd"),
    to: format(endOfMonth(parseISO(`${period.toMonth}-01`)), "yyyy-MM-dd"),
  };
}
