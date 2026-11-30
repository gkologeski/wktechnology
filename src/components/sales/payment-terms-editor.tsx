import { useEffect, useMemo, useRef } from "react";
import { Plus, Trash2 } from "lucide-react";
import { SectionHeader } from "@/components/techhire/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  buildPaymentSchedule,
  CONTRACT_TERM_MONTH_SHORTCUTS,
  coversFullTotal,
  DEFAULT_CONTRACT_TERM,
  recurringTotal,
  downPaymentAmount,
  downPaymentDueOf,
  normalizePaymentTerms,
  validatePaymentTerms,
  type DownPayment,
  type InstallmentPlan,
  type PaymentTerms,
} from "@/lib/sales/payment-terms";
import { formatCurrency } from "@/lib/crm";
import { IsoDatePicker } from "@/components/iso-date-picker";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Switch } from "@/components/ui/switch";

const fmtDate = (iso: string | null, event?: "signature" | "milestone") =>
  iso
    ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR")
    : event === "signature"
      ? "Na assinatura do contrato"
      : "Na entrega do marco";

const num = (v: string) => (v === "" ? 0 : Number(v));

type Props = {
  terms: PaymentTerms;
  onChange: (terms: PaymentTerms) => void;
  total: number;
  currency?: string;
  /** Descrição do painel; o padrão vale para cotação, proposta e contrato. */
  description?: string;
  /** Descrição da tabela de parcelas previstas. */
  scheduleDescription?: string;
  /** Nota de rodapé da tabela de parcelas previstas. */
  scheduleFootnote?: string;
  /** Desabilita a edição dos controles (modo consulta). */
  disabled?: boolean;
  /** PRAZO-MENSAL: quando informado, mensalidade × meses atualiza o total. */
  onTotalChange?: (total: number) => void;
};

/**
 * CONDICOES-PAGAMENTO: editor das condições de pagamento (entrada + saldo).
 * Componente controlado: não lê nem grava nada, só mostra as parcelas previstas.
 */
const DEFAULT_BALANCE_PLAN: Exclude<InstallmentPlan, { kind: "none" }> = {
  kind: "milestones",
  milestones: [{ label: "Entrega final", percent: 100 }],
};

