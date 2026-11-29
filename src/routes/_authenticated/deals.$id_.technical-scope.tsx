import { createFileRoute } from "@tanstack/react-router";
import { TechnicalScopeWorkspace } from "@/components/deals/technical-scope-workspace";

export const Route = createFileRoute("/_authenticated/deals/$id_/technical-scope")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.request === "string" && /^[0-9a-f-]{36}$/i.test(search.request)
      ? { request: search.request }
      : {}),
    ...(typeof search.quote === "string" && /^[0-9a-f-]{36}$/i.test(search.quote)
      ? { quote: search.quote }
      : {}),
    ...(typeof search.proposal === "string" && /^[0-9a-f-]{36}$/i.test(search.proposal)
      ? { proposal: search.proposal }
      : {}),
  }),
  head: () => ({
    meta: [
      { title: "Escopo técnico do negócio | TechERP" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TechnicalScopePage,
});

function TechnicalScopePage() {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  return (
    <TechnicalScopeWorkspace
      requestId={search.request}
      source={{ dealId: id, quoteId: search.quote, proposalId: search.proposal }}
    />
  );
}
