// LGPD compliance: data export and account deletion.
// - exportMyData: returns a JSON snapshot of the calling user's personal data.
// - requestAccountDeletion: deletes the user's auth account when allowed.
//   Workspace owners must cancel their subscription / transfer ownership first.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function requirePersonalSubject(
  context: { userId: string; claims: { sub?: string } },
  admin: typeof import("@/integrations/supabase/client.server").supabaseAdmin,
) {
  const id = context.userId;
  if (!id || context.claims?.sub !== id) throw new Error("Sessão inválida.");
  const { data, error } = await admin.auth.admin.getUserById(id);
  const user = data?.user;
  if (
    error ||
    !user ||
    user.id !== id ||
    user.is_anonymous ||
    (user.banned_until && !(Date.parse(user.banned_until) <= Date.now()))
  )
    throw new Error("Conta indisponível.");
  return user;
}

/** Snapshot of the user's personal data across the app. */
export const exportMyData = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const user = await requirePersonalSubject(context, supabaseAdmin);
    const userId = user.id;

    // Only verified subject columns. Never fall back to a row ID or a workspace owner.
    const tables = [
      [
        "profiles",
        "id",
        () =>
          supabaseAdmin
            .from("profiles")
            .select("id,avatar_url,created_at,full_name,notification_preferences,phone,updated_at")
            .eq("id", userId),
      ],
      [
        "user_roles",
        "user_id",
        () =>
          supabaseAdmin.from("user_roles").select("user_id,role,created_at").eq("user_id", userId),
      ],
      [
        "team_members",
        "member_user_id",
        () =>
          supabaseAdmin
            .from("team_members")
            .select("member_user_id,role,created_at,invited_at")
            .eq("member_user_id", userId),
      ],
      [
        "workspace_members",
        "user_id",
        () =>
          supabaseAdmin
            .from("workspace_members")
            .select("user_id,role,status,joined_at")
            .eq("user_id", userId),
      ],
      [
        "notifications",
        "user_id",
        () =>
          supabaseAdmin
            .from("notifications")
            .select("user_id,created_at,read_at,title,type")
            .eq("user_id", userId),
      ],
      [
        "push_subscriptions",
        "user_id",
        () =>
          supabaseAdmin
            .from("push_subscriptions")
            .select("user_id,created_at,enabled,last_used_at,preferences")
            .eq("user_id", userId),
      ],
      [
        "user_grid_preferences",
        "user_id",
        () =>
          supabaseAdmin
            .from("user_grid_preferences")
            .select("user_id,grid_key,sort_dir,sort_key,visible_columns")
            .eq("user_id", userId),
      ],
      [
        "platform_admins",
        "user_id",
        () =>
          supabaseAdmin.from("platform_admins").select("user_id,created_at").eq("user_id", userId),
      ],
    ] as const;
    type PersonalRow = import("@/integrations/supabase/types").Json;
    const personal: Record<string, PersonalRow[]> = {};
    for (const [table, subject, read] of tables) {
      const { data, error } = await read();
      if (error || !Array.isArray(data) || data.some((row) => Reflect.get(row, subject) !== userId))
        throw new Error("Não foi possível validar os dados pessoais.");
      if (data.length) personal[table] = data;
    }

    return {
      exported_at: new Date().toISOString(),
      user_id: userId,
      auth: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        created_at: user.created_at,
        last_sign_in_at: user.last_sign_in_at,
      },
      personal,
    };
  });

/**
 * Permanently deletes the calling user's auth account.
 * Blocks when the user is a workspace owner with an active subscription —
 * they must cancel/transfer ownership first.
 */
export const requestAccountDeletion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { confirm: string }) => {
    if (input?.confirm !== "EXCLUIR MINHA CONTA") {
      throw new Error('Confirme digitando exatamente "EXCLUIR MINHA CONTA".');
    }
    return input;
  })
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { id: userId } = await requirePersonalSubject(context, supabaseAdmin);

    // Owner check: blocks deletion if any workspace_subscription points at this user.
    const { data: ownsSub, error: ownershipError } = await supabaseAdmin
      .from("workspace_subscriptions")
      .select("workspace_owner_id")
      .eq("workspace_owner_id", userId)
      .limit(1)
      .maybeSingle();

    if (ownershipError || ownsSub === undefined) {
      throw new Error("Não foi possível verificar a titularidade da assinatura.");
    }

    if (ownsSub) {
      throw new Error(
        "Você é o proprietário de um workspace com assinatura ativa. " +
          "Cancele a assinatura ou transfira a propriedade do workspace antes de excluir a conta.",
      );
    }

    await (
      await import("@/lib/migration/write-barrier.server")
    ).requireAuthAdminWrite(supabaseAdmin);
    // A maintenance hold blocks only self-deletion before any membership mutation.
    // The independent authorization and administrative write checks still apply after this deadline.
    if (Date.now() < Date.parse("2026-12-31T19:04:00Z"))
      throw new Error(
        "Exclusão de conta suspensa durante a manutenção. Nenhum vínculo foi removido.",
      );
    const { error: workspaceError } = await supabaseAdmin
      .from("workspace_members")
      .delete()
      .eq("user_id", userId);
    if (workspaceError) throw new Error("Não foi possível remover os vínculos da conta.");
    const { error: teamError } = await supabaseAdmin
      .from("team_members")
      .delete()
      .eq("member_user_id", userId);
    if (teamError) throw new Error("Não foi possível remover os vínculos da conta.");
    const { error: roleError } = await supabaseAdmin
      .from("user_roles")
      .delete()
      .eq("user_id", userId);
    if (roleError) throw new Error("Não foi possível remover os vínculos da conta.");

    const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (error) throw new Error(`Falha ao excluir conta: ${error.message}`);

    return { ok: true };
  });
