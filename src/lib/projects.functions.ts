import { cleanDbError } from "@/lib/projects/time-entry.shared";
import { readProjectExport } from "@/lib/projects/export.server";
import { taskFiltersSchema, type TaskFilters } from "@/lib/projects/task-query";
import { workCostTable } from "@/lib/access-control/work-cost-projection";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
// Server functions for Projects (Sprint 5 - PSA MVP).
// CRUD de projetos, tarefas, marcos, apontamento de horas e membros.
// Marco billable concluído → gera financial_entry.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isProjectEffectivelyArchived, matchesArchivedView } from "@/lib/projects/archive";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import { assertAnyPermission } from "@/lib/access-control/enforce.server";
import { deleteByIdGuarded } from "@/lib/db/delete-guarded";
import {
  assertWorkTimeCan,
  workCanRead,
  workTimeCan,
} from "@/lib/access-control/work-read-gate.server";

// Query builder only; callers must authenticate and run the work read gate/RLS.
function applyTaskFilters<Q>(query: Q, filters?: TaskFilters): Q {
  let q: any = query;
  for (const [field, column] of [
    ["project", "project_id"],
    ["status", "status"],
    ["priority", "priority"],
  ] as const) {
    const values = filters?.[field]?.values;
    if (values?.length === 1) q = q.eq(column, values[0]);
    else if (values?.length)
      q =
        field === "status"
          ? q.or(values.map((value) => `status.eq.${value}`).join(","))
          : q.in(column, values);
  }
  const owner = filters?.owner;
  if (owner?.ownerIds.length && owner.includeUnassigned)
    q = q.or(`assignee_id.in.(${owner.ownerIds.join(",")}),assignee_id.is.null`);
  else if (owner?.ownerIds.length) q = q.in("assignee_id", owner.ownerIds);
  else if (owner?.includeUnassigned) q = q.is("assignee_id", null);
  if (filters?.due?.from) q = q.gte("due_at", filters.due.from);
  if (filters?.due?.to) q = q.lte("due_at", filters.due.to);
  return q;
}

const projectStatusEnum = z.enum(["planning", "active", "on_hold", "done", "cancelled"]);
const taskStatusEnum = z.enum(["todo", "doing", "review", "done"]);
const taskPriorityEnum = z.enum(["low", "normal", "high", "urgent"]);
const milestoneStatusEnum = z.enum(["pending", "in_progress", "done", "cancelled"]);
const memberRoleEnum = z.enum(["manager", "contributor", "viewer"]);
const roleEnum = z.enum(["provider", "client"]);

// ============= PROJECTS =============

export const listProjects = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        status: projectStatusEnum.optional(),
        spaceId: z.string().uuid().optional(),
        contractId: z.string().uuid().optional(),
        serviceId: z.string().uuid().optional(),
        search: z.string().optional(),
        all: z.boolean().optional(),
        archived: z.enum(["active", "archived", "all"]).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    if (!(await workCanRead(supabase, "techprojects.projects"))) return [];
    const workspaceId = await resolveActiveWorkspace(userId);
    const pageSize = data.all ? 500 : 300;
    const rows: any[] = [];
    for (let offset = 0; ; offset += pageSize) {
      let q = workCostTable(supabase, "projects")
        .select(
          "*, project_spaces:space_id(id, name, color, archived_at), companies:company_id(id, name), contracts(id, number, title, counterparty_company_id, companies:counterparty_company_id(id, name)), services(id, name)",
        )
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (data.status) q = q.eq("status", data.status);
      if (data.spaceId) q = q.eq("space_id", data.spaceId);
      const archived = data.archived ?? "active";
      if (archived === "active") q = q.is("archived_at", null);
      if (data.contractId) q = q.eq("contract_id", data.contractId);
      if (data.serviceId) q = q.eq("service_id", data.serviceId);
      if (data.search?.trim()) q = q.ilike("name", `%${data.search.trim()}%`);
      const result = await q;
      if (result.error) throw result.error;
      for (const row of result.data ?? []) {
        const r = row as any;
        const spaceIds = new Set<string>(r.project_spaces?.archived_at ? [r.space_id] : []);
        if (matchesArchivedView(isProjectEffectivelyArchived(r, spaceIds), archived))
          rows.push(row);
      }
      if (rows.length > 50_000) throw Error("Refine a busca para até 50.000 projetos.");
      if (!data.all || (result.data?.length ?? 0) < pageSize) return rows;
    }
  });

