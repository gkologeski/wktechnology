export type QuoteRecipientContact = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
};

export type QuoteRecipientSource = "selected" | "primary" | "quote" | "sole_associated";

export type QuoteRecipientResolution =
  | {
      status: "ready";
      contact: QuoteRecipientContact;
      email: string;
      source: QuoteRecipientSource;
    }
  | {
      status: "email_hidden_by_permission";
      contact: QuoteRecipientContact;
      source: QuoteRecipientSource;
    }
  | {
      status: "needs_selection";
      candidates: QuoteRecipientContact[];
    }
  | {
      status: "missing_email";
      contact: QuoteRecipientContact;
      source: QuoteRecipientSource;
    }
  | {
      status: "no_contact";
    };

export function quoteRecipientName(contact: QuoteRecipientContact | null | undefined): string {
  if (!contact) return "";
  return [contact.first_name, contact.last_name].filter(Boolean).join(" ").trim();
}

export function resolveQuoteRecipient(input: {
  primaryContactId?: string | null;
  quoteContactId?: string | null;
  selectedContactId?: string | null;
  contacts: readonly QuoteRecipientContact[];
  emailHiddenByPermission?: boolean;
}): QuoteRecipientResolution {
  const byId = new Map<string, QuoteRecipientContact>();
  for (const c of input.contacts) {
    if (c.id && !byId.has(c.id)) byId.set(c.id, c);
  }
  const unique = [...byId.values()];

  let resolved: { contact: QuoteRecipientContact; source: QuoteRecipientSource } | null = null;

  if (input.selectedContactId && byId.has(input.selectedContactId)) {
    resolved = { contact: byId.get(input.selectedContactId)!, source: "selected" };
  } else if (input.primaryContactId && byId.has(input.primaryContactId)) {
    resolved = { contact: byId.get(input.primaryContactId)!, source: "primary" };
  } else if (input.quoteContactId && byId.has(input.quoteContactId)) {
    resolved = { contact: byId.get(input.quoteContactId)!, source: "quote" };
  } else if (unique.length === 1) {
    resolved = { contact: unique[0]!, source: "sole_associated" };
  } else if (unique.length > 1) {
    return { status: "needs_selection", candidates: unique };
  } else {
    return { status: "no_contact" };
  }

  if (input.emailHiddenByPermission) {
    return {
      status: "email_hidden_by_permission",
      contact: resolved.contact,
      source: resolved.source,
    };
  }

  const email = (resolved.contact.email ?? "").trim();
  if (!email) {
    return {
      status: "missing_email",
      contact: resolved.contact,
      source: resolved.source,
    };
  }

  return {
    status: "ready",
    contact: resolved.contact,
    email,
    source: resolved.source,
  };
}
