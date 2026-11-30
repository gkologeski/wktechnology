import { describe, expect, it } from "vitest";
import { addTotals, chunkIds, emptyTotals } from "./enrichment-batching";

describe("chunkIds", () => {
  it("divide 100 contatos em 5 lotes de 20 sem perder ou duplicar registros", () => {
    const ids = Array.from({ length: 100 }, (_, i) => i);
    const batches = chunkIds(ids);
    expect(batches).toHaveLength(5);
    for (const batch of batches) expect(batch).toHaveLength(20);
    expect(batches.flat()).toEqual(ids);
  });
  it("divide 5927 em 297 lotes de no máximo 20", () => {
    const ids = Array.from({ length: 5927 }, (_, i) => i);
    const c = chunkIds(ids);
    expect(c).toHaveLength(297);
    expect(c[0]).toHaveLength(20);
    expect(c[296]).toHaveLength(7);
    expect(c.flat()).toEqual(ids);
  });
  it("lista vazia gera zero lotes", () => {
    expect(chunkIds([])).toEqual([]);
  });
});

describe("addTotals", () => {
  it("soma resultados de lotes", () => {
    const t = addTotals(addTotals(emptyTotals(), { succeeded: 3, creditsUsed: 3 }), {
      succeeded: 2,
      failed: 1,
      creditsUsed: 2,
      phonePending: 1,
    });
    expect(t).toEqual({ succeeded: 5, unchanged: 0, failed: 1, creditsUsed: 5, phonePending: 1 });
  });
});