export const listProjectIds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        status: projectStatusEnum.optional(),
        search: z.string().optional(),
        assigneeId: z.string().uuid().nullable().optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    if (!(await workCanRead(supabase, "techprojects.projects"))) return [];
    let q = workCostTable(supabase, "projects").select("id").order("id");
    if (data.status) q = q.eq("status", data.status);
    if (data.search?.trim()) q = q.ilike("name", `%${data.search.trim()}%`);
    if (data.assigneeId === null) q = q.is("assigned_to", null);
    else if (data.assigneeId) q = q.eq("assigned_to", data.assigneeId);
    const { data: rows, error } = await q.limit(50_001);
    if (error) throw error;
    return (rows ?? []).map((row) => row.id);
  });

export const getProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    if (!(await workCanRead(supabase, "techprojects.projects"))) return null;
    const { data: row, error } = await workCostTable(supabase, "projects")
      .select(
        "*, project_spaces:space_id(id, name, color), project_folders:folder_id(id, name), contracts(id, number, title, currency, counterparty_company_id), services(id, name, currency)",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw error;
    return row;
  });

const createProjectInput = z.object({
  name: z.string().min(1),
  spaceId: z.string().uuid(),
  folderId: z.string().uuid().nullable().optional(),
  description: z.string().nullable().optional(),
  contractId: z.string().uuid().nullable().optional(),
  serviceId: z.string().uuid().nullable().optional(),
  role: roleEnum.default("provider"),
  startsAt: z.string().nullable().optional(),
  dueAt: z.string().nullable().optional(),
  plannedHours: z.number().nonnegative().nullable().optional(),
  plannedCost: z.number().nonnegative().nullable().optional(),
});

export const createProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => createProjectInput.parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    await assertAnyPermission(supabase, userId, workspaceId, [
      "techprojects.projects.create.own",
      "techprojects.projects.create.workspace",
    ]);

    // Se veio service, herda contract_id e role dele
    let contractId = data.contractId ?? null;
    let role: "provider" | "client" = data.role;
    if (data.serviceId) {
      const { data: svc } = await supabase
        .from("services")
        .select("contract_id, role")
        .eq("id", data.serviceId)
        .maybeSingle();
      if (svc) {
        contractId = (svc as any).contract_id ?? contractId;
        role = ((svc as any).role as "provider" | "client") ?? role;
      }
    } else if (contractId) {
      const { data: c } = await supabase
        .from("contracts")
        .select("role")
        .eq("id", contractId)
        .maybeSingle();
      if (c) role = ((c as any).role as "provider" | "client") ?? role;
    }

    const { data: row, error } = await workCostTable(supabase, "projects")
      .insert({
        workspace_id: workspaceId,
        owner_id: userId,
        space_id: data.spaceId,
        folder_id: data.folderId ?? null,
        name: data.name,
        description: data.description ?? null,
        contract_id: contractId,
        service_id: data.serviceId ?? null,
        role,
        starts_at: data.startsAt ?? null,
        due_at: data.dueAt ?? null,
        planned_hours: data.plannedHours ?? null,
        planned_cost: data.plannedCost ?? null,
        status: "planning",
      })
      .select("*")
      .single();
    if (error) throw error;

    // Creator membership is inserted atomically by work_creator_member.
    return row;
  });

export const updateProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        id: z.string().uuid(),
        patch: z
          .object({
            name: z.string().min(1).optional(),
            description: z.string().nullable().optional(),
            status: projectStatusEnum.optional(),
            space_id: z.string().uuid().optional(),
            folder_id: z.string().uuid().nullable().optional(),
            starts_at: z.string().nullable().optional(),
            due_at: z.string().nullable().optional(),
            planned_hours: z.number().nonnegative().nullable().optional(),
            planned_cost: z.number().nonnegative().nullable().optional(),
            progress: z.number().min(0).max(100).optional(),
          })
          .strict(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    await assertWorkRecord(supabase, "techprojects.projects", data.id, "update");
    await assertAnyPermission(supabase, userId, workspaceId, [
      "techprojects.projects.update.own",
      "techprojects.projects.update.workspace",
      "techprojects.projects.update.team",
    ]);
    const { data: row, error } = await workCostTable(supabase, "projects")
      .update(data.patch)
      .eq("id", data.id)
      .select("*")
      .single();
    if (error) throw error;
    return row;
  });

