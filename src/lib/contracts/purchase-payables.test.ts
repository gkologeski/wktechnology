import { describe, expect, it } from "vitest";
import { formatPayableLabel, payablesProblem, proposePurchasePayables } from "./purchase-payables";

describe("contas a pagar da compra", () => {
  it("sem condições propõe parcela única padronizada na data da assinatura", () => {
    const r = proposePurchasePayables(
      {
        total_value: 12000,
        payment_terms: null,
        signed_at: "2026-11-20T10:00:00Z",
        starts_at: null,
        supplier_name: "Am It",
        contract_number: "C-202611-1816",
      },
      "2026-11-23",
    );
    expect(r).toEqual([
      { label: "Parcela 1/1 · Am It · C-202611-1816", amount: 12000, due_on: "2026-11-20" },
    ]);
  });
  it("propõe 2 parcelas com datas fixas e descrição no padrão escolhido", () => {
    const r = proposePurchasePayables(
      {
        total_value: 15300,
        payment_terms: {
          downPayment: { kind: "percent", value: 50 },
          downPaymentDue: { kind: "date", date: "2026-12-04" },
          plan: { kind: "fixed_date", date: "2026-12-21" },
        },
        signed_at: "2026-11-30T14:31:00Z",
        starts_at: "2026-11-16",
        supplier_name: "Am It",
        contract_number: "C-202611-1816",
      },
      "2026-11-30",
    );
    expect(r).toEqual([
      { label: "Parcela 1/2 · Am It · C-202611-1816", amount: 7650, due_on: "2026-12-04" },
      { label: "Parcela 2/2 · Am It · C-202611-1816", amount: 7650, due_on: "2026-12-21" },
    ]);
    expect(payablesProblem(15300, r)).toBeNull();
  });
  it("segue as condições de pagamento do contrato e fecha o total", () => {
    const r = proposePurchasePayables(
      {
        total_value: 9000,
        payment_terms: {
          downPayment: { kind: "none" },
          plan: { kind: "monthly", months: 3, dueDay: 10 },
        },
        signed_at: "2026-11-20T10:00:00Z",
        starts_at: null,
        supplier_name: "Fornecedora Alfa",
        contract_number: "C-202611-9000",
      },
      "2026-11-23",
    );
    expect(r).toHaveLength(3);
    expect(r.map((x) => x.label)).toEqual([
      "Parcela 1/3 · Fornecedora Alfa · C-202611-9000",
      "Parcela 2/3 · Fornecedora Alfa · C-202611-9000",
      "Parcela 3/3 · Fornecedora Alfa · C-202611-9000",
    ]);
    expect(r.reduce((s, x) => s + x.amount, 0)).toBe(9000);
    expect(payablesProblem(9000, r)).toBeNull();
  });
  it("trunca fornecedor muito longo mantendo número da parcela e do contrato dentro de 120 chars", () => {
    const label = formatPayableLabel(2, 12, "Empresa ".repeat(25).trim(), "C-202611-1816");
    expect(label.length).toBeLessThanOrEqual(120);
    expect(label.startsWith("Parcela 2/12 · ")).toBe(true);
    expect(label.endsWith(" · C-202611-1816")).toBe(true);
  });
  it("bloqueia soma diferente do valor do contrato", () => {
    expect(payablesProblem(100, [{ label: "a", amount: 99.99, due_on: "2026-12-01" }])).toMatch(
      /soma/,
    );
  });
  it("sem valor total não propõe nada", () => {
    expect(
      proposePurchasePayables(
        { total_value: null, payment_terms: null, signed_at: null, starts_at: null },
        "2026-11-23",
      ),
    ).toEqual([]);
  });
});
