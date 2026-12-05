import type { SupabaseClient } from "@supabase/supabase-js";
import { workRpc } from "@/lib/access-control/work-core.server";

export type ProjectExportRow = {
  id: string;
  [column: string]:
    | string
    | number
    | boolean
    | null
    | { id: string; number: string | null; title: string | null };
};

/** Existing action authorization returns the active workspace; row visibility stays in RLS. */
export async function readProjectExport(
  db: SupabaseClient,
  kind: "projects" | "tasks",
  ids: string[],
): Promise<ProjectExportRow[]> {
  const workspace = await workRpc<string>(db, "work_area_authorize", {
    r: `techprojects.${kind}`,
    a: "export",
    i: null,
  });
  const fields =
    kind === "projects"
      ? "id,name,status,starts_at,due_at,progress,planned_hours,assigned_to,company_id,contract_id,service_id,contracts(id,number,title)"
      : "id,project_id,title,status,priority,due_at,estimated_hours,assignee_id";
  const { data, error } = await db
    .from(kind === "projects" ? "projects" : "project_tasks")
    .select(fields)
    .eq("workspace_id", workspace)
    .in("id", ids)
    .order("id");
  if (error) throw error;
  const rows = (data ?? []) as unknown as ProjectExportRow[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}
