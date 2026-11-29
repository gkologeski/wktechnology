import { createFileRoute } from "@tanstack/react-router";
import { TechnicalScopeQueue } from "@/components/deals/technical-scope-queue";
export const Route = createFileRoute("/_authenticated/technical-scope")({
  head: () => ({
    meta: [{ title: "Solicitações técnicas | TechERP" }, { name: "robots", content: "noindex" }],
  }),
  component: () => <TechnicalScopeQueue />,
});