export const deleteProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    await assertWorkRecord(supabase, "techprojects.projects", data.id, "delete");
    await assertAnyPermission(supabase, userId, workspaceId, [
      "techprojects.projects.delete.workspace",
      "techprojects.projects.delete.own",
    ]);
    await deleteByIdGuarded(supabase, "projects", data.id);
    return { ok: true };
  });

// ============= TASKS =============

export const listTasks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        projectId: z.string().uuid(),
        // Carregamento aos poucos por coluna do quadro (opcional; sem informar, comportamento anterior).
        status: taskStatusEnum.optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    if (!(await workCanRead(supabase, "techprojects.tasks"))) return [];
    let q = supabase
      .from("project_tasks")
      .select("*")
      .eq("project_id", data.projectId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    if (data.status) q = q.eq("status", data.status);
    if (data.limit) {
      const offset = data.offset ?? 0;
      q = q.range(offset, offset + data.limit - 1);
    }
    const { data: rows, error } = await q;
    if (error) throw error;
    return rows ?? [];
  });

export const createTask = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        projectId: z.string().uuid(),
        listId: z.string().uuid().nullable().optional(),
        title: z.string().min(1),
        description: z.string().nullable().optional(),
        milestoneId: z.string().uuid().nullable().optional(),
        assigneeId: z.string().uuid().nullable().optional(),
        dueAt: z.string().nullable().optional(),
        estimatedHours: z.number().nonnegative().nullable().optional(),
        status: taskStatusEnum.optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    await assertAnyPermission(supabase, userId, workspaceId, [
      "techprojects.tasks.create.own",
      "techprojects.tasks.create.team",
      "techprojects.tasks.create.workspace",
    ]);
    let resolvedListId = data.listId ?? null;
    if (!resolvedListId && (await workCanRead(supabase, "techprojects.lists"))) {
      const { data: lists } = await supabase
        .from("project_lists")
        .select("id, name")
        .eq("workspace_id", workspaceId)
        .eq("project_id", data.projectId)
        .is("archived_at", null)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true })
        .limit(20);
      const preferred =
        (lists ?? []).find((item) => item.name.trim().toLowerCase() === "geral") ?? lists?.[0];
      resolvedListId = preferred?.id ?? null;
    }
    const { data: row, error } = await supabase
      .from("project_tasks")
      .insert({
        workspace_id: workspaceId,
        project_id: data.projectId,
        list_id: resolvedListId,
        title: data.title,
        description: data.description ?? null,
        milestone_id: data.milestoneId ?? null,
        assignee_id: data.assigneeId === undefined ? userId : data.assigneeId,
        due_at: data.dueAt ?? null,
        estimated_hours: data.estimatedHours ?? null,
        status: data.status ?? "todo",
      })
      .select("*")
      .single();
    if (error) throw error;
    return row;
  });

export const updateTask = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        id: z.string().uuid(),
        patch: z
          .object({
            title: z.string().min(1).optional(),
            description: z.string().nullable().optional(),
            status: taskStatusEnum.optional(),
            priority: taskPriorityEnum.optional(),
            milestone_id: z.string().uuid().nullable().optional(),
            assignee_id: z.string().uuid().nullable().optional(),
            due_at: z.string().nullable().optional(),
            estimated_hours: z.number().nonnegative().nullable().optional(),
            sort_order: z.number().int().optional(),
          })
          .strict(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    await assertWorkRecord(supabase, "techprojects.tasks", data.id, "update");
    await assertAnyPermission(supabase, userId, workspaceId, [
      "techprojects.tasks.update.own",
      "techprojects.tasks.update.team",
      "techprojects.tasks.update.workspace",
      "techprojects.tasks.update.team",
    ]);
    const { data: row, error } = await supabase
      .from("project_tasks")
      .update(data.patch)
      .eq("id", data.id)
      .select("*")
      .single();
    if (error) throw error;
    return row;
  });

