import { describe, expect, it } from "vitest";
import { resolveQuoteRecipient, type QuoteRecipientContact } from "./quote-recipient";

const pedro: QuoteRecipientContact = {
  id: "c-pedro",
  first_name: "Pedro",
  last_name: "Gama",
  email: "pedro.gama@activebi.com.br",
};

const ana: QuoteRecipientContact = {
  id: "c-ana",
  first_name: "Ana",
  last_name: "Lima",
  email: "ana@activebi.com.br",
};

const semEmail: QuoteRecipientContact = {
  id: "c-no-mail",
  first_name: "João",
  last_name: null,
  email: null,
};

describe("resolveQuoteRecipient", () => {
  it("usa o único contato associado quando o negócio não tem contato principal", () => {
    const res = resolveQuoteRecipient({
      primaryContactId: null,
      quoteContactId: null,
      contacts: [pedro],
    });
    expect(res).toEqual({
      status: "ready",
      contact: pedro,
      email: "pedro.gama@activebi.com.br",
      source: "sole_associated",
    });
  });

  it("exige seleção manual sem escolher sozinho quando há vários contatos e nenhum principal", () => {
    const res = resolveQuoteRecipient({
      primaryContactId: null,
      quoteContactId: null,
      contacts: [pedro, ana],
    });
    expect(res.status).toBe("needs_selection");
    if (res.status === "needs_selection") {
      expect(res.candidates.map((c) => c.id)).toEqual(["c-pedro", "c-ana"]);
    }
  });

  it("respeita o destinatário escolhido manualmente entre vários contatos", () => {
    const res = resolveQuoteRecipient({
      primaryContactId: null,
      selectedContactId: "c-ana",
      contacts: [pedro, ana],
    });
    expect(res).toEqual({
      status: "ready",
      contact: ana,
      email: "ana@activebi.com.br",
      source: "selected",
    });
  });

  it("prioriza o contato principal quando existir", () => {
    const res = resolveQuoteRecipient({
      primaryContactId: "c-pedro",
      contacts: [ana, pedro],
    });
    expect(res).toEqual({
      status: "ready",
      contact: pedro,
      email: "pedro.gama@activebi.com.br",
      source: "primary",
    });
  });

  it("distingue e-mail oculto pela permissão de contato sem e-mail", () => {
    const hidden = resolveQuoteRecipient({
      primaryContactId: "c-no-mail",
      contacts: [semEmail],
      emailHiddenByPermission: true,
    });
    expect(hidden).toEqual({
      status: "email_hidden_by_permission",
      contact: semEmail,
      source: "primary",
    });

    const missing = resolveQuoteRecipient({
      primaryContactId: "c-no-mail",
      contacts: [semEmail],
      emailHiddenByPermission: false,
    });
    expect(missing).toEqual({
      status: "missing_email",
      contact: semEmail,
      source: "primary",
    });
  });

  it("retorna no_contact quando não há nenhum contato associado", () => {
    expect(resolveQuoteRecipient({ contacts: [] })).toEqual({ status: "no_contact" });
  });
});
