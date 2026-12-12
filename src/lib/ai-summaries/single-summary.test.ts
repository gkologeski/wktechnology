import { describe, expect, it } from "vitest";
import { sameSummarySlot, SUMMARY_UPSERT_CONFLICT } from "./single-summary";

const base = { workspace_id: "w1", owner_id: "u1", entity: "contact", entity_id: "c1" };

describe("resumo IA único por usuário e registro", () => {
  it("gerar de outro tipo substitui o resumo anterior da mesma pessoa", () => {
    expect(sameSummarySlot({ ...base, kind: "conversation" }, { ...base, kind: "email" })).toBe(
      true,
    );
  });
  it("resumos de pessoas diferentes no mesmo registro não se substituem", () => {
    expect(sameSummarySlot(base, { ...base, owner_id: "u2" })).toBe(false);
  });
  it("resumos da mesma pessoa em registros diferentes não se substituem", () => {
    expect(sameSummarySlot(base, { ...base, entity_id: "c2" })).toBe(false);
  });
  it("a gravação substitui pela mesma chave, sem o tipo", () => {
    expect(SUMMARY_UPSERT_CONFLICT).toBe("workspace_id,owner_id,entity,entity_id");
  });
});
