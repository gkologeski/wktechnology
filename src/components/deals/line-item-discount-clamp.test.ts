import { describe, expect, it } from "vitest";

import { clampDiscountPct, persistableFields } from "./use-line-items";

describe("desconto percentual do item de linha", () => {
  it("nunca grava acima de 100%", () => {
    expect(persistableFields({ discount_pct: 1000 })).toEqual({ discount_pct: 100 });
  });
  it("aceita 100% e valores com casas decimais", () => {
    expect(clampDiscountPct(100)).toBe(100);
    expect(clampDiscountPct(12.5)).toBe(12.5);
  });
  it("negativo ou inválido vira 0", () => {
    expect(clampDiscountPct(-5)).toBe(0);
    expect(clampDiscountPct("abc")).toBe(0);
  });
});
