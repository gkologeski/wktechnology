import { describe, expect, it } from "vitest";
import { findDuplicatePairs, normalizeName } from "./merge-suggestions";

describe("sugestões de duplicados", () => {
  it("normaliza acentos e sufixos", () => {
    expect(normalizeName("Rádio Memory Ltda.")).toBe(normalizeName("Radio Memory"));
  });

  it("empresas com o mesmo CNPJ formatado de forma diferente viram um par", () => {
    const pairs = findDuplicatePairs("companies", [
      { id: "1", name: "Rádio Memory", cnpj: "07.673.191/0001-00" },
      { id: "2", name: "Radio Memory", cnpj: "07673191000100" },
      { id: "3", name: "Outra", cnpj: "11111111000111" },
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.reasons).toEqual(expect.arrayContaining(["Mesmo CNPJ", "Nome igual"]));
  });

  it("contatos com o mesmo e-mail (maiúsculas diferentes) viram um par", () => {
    const pairs = findDuplicatePairs("contacts", [
      { id: "1", first_name: "Ana", email: "Ana@X.com" },
      { id: "2", first_name: "Ana Paula", email: "ana@x.com" },
    ]);
    expect(pairs.map((p) => p.reasons)).toEqual([["Mesmo e-mail"]]);
  });

  it("negócios só são sugeridos com a mesma empresa", () => {
    const pairs = findDuplicatePairs("deals", [
      { id: "1", name: "Projeto X", company_id: "c1" },
      { id: "2", name: "Projeto X", company_id: "c2" },
      { id: "3", name: "projeto x", company_id: "c1" },
    ]);
    expect(pairs).toHaveLength(1);
    expect([pairs[0]!.a.id, pairs[0]!.b.id].sort()).toEqual(["1", "3"]);
  });

  it("ignora grupos genéricos com muitos registros", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ id: String(i), name: "Teste" }));
    expect(findDuplicatePairs("companies", rows)).toHaveLength(0);
  });
});

describe("findDuplicatePairs — mesmo registro repetido", () => {
  it("nunca sugere mesclar um registro com ele mesmo", () => {
    const row = { id: "54f64837-9b12-4bf0-94fb-723962381ad7", name: "Quick Help" };
    expect(findDuplicatePairs("companies", [row, { ...row }])).toHaveLength(0);
  });
});
