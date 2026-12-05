import { createFileRoute } from "@tanstack/react-router";
import { HoursHub } from "@/components/projects/hours-hub";
export const Route = createFileRoute("/_authenticated/projects/my-hours")({
  head: () => ({
    meta: [
      { title: "Minhas Horas — TechProjects" },
      { name: "description", content: "Minhas Horas na área integrada de horas do TechProjects." },
      { property: "og:title", content: "Minhas Horas — TechProjects" },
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
      tab="mine"
      onTabChange={(tab) => void navigate({ to: "/projects/hours", search: { tab } })}
    />
  );
}
