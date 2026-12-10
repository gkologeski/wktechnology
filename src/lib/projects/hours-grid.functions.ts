import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
import { workTimeCan } from "@/lib/access-control/work-read-gate.server";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const projectHoursFilters = z
  .object({
    projectId: z.string().uuid(),
    from: day.optional(),
    to: day.optional(),
    userId: z.string().uuid().optional(),
    search: z.string().max(120).default(""),
    status: z.string().max(40).optional(),
    sort: z
      .enum(["entry_date", "description", "hours", "user_id", "source", "status"])
      .default("entry_date"),
    dir: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict()
  .refine((i) => !i.from || !i.to || i.from <= i.to, "Período inválido");
const input = z
  .object({
    filters: projectHoursFilters,
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(501).default(101),
    mode: z.enum(["page", "ids", "export"]).default("page"),
    ids: z.array(z.string().uuid()).max(500).optional(),
  })
  .strict();

export type ProjectHoursFilters = z.input<typeof projectHoursFilters>;

type OperationalHourRow = {
  id: string;
  user_id: string;
  entry_date: string | null;
  description: string | null;
  hours: number | null;
  legacy_hours: number | null;
  billable: boolean;
  task_id: string | null;
  source: string;
  status: string;
  start_time: string | null;
  end_time: string | null;
  started_at: string | null;
  stopped_at: string | null;
  locked_at: string | null;
  period_closing_id: string | null;
};

/** All paths share predicates, active workspace and caller RLS; never select cost/rates. */
export const readProjectHours = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => input.parse(i))
  .handler(async ({ data, context }) => {
    const db = context.supabase,
      f = data.filters;
    await resolveActiveWorkspace(context.userId);
    await assertWorkRecord(db, "techprojects.projects", f.projectId, "view");
    if (!(await workTimeCan(db, data.mode === "export" ? "export" : "view")))
      throw Error("Sem permissão para consultar ou exportar apontamentos.");
    const rows = await workRpc<OperationalHourRow[]>(db, "project_hours_grid_read", {
      p_project: f.projectId,
      p_from: f.from ?? null,
      p_to: f.to ?? null,
      p_user: f.userId ?? null,
      p_search: f.search.trim(),
      p_status: f.status ?? null,
      p_sort: f.sort,
      p_dir: f.dir,
      p_limit: data.limit,
      p_offset: data.offset,
      p_ids: data.ids ?? null,
      p_mode: data.mode,
    });
    if (data.mode === "ids") return rows.map((r) => ({ ...r, person: "" }));
    const users = [...new Set(rows.map((r) => r.user_id))];
    if (!users.length) return [];
    const names = await db.from("profiles").select("id,full_name").in("id", users);
    if (names.error) throw names.error;
    const labels = new Map((names.data ?? []).map((r) => [r.id, r.full_name]));
    return rows.map((r) => ({
      ...r,
      person: labels.get(r.user_id) ?? "Membro sem nome disponível",
    }));
  });
