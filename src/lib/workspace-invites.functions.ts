import type { SupabaseClient } from "@supabase/supabase-js";
import { assertPermission, getActiveWorkspaceId } from "@/lib/access-control/enforce.server";
import { emailSchema } from "@/lib/email-schema";
import { EMAIL_SENDER_DOMAIN } from "@/lib/platform-domains";
// Server fns para convites do workspace (token-based, gerenciados pelo admin do workspace).
import * as React from "react";
import { render as renderEmail } from "@react-email/render";
import { sendLovableEmail } from "@lovable.dev/email-js";
import { safeInviteOrigin } from "@/lib/invite-origin";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { TEMPLATES } from "@/lib/email-templates/registry";
import { getOrCreateEmailUnsubscribeToken } from "@/lib/email-unsubscribe.server";

import { zHumanPhone } from "@/lib/phone/phone-boundary";
const SENDER_DOMAIN = EMAIL_SENDER_DOMAIN;
const FROM_DOMAIN = EMAIL_SENDER_DOMAIN;
const FROM_NAME = "WK Technology";

async function sendWorkspaceInviteEmail(args: {
  to: string;
  inviteUrl: string;
  workspaceName: string;
  inviterName: string;
  role: string;
  expiresAt: string;
  inviteId: string;
  branding?: {
    brand_name?: string | null;
    logo_url?: string | null;
    primary_color?: string | null;
  } | null;
  settings?: {
    subject?: string | null;
    greeting?: string | null;
    body_intro?: string | null;
    cta_label?: string | null;
    footer_note?: string | null;
    expires_note?: string | null;
    product_name?: string | null;
  } | null;
}) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const messageId = crypto.randomUUID();
  const templateName = "workspace-invite";
  const template = TEMPLATES[templateName];
  const templateData = {
    inviteeEmail: args.to,
    workspaceName: args.workspaceName,
    inviterName: args.inviterName,
    roleLabel: args.role,
    inviteUrl: args.inviteUrl,
    expiresAt: args.expiresAt,
    // Branding
    brandName: args.branding?.brand_name || args.workspaceName,
    logoUrl: args.branding?.logo_url || undefined,
    primaryColor: args.branding?.primary_color || undefined,
    // Textos customizáveis
    productName: args.settings?.product_name || "TechERP",
    subject: args.settings?.subject || undefined,
    greeting: args.settings?.greeting || undefined,
    bodyIntro: args.settings?.body_intro || undefined,
    ctaLabel: args.settings?.cta_label || undefined,
    footerNote: args.settings?.footer_note || undefined,
    expiresNote: args.settings?.expires_note || undefined,
  };

  try {
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) throw new Error("LOVABLE_API_KEY missing");
    if (!template) throw new Error("Template workspace-invite não registrado");
    const unsubscribeToken = await getOrCreateEmailUnsubscribeToken(args.to);

    const element = React.createElement(template.component, templateData);
    const html = await renderEmail(element);
    const text = await renderEmail(element, { plainText: true });
    const subject =
      typeof template.subject === "function" ? template.subject(templateData) : template.subject;

    await supabaseAdmin.from("email_send_log").insert({
      message_id: messageId,
      template_name: templateName,
      recipient_email: args.to,
      status: "pending",
    } as never);

    await sendLovableEmail(
      {
        to: args.to,
        from: `${FROM_NAME} <noreply@${FROM_DOMAIN}>`,
        sender_domain: SENDER_DOMAIN,
        subject,
        html,
        text,
        purpose: "transactional",
        label: templateName,
        // Inclui um bucket de minuto para que reenvios manuais gerem uma nova
        // entrega (a chave fixa por convite fazia o provedor tratar como duplicata),
        // mantendo proteção contra duplo clique dentro do mesmo minuto.
        idempotency_key: `workspace-invite:${args.inviteId}:${Math.floor(Date.now() / 60000)}`,
        message_id: messageId,
        unsubscribe_token: unsubscribeToken,
      },
      { apiKey, sendUrl: process.env.LOVABLE_SEND_URL },
    );

    await supabaseAdmin.from("email_send_log").insert({
      message_id: messageId,
      template_name: templateName,
      recipient_email: args.to,
      status: "sent",
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("workspace-invite email failed", message);
    await supabaseAdmin.from("email_send_log").insert({
      message_id: messageId,
      template_name: templateName,
      recipient_email: args.to,
      status: "failed",
      error_message: message,
    } as never);
    throw new Error(`Falha ao enviar convite por e-mail: ${message}`);
  }
}

