export type ProjectNavigationList = {
  id: string;
  name: string;
  space_id: string;
  folder_id: string | null;
  project_id: string | null;
  projects: { id: string; name: string } | null;
};

export type ProjectNavigationSpace = {
  id: string;
  name: string;
  color: string | null;
};

export type ProjectNavigationProject = {
  id: string;
  name: string;
  lists: Array<{ id: string; name: string }>;
};

export type ProjectNavigationBranch = ProjectNavigationSpace & {
  projects: ProjectNavigationProject[];
  unlinkedLists: Array<{ id: string; name: string }>;
};

/** Agrupa somente os registros já autorizados pela leitura da árvore no servidor. */
export function buildProjectNavigationTree(
  spaces: ProjectNavigationSpace[],
  lists: ProjectNavigationList[],
): ProjectNavigationBranch[] {
  return spaces.map((space) => {
    const projects = new Map<string, ProjectNavigationProject>();
    const unlinkedLists: Array<{ id: string; name: string }> = [];

    for (const list of lists) {
      if (list.space_id !== space.id) continue;
      const project = list.projects;
      if (!project) {
        unlinkedLists.push({ id: list.id, name: list.name });
        continue;
      }
      const branch = projects.get(project.id) ?? { ...project, lists: [] };
      if (!branch.lists.some((item) => item.id === list.id)) {
        branch.lists.push({ id: list.id, name: list.name });
      }
      projects.set(project.id, branch);
    }

    return {
      ...space,
      projects: [...projects.values()].map((project) => ({
        ...project,
        lists: [...project.lists].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
      })),
      unlinkedLists: unlinkedLists.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    };
  });
}
