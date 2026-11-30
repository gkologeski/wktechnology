import { z } from "zod";
import { serviceExecutionDateSchema } from "@/lib/services/standalone-execution";

export const PURCHASE_REGULARIZATION_KEYS = {
  view: "techcontracts.purchase_regularization.view.workspace",
  manage: "techcontracts.purchase_regularization.manage.workspace",
} as const;

const date = serviceExecutionDateSchema;
const percentage = z.number().int().min(0).max(10000);
export const regularizationDataSchema = z
  .object({
    hours: z.number().finite().positive().max(1000000).nullable(),
    businessDays: z.number().int().positive().max(10000).nullable(),
    startsOn: date.nullable(),
    endsOn: date.nullable(),
    sourceReference: z.string().trim().max(500),
    notes: z.string().trim().max(4000),
    payments: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            basisPoints: percentage,
            expectedOn: date.nullable(),
          })
          .strict(),
      )
      .max(24),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.startsOn && data.endsOn && data.endsOn < data.startsOn)
      ctx.addIssue({
        code: "custom",
        path: ["endsOn"],
        message: "O término não pode anteceder o início.",
      });
    if (data.payments.reduce((n, p) => n + p.basisPoints, 0) > 10000)
      ctx.addIssue({
        code: "custom",
        path: ["payments"],
        message: "As parcelas não podem ultrapassar 100%.",
      });
    if (new Set(data.payments.map((p) => p.id.toLowerCase())).size !== data.payments.length)
      ctx.addIssue({ code: "custom", path: ["payments"], message: "Parcela duplicada." });
  });
export type PurchaseRegularizationData = z.infer<typeof regularizationDataSchema>;
export function emptyRegularizationData(): PurchaseRegularizationData {
  return {
    hours: null,
    businessDays: null,
    startsOn: null,
    endsOn: null,
    sourceReference: "",
    notes: "",
    payments: [],
  };
}
/** Preparation completeness is not documentary, signature, operational or financial approval. */
export function regularizationPending(data: PurchaseRegularizationData): string[] {
  const pending: string[] = [];
  if (data.hours === null) pending.push("Confirme as horas desta compra.");
  if (data.businessDays === null) pending.push("Confirme o prazo em dias úteis.");
  if (!data.startsOn || !data.endsOn) pending.push("Confirme as datas próprias da compra.");
  if (!data.sourceReference.trim()) pending.push("Identifique a fonte conferida.");
  if (!data.payments.length || data.payments.reduce((n, p) => n + p.basisPoints, 0) !== 10000)
    pending.push("Confira a distribuição completa das parcelas (100%).");
  if (data.payments.some((p) => !p.expectedOn))
    pending.push("Informe as datas previstas das parcelas.");
  return pending;
}
export const purchaseRegularizationIdentitySchema = z
  .object({ contractId: z.string().uuid() })
  .strict();
export const purchaseRegularizationSaveSchema = purchaseRegularizationIdentitySchema
  .extend({
    expectedRevision: z.number().int().min(0).max(2147483647),
    expectedSourceStamp: z.string().regex(/^[a-f0-9]{64}$/),
    requestId: z.string().uuid(),
    reason: z.string().trim().min(10).max(2000),
    confirmed: z.boolean(),
    data: regularizationDataSchema,
  })
  .strict();
export type PurchaseRegularizationContext = {
  contractId: string;
  sourceStamp: string;
  revision: number;
  canManage: boolean;
  needsReview: boolean;
  confirmed: boolean;
  data: PurchaseRegularizationData;
  history: {
    revision: number;
    actorId: string;
    reason: string;
    createdAt: string;
    confirmed: boolean;
  }[];
  historyHasMore: boolean;
  document: { status: string; hasSignedDate: boolean };
};
