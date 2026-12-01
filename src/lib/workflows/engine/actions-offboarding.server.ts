import { workRpc } from "@/lib/access-control/work-core.server";
// Ações do ciclo de desligamento (Fase 4 do plano de contratação via Workflows).
// Atuam na pessoa do gatilho (Pessoas) ou na criada no fluxo, sempre restritas
// ao workspace do run. Idempotentes: reexecutar não altera o que já foi encerrado.
import type { SupabaseClient } from "@supabase/supabase-js";
import { type AnyRow, type LogStep, renderTokens } from "../engine-shared.server";
import type { RunCtx, RunnableAction } from "./run-context";

const OFFBOARDING_TYPES = new Set([
  "terminate_contracts",
  "close_allocations",
  "revoke_access",
  "cancel_payable_schedules",
  "disconnect_integrations",
  "transfer_portfolio",
]);

/** Tabelas da carteira transferida no desligamento (plano DESLIGA-AGENDA). */
export const PORTFOLIO_TABLES = ["leads", "deals", "contacts", "companies", "activities"] as const;

async function assertOwnerAdmin(supabase: SupabaseClient, ctx: RunCtx, what: string) {
  const { data } = await supabase
    .from("workspace_members")
    .select("role, status")
    .eq("workspace_id", ctx.workspaceId)
    .eq("user_id", ctx.ownerId)
    .maybeSingle();
  const om = data as { role?: string; status?: string } | null;
  if (!om || om.status !== "active" || !["owner", "admin"].includes(om.role ?? ""))
    throw new Error(`Somente administradores do workspace podem ${what} por workflow.`);
}

