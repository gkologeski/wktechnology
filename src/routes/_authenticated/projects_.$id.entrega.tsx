import { createFileRoute } from "@tanstack/react-router";
import { ProjectDeliveryContent } from "@/components/projects/project-delivery-content";
export const Route = createFileRoute("/_authenticated/projects_/$id/entrega")({
  head: () => ({
    meta: [
      { title: "Acompanhamento de entrega — TechProjects" },
      { name: "description", content: "Acompanhamento de entrega do projeto no TechProjects." },
      { property: "og:title", content: "Acompanhamento de entrega — TechProjects" },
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
  return <ProjectDeliveryContent projectId={id} />;
}