async function loadInviteContext(workspaceId: string, inviterId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [{ data: ws }, { data: prof }, { data: branding }, { data: settings }] = await Promise.all([
    supabaseAdmin.from("workspaces").select("name").eq("id", workspaceId).maybeSingle(),
    supabaseAdmin.from("profiles").select("full_name").eq("id", inviterId).maybeSingle(),
    supabaseAdmin
      .from("workspace_branding")
      .select("brand_name, logo_url, primary_color")
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
    supabaseAdmin
      .from("workspace_invite_settings")
      .select("subject, greeting, body_intro, cta_label, footer_note, expires_note, product_name")
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
  ]);
  return {
    workspaceName: (ws?.name as string) ?? "WK Technology",
    inviterName: (prof?.full_name as string) ?? "Sua equipe",
    branding: (branding ?? null) as {
      brand_name?: string | null;
      logo_url?: string | null;
      primary_color?: string | null;
    } | null,
    settings: (settings ?? null) as {
      subject?: string | null;
      greeting?: string | null;
      body_intro?: string | null;
      cta_label?: string | null;
      footer_note?: string | null;
      expires_note?: string | null;
      product_name?: string | null;
    } | null,
  };
}

const Role = z.enum(["admin", "manager", "member"]);

const MemberIdentityKind = z.enum(["collaborator", "external", "technical"]);

/** Rechecked by the service-only transaction before any activation or grants. */
async function assertInviteIdentityBeforeAccount(client: SupabaseClient, token: string) {
  const { data, error } = await client.rpc(
    "workspace_invite_identity_preflight" as never,
    { p_token: token } as never,
  );
  if (error || data !== true)
    throw new Error(
      "Este convite precisa ser revisado pelo administrador: vincule a Pessoa ou justifique a exceção e emita um novo convite.",
    );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function resolveActiveWorkspace(supabase: any, userId: string): Promise<string> {
  const ws = await getActiveWorkspaceId(supabase, userId);
  const { data: membership, error } = await supabase
    .from("workspace_members")
    .select("status")
    .eq("workspace_id", ws)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || membership?.status !== "active") throw new Error("Membership ativo obrigatório.");
  return ws;
}

async function assertWorkspaceAdmin(client: SupabaseClient, workspaceId: string, userId: string) {
  const { data: readOnly, error: readError } = await client.rpc("is_read_only_view");
  if (readError || readOnly) throw new Error("A sessão de visualização não pode alterar acessos.");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("workspace_members")
    .select("role,status")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.status !== "active" || !["owner", "admin"].includes(data.role))
    throw new Error("Apenas admins do workspace podem fazer isso.");
  await assertPermission(client, userId, workspaceId, "system.members.manage.workspace");
}

function randomToken(): string {
  // 32 bytes base64url
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Lista membros + convites pendentes do workspace ativo. */
export const listWorkspaceTeam = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);

    const { data: members } = await supabaseAdmin
      .from("workspace_members")
      .select("user_id, role, joined_at")
      .eq("workspace_id", workspaceId);

    const { data: mayInspect } = await supabase.rpc("user_has_permission", {
      _user_id: userId,
      _workspace_id: workspaceId,
      _permission_key: "system.members.view.workspace",
    } as never);
    const ids = (members ?? []).map((m) => m.user_id as string);
    const profileMap = new Map<string, { name: string; phone: string }>();
    const emailMap = new Map<string, string>();
    if (ids.length) {
      const { data: profs } = await supabaseAdmin
        .from("profiles")
        .select("id, full_name, phone")
        .in("id", ids);
      for (const p of profs ?? []) {
        profileMap.set(p.id as string, {
          name: (p.full_name as string) ?? "",
          phone: mayInspect ? (((p as { phone?: string | null }).phone ?? "") as string) : "",
        });
      }
      if (mayInspect)
        await Promise.all(
          ids.map(async (id) => {
            try {
              const { data: u } = await supabaseAdmin.auth.admin.getUserById(id);
              if (u.user?.email) emailMap.set(id, u.user.email);
            } catch {
              /* ignore */
            }
          }),
        );
    }

    const { data: invites } = await supabaseAdmin
      .from("workspace_invites")
      .select("id, email, role, expires_at, created_at, accepted_at")
      .eq("workspace_id", workspaceId)
      .is("accepted_at", null)
      .order("created_at", { ascending: false });

    return {
      workspace_id: workspaceId,
      members: (members ?? []).map((m) => ({
        user_id: m.user_id as string,
        role: m.role as "admin" | "manager" | "member",
        joined_at: m.joined_at as string,
        full_name: profileMap.get(m.user_id as string)?.name ?? "",
        phone: profileMap.get(m.user_id as string)?.phone ?? "",
        email: emailMap.get(m.user_id as string) ?? "",
      })),
      invites: (mayInspect ? (invites ?? []) : []).map((i) => ({
        id: i.id as string,
        email: i.email as string,
        role: i.role as "admin" | "manager" | "member",
        expires_at: i.expires_at as string,
        created_at: i.created_at as string,
      })),
    };
  });

