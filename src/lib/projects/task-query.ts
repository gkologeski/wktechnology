import { z } from "zod";
export const taskFiltersSchema = z
  .object({
    project: z
      .object({ kind: z.literal("in"), values: z.array(z.string().uuid()).max(300) })
      .optional(),
    status: z
      .object({
        kind: z.literal("in"),
        values: z.array(z.enum(["todo", "doing", "review", "done"])).max(4),
      })
      .optional(),
    priority: z
      .object({
        kind: z.literal("in"),
        values: z.array(z.enum(["low", "normal", "high", "urgent"])).max(4),
      })
      .optional(),
    owner: z
      .object({
        kind: z.literal("owner"),
        ownerIds: z.array(z.string().uuid()).max(300),
        includeUnassigned: z.boolean(),
      })
      .optional(),
    due: z
      .object({
        kind: z.literal("range"),
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      })
      .optional(),
  })
  .strict();
export type TaskFilters = z.infer<typeof taskFiltersSchema>;
