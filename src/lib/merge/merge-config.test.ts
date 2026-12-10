import { describe, expect, it } from "vitest";
import {
  defaultFieldChoices,
  fieldsFromSecondary,
  similarityScore,
} from "@/lib/merge/merge-config";

describe("mesclagem — escolha de campos", () => {
  const p = { first_name: "Ana", email: null, phone: "11 99999-0000" };
  const s = { first_name: "Ana Maria", email: "ana@x.com", phone: "11 99999-0000" };
  it("mantém o principal e completa vazios com o secundário", () => {
    const c = defaultFieldChoices("contacts", p, s);
    expect(c["first_name"]).toBe("primary");
    expect(c["email"]).toBe("secondary");
  });
  it("envia só campos diferentes escolhidos do secundário", () => {
    expect(
      fieldsFromSecondary(
        "contacts",
        { first_name: "secondary", email: "secondary", phone: "secondary" },
        p,
        s,
      ),
    ).toEqual(["first_name", "email"]);
  });
  it("ignora campo fora da lista permitida", () => {
    expect(
      fieldsFromSecondary("contacts", { owner_id: "secondary" }, { owner_id: 1 }, { owner_id: 2 }),
    ).toEqual([]);
  });
  it("e-mail igual indica duplicado; CNPJ igual em empresas", () => {
    expect(
      similarityScore("contacts", { email: "A@x.com" }, { email: "a@x.com " }),
    ).toBeGreaterThanOrEqual(5);
    expect(
      similarityScore("companies", { cnpj: "12.345.678/0001-90" }, { cnpj: "12345678000190" }),
    ).toBeGreaterThanOrEqual(5);
  });
});
