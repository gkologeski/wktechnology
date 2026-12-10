import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { cleanDbError } from "@/lib/projects/time-entry.shared";

const roleEnum = z.enum(["manager", "contributor", "viewer"]);

export const listProjectGroupAccess = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "view")])
  .inputValidator((input) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const [access, groups] = await Promise.all([
      supabase
        .from("project_group_access")
        .select("id, group_id, role_in_project")
        .eq("project_id", data.projectId),
      supabase
        .from("user_groups")
        .select("id, name, color")
        .eq("workspace_id", workspaceId)
        .order("name"),
    ]);
    if (access.error) throw new Error(cleanDbError(access.error.message));
    if (groups.error) throw new Error(cleanDbError(groups.error.message));
    return { access: access.data ?? [], groups: groups.data ?? [] };
  });

export const addProjectGroupAccess = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) =>
    z
      .object({ projectId: z.string().uuid(), groupId: z.string().uuid(), role: roleEnum })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const { error } = await supabase.from("project_group_access").insert({
      workspace_id: workspaceId,
      project_id: data.projectId,
      group_id: data.groupId,
      role_in_project: data.role,
    });
    if (error)
      throw new Error(
        error.code === "23505"
          ? "Este grupo já tem acesso ao projeto."
          : cleanDbError(error.message),
      );
    return { ok: true };
  });

export const updateProjectGroupAccess = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid(), role: roleEnum }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("project_group_access")
      .update({ role_in_project: data.role })
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(cleanDbError(error.message));
    if (!rows?.length) throw new Error("Sem permissão para alterar o acesso deste grupo.");
    return { ok: true };
  });

export const removeProjectGroupAccess = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("project_group_access")
      .delete()
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(cleanDbError(error.message));
    if (!rows?.length) throw new Error("Sem permissão para remover o acesso deste grupo.");
    return { ok: true };
  });