export const deleteTask = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    await assertWorkRecord(supabase, "techprojects.tasks", data.id, "delete");
    await assertAnyPermission(supabase, userId, workspaceId, [
      "techprojects.tasks.delete.workspace",
      "techprojects.tasks.delete.own",
      "techprojects.tasks.delete.team",
    ]);
    await deleteByIdGuarded(supabase, "project_tasks", data.id);
    return { ok: true };
  });

// Cross-project listing (Sprint C — desacoplamento /projects/tasks).
// Leitura focada para links diretos, independente da página e dos filtros da grade.
export const getProjectTaskById = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    if (!(await workCanRead(supabase, "techprojects.tasks"))) return null;
    const workspaceId = await resolveActiveWorkspace(userId);
    const { data: row, error } = await supabase
      .from("project_tasks")
      .select("*, projects(id, name, status)")
      .eq("workspace_id", workspaceId)
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw error;
    return row;
  });

export const listAllProjectTasks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        filters: taskFiltersSchema.optional(),
        status: taskStatusEnum.optional(),
        projectId: z.string().uuid().optional(),
        assigneeId: z.string().uuid().optional(),
        mineOnly: z.boolean().optional(),
        search: z.string().optional(),
        // Paginação: offset/limit. Sem informar, mantém o comportamento anterior (500).
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    if (!(await workCanRead(supabase, "techprojects.tasks"))) return [];
    const workspaceId = await resolveActiveWorkspace(userId);
    const offset = data.offset ?? 0;
    const limit = data.limit ?? 500;
    let q = supabase
      .from("project_tasks")
      .select("*, projects(id, name, status)")
      .eq("workspace_id", workspaceId)
      .order("due_at", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + limit - 1);
    q = applyTaskFilters(q, data.filters);
    if (data.status) q = q.eq("status", data.status);
    if (data.projectId) q = q.eq("project_id", data.projectId);
    if (data.assigneeId) q = q.eq("assignee_id", data.assigneeId);
    if (data.mineOnly) q = q.eq("assignee_id", userId);
    if (data.search?.trim()) q = q.ilike("title", `%${data.search.trim()}%`);
    const { data: rows, error } = await q;
    if (error) throw error;
    return rows ?? [];
  });

export const listAllProjectTaskIds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        filters: taskFiltersSchema.optional(),
        status: taskStatusEnum.optional(),
        projectId: z.string().uuid().optional(),
        assigneeId: z.string().uuid().optional(),
        mineOnly: z.boolean().optional(),
        search: z.string().optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    if (!(await workCanRead(supabase, "techprojects.tasks"))) return [];
    const workspaceId = await resolveActiveWorkspace(userId);
    let q = supabase.from("project_tasks").select("id").eq("workspace_id", workspaceId).order("id");
    q = applyTaskFilters(q, data.filters);
    if (data.status) q = q.eq("status", data.status);
    if (data.projectId) q = q.eq("project_id", data.projectId);
    if (data.assigneeId) q = q.eq("assignee_id", data.assigneeId);
    if (data.mineOnly) q = q.eq("assignee_id", userId);
    if (data.search?.trim()) q = q.ilike("title", `%${data.search.trim()}%`);
    const ids: string[] = [];
    for (let offset = 0; ids.length < 50_001; offset += 500) {
      const { data: rows, error } = await q.range(
        offset,
        offset + Math.min(500, 50_001 - ids.length) - 1,
      );
      if (error) throw error;
      ids.push(...(rows ?? []).map((row) => row.id));
      if ((rows?.length ?? 0) < 500) break;
    }
    return ids;
  });

// ============= MILESTONES =============

export const listMilestones = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.milestones", "view")])
  .inputValidator((input) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { data: rows, error } = await supabase
      .from("project_milestones")
      .select("*")
      .eq("project_id", data.projectId)
      .order("sort_order", { ascending: true })
      .order("due_at", { ascending: true });
    if (error) throw error;
    return rows ?? [];
  });

