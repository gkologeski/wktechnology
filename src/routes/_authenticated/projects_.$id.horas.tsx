import { createFileRoute } from "@tanstack/react-router";
import { ProjectGovernanceContent } from "@/components/projects/project-governance-content";
export const Route = createFileRoute("/_authenticated/projects_/$id/horas")({
  head: () => ({
    meta: [
      { title: "Horas e aprovação — TechProjects" },
      { name: "description", content: "Horas e aprovação do projeto no TechProjects." },
      { property: "og:title", content: "Horas e aprovação — TechProjects" },
      {
        property: "og:description",
        content: "Operação do projeto conforme permissões e regras de acesso.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Page,
});
function Page() {
  const { id } = Route.useParams();
  return <ProjectGovernanceContent projectId={id} />;
}