/** Cria convite por token (admin do workspace ativo). Retorna a URL pública. */
export const createWorkspaceInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        email: emailSchema(255),
        role: Role,
        permission_set_id: z
          .string({ required_error: "Selecione um conjunto de permissões" })
          .uuid("Selecione um conjunto de permissões"),
        job_role_ids: z.array(z.string().uuid()).max(20).default([]),
        redirect_origin: z.string().trim().url().max(255),
        person_id: z.string().uuid().nullable().optional(),
        member_identity_kind: MemberIdentityKind.default("collaborator"),
        member_identity_reason: z.string().trim().max(1000).nullable().optional(),
      })
      .superRefine((value, issue) => {
        if (
          value.member_identity_kind !== "collaborator" &&
          (value.member_identity_reason?.length ?? 0) < 10
        )
          issue.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["member_identity_reason"],
            message: "Justifique a exceção com pelo menos 10 caracteres.",
          });
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);
    await assertWorkspaceAdmin(supabase, workspaceId, userId);
    const identityKind = data.member_identity_kind ?? "collaborator";
    const identityReason =
      data.member_identity_reason?.trim() ||
      (data.person_id && identityKind === "collaborator"
        ? "Pessoa selecionada explicitamente pelo administrador no convite."
        : null);
    const { data: identityValid, error: identityError } = await supabase.rpc(
      "member_person_invite_validate" as never,
      {
        w: workspaceId,
        p_person: data.person_id ?? null,
        p_kind: identityKind,
        p_reason: identityReason,
        p_email: data.email,
      } as never,
    );
    if (identityError || identityValid !== true)
      throw new Error(identityError?.message ?? "Não foi possível validar o vínculo do convite.");

    const email = data.email.toLowerCase();
    const token = randomToken();

    // Valida que o conjunto de permissões pertence ao workspace (ou é system).
    {
      const { data: set } = await supabaseAdmin
        .from("permission_sets")
        .select("id, is_system, workspace_id")
        .eq("id", data.permission_set_id)
        .maybeSingle();
      const setRow = set as { is_system?: boolean; workspace_id?: string | null } | null;
      const belongs =
        !!setRow &&
        (setRow.workspace_id === workspaceId ||
          (setRow.is_system === true && setRow.workspace_id === null));
      if (!belongs) throw new Error("Conjunto de permissões inválido para este workspace.");
    }

    // ---- Enforcement: limite de usuários do plano ----
    // Owner conta como 1. Comparamos (membros atuais + 1) com get_entitlement_limit('users.max').
    {
      const [{ data: limitRow }, { count: currentMembers }] = await Promise.all([
        supabaseAdmin.rpc("get_entitlement_limit", {
          _workspace: workspaceId,
          _key: "users.max",
        } as never),
        supabaseAdmin
          .from("workspace_members")
          .select("workspace_id", { count: "exact", head: true })
          .eq("workspace_id", workspaceId)
          .eq("is_test_user", false),
      ]);
      const limit = (limitRow as number | null) ?? null; // null = ilimitado
      const used = currentMembers ?? 0;
      if (limit !== null && used + 1 > limit) {
        throw new Error(
          `plan_limit_exceeded:users — seu plano permite até ${limit} usuário(s) e você já está no limite. Faça upgrade em Configurações → Planos e cobrança.`,
        );
      }
    }

    // Revoga qualquer convite pendente do mesmo email para o mesmo workspace
    await supabaseAdmin
      .from("workspace_invites")
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("email", email)
      .is("accepted_at", null)
      .is("hiring_engagement_id", null);

    const { data: inserted, error } = await supabaseAdmin
      .from("workspace_invites")
      .insert({
        workspace_id: workspaceId,
        email,
        role: data.role,
        token,
        invited_by: userId,
        permission_set_id: data.permission_set_id,
        job_role_ids: Array.from(new Set(data.job_role_ids)),
        person_id: data.person_id ?? null,
        member_identity_kind: identityKind,
        member_identity_reason: identityReason,
      } as never)
      .select("id, expires_at")
      .single();
    if (error || !inserted) throw new Error(error?.message ?? "Falha ao criar convite.");

    const url = `${safeInviteOrigin(data.redirect_origin)}/accept-invite/${token}`;
    const ctx = await loadInviteContext(workspaceId, userId);
    await sendWorkspaceInviteEmail({
      to: email,
      inviteUrl: url,
      workspaceName: ctx.workspaceName,
      inviterName: ctx.inviterName,
      role: data.role,
      expiresAt: (inserted as { expires_at: string }).expires_at,
      inviteId: (inserted as { id: string }).id,
      branding: ctx.branding,
      settings: ctx.settings,
    });

    await supabaseAdmin.from("audit_logs").insert({
      workspace_owner_id: workspaceId,
      actor_user_id: userId,
      entity: "workspace_invite",
      entity_id: (inserted as { id: string }).id,
      action: "invite.created",
      after: {
        email,
        role: data.role,
        permission_set_id: data.permission_set_id,
        job_role_ids: data.job_role_ids,
      },
    } as never);

    return { ok: true, url, token, email, emailed: true };
  });

