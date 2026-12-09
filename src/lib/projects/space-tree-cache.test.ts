import { describe, expect, it } from "vitest";
import { applySpaceTreeChange } from "./space-tree-cache";

const data: import("./space-tree-cache").SpaceTreeData = {
  spaces: [{ id: "s1" }, { id: "s2" }],
  projects: [
    { id: "p1", space_id: "s1" },
    { id: "p2", space_id: "s2" },
  ],
  lists: [
    { id: "l1", space_id: "s1", project_id: "p1" },
    { id: "l2", space_id: "s2", project_id: "p2" },
  ],
};

describe("applySpaceTreeChange", () => {
  it("arquivar projeto na visão de ativos tira projeto e listas na hora", () => {
    const r = applySpaceTreeChange(data, { kind: "project", id: "p1", archived: true }, false)!;
    expect(r.projects!.map((p) => p.id)).toEqual(["p2"]);
    expect(r.lists!.map((l) => l.id)).toEqual(["l2"]);
  });
  it("arquivar com 'Mostrar arquivados' mantém o projeto com a data", () => {
    const r = applySpaceTreeChange(
      data,
      { kind: "project", id: "p1", archived: true, at: "2026-12-09" },
      true,
    )!;
    expect(r.projects!.find((p) => p.id === "p1")!.archived_at).toBe("2026-12-09");
  });
  it("restaurar limpa a data de arquivamento", () => {
    const arch = { ...data, projects: [{ id: "p1", space_id: "s1", archived_at: "x" }] };
    const r = applySpaceTreeChange(arch, { kind: "project", id: "p1", archived: false }, true)!;
    expect(r.projects![0]!.archived_at).toBeNull();
  });
  it("arquivar espaço oculta seus projetos e listas", () => {
    const r = applySpaceTreeChange(data, { kind: "space", id: "s1", archived: true }, false)!;
    expect(r.spaces!.map((s) => s.id)).toEqual(["s2"]);
    expect(r.projects!.map((p) => p.id)).toEqual(["p2"]);
  });
  it("excluir lista remove só a lista", () => {
    const r = applySpaceTreeChange(data, { kind: "list", id: "l1", deleted: true }, false)!;
    expect(r.lists!.map((l) => l.id)).toEqual(["l2"]);
    expect(r.projects).toHaveLength(2);
  });
});

describe("applySpaceTreeChange · mover", () => {
  it("move o projeto e suas listas para o espaço de destino, sem pasta", () => {
    const data = {
      projects: [
        { id: "p1", space_id: "s1", folder_id: "f1" },
        { id: "p2", space_id: "s1" },
      ],
      lists: [
        { id: "l1", space_id: "s1", project_id: "p1" },
        { id: "l2", space_id: "s1", project_id: "p2" },
      ],
    };
    const out = applySpaceTreeChange(data, { kind: "project", id: "p1", moveTo: "s2" }, false)!;
    expect(out.projects?.find((p) => p.id === "p1")).toMatchObject({
      space_id: "s2",
      folder_id: null,
    });
    expect(out.projects?.find((p) => p.id === "p2")?.space_id).toBe("s1");
    expect(out.lists?.find((l) => l.id === "l1")?.space_id).toBe("s2");
    expect(out.lists?.find((l) => l.id === "l2")?.space_id).toBe("s1");
  });
});
