import { describe, expect, it } from "vitest";
import { planScopeSelection } from "./scope-selection-plan";
import { PERMISSION_DEPENDENCIES } from "./permission-dependencies";

const [dependent = "", base = ""] = Object.entries(PERMISSION_DEPENDENCIES)[0] ?? [];

describe("planScopeSelection", () => {
  it("permite trocar escopo sem dependências", () => {
    expect(
      planScopeSelection(new Set(["a.view.own"]), ["a.view.workspace"], ["a.view.own"]).error,
    ).toBeNull();
  });
  it("barra conceder chave dependente sem a base", () => {
    expect(planScopeSelection(new Set(), [dependent], []).error).toMatch(/permissão-base/);
  });
  it("barra revogar a base quando a dependente continua", () => {
    expect(planScopeSelection(new Set([base, dependent]), [], [base]).error).toMatch(/dependem/);
  });
  it("aceita conceder dependente quando a base existe", () => {
    expect(planScopeSelection(new Set([base]), [dependent], []).error).toBeNull();
  });
});
