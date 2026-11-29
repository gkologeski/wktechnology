import { Link } from "@tanstack/react-router";
import { MessageSquareText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/lib/access-control/use-permissions";

export function DealTechnicalScopeLink({ dealId }: { dealId: string }) {
  const p = usePermissions();
  const allowed = ["techsales.technical_scope", "techsales.technical_scope_reply"].some(
    (resource) => ["own", "team", "workspace"].some((scope) => p.can(`${resource}.view.${scope}`)),
  );
  if (p.isLoading || p.isError || !p.workspaceId || !allowed) return null;
  return (
    <section className="space-y-2 rounded-md bg-card p-4" aria-label="Apoio técnico do negócio">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <MessageSquareText className="h-4 w-4" aria-hidden /> Escopo técnico
      </h3>
      <p className="text-sm text-muted-foreground">
        Solicite informações, acompanhe os prazos e confira as respostas deste negócio.
      </p>
      <Button variant="outline" size="sm" asChild>
        <Link to="/deals/$id/technical-scope" params={{ id: dealId }}>
          Abrir solicitações técnicas
        </Link>
      </Button>
    </section>
  );
}
