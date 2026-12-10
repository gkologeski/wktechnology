import { useModuleAccess } from "@/hooks/use-module-access";
import { useState } from "react";
import { initialBillingPeriod } from "@/lib/projects/billing-period";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WorkRecordAccess } from "@/components/work-access";
import { HrScreenAccess as Order3ScreenAccess } from "@/components/hr-access";
// Medições e rentabilidade do projeto. Medições são preparadas no contrato; aqui aparecem as que
// incluem o projeto ou o serviço dele. Valores e custos respeitam as permissões do banco.
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { MeasurementsPanel } from "@/components/projects/billing/measurements-panel";
import { ProfitabilityPanel } from "@/components/projects/billing/profitability-panel";
import { PurchaseProfitabilityPanel } from "@/components/projects/billing/purchase-profitability-panel";

function ProjectFinancePage({ projectId: id }: { projectId: string }) {
  const [period, setPeriod] = useState(initialBillingPeriod);
  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Medições e rentabilidade"
        description="O que foi medido, aprovado, lançado e recebido, com custo e margem só onde há cobertura."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/projects/$id" params={{ id }}>
              <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" /> Voltar ao projeto
            </Link>
          </Button>
        }
      />
      <Order3ScreenAccess resources={["techprojects.profitability"]}>
        <div
          className="flex flex-wrap items-end gap-3"
          aria-label="Período dos painéis financeiros"
        >
          <div className="space-y-1">
            <Label htmlFor="finance-from">De (competência)</Label>
            <Input
              id="finance-from"
              type="month"
              value={period.fromMonth}
              onChange={(e) => setPeriod({ ...period, fromMonth: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="finance-to">Até (competência)</Label>
            <Input
              id="finance-to"
              type="month"
              value={period.toMonth}
              onChange={(e) => setPeriod({ ...period, toMonth: e.target.value })}
            />
          </div>
          <div className="space-y-1 w-24">
            <Label htmlFor="finance-currency">Moeda</Label>
            <Input
              id="finance-currency"
              maxLength={3}
              value={period.currency}
              onChange={(e) => setPeriod({ ...period, currency: e.target.value.toUpperCase() })}
            />
          </div>
          <p className="text-xs text-muted-foreground w-full">
            Ambos os painéis usam os meses completos acima. Competência e data da baixa são bases
            diferentes; o custo contratado total não recebe corte de período.
          </p>
        </div>
        <ProfitabilityPanel projectId={id} period={period} />
        <PurchaseProfitabilityPanel projectId={id} period={period} />
      </Order3ScreenAccess>
      <Order3ScreenAccess resources={["techprojects.measurements"]}>
        <MeasurementsPanel projectId={id} />
      </Order3ScreenAccess>
    </div>
  );
}

export function ProjectFinanceContent({ projectId }: { projectId: string }) {
  const modules = useModuleAccess();
  if (modules.loading) return <p role="status">Conferindo acesso ao TechFinance…</p>;
  if (!modules.canAccessModule("finance")) return <p role="alert">Sem acesso ao TechFinance.</p>;
  return (
    <WorkRecordAccess resource="techprojects.projects" id={projectId}>
      <Order3ScreenAccess resources={["techprojects.profitability", "techprojects.measurements"]}>
        <ProjectFinancePage projectId={projectId} />
      </Order3ScreenAccess>
    </WorkRecordAccess>
  );
}
