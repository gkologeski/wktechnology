import { z } from "zod";

export const PURCHASE_PROFITABILITY_PERMISSIONS = {
  view: "techprojects.profitability.view.workspace",
  allocations: "techcontracts.purchase_allocations.view.workspace",
} as const;
export const PURCHASE_PROFITABILITY_LIMITS = { purchases: 50, projects: 50, deals: 200 } as const;

export const purchaseProfitabilityInput = z
  .object({
    projectId: z.string().uuid().optional(),
    dealId: z.string().uuid().optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!!v.projectId === !!v.dealId)
      ctx.addIssue({ code: "custom", message: "Informe somente projeto ou negócio." });
    const start = Date.parse(v.from + "T00:00:00Z");
    const end = Date.parse(v.to + "T00:00:00Z");
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      new Date(start).toISOString().slice(0, 10) !== v.from ||
      new Date(end).toISOString().slice(0, 10) !== v.to ||
      end < start ||
      end - start > 366 * 86_400_000
    )
      ctx.addIssue({ code: "custom", message: "Informe um período válido de até 366 dias." });
  });

export type PurchaseProfitability = {
  available: boolean;
  scope: "project" | "deal";
  currency: string;
  from: string;
  to: string;
  status: "complete" | "partial" | "restricted" | "limited";
  issues: string[];
  /** Monetary fields are omitted when their source is not authorized. */
  contracted?: { allocatedCost: number | null; complete: boolean; sources: number };
  finance?: { revenue: number | null; cost: number | null; margin: number | null };
  cash?: { received: number | null; paid: number | null; margin: number | null };
};

export const PURCHASE_PROFITABILITY_ISSUES: Record<string, string> = {
  NO_ALLOCATION: "Nenhum rateio de compra foi definido para este escopo.",
  PARTIAL_ALLOCATION: "Há parcelas não distribuídas; a margem total permanece desconhecida.",
  NEEDS_REVIEW: "A origem ou o rateio mudou e precisa de revisão.",
  UNKNOWN_COST: "Há custo contratado sem valor ou percentual conhecido.",
  UNKNOWN_AMOUNT: "Há valor financeiro ausente ou inválido; os totais permanecem desconhecidos.",
  CURRENCY_MISMATCH: "Há fontes em outra moeda; não foi feita conversão cambial.",
  LIMITED: "O conjunto excede o limite seguro de leitura; nenhum total parcial foi apresentado.",
  SOURCE_UNAVAILABLE: "Há origem indisponível para este acesso; os valores foram preservados.",
  FINANCE_UNAVAILABLE: "Os títulos não estão integralmente disponíveis para este acesso.",
  PAYMENTS_UNAVAILABLE: "As baixas não estão integralmente disponíveis para este acesso.",
  AMBIGUOUS_SOURCE: "Há origem financeira conflitante; confira os vínculos antes de calcular.",
};
