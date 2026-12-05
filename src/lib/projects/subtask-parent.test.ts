import { describe, expect, it } from "vitest";
import { assertSubtaskParent } from "./subtask-parent";

describe("assertSubtaskParent", () => {
  it("aceita subtarefa na mesma lista e projeto da tarefa principal", () => {
    expect(() =>
      assertSubtaskParent(
        { list_id: "list-a", project_id: "project-a" },
        { listId: "list-a", projectId: "project-a" },
      ),
    ).not.toThrow();
  });

  it("recusa subtarefa em outra lista", () => {
    expect(() =>
      assertSubtaskParent(
        { list_id: "list-a", project_id: "project-a" },
        { listId: "list-b", projectId: "project-a" },
      ),
    ).toThrow("mesma lista");
  });

  it("recusa subtarefa em outro projeto ou sem tarefa principal visível", () => {
    expect(() => assertSubtaskParent(null, { listId: "list-a", projectId: "project-a" })).toThrow(
      "mesma lista e o mesmo projeto",
    );
    expect(() =>
      assertSubtaskParent(
        { list_id: "list-a", project_id: "project-b" },
        { listId: "list-a", projectId: "project-a" },
      ),
    ).toThrow("mesma lista e o mesmo projeto");
  });
});