/** Reenvia o e-mail de um convite pendente (sem regenerar o token). */
export const resendWorkspaceInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        invite_id: z.string().uuid(),
        redirect_origin: z.string().trim().url().max(255),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);
    await assertWorkspaceAdmin(supabase, workspaceId, userId);

    const { data: inv, error } = await supabaseAdmin
      .from("workspace_invites")
      .select("id, email, role, token, expires_at, accepted_at, permission_set_id")
      .eq("id", data.invite_id)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!inv) throw new Error("Convite não encontrado.");
    if (inv.accepted_at) throw new Error("Este convite já foi aceito.");
    if (!(inv as { permission_set_id?: string | null }).permission_set_id) {
      throw new Error(
        "Este convite foi criado sem conjunto de permissões. Revogue e crie um novo.",
      );
    }

    await assertInviteIdentityBeforeAccount(supabaseAdmin, inv.token as string);
    const url = `${safeInviteOrigin(data.redirect_origin)}/accept-invite/${inv.token as string}`;
    const ctx = await loadInviteContext(workspaceId, userId);
    await sendWorkspaceInviteEmail({
      to: inv.email as string,
      inviteUrl: url,
      workspaceName: ctx.workspaceName,
      inviterName: ctx.inviterName,
      role: inv.role as string,
      expiresAt: inv.expires_at as string,
      inviteId: inv.id as string,
      branding: ctx.branding,
      settings: ctx.settings,
    });

    await supabaseAdmin.from("audit_logs").insert({
      workspace_owner_id: workspaceId,
      actor_user_id: userId,
      entity: "workspace_invite",
      entity_id: inv.id as string,
      action: "invite.resent",
      after: { email: inv.email, role: inv.role },
    } as never);

    return { ok: true, url };
  });

/** Revoga convite pendente (admin do workspace ativo). */
export const revokeWorkspaceInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ invite_id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);
    await assertWorkspaceAdmin(supabase, workspaceId, userId);
    const { data: invRow } = await supabaseAdmin
      .from("workspace_invites")
      .select("id, email, role")
      .eq("id", data.invite_id)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    const { error } = await supabaseAdmin
      .from("workspace_invites")
      .delete()
      .eq("id", data.invite_id)
      .eq("workspace_id", workspaceId);
    if (error) throw new Error(error.message);
    await supabaseAdmin.from("audit_logs").insert({
      workspace_owner_id: workspaceId,
      actor_user_id: userId,
      entity: "workspace_invite",
      entity_id: data.invite_id,
      action: "invite.revoked",
      before: invRow ? { email: invRow.email, role: invRow.role } : null,
    } as never);
    return { ok: true };
  });

