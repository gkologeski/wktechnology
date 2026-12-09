import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { cleanDbError } from "@/lib/projects/time-entry.shared";

/** Move um projeto para outro espaço (as listas acompanham pela regra da hierarquia). */
export const moveProjectToSpace = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.projects", "update")])
  .inputValidator((input) =>
    z.object({ id: z.string().uuid(), spaceId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    // Destino lido com o cliente do usuário: só espaços visíveis (RLS) do workspace ativo.
    const { data: space, error: spaceErr } = await supabase
      .from("project_spaces")
      .select("id, archived_at")
      .eq("id", data.spaceId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (spaceErr) throw new Error(cleanDbError(spaceErr.message));
    if (!space) throw new Error("Espaço de destino não encontrado ou sem acesso.");
    if (space.archived_at) throw new Error("Não é possível mover para um espaço arquivado.");
    const { data: current, error: curErr } = await supabase
      .from("projects")
      .select("id, archived_at")
      .eq("id", data.id)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (curErr) throw new Error(cleanDbError(curErr.message));
    if (!current) throw new Error("Projeto não encontrado ou sem acesso.");
    if (current.archived_at) throw new Error("Restaure o projeto antes de movê-lo.");
    const { data: row, error } = await supabase
      .from("projects")
      .update({ space_id: data.spaceId, folder_id: null })
      .eq("id", data.id)
      .eq("workspace_id", workspaceId)
      .select("id, space_id")
      .maybeSingle();
    if (error) throw new Error(cleanDbError(error.message));
    if (!row) throw new Error("Sem permissão para mover este projeto.");
    return row;
  });
