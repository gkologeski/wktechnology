import { requireSharedPermission } from "@/lib/access-control/shared-permission.middleware";
import { emailSchema } from "@/lib/email-schema";
// Server fns para branding (white-label) — por workspace ativo.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";

import { resolveActiveWorkspace as resolveWorkspace } from "@/lib/active-workspace.server";
const resolveActiveWorkspace = (_client: unknown, userId: string) => resolveWorkspace(userId);

export const getBranding = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);
    const { data } = await supabase
      .from("workspace_branding")
      .select("*")
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    // Renova URLs assinadas de assets próximas do vencimento.
    const { refreshBrandingAssets } = await import("@/lib/branding/assets.server");
    const { row, patch } = await refreshBrandingAssets(data, workspaceId);
    if (patch) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("workspace_branding")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .update(patch as any)
        .eq("workspace_id", workspaceId);
    }
    return { branding: row, workspace_id: workspaceId };
  });

const themeSchema = z
  .object({
    layout: z.enum(["classic", "attio"]).optional(),
    colorMode: z.enum(["light", "dark"]).optional(),
    light: z.record(z.string(), z.string()).optional(),
    dark: z.record(z.string(), z.string()).optional(),
    icons: z
      .object({
        stroke: z.number().min(1).max(3).optional(),
        size: z.number().min(12).max(24).optional(),
      })
      .optional(),
    assets: z.record(z.string(), z.string()).optional(),
  })
  .nullable()
  .optional();

export const saveBranding = createServerFn({ method: "POST" })
  .middleware([requireSharedPermission("system.branding", "update")])
  .inputValidator(
    (d: {
      expected_workspace_id?: string;
      brand_name?: string | null;
      logo_url?: string | null;
      favicon_url?: string | null;
      primary_color?: string | null;
      accent_color?: string | null;
      custom_domain?: string | null;
      support_email?: string | null;
      footer_text?: string | null;
      radius?: string | null;
      density?: string | null;
      heading_font?: string | null;
      body_font?: string | null;
      theme?: unknown;
    }) =>
      z
        .object({
          expected_workspace_id: z.string().uuid().optional(),
          brand_name: z.string().max(120).nullable().optional(),
          logo_url: z.string().url().nullable().optional(),
          favicon_url: z.string().url().nullable().optional(),
          primary_color: z.string().max(40).nullable().optional(),
          accent_color: z.string().max(40).nullable().optional(),
          custom_domain: z.string().max(200).nullable().optional(),
          support_email: emailSchema().nullable().optional(),
          footer_text: z.string().max(500).nullable().optional(),
          radius: z.string().max(20).nullable().optional(),
          density: z.enum(["compact", "cozy", "comfortable"]).nullable().optional(),
          heading_font: z.string().max(80).nullable().optional(),
          body_font: z.string().max(80).nullable().optional(),
          theme: themeSchema,
        })
        .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = context.sharedWorkspaceId;
    const { expected_workspace_id, ...brandingData } = data;
    if (expected_workspace_id && expected_workspace_id !== workspaceId) {
      throw new Error("O workspace mudou. Reabra o White Label antes de salvar.");
    }
    const { error } = await supabase.from("workspace_branding").upsert(
      {
        owner_id: userId,
        workspace_id: workspaceId,
        ...brandingData,
        theme: brandingData.theme as NonNullable<Json>,
      },
      { onConflict: "workspace_id" },
    );
    if (error) throw new Error(error.message);
    return { ok: true };
  });
