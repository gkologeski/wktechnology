import { checkedMutationClient } from "@/lib/access-control/checked-mutation-client";

type Err = { message: string; code?: string } | null;

/**
 * Associa um contato a um negócio em `deal_contacts` e, quando o negócio ainda
 * não possui contato principal (`primary_contact_id IS NULL`), define o contato
 * recém-associado como principal.
 */
export async function linkDealContact(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  dealId: string,
  contactId: string,
): Promise<{ error: Err; setAsPrimary: boolean }> {
  const writer = checkedMutationClient(client);

  const { error: insertErr } = await writer
    .from("deal_contacts")
    .insert({ deal_id: dealId, contact_id: contactId });
  if (insertErr && insertErr.code !== "23505" && !/duplicate key/i.test(insertErr.message ?? "")) {
    return { error: insertErr, setAsPrimary: false };
  }

  // Lê o contato principal atual para só preencher se ainda estiver vazio,
  // evitando falso erro de 0 linhas afetadas quando já existe outro principal.
  const { data: deal, error: readErr } = await client
    .from("deals")
    .select("primary_contact_id")
    .eq("id", dealId)
    .maybeSingle();
  if (readErr) {
    return { error: null, setAsPrimary: false };
  }

  const currentPrimary =
    (deal as { primary_contact_id?: string | null } | null)?.primary_contact_id ?? null;
  if (currentPrimary) {
    return { error: null, setAsPrimary: false };
  }

  const { error: primaryErr } = await writer
    .from("deals")
    .update({ primary_contact_id: contactId })
    .eq("id", dealId)
    .is("primary_contact_id", null);
  if (primaryErr) {
    // O vínculo em deal_contacts já foi salvo; não falhar a associação inteira se
    // houve corrida concorrente de outro principal no intervalo.
    return { error: null, setAsPrimary: false };
  }

  return { error: null, setAsPrimary: true };
}
