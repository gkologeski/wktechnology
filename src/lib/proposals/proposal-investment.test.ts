import { describe, expect, it } from "vitest";
import { proposalItemInvestment, proposalInvestmentSummary } from "./proposal-investment";

describe("valores do investimento comercial", () => {
  const base = { billing_model: "per_hour", quantity: 100, unit_price: 300 };
  it("pacote de 100 horas a R$ 300 com desconto de R$ 5 mil totaliza R$ 25 mil", () => {
    const item = proposalItemInvestment(
      { ...base, discount_type: "amount", discount_amount: 5000 },
      "BRL",
    );
    expect(item.grossAmount).toBe(30000);
    expect(item.discountAmount).toBe(5000);
    expect(item.totalAmount).toBe(25000);
    expect(item.grossAmount - item.discountAmount).toBe(item.totalAmount);
    expect(item.total).toBe(
      new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(25000),
    );
  });
  it("desconto de 10% equivale a R$ 3 mil, não a um desconto por hora", () => {
    const item = proposalItemInvestment({ ...base, discount_pct: 10 }, "BRL");
    expect(item.discountAmount).toBe(3000);
    expect(item.totalAmount).toBe(27000);
  });
  it("sem desconto preserva os R$ 30 mil e não apresenta resumo de desconto", () => {
    const item = proposalItemInvestment(base, "BRL");
    expect(item.discountAmount).toBe(0);
    expect(item.totalAmount).toBe(30000);
    expect(proposalInvestmentSummary([item], "BRL").investmentSummary).toBe("");
  });
  it("preço fixo não multiplica pela quantidade", () => {
    expect(
      proposalItemInvestment(
        { ...base, billing_model: "fixed", discount_amount: 50, discount_type: "amount" },
        "BRL",
      ).totalAmount,
    ).toBe(250);
  });
  it("percentual da base usa o modelo de cobrança existente", () => {
    const item = proposalItemInvestment(
      {
        billing_model: "percent_of_base",
        quantity: 2,
        percent_base_amount: 10000,
        percent: 15,
        discount_pct: 10,
      },
      "BRL",
    );
    expect(item.grossAmount).toBe(3000);
    expect(item.totalAmount).toBe(2700);
  });
  it("impostos incidem no valor depois do desconto", () => {
    const item = proposalItemInvestment({ ...base, discount_pct: 10, tax_rate: 5 }, "BRL");
    expect(item.taxAmount).toBe(1350);
    expect(item.totalAmount).toBe(28350);
  });
  it("desconto em dinheiro é limitado ao valor da linha", () => {
    const item = proposalItemInvestment(
      { ...base, discount_type: "amount", discount_amount: 40000 },
      "BRL",
    );
    expect(item.discountAmount).toBe(30000);
    expect(item.totalAmount).toBe(0);
  });
  it("subtotal e desconto do documento somam os itens", () => {
    const items = [
      proposalItemInvestment({ ...base, discount_pct: 10 }, "BRL"),
      proposalItemInvestment({ ...base, discount_type: "amount", discount_amount: 5000 }, "BRL"),
    ];
    const summary = proposalInvestmentSummary(items, "BRL");
    const fmt = (n: number) =>
      new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n);
    expect(summary.subtotal).toBe(fmt(60000));
    expect(summary.discountTotal).toBe(fmt(8000));
    expect(items.reduce((sum, item) => sum + item.totalAmount, 0)).toBe(52000);
  });
  it("valores antigos ausentes não viram valores zero", () => {
    expect(proposalInvestmentSummary([{}], "BRL").subtotal).toBe("");
  });
});
