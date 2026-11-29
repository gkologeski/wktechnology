import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSalesPermission } from "./access-control/sales-permission.middleware";
import { contactAdvancedSchema } from "./contact-advanced-filters";

export const getContactAdvancedFields = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.contacts", "view")])
  .inputValidator((input) => z.object({ workspace: z.string().uuid() }).strict().parse(input))
  .handler(async ({ context, data }) => {
    const { contactFilterFields } = await import("./contact-advanced-filters.server");
    return contactFilterFields(context.supabase, context.userId, data.workspace);
  });

export const resolveContactAdvancedFilterIds = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.contacts", "view")])
  .inputValidator((input) =>
    z
      .object({ workspace: z.string().uuid(), filters: contactAdvancedSchema })
      .strict()
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { resolveContactFilterIds } = await import("./contact-advanced-filters.server");
    return resolveContactFilterIds(context.supabase, context.userId, data.workspace, data.filters);
  });

export const listContactAdvancedValues = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.contacts", "view")])
  .inputValidator((input) =>
    z
      .object({
        workspace: z.string().uuid(),
        entity: z.enum(["contacts", "companies", "leads", "deals"]),
        column: z.string().max(80),
        search: z.string().max(100).optional(),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { contactFilterSuggestions } = await import("./contact-advanced-filters.server");
    return contactFilterSuggestions(context.supabase, context.userId, data.workspace, data);
  });
