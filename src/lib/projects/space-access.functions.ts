import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { cleanDbError } from "@/lib/projects/time-entry.shared";

const roleEnum = z.enum(["manager", "contributor", "viewer"]);

export const listSpaceAccess = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "view")])
  .inputValidator((input) => z.object({ spaceId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const [access, groups, members, canManage] = await Promise.all([
      supabase
        .from("project_space_access")
        .select("id, user_id, group_id, role_in_project")
        .eq("space_id", data.spaceId)
        .eq("workspace_id", workspaceId),
      supabase.from("user_groups").select("id, name").eq("workspace_id", workspaceId).order("name"),
      supabase
        .from("workspace_members")
        .select("user_id")
        .eq("workspace_id", workspaceId)
        .eq("status", "active"),
      supabase.rpc("project_space_manageable_ids"),
    ]);
    for (const r of [access, groups, members])
      if (r.error) throw new Error(cleanDbError(r.error.message));
    const ids = (members.data ?? []).map((m) => m.user_id).filter(Boolean) as string[];
    const profs = ids.length
      ? await supabase.from("profiles").select("id, full_name").in("id", ids)
      : { data: [], error: null };
    if (profs.error) throw new Error(cleanDbError(profs.error.message));
    const manageable = new Set(((canManage.data ?? []) as unknown as string[]).map(String));
    return {
      access: access.data ?? [],
      groups: groups.data ?? [],
      people: (profs.data ?? [])
        .map((p) => ({ id: p.id, name: p.full_name ?? "Sem nome" }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      canManage: !canManage.error && manageable.has(data.spaceId),
    };
  });

export const addSpaceAccess = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) =>
    z
      .object({
        spaceId: z.string().uuid(),
        userId: z.string().uuid().optional(),
        groupId: z.string().uuid().optional(),
        role: roleEnum,
      })
      .refine((v) => !!v.userId !== !!v.groupId, "Escolha uma pessoa ou um grupo.")
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const { error } = await supabase.from("project_space_access").insert({
      workspace_id: workspaceId,
      space_id: data.spaceId,
      user_id: data.userId ?? null,
      group_id: data.groupId ?? null,
      role_in_project: data.role,
    });
    if (error)
      throw new Error(
        error.code === "23505" ? "Este acesso já existe no espaço." : cleanDbError(error.message),
      );
    return { ok: true };
  });

export const updateSpaceAccess = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid(), role: roleEnum }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("project_space_access")
      .update({ role_in_project: data.role })
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(cleanDbError(error.message));
    if (!rows?.length) throw new Error("Sem permissão para alterar este acesso.");
    return { ok: true };
  });

export const removeSpaceAccess = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("project_space_access")
      .delete()
      .eq("id", data.id)
      .select("id");
    if (error) throw new Error(cleanDbError(error.message));
    if (!rows?.length) throw new Error("Sem permissão para remover este acesso.");
    return { ok: true };
  });
