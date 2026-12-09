import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { cleanDbError } from "@/lib/projects/time-entry.shared";

export const setProjectArchived = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.projects", "update")])
  .inputValidator((input) =>
    z.object({ id: z.string().uuid(), archived: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const { data: row, error } = await supabase
      .from("projects")
      .update({ archived_at: data.archived ? new Date().toISOString() : null })
      .eq("id", data.id)
      .eq("workspace_id", workspaceId)
      .select("id, archived_at")
      .maybeSingle();
    if (error) throw new Error(cleanDbError(error.message));
    if (!row) throw new Error("Sem permissão para arquivar este projeto.");
    return row;
  });