export function PaymentTermsEditor({
  terms,
  onChange,
  total,
  currency = "BRL",
  description = "Sugeridas pelo tipo dos itens; ajuste à vontade.",
  scheduleDescription = "Vão para a proposta e o contrato; as contas a receber nascem na ativação do serviço.",
  scheduleFootnote = "As datas acima são exemplo a partir de hoje; no contrato real contam a partir da ativação.",
  disabled = false,
  onTotalChange,
}: Props) {
  const plan = terms.plan;
  const dp = terms.downPayment;
  const fullDownPayment = coversFullTotal(dp, total);
  const lastBalancePlanRef = useRef<Exclude<InstallmentPlan, { kind: "none" }>>(
    plan.kind !== "none" ? plan : DEFAULT_BALANCE_PLAN,
  );
  if (plan.kind !== "none") {
    lastBalancePlanRef.current = plan;
  }

  useEffect(() => {
    if (fullDownPayment && plan.kind !== "none") {
      onChange(normalizePaymentTerms(terms, total));
    } else if (!fullDownPayment && plan.kind === "none") {
      onChange({ ...terms, plan: lastBalancePlanRef.current });
    }
  }, [fullDownPayment, plan.kind, terms, total, onChange]);

  const updateDownPayment = (nextDp: DownPayment) => {
    if (coversFullTotal(nextDp, total)) {
      onChange(normalizePaymentTerms({ ...terms, downPayment: nextDp }, total));
      return;
    }
    onChange({
      ...terms,
      downPayment: nextDp,
      plan: plan.kind === "none" ? lastBalancePlanRef.current : plan,
    });
  };

  const errors = validatePaymentTerms(terms, total);
  const schedule = useMemo(
    () => (errors.length ? [] : buildPaymentSchedule(terms, total, new Date())),
    [terms, total, errors.length],
  );

  const setPlanKind = (k: string) => {
    if (!k) return;
    const dueDay = "dueDay" in plan ? plan.dueDay : 10;
    onChange({
      ...terms,
      plan:
        k === "monthly"
          ? { kind: "monthly", months: 12, dueDay }
          : k === "periodic"
            ? { kind: "periodic", count: 3, intervalMonths: 1, dueDay }
            : k === "fixed_date"
              ? { kind: "fixed_date", date: "" }
              : {
                  kind: "milestones",
                  milestones: [
                    { label: "Aprovação do escopo", percent: 30 },
                    { label: "Homologação", percent: 40 },
                    { label: "Entrega final", percent: 30 },
                  ],
                },
    });
  };

  return (
    <section className="grid gap-6 rounded-lg border border-border bg-card p-5 lg:grid-cols-2">
      <div className="flex flex-col gap-5">
        <SectionHeader title="Condições de pagamento" description={description} />

        <div className="flex flex-col gap-2">
          <Label>Entrada</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            className="justify-start flex-wrap"
            value={dp.kind}
            aria-label="Tipo de entrada"
            disabled={disabled}
            onValueChange={(k) =>
              k &&
              updateDownPayment(
                k === "none"
                  ? { kind: "none" }
                  : { kind: k as "amount" | "percent", value: k === "percent" ? 30 : 10000 },
              )
            }
          >
            <ToggleGroupItem value="none">Sem entrada</ToggleGroupItem>
            <ToggleGroupItem value="percent">% do total</ToggleGroupItem>
            <ToggleGroupItem value="amount">Valor em R$</ToggleGroupItem>
          </ToggleGroup>
          {dp.kind !== "none" && (
            <div className="flex items-center gap-2">
              <Input
                id="dp-value"
                aria-label={dp.kind === "percent" ? "Percentual da entrada" : "Valor da entrada"}
                type="number"
                className="w-40"
                disabled={disabled}
                value={dp.value}
                onChange={(e) => updateDownPayment({ kind: dp.kind, value: num(e.target.value) })}
              />
              <span className="text-sm text-muted-foreground">
                {dp.kind === "percent"
                  ? `% = ${formatCurrency(downPaymentAmount(dp, total), currency)}`
                  : "R$"}
              </span>
            </div>
          )}
          {dp.kind !== "none" && (
            <div className="flex flex-col gap-2">
              <Label>Vencimento da entrada</Label>
              <ToggleGroup
                type="single"
                variant="outline"
                className="justify-start flex-wrap"
                value={downPaymentDueOf(terms).kind}
                aria-label="Vencimento da entrada"
                disabled={disabled}
                onValueChange={(k) =>
                  k &&
                  onChange({
                    ...terms,
                    downPaymentDue:
                      k === "date" ? { kind: "date", date: "" } : { kind: "signature" },
                  })
                }
              >
                <ToggleGroupItem value="signature">Na assinatura do contrato</ToggleGroupItem>
                <ToggleGroupItem value="date">Em uma data</ToggleGroupItem>
              </ToggleGroup>
              {terms.downPaymentDue?.kind === "date" && (
                <IsoDatePicker
                  ariaLabel="Data de vencimento da entrada"
                  className="w-48"
                  disabled={disabled}
                  value={terms.downPaymentDue.date || null}
                  onChange={(v) =>
                    onChange({ ...terms, downPaymentDue: { kind: "date", date: v ?? "" } })
                  }
                />
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <Label>Saldo</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            className="justify-start flex-wrap"
            value={fullDownPayment || plan.kind === "none" ? "" : plan.kind}
            aria-label="Forma do saldo"
            disabled={disabled || fullDownPayment}
            onValueChange={(k) => {
              if (!fullDownPayment) setPlanKind(k);
            }}
          >
            <ToggleGroupItem value="monthly">Mensal</ToggleGroupItem>
            <ToggleGroupItem value="periodic">Parcelas periódicas</ToggleGroupItem>
            <ToggleGroupItem value="milestones">Por entregas/marcos</ToggleGroupItem>
            <ToggleGroupItem value="fixed_date">Em uma data</ToggleGroupItem>
          </ToggleGroup>
          {fullDownPayment && (
            <p
              role="status"
              className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
            >
              Sem saldo: a entrada cobre 100% do total.
            </p>
          )}
          {!fullDownPayment && plan.kind === "fixed_date" && (
            <IsoDatePicker
              ariaLabel="Data de vencimento do saldo"
              className="w-48"
              disabled={disabled}
              value={plan.date || null}
              onChange={(v) => onChange({ ...terms, plan: { kind: "fixed_date", date: v ?? "" } })}
            />
          )}

          {!fullDownPayment && plan.kind === "monthly" && (
            <ContractTermBlock
              terms={terms}
              currency={currency}
              canSetTotal={!!onTotalChange}
              disabled={disabled}
              onChange={(next) => {
                onChange(next);
                if (onTotalChange && next.plan.kind === "monthly" && (next.monthlyAmount ?? 0) > 0)
                  onTotalChange(recurringTotal(next.monthlyAmount!, next.plan.months));
              }}
            />
          )}
          {!fullDownPayment && plan.kind === "monthly" && (
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="Mensalidades"
                value={plan.months}
                disabled={disabled}
                onChange={(v) => {
                  const next = { ...terms, plan: { ...plan, months: num(v) } };
                  onChange(next);
                  if (onTotalChange && (terms.monthlyAmount ?? 0) > 0)
                    onTotalChange(recurringTotal(terms.monthlyAmount!, num(v)));
                }}
              />
              <Field
                label="Dia de vencimento"
                value={plan.dueDay}
                disabled={disabled}
                onChange={(v) => onChange({ ...terms, plan: { ...plan, dueDay: num(v) } })}
              />
            </div>
          )}
          {!fullDownPayment && plan.kind === "periodic" && (
            <div className="grid grid-cols-3 gap-3">
              <Field
                label="Parcelas"
                value={plan.count}
                disabled={disabled}
                onChange={(v) => onChange({ ...terms, plan: { ...plan, count: num(v) } })}
              />
              <Field
                label="A cada (meses)"
                value={plan.intervalMonths}
                disabled={disabled}
                onChange={(v) => onChange({ ...terms, plan: { ...plan, intervalMonths: num(v) } })}
              />
              <Field
                label="Dia de vencimento"
                value={plan.dueDay}
                disabled={disabled}
                onChange={(v) => onChange({ ...terms, plan: { ...plan, dueDay: num(v) } })}
              />
            </div>
          )}
          {!fullDownPayment && plan.kind === "milestones" && (
            <div className="flex flex-col gap-2">
              {plan.milestones.map((m, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    aria-label={`Nome do marco ${i + 1}`}
                    disabled={disabled}
                    value={m.label}
                    onChange={(e) => {
                      const ms = [...plan.milestones];
                      ms[i] = { ...m, label: e.target.value };
                      onChange({ ...terms, plan: { kind: "milestones", milestones: ms } });
                    }}
                  />
                  <Input
                    aria-label={`Percentual do marco ${i + 1}`}
                    type="number"
                    className="w-24"
                    disabled={disabled}
                    value={m.percent}
                    onChange={(e) => {
                      const ms = [...plan.milestones];
                      ms[i] = { ...m, percent: num(e.target.value) };
                      onChange({ ...terms, plan: { kind: "milestones", milestones: ms } });
                    }}
                  />
                  <span className="text-sm text-muted-foreground">%</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remover marco ${i + 1}`}
                    disabled={disabled}
                    onClick={() =>
                      onChange({
                        ...terms,
                        plan: {
                          kind: "milestones",
                          milestones: plan.milestones.filter((_, j) => j !== i),
                        },
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...terms,
                    plan: {
                      kind: "milestones",
                      milestones: [...plan.milestones, { label: "", percent: 0 }],
                    },
                  })
                }
              >
                <Plus className="mr-1 h-4 w-4" /> Adicionar marco
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <SectionHeader title="Parcelas previstas" description={scheduleDescription} />
        {errors.length > 0 ? (
          <ul
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead>Vencimento</TableHead>
                <TableHead className="text-right">Valor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {schedule.map((s) => (
                <TableRow key={s.sequence}>
                  <TableCell>{s.sequence}</TableCell>
                  <TableCell>{s.label}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {fmtDate(s.dueDate, s.dueEvent)}
                  </TableCell>
                  <TableCell className="text-right">{formatCurrency(s.amount, currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <p className="text-xs text-muted-foreground">{scheduleFootnote}</p>
      </div>
    </section>
  );
}

function Field({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const id = `ptf-${label.replace(/\W+/g, "-")}`;
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** PRAZO-MENSAL: prazo mínimo, aviso prévio, renovação e mensalidade cheia. */
function ContractTermBlock({
  terms,
  currency,
  canSetTotal,
  disabled = false,
  onChange,
}: {
  terms: PaymentTerms;
  currency: string;
  canSetTotal: boolean;
  disabled?: boolean;
  onChange: (t: PaymentTerms) => void;
}) {
  const term = terms.term ?? DEFAULT_CONTRACT_TERM;
  const plan = terms.plan;
  const setTerm = (patch: Partial<typeof term>, syncMonths = false) => {
    const nextTerm = { ...term, ...patch };
    onChange({
      ...terms,
      term: nextTerm,
      plan:
        syncMonths && plan.kind === "monthly" ? { ...plan, months: nextTerm.minimumMonths } : plan,
    });
  };
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-3">
      <p className="text-sm font-medium">Prazo do contrato</p>
      {canSetTotal && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="pt-monthly">Valor da mensalidade</Label>
          <CurrencyInput
            id="pt-monthly"
            value={terms.monthlyAmount ?? null}
            currency={currency}
            disabled={disabled}
            onValueChange={(v) => onChange({ ...terms, monthlyAmount: v ?? 0 })}
          />
          <p className="text-xs text-muted-foreground">
            Cada mensalidade sai com o valor cheio; o total vira mensalidade × meses.
          </p>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Label>Prazo mínimo (meses)</Label>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            className="justify-start flex-wrap"
            aria-label="Atalhos de prazo mínimo"
            disabled={disabled}
            value={String(term.minimumMonths)}
            onValueChange={(v) => v && setTerm({ minimumMonths: Number(v) }, true)}
          >
            {CONTRACT_TERM_MONTH_SHORTCUTS.map((m) => (
              <ToggleGroupItem key={m} value={String(m)}>
                {m}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Input
            aria-label="Prazo mínimo em meses"
            type="number"
            className="w-24"
            disabled={disabled}
            value={term.minimumMonths}
            onChange={(e) => setTerm({ minimumMonths: num(e.target.value) }, true)}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="pt-notice">Aviso prévio (dias)</Label>
          <Input
            id="pt-notice"
            type="number"
            disabled={disabled}
            value={term.noticeDays}
            onChange={(e) => setTerm({ noticeDays: num(e.target.value) })}
          />
        </div>
        <div className="flex items-center gap-2 pt-6">
          <Switch
            id="pt-renew"
            checked={term.autoRenew}
            disabled={disabled}
            onCheckedChange={(v) => setTerm({ autoRenew: v })}
          />
          <Label htmlFor="pt-renew" className="text-sm font-normal">
            Renova mês a mês após o mínimo
          </Label>
        </div>
      </div>
    </div>
  );
}
