import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
import { workCanRead } from "@/lib/access-control/work-read-gate.server";
import { resolveActiveWorkspace } from "@/lib/active-workspace.server";
import type { SearchCreateOption } from "@/components/ui/search-create-field";

export const searchProjectReferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        kind: z.enum(["project", "contract", "service"]),
        parentId: z.string().uuid(),
        search: z.string().max(120).default(""),
        selected: z.string().uuid().nullable().default(null),
        contractId: z.string().uuid().nullable().default(null),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<SearchCreateOption[]> => {
    const db = context.supabase;
    const ws = await resolveActiveWorkspace(context.userId);
    const parentResource = data.kind === "project" ? "techprojects.lists" : "techprojects.projects";
    await assertWorkRecord(db, parentResource, data.parentId, "update");
    const resource =
      data.kind === "project"
        ? "techprojects.projects"
        : data.kind === "contract"
          ? "techcontracts.contracts"
          : "techservice.services";
    if (!(await workCanRead(db, resource)))
      throw new Error("Sem permissão para consultar este tipo de vínculo.");
    const term = data.search.trim().replaceAll("%", "\\%").replaceAll("_", "\\_");
    if (!data.selected && term.length < 2) return [];
    if (data.kind === "project") {
      let q = db
        .from("projects")
        .select("id,name")
        .eq("workspace_id", ws)
        .order("name")
        .order("id")
        .limit(25);
      q = data.selected ? q.eq("id", data.selected) : q.ilike("name", `%${term}%`);
      const result = await q;
      if (result.error) throw result.error;
      return (result.data ?? []).map((r) => ({ id: r.id, label: r.name }));
    }
    const parent = await db
      .from("projects")
      .select("id,role,company_id,contract_id")
      .eq("workspace_id", ws)
      .eq("id", data.parentId)
      .single();
    if (parent.error) throw parent.error;
    if (data.kind === "contract") {
      let q = db
        .from("contracts")
        .select("id,number,title,role")
        .eq("workspace_id", ws)
        .eq("role", parent.data.role)
        .order("title")
        .order("id")
        .limit(25);
      if (parent.data.company_id) q = q.eq("counterparty_company_id", parent.data.company_id);
      q = data.selected ? q.eq("id", data.selected) : q.ilike("title", `%${term}%`);
      const result = await q;
      if (result.error) throw result.error;
      return (result.data ?? []).map((r) => ({
        id: r.id,
        label: [r.number, r.title].filter(Boolean).join(" — "),
        hint: r.role === "provider" ? "Venda — WK fornecedora" : "Compra — WK contratante",
      }));
    }
    const effectiveContract = data.contractId ?? parent.data.contract_id;
    if (!effectiveContract) return [];
    // Contract context itself must be visible and compatible; the final RPC revalidates atomically.
    if (effectiveContract) {
      const contract = await db
        .from("contracts")
        .select("id,role,counterparty_company_id")
        .eq("workspace_id", ws)
        .eq("id", effectiveContract)
        .single();
      if (contract.error) throw contract.error;
      if (
        contract.data.role !== parent.data.role ||
        (parent.data.company_id && contract.data.counterparty_company_id !== parent.data.company_id)
      )
        return [];
    }
    let q = db
      .from("services")
      .select("id,name")
      .eq("workspace_id", ws)
      .eq("role", parent.data.role)
      .order("name")
      .order("id")
      .limit(25);
    q = effectiveContract ? q.eq("contract_id", effectiveContract) : q.is("contract_id", null);
    q = data.selected ? q.eq("id", data.selected) : q.ilike("name", `%${term}%`);
    const result = await q;
    if (result.error) throw result.error;
    return (result.data ?? []).map((r) => ({ id: r.id, label: r.name }));
  });

export const regularizeProjectReferences = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.projects", "update")])
  .inputValidator((input) =>
    z
      .object({
        projectId: z.string().uuid(),
        contractId: z.string().uuid().nullable(),
        serviceId: z.string().uuid().nullable(),
        expectedContractId: z.string().uuid().nullable(),
        expectedServiceId: z.string().uuid().nullable(),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) =>
    workRpc<string>(context.supabase, "project_regularize_references", {
      p_project: data.projectId,
      p_contract: data.contractId,
      p_service: data.serviceId,
      p_expected_contract: data.expectedContractId,
      p_expected_service: data.expectedServiceId,
    }),
  );

export const linkListProject = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techprojects.lists", "update")])
  .inputValidator((input) =>
    z.object({ listId: z.string().uuid(), projectId: z.string().uuid() }).strict().parse(input),
  )
  .handler(async ({ data, context }) =>
    workRpc<string>(context.supabase, "project_list_link_project", {
      p_list: data.listId,
      p_project: data.projectId,
    }),
  );
