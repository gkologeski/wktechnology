import { describe, expect, it } from "vitest";
import { createBlankVisualDesign } from "./visual-design";
import { firstUsableSalesTemplate, suggestSalesTemplate } from "./suggest-sales-template";

function text(id: string, services: string[]) {
  return { id, services, layout_kind: "rich_text" as const, design_json: null };
}
function visual(id: string, services: string[]) {
  return { id, services, layout_kind: "visual" as const, design_json: createBlankVisualDesign() };
}

describe("suggest authorized sales templates by the actual services", () => {
  it("prefers a valid visual when it covers the same service as a text model", () => {
    const candidates = [text("a", ["factory"]), visual("b", ["factory"])];
    expect(suggestSalesTemplate(candidates, ["factory"])?.id).toBe("b");
    expect(suggestSalesTemplate([...candidates].reverse(), ["factory"])?.id).toBe("b");
  });

  it("keeps a multi-service model ahead of a visual covering only one requested service", () => {
    const candidates = [visual("a", ["factory"]), text("b", ["factory", "outsourcing"])];
    expect(suggestSalesTemplate(candidates, ["factory", "outsourcing"])?.id).toBe("b");
  });

  it("prefers the specific model without penalizing its requested multi-service coverage", () => {
    const candidates = [
      visual("a", ["factory", "outsourcing", "hunting"]),
      text("b", ["factory", "outsourcing"]),
    ];
    expect(suggestSalesTemplate(candidates, ["factory", "outsourcing"])?.id).toBe("b");
  });

  it("does not inflate a match through duplicate catalogue or line service IDs", () => {
    const candidates = [
      visual("a", ["factory", "factory", "factory"]),
      text("b", ["factory", "outsourcing"]),
    ];
    expect(suggestSalesTemplate(candidates, ["factory", "factory", "outsourcing"])?.id).toBe("b");
  });

  it("breaks equivalent matches by stable identity instead of query order", () => {
    const candidates = [visual("z", ["outsourcing"]), visual("a", ["outsourcing"])];
    expect(suggestSalesTemplate(candidates, ["outsourcing"])?.id).toBe("a");
    expect(suggestSalesTemplate([...candidates].reverse(), ["outsourcing"])?.id).toBe("a");
  });

  it("ignores malformed visuals instead of replacing a proposal with an empty design", () => {
    const malformed = { ...visual("a", ["factory"]), design_json: { pages: [] } };
    const valid = text("b", ["factory"]);
    expect(suggestSalesTemplate([malformed, valid], ["factory"])).toBe(valid);
    expect(firstUsableSalesTemplate([malformed, valid])).toBe(valid);
    expect(suggestSalesTemplate([malformed], ["factory"])).toBeNull();
    expect(firstUsableSalesTemplate([malformed])).toBeNull();
  });

  it("preserves the ordered valid fallback when no service matches, including manual items", () => {
    const candidates = [text("z", []), visual("a", ["outsourcing"])];
    expect(suggestSalesTemplate(candidates, ["factory"])).toBeNull();
    expect(suggestSalesTemplate(candidates, [])).toBeNull();
    expect(firstUsableSalesTemplate(candidates)).toBe(candidates[0]);
  });

  it("returns no choice for an empty authorized catalogue", () => {
    expect(suggestSalesTemplate([], ["factory"])).toBeNull();
    expect(firstUsableSalesTemplate([])).toBeNull();
  });
});
