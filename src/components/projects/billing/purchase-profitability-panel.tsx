import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { getPurchaseProfitability } from "@/lib/projects/purchase-profitability.functions";
import {
  purchaseProfitabilityInput,
  PURCHASE_PROFITABILITY_ISSUES,
  PURCHASE_PROFITABILITY_PERMISSIONS,
} from "@/lib/projects/purchase-profitability";
import { formatMoney } from "@/lib/projects/billing.shared";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

import {
  initialBillingPeriod,
  billingPeriodDates,
  type BillingPeriod,
} from "@/lib/projects/billing-period";

type Props = { projectId?: string; dealId?: string; period?: BillingPeriod };
export function PurchaseProfitabilityPanel(props: Props) {
  const { user } = useAuth();
  const p = usePermissions();
  const viewAs = readViewAs();
  const identity = `${user?.id}:${p.workspaceId}:${Array.from(p.permissions ?? [])
    .sort()
    .join(
      "|",
    )}:${viewAs?.viewId}:${viewAs?.readOnly}:${viewAs?.mode}:${props.projectId}:${props.dealId}`;
  const resource = props.projectId ? "techprojects.projects" : "techsales.deals";
  const ready =
    !!user?.id &&
    !!p.workspaceId &&
    !p.isLoading &&
    !p.isError &&
    !!props.projectId !== !!props.dealId &&
    p.can(PURCHASE_PROFITABILITY_PERMISSIONS.view) &&
    p.can(PURCHASE_PROFITABILITY_PERMISSIONS.allocations) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `${resource}.view.${scope}`));
  if (!ready) return null;
  return <PurchaseProfitabilityBody key={identity} {...props} identity={identity} />;
}

function PurchaseProfitabilityBody({
  projectId,
  dealId,
  period,
  identity,
}: Props & { identity: string }) {
  const id = useId();
  const initial = billingPeriodDates(initialBillingPeriod());
  const [localFrom, setFrom] = useState<string | null>(initial.from);
  const [localTo, setTo] = useState<string | null>(initial.to);
  const [localCurrency, setCurrency] = useState("BRL");
  const { from, to } = period ? billingPeriodDates(period) : { from: localFrom, to: localTo };
  const currency = period?.currency ?? localCurrency;
  const get = useServerFn(getPurchaseProfitability);
  const input = purchaseProfitabilityInput.safeParse({ projectId, dealId, from, to, currency });
  const q = useQuery({
    queryKey: ["purchase-profitability", identity, from, to, currency],
    queryFn: () => {
      if (!input.success) throw Error("Confira os filtros da consulta.");
      return get({ data: input.data });
    },
    enabled: input.success,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const data = input.success && !q.isError ? q.data : undefined;
  const money = (n: number | null | undefined) =>
    n == null ? "Desconhecido / sem cobertura" : formatMoney(n, data?.currency ?? currency);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Compra, títulos e caixa</CardTitle>
        <p className="text-sm text-muted-foreground">
          O custo comprado usa somente o rateio explícito. Títulos por competência e baixas por data
          de pagamento são etapas diferentes e não são somados entre si.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {!period && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor={`${id}-from`}>De</Label>
              <IsoDatePicker id={`${id}-from`} value={from} onChange={setFrom} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-to`}>Até</Label>
              <IsoDatePicker id={`${id}-to`} value={to} onChange={setTo} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-currency`}>Moeda</Label>
              <Input
                id={`${id}-currency`}
                value={currency}
                maxLength={3}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              />
            </div>
          </div>
        )}
        {!input.success ? (
          <p role="status" className="text-sm">
            Informe moeda e período válido de até 366 dias.
          </p>
        ) : q.isError ? (
          <div role="alert" className="space-y-2 text-sm">
            <p>Não foi possível conferir as fontes da rentabilidade.</p>
            <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
              Tentar novamente
            </Button>
          </div>
        ) : !data ? (
          <p role="status" className="text-sm">
            Conferindo vínculos e fontes autorizadas…
          </p>
        ) : (
          <>
            {data.issues.length > 0 && (
              <ul role="status" className="space-y-1 text-sm text-muted-foreground">
                {data.issues.map((issue) => (
                  <li key={issue}>
                    {PURCHASE_PROFITABILITY_ISSUES[issue] ?? "Confira a cobertura das fontes."}
                  </li>
                ))}
              </ul>
            )}
            {data.contracted && (
              <dl className="space-y-1 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <dt>Custo comprado — parcela registrada</dt>
                  <dd className="tabular-nums">{money(data.contracted.allocatedCost)}</dd>
                </div>
                <p className="text-xs text-muted-foreground">
                  Valor total das compras vinculadas, sem corte pelo período e sem inferência por
                  horas vendidas. Não é uma conta a pagar.
                </p>
              </dl>
            )}
            {data.finance && (
              <dl aria-label="Títulos por competência" className="space-y-1 text-sm">
                {[
                  ["Títulos a receber", data.finance.revenue],
                  ["Títulos a pagar atribuídos", data.finance.cost],
                  ["Margem dos títulos", data.finance.margin],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex flex-wrap justify-between gap-2">
                    <dt>{label}</dt>
                    <dd className="tabular-nums">{money(value as number | null)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {data.cash && (
              <dl aria-label="Caixa por data da baixa" className="space-y-1 text-sm">
                {[
                  ["Recebido", data.cash.received],
                  ["Pago atribuído", data.cash.paid],
                  ["Margem de caixa", data.cash.margin],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex flex-wrap justify-between gap-2">
                    <dt>{label}</dt>
                    <dd className="tabular-nums">{money(value as number | null)}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="text-xs text-muted-foreground">
              Apenas fontes explicitamente atribuídas e disponíveis neste acesso. Receita contratual
              compartilhada sem atribuição ao projeto permanece fora dos totais. Ausência de
              cobertura não significa custo zero. Estes indicadores não são lucro contábil e não
              geram cobrança, pagamento ou documento externo.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
