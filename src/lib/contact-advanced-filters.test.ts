import { describe, it, expect } from "vitest";
import { FILTER_FIELDS } from "./whatsapp/campaign-audience";
import { compileAudienceGroups } from "./whatsapp/campaign-audience-query";
import {
  parseContactAdvanced,
  validContactAdvanced,
  readContactIdBatches,
  sortContactFilterRows,
  type ContactAdvancedFilters,
} from "./contact-advanced-filters";

const whatsapp: ContactAdvancedFilters = {
  groupsLogic: "or",
  groups: [
    {
      logic: "and",
      filters: [{ entity: "contacts", column: "whatsapp_e164", op: "is_not_null", value: "" }],
    },
  ],
};
describe("contact advanced filters", () => {
  it("filtra Contato WhatsApp não está vazio sem exigir valor", () => {
    expect(validContactAdvanced(whatsapp, FILTER_FIELDS)).toBe(true);
    expect(compileAudienceGroups("contacts", whatsapp.groups)[0]?.filters[0]).toMatchObject({
      entity: "contacts",
      column: "whatsapp_e164",
      op: "is_not_null",
    });
  });
  it("preserva grupos e entidades na URL", () => {
    expect(parseContactAdvanced(JSON.stringify(whatsapp))).toEqual(whatsapp);
  });
  it("recusa URL inválida em vez de remover os filtros", () => {
    expect(() => parseContactAdvanced("{broken")).toThrow("Filtros avançados inválidos");
  });
  it("recusa campo interno", () => {
    const input = structuredClone(whatsapp);
    input.groups[0].filters[0].column = "workspace_id";
    expect(validContactAdvanced(input, FILTER_FIELDS)).toBe(false);
  });
  it("recusa filtro incompleto", () => {
    const input = structuredClone(whatsapp);
    input.groups[0].filters[0].op = "eq";
    expect(validContactAdvanced(input, FILTER_FIELDS)).toBe(false);
  });
  it("consulta IDs em lotes pequenos sem perder registros", async () => {
    const ids = Array.from({ length: 1001 }, (_, i) => String(i));
    const sizes: number[] = [];
    expect(
      await readContactIdBatches(ids, async (batch) => {
        sizes.push(batch.length);
        return batch;
      }),
    ).toEqual(ids);
    expect(Math.max(...sizes)).toBe(150);
  });
  it("não retorna resultado parcial quando um lote falha", async () => {
    await expect(
      readContactIdBatches(["a"], async () => {
        throw Error("denied");
      }),
    ).rejects.toThrow("denied");
  });
  it("ordena globalmente antes de paginar lotes", () => {
    expect(
      sortContactFilterRows(
        [
          { id: "a", value: 20 },
          { id: "b", value: 2 },
          { id: "c", value: null },
        ],
        "value",
        true,
      ).map((r) => r.id),
    ).toEqual(["b", "a", "c"]);
  });
});