/** Desligamento só usa identidade explicitamente vinculada, nunca e-mail inferido. */
function linkedUserId(person: { profile_id: string | null }): string | null {
  return person.profile_id;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function personIdFor(ctx: RunCtx, explicit?: string): string | null {
  const rendered = explicit ? String(renderTokens(explicit, ctx.after, ctx.vars) ?? "").trim() : "";
  if (UUID.test(rendered)) return rendered;
  if (ctx.entity === "people") return ctx.entityId;
  const fromVars = (ctx.vars?.contratacao as AnyRow | undefined)?.person_id;
  return typeof fromVars === "string" && UUID.test(fromVars) ? fromVars : null;
}

async function loadPerson(supabase: SupabaseClient, ctx: RunCtx, personId: string) {
  const { data, error } = await supabase
    .from("people")
    .select("id, full_name, email, profile_id, termination_date")
    .eq("id", personId)
    .eq("workspace_id", ctx.workspaceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Pessoa não encontrada neste workspace.");
  return data as {
    id: string;
    full_name: string;
    email: string | null;
    profile_id: string | null;
    termination_date: string | null;
  };
}

/** Contract references for the actual workflow actor and source workspace. */
async function personContractIds(
  supabase: SupabaseClient,
  ctx: RunCtx,
  personId: string,
): Promise<string[]> {
  if (
    !(await workRpc<boolean>(supabase, "work_delegated_authorize", {
      p_ws: ctx.workspaceId,
      p_actor: ctx.ownerId,
      p_kind: "person_contracts",
      p_record: personId,
    }))
  )
    throw new Error("Sem acesso aos contratos desta pessoa.");
  const { data, error } = await supabase
    .from("contracts")
    .select("id")
    .eq("workspace_id", ctx.workspaceId)
    .contains("metadata", { person_id: personId });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.id);
}

export async function handleOffboardingAction(
  supabase: SupabaseClient,
  action: RunnableAction,
  ctx: RunCtx,
  at: string,
): Promise<LogStep | null> {
  if (!OFFBOARDING_TYPES.has(action.type)) return null;
  if (!ctx.workspaceId) throw new Error("Workspace do registro não identificado.");
  const personId = personIdFor(ctx, (action as { person_id?: string }).person_id);
  if (!personId) throw new Error("Pessoa do desligamento não identificada.");
  await workRpc(supabase, "hiring_lifecycle_legacy_block", {
    w: ctx.workspaceId,
    person: personId,
    operation: action.type,
  });
  const person = await loadPerson(supabase, ctx, personId);
  const endDate = person.termination_date ?? new Date().toISOString().slice(0, 10);

  switch (action.type) {
    case "terminate_contracts": {
      const result = await workRpc<{ contracts: number }>(supabase, "contract_workflow_terminate", {
        p_person: personId,
        p_actor: ctx.ownerId,
        p_date: endDate,
        p_workflow: ctx.workflowId ?? null,
      });
      return {
        at,
        ok: true,
        action: action.type,
        detail: {
          contracts: result.contracts,
          ends_at: endDate,
          note: result.contracts
            ? "Contratos encerrados; gere o documento de distrato e envie para assinatura no TechContracts."
            : "Nenhum contrato vigente.",
        },
      };
    }

    case "close_allocations": {
      const { data, error } = await supabase
        .from("people_allocations")
        .update({ status: "ended", ends_at: endDate } as never)
        .eq("workspace_id", ctx.workspaceId)
        .eq("person_id", personId)
        .in("status", ["active", "paused"])
        .select("id");
      if (error) throw new Error(error.message);
      return {
        at,
        ok: true,
        action: action.type,
        detail: { allocations: (data ?? []).length, ends_at: endDate },
      };
    }

    case "revoke_access": {
      // Só administradores do workspace podem cortar acesso por workflow.
      const { data: ownerMember } = await supabase
        .from("workspace_members")
        .select("role, status")
        .eq("workspace_id", ctx.workspaceId)
        .eq("user_id", ctx.ownerId)
        .maybeSingle();
      const om = ownerMember as { role?: string; status?: string } | null;
      if (!om || om.status !== "active" || !["owner", "admin"].includes(om.role ?? "")) {
        throw new Error("Somente administradores do workspace podem revogar acesso por workflow.");
      }

      const userId = linkedUserId(person);
      if (!userId)
        throw new Error(
          "Pessoa sem usuário vinculado; regularize o vínculo em Membros antes de revogar o acesso.",
        );
      if (userId === ctx.ownerId)
        throw new Error("O dono do workflow não pode revogar o próprio acesso.");
      const { data: member } = await supabase
        .from("workspace_members")
        .select("role, status")
        .eq("workspace_id", ctx.workspaceId)
        .eq("user_id", userId)
        .maybeSingle();
      const m = member as { role?: string; status?: string } | null;
      if (!m) {
        return {
          at,
          ok: true,
          action: action.type,
          detail: { skipped: true, reason: "não é membro" },
        };
      }
      if (m.role === "owner")
        throw new Error("O proprietário do workspace não pode ser desativado.");
      // Explicit person/engagement IDs also cover historical hiring invitations.
      // An e-mail match is not proof of identity or authority to cut access.
      const { error: inviteError } = await supabase
        .from("workspace_invites")
        .delete()
        .eq("workspace_id", ctx.workspaceId)
        .eq("person_id", person.id)
        .is("accepted_at", null);
      if (inviteError) throw new Error(inviteError.message);
      const { data: engagements, error: engagementError } = await supabase
        .from("hiring_engagements")
        .select("id")
        .eq("workspace_id", ctx.workspaceId)
        .eq("person_id", person.id);
      if (engagementError) throw new Error(engagementError.message);
      if (engagements?.length) {
        const { error: hiringInviteError } = await supabase
          .from("workspace_invites")
          .delete()
          .eq("workspace_id", ctx.workspaceId)
          .in(
            "hiring_engagement_id",
            engagements.map((engagement) => engagement.id),
          )
          .is("accepted_at", null);
        if (hiringInviteError) throw new Error(hiringInviteError.message);
      }
      if (m.status === "inactive") {
        return {
          at,
          ok: true,
          action: action.type,
          detail: { skipped: true, reason: "já inativo" },
        };
      }
      const { error } = await supabase
        .from("workspace_members")
        .update({ status: "inactive" } as never)
        .eq("workspace_id", ctx.workspaceId)
        .eq("user_id", userId);
      if (error) throw new Error(error.message);
      return { at, ok: true, action: action.type, detail: { user_id: userId, status: "inactive" } };
    }

    case "disconnect_integrations": {
      await assertOwnerAdmin(supabase, ctx, "desligar agendas e e-mails");
      const userId = linkedUserId(person);
      if (!userId)
        throw new Error(
          "Pessoa sem usuário vinculado; regularize o vínculo em Membros antes de desconectar integrações.",
        );
      const { data: cal, error: e1 } = await supabase
        .from("calendar_accounts")
        .update({ sync_enabled: false, last_status: "disconnected" } as never)
        .eq("workspace_id", ctx.workspaceId)
        .eq("owner_id", userId)
        .select("id");
      if (e1) throw new Error(e1.message);
      const { data: mail, error: e2 } = await supabase
        .from("email_accounts")
        .update({ status: "disconnected" } as never)
        .eq("workspace_id", ctx.workspaceId)
        .eq("owner_id", userId)
        .select("id");
      if (e2) throw new Error(e2.message);
      return {
        at,
        ok: true,
        action: action.type,
        detail: { calendars: (cal ?? []).length, mailboxes: (mail ?? []).length },
      };
    }

    case "transfer_portfolio": {
      await assertOwnerAdmin(supabase, ctx, "transferir carteira");
      const fromUser = linkedUserId(person);
      if (!fromUser)
        throw new Error(
          "Pessoa sem usuário vinculado; regularize o vínculo em Membros antes de transferir a carteira.",
        );
      const explicit = (action as { to_user_id?: string }).to_user_id;
      let toUser = explicit ? String(renderTokens(explicit, ctx.after, ctx.vars) ?? "").trim() : "";
      if (!UUID.test(toUser)) {
        const { data: me } = await supabase
          .from("people")
          .select("manager_id")
          .eq("id", person.id)
          .maybeSingle();
        const mgr = (me as { manager_id?: string | null } | null)?.manager_id;
        if (mgr) {
          const { data: m } = await supabase
            .from("people")
            .select("profile_id")
            .eq("id", mgr)
            .eq("workspace_id", ctx.workspaceId)
            .maybeSingle();
          toUser = (m as { profile_id?: string | null } | null)?.profile_id ?? "";
        }
      }
      if (!UUID.test(toUser) || toUser === fromUser) {
        await supabase.from("activities").insert({
          workspace_id: ctx.workspaceId,
          owner_id: ctx.ownerId,
          assigned_to: ctx.ownerId,
          type: "task",
          subject: `Escolher novo responsável pela carteira de ${person.full_name}`,
          body: "Desligamento sem gestor definido: transfira leads, negócios, contatos, empresas e atividades em Configurações → Equipe.",
        } as never);
        return {
          at,
          ok: true,
          action: action.type,
          detail: {
            skipped: true,
            reason: "sem novo responsável — tarefa criada para o administrador",
          },
        };
      }
      const { data: target } = await supabase
        .from("workspace_members")
        .select("status")
        .eq("workspace_id", ctx.workspaceId)
        .eq("user_id", toUser)
        .maybeSingle();
      if (!target || (target as { status?: string }).status === "inactive")
        throw new Error("O novo responsável precisa ser membro ativo do workspace.");
      const counts: Record<string, number> = {};
      for (const table of PORTFOLIO_TABLES) {
        let n = 0;
        for (const col of ["assigned_to", "owner_id"] as const) {
          const { data, error } = await supabase
            .from(table)
            .update({ [col]: toUser } as never)
            .eq("workspace_id", ctx.workspaceId)
            .eq(col, fromUser)
            .select("id");
          if (error) throw new Error(`${table}: ${error.message}`);
          n = Math.max(n, (data ?? []).length);
        }
        counts[table] = n;
      }
      return {
        at,
        ok: true,
        action: action.type,
        detail: { from: fromUser, to: toUser, ...counts },
      };
    }

    case "cancel_payable_schedules": {
      const contractIds = await personContractIds(supabase, ctx, personId);
      const base = () =>
        supabase
          .from("financial_entries")
          .update({ status: "cancelled" } as never)
          .eq("workspace_id", ctx.workspaceId)
          .eq("direction", "payable")
          .in("status", ["open", "overdue"])
          .gt("due_date", endDate);
      const { data: byPerson, error: e1 } = await base()
        .contains("metadata", { person_id: personId })
        .select("id");
      if (e1) throw new Error(e1.message);
      let byContract: Array<{ id: string }> = [];
      if (contractIds.length > 0) {
        const { data, error: e2 } = await base().in("contract_id", contractIds).select("id");
        if (e2) throw new Error(e2.message);
        byContract = (data ?? []) as Array<{ id: string }>;
      }
      const total = new Set([...(byPerson ?? []), ...byContract].map((r) => r.id)).size;
      return {
        at,
        ok: true,
        action: action.type,
        detail: {
          cancelled: total,
          after: endDate,
          note: "Acerto de dias/horas trabalhados até o desligamento continua manual.",
        },
      };
    }
  }
  return null;
}
