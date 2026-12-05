import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";

const commentBody = z.string().trim().min(1).max(5000);
const taskInput = z.object({ taskId: z.string().uuid() });

export const listTaskComments = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.task_comments", "view")])
  .inputValidator((input) => taskInput.parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("project_task_comments")
      .select("id, task_id, author_id, body, created_at, updated_at")
      .eq("task_id", data.taskId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(500);
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const createTaskComment = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.task_comments", "create")])
  .inputValidator((input) =>
    z.object({ taskId: z.string().uuid(), body: commentBody }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { resolveActiveWorkspace } = await import("@/lib/active-workspace.server");
    const workspaceId = await resolveActiveWorkspace(context.userId);
    const { data: row, error } = await context.supabase
      .from("project_task_comments")
      .insert({
        workspace_id: workspaceId,
        task_id: data.taskId,
        author_id: context.userId,
        body: data.body,
      })
      .select("id, task_id, author_id, body, created_at, updated_at")
      .single();
    if (error) throw new Error(error.message);
    return row;
  });

export const updateTaskComment = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.task_comments", "update")])
  .inputValidator((input) => z.object({ id: z.string().uuid(), body: commentBody }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("project_task_comments")
      .update({ body: data.body })
      .eq("id", data.id)
      .select("id, task_id, author_id, body, created_at, updated_at")
      .single();
    if (error) throw new Error(error.message);
    return row;
  });

export const deleteTaskComment = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.task_comments", "delete")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { workRpc } = await import("@/lib/access-control/work-core.server");
    return workRpc<boolean>(context.supabase, "project_task_comment_remove", {
      p_comment: data.id,
    });
  });
