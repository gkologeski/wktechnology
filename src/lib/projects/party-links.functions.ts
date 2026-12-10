import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
import { assertAnyPermission, hasPermission } from "@/lib/access-control/enforce.server";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";

export const searchProjectParties = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z
      .object({
        projectId: z.string().uuid(),
        kind: z.enum(["company", "contact", "deal"]),
        companyId: z.string().uuid().nullable(),
        selected: z.string().uuid().nullable(),
        search: z.string().max(120),
      })
      .strict()
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase,
      ws = await resolveActiveWorkspace(context.userId);
    await assertWorkRecord(db, "techprojects.projects", data.projectId, "update");
    const table =
      data.kind === "company" ? "companies" : data.kind === "contact" ? "contacts" : "deals";
    await assertAnyPermission(
      db,
      context.userId,
      ws,
      ["own", "team", "workspace"].map((s) => `techsales.${table}.view.${s}`),
    );
    const term = data.search.trim().replaceAll("%", "\\%").replaceAll("_", "\\_");
    if (!data.selected && term.length < 2) return [];
    if (data.kind === "company") {
      let q = db
        .from("companies")
        .select("id,name")
        .eq("workspace_id", ws)
        .order("name")
        .order("id")
        .limit(25);
      q = data.selected ? q.eq("id", data.selected) : q.ilike("name", `%${term}%`);
      const r = await q;
      if (r.error) throw r.error;
      return (r.data ?? []).map((r) => ({ id: r.id, label: r.name }));
    }
    if (!data.companyId) return [];
    const company = await db
      .from("companies")
      .select("id")
      .eq("workspace_id", ws)
      .eq("id", data.companyId)
      .single();
    if (company.error) throw company.error;
    if (data.kind === "contact") {
      let q = db
        .from("contacts")
        .select("id,first_name,last_name")
        .eq("workspace_id", ws)
        .eq("company_id", data.companyId)
        .order("first_name")
        .order("id")
        .limit(25);
      const pattern = `%${term.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}%`;
      q = data.selected
        ? q.eq("id", data.selected)
        : q.or(`first_name.ilike."${pattern}",last_name.ilike."${pattern}"`);
      const r = await q;
      if (r.error) throw r.error;
      return (r.data ?? []).map((r) => ({
        id: r.id,
        label: [r.first_name, r.last_name].filter(Boolean).join(" "),
      }));
    }
    const project = await db
      .from("projects")
      .select("role")
      .eq("workspace_id", ws)
      .eq("id", data.projectId)
      .single();
    if (project.error) throw project.error;
    if (project.data.role !== "provider") return [];
    let q = db
      .from("deals")
      .select("id,name")
      .eq("workspace_id", ws)
      .eq("company_id", data.companyId)
      .order("name")
      .order("id")
      .limit(25);
    q = data.selected ? q.eq("id", data.selected) : q.ilike("name", `%${term}%`);
    const r = await q;
    if (r.error) throw r.error;
    return (r.data ?? []).map((r) => ({ id: r.id, label: r.name }));
  });

export const updateProjectParties = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z
      .object({
        projectId: z.string().uuid(),
        companyId: z.string().uuid().nullable(),
        contactId: z.string().uuid().nullable(),
        expectedCompanyId: z.string().uuid().nullable(),
        expectedContactId: z.string().uuid().nullable(),
        reason: z.string().trim().min(5).max(1000),
      })
      .strict()
      .parse(i),
  )
  .handler(async ({ data, context }) =>
    workRpc<string>(context.supabase, "project_update_parties", {
      p_project: data.projectId,
      p_company: data.companyId,
      p_contact: data.contactId,
      p_expected_company: data.expectedCompanyId,
      p_expected_contact: data.expectedContactId,
      p_reason: data.reason,
    }),
  );

/** Read-only labels use current project references, target permissions and target RLS. */
export const getProjectPartyLabels = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ projectId: z.string().uuid() }).strict().parse(i))
  .handler(async ({ data, context }) => {
    const db = context.supabase,
      ws = await resolveActiveWorkspace(context.userId);
    await assertWorkRecord(db, "techprojects.projects", data.projectId, "view");
    const project = await db
      .from("projects")
      .select("company_id,client_contact_id")
      .eq("workspace_id", ws)
      .eq("id", data.projectId)
      .single();
    if (project.error) throw project.error;
    const canRead = async (table: string) =>
      (
        await Promise.all(
          ["own", "team", "workspace"].map((scope) =>
            hasPermission(db, context.userId, ws, `techsales.${table}.view.${scope}`),
          ),
        )
      ).some(Boolean);
    const companyId = project.data.company_id,
      contactId = project.data.client_contact_id;
    const [company, contact] = await Promise.all([
      (async () => {
        if (!companyId) return "Sem empresa vinculada";
        if (!(await canRead("companies"))) return "Empresa vinculada — sem acesso ao cadastro";
        const result = await db
          .from("companies")
          .select("id,name")
          .eq("workspace_id", ws)
          .eq("id", companyId)
          .maybeSingle();
        if (result.error) throw result.error;
        return result.data?.name ?? "Empresa vinculada — cadastro indisponível";
      })(),
      (async () => {
        if (!contactId) return "Sem contato vinculado";
        if (!(await canRead("contacts"))) return "Contato vinculado — sem acesso ao cadastro";
        const result = await db
          .from("contacts")
          .select("id,first_name,last_name")
          .eq("workspace_id", ws)
          .eq("id", contactId)
          .maybeSingle();
        if (result.error) throw result.error;
        return result.data
          ? [result.data.first_name, result.data.last_name].filter(Boolean).join(" ") ||
              "Contato sem nome disponível"
          : "Contato vinculado — cadastro indisponível";
      })(),
    ]);
    return { company, contact };
  });
