import { describe, expect, it } from "vitest";
import { isProjectEffectivelyArchived, matchesArchivedView } from "./archive";

describe("arquivamento de projetos e espaços", () => {
  const archivedSpaces = new Set(["s-arq"]);
  it("projeto arquivado sai da visão de ativos", () => {
    const arq = isProjectEffectivelyArchived(
      { archived_at: "2026-12-09", space_id: "s1" },
      archivedSpaces,
    );
    expect(matchesArchivedView(arq, "active")).toBe(false);
    expect(matchesArchivedView(arq, "archived")).toBe(true);
  });
  it("projeto ativo dentro de espaço arquivado também sai da visão normal", () => {
    expect(
      isProjectEffectivelyArchived({ archived_at: null, space_id: "s-arq" }, archivedSpaces),
    ).toBe(true);
  });
  it("projeto ativo em espaço ativo continua visível e aparece em 'todos'", () => {
    const arq = isProjectEffectivelyArchived({ archived_at: null, space_id: "s1" }, archivedSpaces);
    expect(matchesArchivedView(arq, "active")).toBe(true);
    expect(matchesArchivedView(arq, "all")).toBe(true);
  });
});
