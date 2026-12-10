import { describe, expect, it } from "vitest";
import { moveInStages, STAGE_MIN, STAGE_START } from "./merge-stages";

describe("moveInStages", () => {
  it("move tudo em etapas até o servidor responder 0", async () => {
    let left = 11025;
    const total = await moveInStages(async (limit) => {
      const moved = Math.min(left, limit);
      left -= moved;
      return { moved, timeout: false, error: null };
    });
    expect(total).toBe(11025);
    expect(left).toBe(0);
  });

  it("etapa cancelada por tempo repete com metade do tamanho", async () => {
    const limits: number[] = [];
    let first = true;
    await moveInStages(async (limit) => {
      limits.push(limit);
      if (first) return ((first = false), { moved: 0, timeout: true, error: null });
      return { moved: 0, timeout: false, error: null };
    });
    expect(limits).toEqual([STAGE_START, STAGE_START / 2]);
  });

  it("desiste com mensagem quando nem a menor etapa cabe no tempo", async () => {
    await expect(
      moveInStages(async () => ({ moved: 0, timeout: true, error: null })),
    ).rejects.toThrow(/cancelada/);
    expect(STAGE_MIN).toBeGreaterThan(0);
  });

  it("repassa o erro do servidor", async () => {
    await expect(
      moveInStages(async () => ({
        moved: 0,
        timeout: false,
        error: "Sem permissão para mesclar.",
      })),
    ).rejects.toThrow("Sem permissão para mesclar.");
  });
});
