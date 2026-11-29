import { z } from "zod";
import { standaloneServiceReasonSchema } from "@/lib/services/standalone-execution";

/** Dedicated internal permissions never imply access to prices, rates or profitability. */
export const PURCHASE_ALLOCATION_PERMISSIONS = {
  view: "techcontracts.purchase_allocations.view.workspace",
  manage: "techcontracts.purchase_allocations.manage.workspace",
} as const;

export const PURCHASE_ALLOCATION_BASIS_POINTS = 10_000;
export const PURCHASE_ALLOCATION_LIMITS = {
  projects: 50,
  deals: 50,
  totalDeals: 500,
  search: 160,
} as const;

export type PurchaseAllocationCandidate = { id: string; label: string; status?: string };
export type PurchaseAllocationItem = {
  project: { id: string; name: string; status: string };
  /** Omitted for operational-only readers; null means explicitly not distributed. */
  basisPoints?: number | null;
  deals: { deal: { id: string; name: string }; basisPoints?: number }[];
};
export type PurchaseAllocationHistoryItem = {
  revision: number;
  reason: string;
  actorName: string | null;
  createdAt: string;
};
export type PurchaseProjectAllocationContext = {
  available: boolean;
  revision: number;
  redacted: boolean;
  needsReview: boolean;
  canViewAllocation: boolean;
  canManage: boolean;
  items: PurchaseAllocationItem[];
  /** These fields are absent, rather than zero, without the allocation-view permission. */
  remainingBasisPoints?: number;
  reason?: string | null;
  actorName?: string | null;
  createdAt?: string | null;
  history?: PurchaseAllocationHistoryItem[];
  historyHasMore?: boolean;
  historyRedacted?: boolean;
};
export type PurchaseProjectAllocationResult = PurchaseProjectAllocationContext & {
  duplicate: boolean;
};
export type ProjectPurchaseAllocations = {
  available: boolean;
  rows: {
    purchase: { id: string; label: string };
    revision: number;
    needsReview: boolean;
    canViewAllocation: boolean;
    basisPoints?: number | null;
  }[];
  hasMore: boolean;
};

const id = z.string().uuid();
const basisPoints = z.number().finite().int().min(0).max(PURCHASE_ALLOCATION_BASIS_POINTS);
export const purchaseAllocationIdentitySchema = z.object({ purchaseId: id }).strict();
export const projectPurchaseAllocationIdentitySchema = z.object({ projectId: id }).strict();
export const purchaseAllocationProjectSearchSchema = purchaseAllocationIdentitySchema
  .extend({ search: z.string().trim().max(PURCHASE_ALLOCATION_LIMITS.search) })
  .strict();
export const purchaseAllocationDealSearchSchema = purchaseAllocationProjectSearchSchema
  .extend({ projectId: id })
  .strict();

const deal = z.object({ dealId: id, basisPoints }).strict();
const project = z
  .object({
    projectId: id,
    basisPoints: basisPoints.nullable(),
    deals: z.array(deal).max(PURCHASE_ALLOCATION_LIMITS.deals),
  })
  .strict();

/** Partial explicit plans are valid; neither projects nor deals receive an inferred share. */
export const purchaseProjectAllocationSaveSchema = purchaseAllocationIdentitySchema
  .extend({
    expectedRevision: z.number().int().nonnegative().max(2_147_483_647),
    requestId: id,
    reason: standaloneServiceReasonSchema,
    items: z.array(project).max(PURCHASE_ALLOCATION_LIMITS.projects),
  })
  .strict()
  .superRefine((command, ctx) => {
    const seen = new Set<string>();
    let total = 0;
    let totalDeals = 0;
    command.items.forEach((item, index) => {
      totalDeals += item.deals.length;
      if (seen.has(item.projectId.toLowerCase()))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "projectId"],
          message: "Selecione cada projeto uma única vez.",
        });
      seen.add(item.projectId.toLowerCase());
      total += item.basisPoints ?? 0;
      if (item.basisPoints === null && item.deals.length)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "basisPoints"],
          message: "Informe a parcela do projeto antes de distribuir entre seus negócios.",
        });
      const seenDeals = new Set<string>();
      let dealTotal = 0;
      item.deals.forEach((row, dealIndex) => {
        if (seenDeals.has(row.dealId.toLowerCase()))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["items", index, "deals", dealIndex, "dealId"],
            message: "Selecione cada negócio uma única vez neste projeto.",
          });
        seenDeals.add(row.dealId.toLowerCase());
        dealTotal += row.basisPoints;
      });
      if (dealTotal > PURCHASE_ALLOCATION_BASIS_POINTS)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "deals"],
          message: "A distribuição por negócio não pode ultrapassar 100% da parcela do projeto.",
        });
    });
    if (total > PURCHASE_ALLOCATION_BASIS_POINTS)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: "A distribuição entre projetos não pode ultrapassar 100%.",
      });
    if (totalDeals > PURCHASE_ALLOCATION_LIMITS.totalDeals)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: `O plano pode conter até ${PURCHASE_ALLOCATION_LIMITS.totalDeals} vínculos entre projetos e negócios.`,
      });
  });

export type PurchaseProjectAllocationCommand = z.infer<typeof purchaseProjectAllocationSaveSchema>;
