import { createFileRoute } from "@tanstack/react-router";
import { HoursHub } from "@/components/projects/hours-hub";
export const Route = createFileRoute("/_authenticated/projects/timesheet")({
  head: () => ({
    meta: [
      { title: "Timesheet — TechProjects" },
      { name: "description", content: "Timesheet na área integrada de horas do TechProjects." },
      { property: "og:title", content: "Timesheet — TechProjects" },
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
      tab="timesheet"
      onTabChange={(tab) => void navigate({ to: "/projects/hours", search: { tab } })}
    />
  );
}
