import { computeBillingAmount, type BillingInput } from "@/lib/catalog/billing-model";

type InvestmentInput = BillingInput & {
  discount_type?: string | null;
  discount_pct?: number | null;
  discount_amount?: number | null;
  tax_rate?: number | null;
};

/** Presentation only: uses the editor's billing model and whole-line discount semantics. */
export function proposalItemInvestment(input: InvestmentInput, currency: string) {
  const grossAmount = computeBillingAmount(input);
  const discountAmount =
    input.discount_type === "amount"
      ? Math.min(Math.max(input.discount_amount ?? 0, 0), grossAmount)
      : grossAmount * ((input.discount_pct ?? 0) / 100);
  const taxAmount = (grossAmount - discountAmount) * ((input.tax_rate ?? 0) / 100);
  const totalAmount = grossAmount - discountAmount + taxAmount;
  const fmt = (value: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(value);
  const percentage = grossAmount > 0 ? (discountAmount / grossAmount) * 100 : 0;
  return {
    grossAmount,
    discountAmount,
    taxAmount,
    totalAmount,
    discount:
      discountAmount > 0
        ? `− ${fmt(discountAmount)} (${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(percentage)}%)`
        : "—",
    total: fmt(totalAmount),
  };
}

export function proposalInvestmentSummary(
  items: readonly { grossAmount?: number; discountAmount?: number; taxAmount?: number }[],
  currency: string,
) {
  const fmt = (value: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(value);
  // Unknown legacy amounts must not be presented as zero.
  if (
    !items.length ||
    items.some((item) => item.grossAmount === undefined || item.discountAmount === undefined)
  )
    return { subtotal: "", discountTotal: "", investmentSummary: "" };
  const subtotal = items.reduce((sum, item) => sum + (item.grossAmount ?? 0), 0);
  const discount = items.reduce((sum, item) => sum + (item.discountAmount ?? 0), 0);
  const tax = items.reduce((sum, item) => sum + (item.taxAmount ?? 0), 0);
  return {
    subtotal: fmt(subtotal),
    discountTotal: fmt(discount),
    investmentSummary:
      discount > 0
        ? `Subtotal ${fmt(subtotal)} · Desconto − ${fmt(discount)}${tax > 0 ? ` · Impostos ${fmt(tax)}` : ""}`
        : "",
  };
}
