import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { workCanRead } from "@/lib/access-control/work-read-gate.server";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";

export const listProjectLists = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    if (!(await workCanRead(context.supabase, "techprojects.lists"))) return [];
    const workspaceId = await resolveActiveWorkspace(context.userId);
    const { data: rows, error } = await context.supabase
      .from("project_lists")
      .select("id, name, space_id, project_spaces(id, name)")
      .eq("workspace_id", workspaceId)
      .eq("project_id", data.projectId)
      .is("archived_at", null)
      .order("sort_order")
      .order("name");
    if (error) throw error;
    return rows ?? [];
  });
