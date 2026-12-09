import { describe, expect, it } from "vitest";
import { buildProjectNavigationTree } from "./navigation-tree";

const spaces = [
  { id: "space-b", name: "Operações", color: null },
  { id: "space-a", name: "Clientes", color: null },
];

it("agrupa listas por espaço e projeto sem duplicar uma lista", () => {
  const tree = buildProjectNavigationTree(spaces, [
    {
      id: "list-2",
      name: "Sprint atual",
      space_id: "space-a",
      folder_id: null,
      project_id: "project-1",
      projects: { id: "project-1", name: "NEXID" },
    },
    {
      id: "list-1",
      name: "Backlog",
      space_id: "space-a",
      folder_id: "folder-1",
      project_id: "project-1",
      projects: { id: "project-1", name: "NEXID" },
    },
    {
      id: "list-1",
      name: "Backlog",
      space_id: "space-a",
      folder_id: "folder-1",
      project_id: "project-1",
      projects: { id: "project-1", name: "NEXID" },
    },
  ]);

  expect(tree[1]?.projects).toHaveLength(1);
  expect(tree[1]?.projects[0]?.lists.map((list) => list.id)).toEqual(["list-1", "list-2"]);
});

it("mantém listas sem projeto acessíveis sem inventar vínculo", () => {
  const tree = buildProjectNavigationTree(spaces, [
    {
      id: "list-unlinked",
      name: "Caixa de entrada",
      space_id: "space-a",
      folder_id: null,
      project_id: null,
      projects: null,
    },
    {
      id: "list-hidden-project",
      name: "Projeto indisponível",
      space_id: "space-a",
      folder_id: null,
      project_id: "project-hidden",
      projects: null,
    },
  ]);

  expect(tree[1]?.projects).toEqual([]);
  expect(tree[1]?.unlinkedLists.map((list) => list.id)).toEqual([
    "list-unlinked",
    "list-hidden-project",
  ]);
});

it("não mistura listas de outro espaço", () => {
  const tree = buildProjectNavigationTree(spaces, [
    {
      id: "list-b",
      name: "Operação",
      space_id: "space-b",
      folder_id: null,
      project_id: "project-b",
      projects: { id: "project-b", name: "Projeto B" },
    },
  ]);

  expect(tree[0]?.projects[0]?.id).toBe("project-b");
  expect(tree[1]?.projects).toEqual([]);
});

it("inclui projetos diretos do espaço mesmo sem listas e associa suas listas sem duplicar", () => {
  const tree = buildProjectNavigationTree(
    spaces,
    [
      {
        id: "list-geral",
        name: "Geral",
        space_id: "space-a",
        folder_id: null,
        project_id: "project-1",
        projects: { id: "project-1", name: "Alpha" },
      },
    ],
    [
      { id: "project-2", name: "Beta", space_id: "space-a", status: "active" },
      { id: "project-1", name: "Alpha", space_id: "space-a", status: "planning" },
    ],
  );

  expect(tree[1]?.projects.map((p) => p.name)).toEqual(["Alpha", "Beta"]);
  expect(tree[1]?.projects[0]?.lists.map((l) => l.name)).toEqual(["Geral"]);
  expect(tree[1]?.projects[1]?.lists).toEqual([]);
});

describe("buildProjectNavigationTree — projetos filtrados no servidor", () => {
  it("não ressuscita projeto arquivado vindo só das listas", () => {
    const tree = buildProjectNavigationTree(
      [{ id: "s1", name: "Espaço", color: null }],
      [
        {
          id: "l1",
          name: "Lista",
          space_id: "s1",
          folder_id: null,
          project_id: "pArq",
          projects: { id: "pArq", name: "Arquivado" },
        },
      ],
      [{ id: "pAtivo", name: "Ativo", space_id: "s1" }],
    );
    expect(tree[0]!.projects.map((p) => p.id)).toEqual(["pAtivo"]);
  });
});
