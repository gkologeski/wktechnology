import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";

export type OperationalHours = {
  hours: number;
  entries: number;
  scope: "own" | "team" | "workspace";
  from: string | null;
  to: string | null;
  missingHours: number;
};

export const getProjectOperationalHours = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ projectId: z.string().uuid() }).strict().parse(i))
  .handler(async ({ data, context }) =>
    workRpc<OperationalHours>(context.supabase, "project_operational_hours", {
      p_project: data.projectId,
    }),
  );

/** The task boundary delegates only its status references, never loads every task/list. */
export const getTaskStatusReferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ taskId: z.string().uuid() }).strict().parse(i))
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techprojects.tasks", data.taskId, "view");
    return workRpc<{ statuses: Array<{ id: string; name: string; sort_order: number }> }>(
      context.supabase,
      "project_list_runtime_references",
      { p_list: null, p_task: data.taskId },
    );
  });
