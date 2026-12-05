import { createFileRoute } from "@tanstack/react-router";
import { HoursHub } from "@/components/projects/hours-hub";
export const Route = createFileRoute("/_authenticated/projects/hours-review")({
  head: () => ({
    meta: [
      { title: "Revisão de Horas — TechProjects" },
      {
        name: "description",
        content: "Revisão de Horas na área integrada de horas do TechProjects.",
      },
      { property: "og:title", content: "Revisão de Horas — TechProjects" },
      {
        property: "og:description",
        content: "Registro, consulta e revisão de horas conforme o acesso do usuário.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: LegacyHoursPage,
});
function LegacyHoursPage() {
  const navigate = Route.useNavigate();
  return (
    <HoursHub
      tab="review"
      onTabChange={(tab) => void navigate({ to: "/projects/hours", search: { tab } })}
    />
  );
}