export const createMilestone = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.milestones", "create")])
  .inputValidator((input) =>
    z
      .object({
        projectId: z.string().uuid(),
        name: z.string().min(1),
        description: z.string().nullable().optional(),
        dueAt: z.string().nullable().optional(),
        billable: z.boolean().default(false),
        billAmount: z.number().nonnegative().nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const { data: row, error } = await supabase
      .from("project_milestones")
      .insert({
        workspace_id: workspaceId,
        project_id: data.projectId,
        name: data.name,
        description: data.description ?? null,
        due_at: data.dueAt ?? null,
        billable: data.billable,
        bill_amount: data.billAmount ?? null,
        status: "pending",
      })
      .select("*")
      .single();
    if (error) throw error;
    return row;
  });

export const updateMilestone = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.milestones", "update")])
  .inputValidator((input) =>
    z
      .object({
        id: z.string().uuid(),
        patch: z
          .object({
            name: z.string().min(1).optional(),
            description: z.string().nullable().optional(),
            due_at: z.string().nullable().optional(),
            status: milestoneStatusEnum.optional(),
            billable: z.boolean().optional(),
            bill_amount: z.number().nonnegative().nullable().optional(),
            sort_order: z.number().int().optional(),
          })
          .strict(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { data: row, error } = await supabase
      .from("project_milestones")
      .update(data.patch)
      .eq("id", data.id)
      .select("*")
      .single();
    if (error) throw error;
    return row;
  });

export const deleteMilestone = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.milestones", "delete")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await deleteByIdGuarded(supabase, "project_milestones", data.id);
    return { ok: true };
  });

/**
 * Conclui um marco: se billable, gera financial_entry vinculado.
 * Idempotente — se já concluído com entry, retorna o existente.
 */
export const completeMilestone = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.milestones", "update")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    return workRpc<
      import("@/integrations/supabase/types").Database["public"]["Tables"]["project_milestones"]["Row"]
    >(context.supabase, "project_milestone_complete_checked", { p_id: data.id });
  });

// ============= TIME ENTRIES =============

export const listTimeEntries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        projectId: z.string().uuid().optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(501).optional(),
        userId: z.string().uuid().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    if (!(await workTimeCan(supabase, "view"))) return [];
    const workspaceId = await resolveActiveWorkspace(userId);
    let q = supabase
      .from("project_time_entries")
      .select("id,workspace_id,project_id,user_id,entry_date,description,billable,hours")
      .eq("workspace_id", workspaceId)
      .order("entry_date", { ascending: false })
      .order("id", { ascending: true })
      .range(data.offset ?? 0, (data.offset ?? 0) + (data.limit ?? 500) - 1);
    if (data.projectId) q = q.eq("project_id", data.projectId);
    if (data.userId) q = q.eq("user_id", data.userId);
    if (data.from) q = q.gte("entry_date", data.from);
    if (data.to) q = q.lte("entry_date", data.to);
    const { data: rows, error } = await q;
    if (error) throw error;
    return rows ?? [];
  });

export const logTime = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        projectId: z.string().uuid(),
        taskId: z.string().uuid().nullable().optional(),
        date: z.string(),
        hours: z.number().positive(),
        description: z.string().nullable().optional(),
        billable: z.boolean().default(true),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertWorkTimeCan(supabase, "create");
    const workspaceId = await resolveActiveWorkspace(userId);
    const { data: row, error } = await supabase
      .from("project_time_entries")
      .insert({
        workspace_id: workspaceId,
        project_id: data.projectId,
        task_id: data.taskId ?? null,
        user_id: userId,
        entry_date: data.date,
        hours: data.hours,
        description: data.description ?? null,
        billable: data.billable,
      })
      .select("*")
      .single();
    if (error) throw new Error(cleanDbError(error.message));
    return row;
  });

export const deleteTimeEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await deleteByIdGuarded(supabase, "project_time_entries", data.id);
    return { ok: true };
  });

// ============= MEMBERS =============

export const listMembers = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "view")])
  .inputValidator((input) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { data: rows, error } = await workCostTable(supabase, "project_members")
      .select("*")
      .eq("project_id", data.projectId);
    if (error) throw new Error(cleanDbError(error.message));
    const list = rows ?? [];
    const ids = [...new Set(list.map((r) => r.user_id).filter(Boolean))];
    const byId = new Map<
      string,
      { id: string; full_name: string | null; avatar_url: string | null }
    >();
    if (ids.length) {
      const { data: profs, error: pErr } = await supabase
        .from("profiles")
        .select("id, full_name, avatar_url")
        .in("id", ids);
      if (pErr) throw new Error(cleanDbError(pErr.message));
      for (const p of profs ?? []) byId.set(p.id, p);
    }
    return list.map((r) => ({ ...r, profiles: byId.get(r.user_id) ?? null }));
  });

