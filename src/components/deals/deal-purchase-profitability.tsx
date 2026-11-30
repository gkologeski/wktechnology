import { useState } from "react";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { useAuth } from "@/lib/auth";
import { readViewAs } from "@/lib/view-as-client";
import { PURCHASE_PROFITABILITY_PERMISSIONS } from "@/lib/projects/purchase-profitability";
import { PurchaseProfitabilityPanel } from "@/components/projects/billing/purchase-profitability-panel";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

export function DealPurchaseProfitability({ dealId }: { dealId: string }) {
  const p = usePermissions();
  const { user } = useAuth();
  const viewAs = readViewAs();
  const identity = `${user?.id}:${p.workspaceId}:${[...(p.permissions ?? [])].sort().join("|")}:${viewAs?.viewId}:${dealId}`;
  if (
    !user?.id ||
    !p.workspaceId ||
    p.isLoading ||
    p.isError ||
    !p.can(PURCHASE_PROFITABILITY_PERMISSIONS.view) ||
    !p.can(PURCHASE_PROFITABILITY_PERMISSIONS.allocations)
  )
    return null;
  return <ProfitabilityLink key={identity} dealId={dealId} />;
}
function ProfitabilityLink({ dealId }: { dealId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Rentabilidade interna</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Consulte compras distribuídas, títulos e caixa deste negócio, conforme seus acessos.
        </p>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Conferir rentabilidade
        </Button>
      </CardContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Rentabilidade do negócio</DialogTitle>
            <DialogDescription>
              Consulta interna. Condições da cliente e da prestadora permanecem em seus próprios
              documentos.
            </DialogDescription>
          </DialogHeader>
          {open && <PurchaseProfitabilityPanel dealId={dealId} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
