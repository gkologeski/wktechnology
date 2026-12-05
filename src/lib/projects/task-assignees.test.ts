import { describe, expect, it } from "vitest";
import { assertActiveAssignees, buildAssigneePatch } from "./task-assignees";

describe("task assignees", () => {
  it("mantém o primeiro responsável como principal sem duplicar ids", () => {
    expect(buildAssigneePatch(["user-b", "user-a", "user-b"])).toEqual({
      assignee_ids: ["user-b", "user-a"],
      assignee_id: "user-b",
    });
  });

  it("limpa também o responsável principal ao remover todos", () => {
    expect(buildAssigneePatch([])).toEqual({ assignee_ids: [], assignee_id: null });
  });

  it("rejeita qualquer responsável inativo no workspace", () => {
    expect(() => assertActiveAssignees(["user-a", "user-b"], new Set(["user-a"]))).toThrow(
      "membros ativos",
    );
  });
});