const ASSIGNED_TABLES = ["contacts", "companies", "leads", "deals"] as const;

/** Conta registros atribuídos a um membro no workspace ativo. */
export const countAssignedToMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ user_id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);
    await assertWorkspaceAdmin(supabase, workspaceId, userId);
    const counts: Record<string, number> = {};
    for (const t of ASSIGNED_TABLES) {
      const { count } = await supabaseAdmin
        .from(t)
        .select("id", { head: true, count: "exact" })
        .eq("workspace_id", workspaceId)
        .eq("assigned_user_id", data.user_id);
      counts[t] = count ?? 0;
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    return { counts, total };
  });

/** Remove membro do workspace ativo (admin). Opcionalmente reatribui registros. */
export const removeWorkspaceMemberFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        user_id: z.string().uuid(),
        reassign_to: z.string().uuid().nullable().optional(),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);
    await assertWorkspaceAdmin(supabase, workspaceId, userId);
    if (data.user_id === userId) throw new Error("Você não pode remover a si mesmo.");

    const reassignTo = data.reassign_to ?? null;
    if (reassignTo) {
      if (reassignTo === data.user_id) throw new Error("Reatribua para um membro diferente.");
      const { data: target } = await supabaseAdmin
        .from("workspace_members")
        .select("user_id")
        .eq("workspace_id", workspaceId)
        .eq("user_id", reassignTo)
        .maybeSingle();
      if (!target) throw new Error("Membro de destino não pertence ao workspace.");
    }

    let reassigned = 0;
    for (const t of ASSIGNED_TABLES) {
      const update = reassignTo ? { assigned_user_id: reassignTo } : { assigned_user_id: null };
      const { count, error: uErr } = await supabaseAdmin
        .from(t)
        .update(update as never, { count: "exact" })
        .eq("workspace_id", workspaceId)
        .eq("assigned_user_id", data.user_id);
      if (uErr) throw new Error(uErr.message);
      reassigned += count ?? 0;
    }

    const { error } = await supabaseAdmin
      .from("workspace_members")
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("user_id", data.user_id);
    if (error) throw new Error(error.message);
    return { ok: true, reassigned };
  });