export const addMember = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) =>
    z
      .object({
        projectId: z.string().uuid(),
        userId: z.string().uuid(),
        roleInProject: memberRoleEnum.default("contributor"),
        costRateHour: z.number().nonnegative().nullable().optional(),
        billRateHour: z.number().nonnegative().nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(userId);
    const { data: row, error } = await workCostTable(supabase, "project_members")
      .insert({
        workspace_id: workspaceId,
        project_id: data.projectId,
        user_id: data.userId,
        role_in_project: data.roleInProject,
        cost_rate_hour: data.costRateHour ?? null,
        bill_rate_hour: data.billRateHour ?? null,
      })
      .select("*")
      .single();
    if (error)
      throw new Error(
        error.code === "23505"
          ? "Esta pessoa já é membro do projeto."
          : cleanDbError(error.message),
      );
    return row;
  });

export const updateMember = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) =>
    z
      .object({
        id: z.string().uuid(),
        patch: z
          .object({
            role_in_project: memberRoleEnum.optional(),
            cost_rate_hour: z.number().nonnegative().nullable().optional(),
            bill_rate_hour: z.number().nonnegative().nullable().optional(),
          })
          .strict(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: target } = await workCostTable(supabase, "project_members")
      .select("workspace_id, project_id")
      .eq("id", data.id)
      .maybeSingle();
    if (!target) throw new Error("Membro não encontrado.");
    const { data: row, error } = await workCostTable(supabase, "project_members")
      .update(data.patch)
      .eq("id", data.id)
      .select("*")
      .single();
    if (error)
      throw new Error(
        error.code === "23505"
          ? "Esta pessoa já é membro do projeto."
          : cleanDbError(error.message),
      );
    return row;
  });

export const removeMember = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.members", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    await deleteByIdGuarded(supabase, "project_members", data.id);
    return { ok: true };
  });

// ============= FINANCIALS OVERVIEW =============
// Custo realizado (Σ hours × cost_rate) + Receita billável (Σ hours × bill_rate + marcos billáveis).

export const getProjectFinancials = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.profitability", "view")])
  .inputValidator((input) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { computeProjectFinancials } = await import("@/lib/projects/financials");
    const { supabase } = context;
    await workRpc(supabase, "project_finance_authorize", {
      p_ws: await resolveActiveWorkspace(context.userId),
    });
    await workRpc(supabase, "work_area_authorize", {
      r: "techprojects.projects",
      a: "view",
      i: data.projectId,
    });
    await workRpc(supabase, "work_area_authorize", {
      r: "techprojects.members",
      a: "view",
      i: null,
    });
    const results = await Promise.all([
      supabase
        .from("project_time_entries")
        .select("user_id, hours, billable")
        .eq("project_id", data.projectId),
      workCostTable(supabase, "project_members")
        .select("user_id, cost_rate_hour, bill_rate_hour")
        .eq("project_id", data.projectId),
      supabase
        .from("project_milestones")
        .select("bill_amount, billable, status")
        .eq("project_id", data.projectId),
    ]);

    for (const result of results) if (result.error) throw new Error(result.error.message);
    const [entries, members, milestones] = results.map((r) => r.data);

    return computeProjectFinancials(
      (entries ?? []) as any,
      (members ?? []) as any,
      (milestones ?? []) as any,
    );
  });

/** Normalized time aliases and row scope; never infer access from manager role. */
export const getTimeActionCapabilities = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ ids: z.array(z.string().uuid()).max(500) }).parse(i))
  .handler(async ({ data, context }) => {
    return workRpc<{ can_create: boolean; rows: Array<{ id: string; can_delete: boolean }> }>(
      context.supabase,
      "project_time_capabilities",
      { p_ids: data.ids },
    );
  });

// Export uses the real caller, active workspace and existing record RLS. No cost projection.
export const exportProjectRows = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.projects", "export")])
  .inputValidator((i) => z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(i))
  .handler(async ({ data, context }) => readProjectExport(context.supabase, "projects", data.ids));
export const exportProjectTaskRows = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.tasks", "export")])
  .inputValidator((i) => z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(i))
  .handler(async ({ data, context }) => readProjectExport(context.supabase, "tasks", data.ids));
