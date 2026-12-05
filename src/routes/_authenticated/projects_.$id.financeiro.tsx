import { createFileRoute } from "@tanstack/react-router";
import { ProjectFinanceContent } from "@/components/projects/project-finance-content";
export const Route = createFileRoute("/_authenticated/projects_/$id/financeiro")({
  head: () => ({
    meta: [
      { title: "Medições e rentabilidade — TechProjects" },
      { name: "description", content: "Medições e rentabilidade do projeto no TechProjects." },
      { property: "og:title", content: "Medições e rentabilidade — TechProjects" },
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
  return <ProjectFinanceContent projectId={id} />;
}