/** Atualiza papel de um membro (admin). */
export const updateWorkspaceMemberRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ user_id: z.string().uuid(), role: Role }).parse(i))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);
    await assertWorkspaceAdmin(supabase, workspaceId, userId);
    const { error } = await supabaseAdmin
      .from("workspace_members")
      .update({ role: data.role } as never)
      .eq("workspace_id", workspaceId)
      .eq("user_id", data.user_id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

function isLiveWorkspaceInvite(inv: { accepted_at: unknown; expires_at: unknown } | null): boolean {
  return (
    !!inv &&
    !inv.accepted_at &&
    Number.isFinite(new Date(String(inv.expires_at)).getTime()) &&
    new Date(String(inv.expires_at)).getTime() > Date.now()
  );
}
/** PÚBLICA: lê convite por token (sem auth). Retorna dados básicos do workspace. */
export const lookupInviteByToken = createServerFn({ method: "POST" })
  .inputValidator((i) => z.object({ token: z.string().min(10).max(200) }).parse(i))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rawInvite } = await supabaseAdmin
      .from("workspace_invites")
      .select("id, workspace_id, email, role, expires_at, accepted_at, hiring_engagement_id")
      .eq("token", data.token)
      .maybeSingle();
    const inv = rawInvite as unknown as {
      id: string;
      workspace_id: string;
      email: string;
      role: string;
      expires_at: string;
      accepted_at: string | null;
      permission_set_id?: string | null;
      hiring_engagement_id?: string | null;
    } | null;
    if (!inv) return { valid: false as const, reason: "not_found" as const };
    if (inv.accepted_at) return { valid: false as const, reason: "accepted" as const };
    if (!isLiveWorkspaceInvite(inv)) return { valid: false as const, reason: "expired" as const };
    if (!inv.hiring_engagement_id) {
      try {
        await assertInviteIdentityBeforeAccount(supabaseAdmin, data.token);
      } catch {
        return { valid: false as const, reason: "identity_review" as const };
      }
    }

    const [{ data: ws }, { data: branding }, { data: settings }] = await Promise.all([
      supabaseAdmin
        .from("workspaces")
        .select("name, slug")
        .eq("id", inv.workspace_id as string)
        .maybeSingle(),
      supabaseAdmin
        .from("workspace_branding")
        .select("brand_name, logo_url, primary_color")
        .eq("workspace_id", inv.workspace_id as string)
        .maybeSingle(),
      supabaseAdmin
        .from("workspace_invite_settings")
        .select("product_name")
        .eq("workspace_id", inv.workspace_id as string)
        .maybeSingle(),
    ]);

    // Verifica se já existe usuário com esse email
    const target = (inv.email as string).toLowerCase();
    let userExists = false;
    let page = 1;
    while (page <= 20) {
      const { data: list, error } = await supabaseAdmin.auth.admin.listUsers({
        page,
        perPage: 200,
      });
      if (error) break;
      if (list.users.some((u) => (u.email ?? "").toLowerCase() === target)) {
        userExists = true;
        break;
      }
      if (list.users.length < 200) break;
      page++;
    }

    return {
      valid: true as const,
      email: inv.email as string,
      role: inv.role as "admin" | "manager" | "member",
      workspace: {
        id: inv.workspace_id as string,
        name: (ws?.name as string) ?? "",
        slug: (ws?.slug as string) ?? "",
      },
      branding: {
        brand_name: (branding?.brand_name as string) ?? null,
        logo_url: (branding?.logo_url as string) ?? null,
        primary_color: (branding?.primary_color as string) ?? null,
      },
      product_name: (settings?.product_name as string) ?? "TechERP",
      user_exists: userExists,
      hiring: !!(inv as { hiring_engagement_id?: string }).hiring_engagement_id,
    };
  });

