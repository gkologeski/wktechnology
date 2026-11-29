import { z } from "zod";

/** Separate exceptional actions; ordinary service rights and record scope still apply. */
export const STANDALONE_SERVICE_PERMISSIONS = {
  create: "techservice.services.create_without_contract.workspace",
  start: "techservice.services.start_without_contract.workspace",
} as const;

export const standaloneServiceReasonSchema = z
  .string()
  .trim()
  .min(10, "Descreva o motivo com pelo menos 10 caracteres.")
  .max(2000);

function isCalendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value &&
    !value.startsWith("0000")
  );
}
export const serviceExecutionDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe uma data válida.")
  .refine(isCalendarDate, "Informe uma data válida.");

export const standaloneServiceFieldsSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    description: z.string().max(5000).nullable().optional(),
    type: z.enum(["one_time", "recurring", "usage_based", "milestone"]),
    quantity: z
      .number()
      .finite()
      .nonnegative()
      .max(9_999_999_999.9999)
      .refine(
        (value) => value === Number(value.toFixed(4)),
        "Informe a quantidade com no máximo quatro casas decimais.",
      ),
    unit: z.string().trim().min(1).max(40).nullable().optional(),
    starts_at: serviceExecutionDateSchema.nullable().optional(),
    ends_at: serviceExecutionDateSchema.nullable().optional(),
    role: z.enum(["provider", "client"]),
    deal_id: z.string().uuid().nullable().optional(),
  })
  .strict()
  .superRefine((fields, ctx) => {
    if (fields.role === "client" && fields.deal_id)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["deal_id"],
        message:
          "Serviços da prestadora usam seus próprios dados, sem copiar o negócio do cliente.",
      });
    if (fields.starts_at && fields.ends_at && fields.ends_at < fields.starts_at)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ends_at"],
        message: "O fim deve ser igual ou posterior ao início.",
      });
  });

export const standaloneServiceCreateSchema = z
  .object({
    requestId: z.string().uuid(),
    fields: standaloneServiceFieldsSchema,
    reason: standaloneServiceReasonSchema,
  })
  .strict();
export const standaloneServiceStartSchema = z
  .object({
    serviceId: z.string().uuid(),
    startsOn: serviceExecutionDateSchema,
    reason: standaloneServiceReasonSchema,
  })
  .strict();
export const standaloneServiceIdentitySchema = z.object({ serviceId: z.string().uuid() }).strict();
export const standaloneServiceDealSchema = z.object({ dealId: z.string().uuid() }).strict();

export type StandaloneServiceFields = z.infer<typeof standaloneServiceFieldsSchema>;
export type StandaloneServiceRow = {
  id: string;
  name: string;
  status: "pending" | "active" | "paused" | "cancelled" | "completed";
  type: StandaloneServiceFields["type"];
  quantity: number;
  unit: string | null;
  starts_at: string | null;
  ends_at: string | null;
  role: "provider" | "client";
  contract_id: null;
};
export type StandaloneServiceMutationResult = {
  service: StandaloneServiceRow;
  created: boolean;
  duplicate: boolean;
};
export type StandaloneServiceExecutionContext = {
  entry: {
    requestId: string;
    reason: string;
    actorId: string;
    actorName?: string | null;
    createdAt: string;
    originDealId: string | null;
    role: "provider" | "client";
  };
  start: {
    startedOn: string;
    reason: string;
    actorId: string;
    actorName?: string | null;
    createdAt: string;
  } | null;
  financialMode: "manual";
};
