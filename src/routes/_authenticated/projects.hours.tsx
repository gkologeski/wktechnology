import { createFileRoute } from "@tanstack/react-router";
import { HoursHub, type HoursTab } from "@/components/projects/hours-hub";

export const Route = createFileRoute("/_authenticated/projects/hours")({
  validateSearch: (search: Record<string, unknown>): { tab: HoursTab } => ({
    tab: search.tab === "timesheet" || search.tab === "review" ? search.tab : "mine",
  }),
  head: () => ({
    meta: [
      { title: "Horas — TechProjects" },
      {
        name: "description",
        content: "Minhas horas, timesheet e revisão de horas em uma única área do TechProjects.",
      },
      { property: "og:title", content: "Horas — TechProjects" },
      {
        property: "og:description",
        content: "Acompanhe, registre e revise horas conforme suas permissões.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: HoursPage,
});

function HoursPage() {
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <HoursHub tab={tab} onTabChange={(next) => void navigate({ search: { tab: next } })} />;
}
