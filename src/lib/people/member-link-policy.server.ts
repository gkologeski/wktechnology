/** Service-only policy flag; never reads or infers a person's identity. */
export async function requiresMemberPersonIdentity(workspaceId: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc(
    "member_person_policy_required" as never,
    { w: workspaceId } as never,
  );
  if (error || typeof data !== "boolean")
    throw new Error("Não foi possível conferir a política de vínculo de pessoas.");
  return data;
}

/** Legacy paths cannot provide the reviewed identity required by this workspace. */
export async function assertLegacyInviteAllowed(workspaceId: string): Promise<void> {
  if (await requiresMemberPersonIdentity(workspaceId))
    throw new Error(
      "Use o convite por link em Membros: vincule uma Pessoa ou justifique a exceção antes de liberar o acesso.",
    );
}