/** PÚBLICA: consome convite — cria usuário (se necessário) e adiciona ao workspace. */
export const consumeInvite = createServerFn({ method: "POST" })
  .inputValidator((i) =>
    z
      .object({
        token: z.string().min(10).max(200),
        password: z.string().min(8).max(200),
        full_name: z.string().trim().min(2).max(120),
        phone: zHumanPhone({ required: true, label: "Telefone celular" }),
      })
      .parse(i),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rawInvite } = await supabaseAdmin
      .from("workspace_invites")
      .select(
        "id, workspace_id, email, role, expires_at, accepted_at, permission_set_id, hiring_engagement_id",
      )
      .eq("token", data.token)
      .maybeSingle();
    const inv = rawInvite as unknown as {
      id: string;
      workspace_id: string;
      email: string;
      role: string;
      expires_at: string;
      accepted_at: string | null;
      permission_set_id?: string | null;
      hiring_engagement_id?: string | null;
    } | null;
    if (!inv) throw new Error("Convite não encontrado.");
    if (inv.accepted_at) throw new Error("Este convite já foi utilizado.");
    if (!isLiveWorkspaceInvite(inv)) throw new Error("Convite expirado.");
    if (!inv.hiring_engagement_id)
      await assertInviteIdentityBeforeAccount(supabaseAdmin, data.token);

    const email = (inv.email as string).toLowerCase();

    // Encontra ou cria o usuário no Auth
    let userId: string | null = null;
    let page = 1;
    while (page <= 20) {
      const { data: list, error } = await supabaseAdmin.auth.admin.listUsers({
        page,
        perPage: 200,
      });
      if (error) throw new Error(error.message);
      const u = list.users.find((u) => (u.email ?? "").toLowerCase() === email);
      if (u) {
        userId = u.id;
        break;
      }
      if (list.users.length < 200) break;
      page++;
    }

    const hiringInvite = !!(inv as { hiring_engagement_id?: string }).hiring_engagement_id;
    if (hiringInvite && userId)
      throw new Error(
        "Esta conta já existe. Entre nela e aceite o convite de contratação; a senha existente não será alterada.",
      );
    if (!userId) {
      await (
        await import("@/lib/migration/write-barrier.server")
      ).requireAuthAdminWrite(supabaseAdmin);
      const { data: created, error: cErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        password: data.password,
        email_confirm: true,
        user_metadata: { full_name: data.full_name, phone: data.phone },
      });
      if (cErr || !created.user) {
        const raw = (cErr?.message ?? "").trim();
        console.error("[consumeInvite] createUser failed", {
          status: cErr?.status,
          code: cErr?.code,
        });
        throw new Error(
          raw && raw !== "{}"
            ? raw
            : "Não foi possível criar sua conta agora. Tente novamente ou peça ao administrador para revisar o convite.",
        );
      }
      userId = created.user.id;
    } else {
      // O token do convite fica com quem convidou, então ele NÃO prova o controle
      // da conta. Inclusive contas nunca usadas exigem autenticação real; ausência
      // de last_sign_in_at não autoriza o convidador a definir ou trocar a senha.
      const { createClient } = await import("@supabase/supabase-js");
      const { maintenanceFetch } = await import("@/lib/migration/maintenance96.server");
      const probe = createClient(
        process.env["SUPABASE_URL"] ?? "",
        process.env["SUPABASE_PUBLISHABLE_KEY"] ?? "",
        {
          global: { fetch: maintenanceFetch },
          auth: { persistSession: false, autoRefreshToken: false },
        },
      );
      const { data: authenticated, error: pErr } = await probe.auth.signInWithPassword({
        email,
        password: data.password,
      });
      await probe.auth.signOut({ scope: "local" }).catch(() => undefined);
      if (pErr || authenticated?.user?.id !== userId)
        throw new Error(
          "Esta conta já existe. Informe a senha atual ou use “Esqueci minha senha” no login antes de aceitar o convite. Contas bloqueadas precisam de regularização pelo administrador.",
        );
    }

    // Garante profile
    await supabaseAdmin.from("profiles").upsert(
      {
        id: userId,
        full_name: data.full_name,
        phone: data.phone,
        active_workspace_id: inv.workspace_id,
      } as never,
      { onConflict: "id" },
    );

    // New hiring accounts must authenticate before the transactional recipient-only acceptance.
    if (hiringInvite) return { ok: true, email, hiring: true };
    // Resolve the same existing default role; membership, the explicit identity,
    // its chosen permission set and invite consumption commit atomically below.
    const { resolveDefaultJobRoleId } =
      await import("@/lib/access-control/default-job-role.server");
    const jobRoleId = await resolveDefaultJobRoleId(
      supabaseAdmin as unknown as Parameters<typeof resolveDefaultJobRoleId>[0],
      inv.role,
    );
    const { error: completionError } = await supabaseAdmin.rpc(
      "workspace_invite_identity_complete" as never,
      { p_token: data.token, p_user: userId, p_default_role: jobRoleId } as never,
    );
    if (completionError) throw new Error(completionError.message);
    await (
      await import("@/lib/migration/write-barrier.server")
    ).requireAuthAdminWrite(supabaseAdmin);
    const { error: releaseError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      ban_duration: "none",
    });
    if (releaseError)
      throw new Error(
        "Convite concluído, mas o acesso ainda está bloqueado. Solicite ao administrador que confira o membro.",
      );

    return { ok: true, email };
  });

/** Revoga em massa convites pendentes sem conjunto de permissões definido. */
export const bulkRevokeInvalidWorkspaceInvites = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { supabase, userId } = context;
    const workspaceId = await resolveActiveWorkspace(supabase, userId);
    await assertWorkspaceAdmin(supabase, workspaceId, userId);

    const { data: rows, error: selErr } = await supabaseAdmin
      .from("workspace_invites")
      .select("id, email, role")
      .eq("workspace_id", workspaceId)
      .is("accepted_at", null)
      .is("permission_set_id", null);
    if (selErr) throw new Error(selErr.message);
    const ids = ((rows ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (ids.length === 0) return { ok: true, revoked: 0 };

    const { error: delErr } = await supabaseAdmin.from("workspace_invites").delete().in("id", ids);
    if (delErr) throw new Error(delErr.message);

    await supabaseAdmin.from("audit_logs").insert({
      workspace_owner_id: workspaceId,
      actor_user_id: userId,
      entity: "workspace_invite",
      entity_id: null,
      action: "invite.bulk_revoked_missing_permission",
      after: { count: ids.length },
    } as never);

    return { ok: true, revoked: ids.length };
  });
