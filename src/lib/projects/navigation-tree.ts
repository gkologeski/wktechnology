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

export type ProjectNavigationProjectInput = {
  id: string;
  name: string;
  space_id: string | null;
  folder_id?: string | null;
  status?: string | null;
};

export type ProjectNavigationProject = {
  id: string;
  name: string;
  folderId: string | null;
  status: string | null;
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
  projectsInput: ProjectNavigationProjectInput[] = [],
): ProjectNavigationBranch[] {
  const listsByProject = new Map<string, Array<{ id: string; name: string }>>();
  const unlinkedListsBySpace = new Map<string, Array<{ id: string; name: string }>>();
  const projectSpaceFromLists = new Map<
    string,
    { spaceId: string; project: { id: string; name: string } }
  >();

  for (const list of lists) {
    if (!list.project_id || !list.projects) {
      const bucket = unlinkedListsBySpace.get(list.space_id) ?? [];
      if (!bucket.some((item) => item.id === list.id)) {
        bucket.push({ id: list.id, name: list.name });
      }
      unlinkedListsBySpace.set(list.space_id, bucket);
      continue;
    }
    const bucket = listsByProject.get(list.project_id) ?? [];
    if (!bucket.some((item) => item.id === list.id)) {
      bucket.push({ id: list.id, name: list.name });
    }
    listsByProject.set(list.project_id, bucket);
    if (!projectSpaceFromLists.has(list.project_id)) {
      projectSpaceFromLists.set(list.project_id, {
        spaceId: list.space_id,
        project: list.projects,
      });
    }
  }

  const projectsBySpace = new Map<string, Map<string, ProjectNavigationProject>>();
  const addProjectToSpace = (
    spaceId: string,
    project: { id: string; name: string; folderId?: string | null; status?: string | null },
  ) => {
    const map = projectsBySpace.get(spaceId) ?? new Map<string, ProjectNavigationProject>();
    if (!map.has(project.id)) {
      const projectLists = [...(listsByProject.get(project.id) ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR"),
      );
      map.set(project.id, {
        id: project.id,
        name: project.name,
        folderId: project.folderId ?? null,
        status: project.status ?? null,
        lists: projectLists,
      });
    }
    projectsBySpace.set(spaceId, map);
  };

  for (const project of projectsInput) {
    if (!project.space_id) continue;
    addProjectToSpace(project.space_id, {
      id: project.id,
      name: project.name,
      folderId: project.folder_id ?? null,
      status: project.status ?? null,
    });
  }

  // Compatibilidade: inclui projetos visíveis vindos apenas via list.projects quando projectsInput não foi fornecido.
  // Quando o servidor envia a lista de projetos, ela é a fonte única: projetos
  // filtrados (ex.: arquivados) nunca voltam pela lista.
  for (const [projectId, entry] of projectSpaceFromLists) {
    if (projectsInput.length > 0) break;
    if (projectsInput.some((p) => p.id === projectId)) continue;
    addProjectToSpace(entry.spaceId, entry.project);
  }

  return spaces.map((space) => {
    const projects = [...(projectsBySpace.get(space.id)?.values() ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name, "pt-BR"),
    );
    const unlinkedLists = [...(unlinkedListsBySpace.get(space.id) ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name, "pt-BR"),
    );
    return {
      ...space,
      projects,
      unlinkedLists,
    };
  });
}
