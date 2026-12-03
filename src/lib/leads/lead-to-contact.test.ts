import { describe, expect, it } from "vitest";
import { buildContactFromLead } from "./lead-to-contact";
import { ensureLeadRelations } from "./lead-relations";

function makeLeadRelationsClient(opts: {
  insertError?: string;
  leadUpdateError?: string;
  leadRow?: Record<string, unknown> | null;
}) {
  const inserted: Array<{ table: string; payload: unknown }> = [];
  const selects: Array<{ table: string; columns: string }> = [];
  const from = (table: string) => {
    let op: "select" | "insert" | "update" = "select";
    let payload: unknown = null;
    let selectedCols = "";
    const q: Record<string, unknown> = {
      select: (cols = "*") => ((selectedCols = cols), q),
      eq: () => q,
      ilike: () => q,
      limit: () => q,
      maybeSingle: () => q,
      single: () => q,
      insert: (p: unknown) => ((op = "insert"), (payload = p), q),
      update: (p: unknown) => ((op = "update"), (payload = p), q),
      then: (resolve: (v: unknown) => unknown) => {
        if (op === "insert") {
          inserted.push({ table, payload });
          if (opts.insertError)
            return resolve({ data: null, error: { message: opts.insertError } });
          return resolve({ data: { id: `${table}-new-1` }, error: null });
        }
        if (op === "update") {
          if (opts.leadUpdateError) {
            return resolve({ data: null, error: { message: opts.leadUpdateError } });
          }
          return resolve({ data: [{ id: "lead-1" }], error: null });
        }
        selects.push({ table, columns: selectedCols });
        if (table === "leads") {
          const cols = selectedCols.split(",").map((c) => c.trim());
          if (cols.includes("country")) {
            return resolve({
              data: null,
              error: { message: "column leads.country does not exist" },
            });
          }
          return resolve({ data: opts.leadRow ?? null, error: null });
        }
        return resolve({ data: null, error: null });
      },
    };
    return q;
  };
  return { client: { from } as never, inserted, selects };
}

describe("buildContactFromLead", () => {
  it("transporta e-mail, telefones, celular, WhatsApp, ramal, LinkedIn, cargo e foto", () => {
    const out = buildContactFromLead(
      {
        first_name: " Pedro ",
        last_name: " Gama ",
        email: " pedro.gama@ACTIVEBI.com.br ",
        phone: "+5521979260201",
        mobile_phone: "+5521988887777",
        whatsapp_e164: "+5521979260201",
        phone_ext: " 1234 ",
        linkedin_url: " https://www.linkedin.com/in/eupedrogama ",
        job_title: " RH ",
        country: "Brasil",
        photo_url: "contact-photos/ws/lead.jpg",
        photo_source: "manual",
      },
      {
        workspaceId: "ws-1",
        ownerId: "user-1",
        companyId: "comp-1",
        nowIso: "2026-12-02T20:00:00.000Z",
      },
    );

    expect(out).toEqual({
      workspace_id: "ws-1",
      owner_id: "user-1",
      first_name: "Pedro",
      last_name: "Gama",
      email: "pedro.gama@activebi.com.br",
      phone: "+5521979260201",
      mobile_phone: "+5521988887777",
      whatsapp_e164: "+5521979260201",
      phone_ext: "1234",
      linkedin_url: "https://www.linkedin.com/in/eupedrogama",
      job_title: "RH",
      company_id: "comp-1",
      photo_url: "contact-photos/ws/lead.jpg",
      photo_source: "manual",
      photo_updated_at: "2026-12-02T20:00:00.000Z",
    });
  });

  it("não inventa país sem evidência e não bloqueia cadastro com telefone ou e-mail inválidos", () => {
    const out = buildContactFromLead(
      {
        first_name: "Maria",
        last_name: "Silva",
        email: "email-invalido",
        phone: "21979260201",
        mobile_phone: "123",
        whatsapp_e164: "abc",
        phone_ext: "1234567890",
      },
      { workspaceId: "ws-1", ownerId: "user-1" },
    );

    expect(out.email).toBeNull();
    expect(out.phone).toBeNull();
    expect(out.mobile_phone).toBeNull();
    expect(out.whatsapp_e164).toBeNull();
    expect(out.phone_ext).toBeNull();
  });

  it("usa o país do próprio Lead quando presente e extrai ramal do telefone", () => {
    const out = buildContactFromLead(
      {
        first_name: "Carlos",
        country: "Brasil",
        phone: "(11) 3333-4444 ramal 205",
        mobile_phone: "(11) 98765-4321",
      },
      { workspaceId: "ws-1", ownerId: "user-1" },
    );

    expect(out.phone).toBe("+551133334444");
    expect(out.mobile_phone).toBe("+5511987654321");
    expect(out.phone_ext).toBe("205");
  });
});

describe("lead to contact creation authorization", () => {
  const sampleLead = {
    id: "lead-1",
    workspace_id: "ws-1",
    owner_id: "user-1",
    first_name: "Pedro",
    last_name: "Gama",
    email: "pedro.gama@activebi.com.br",
    phone: "+5521979260201",
    mobile_phone: "+5521988887777",
    whatsapp_e164: "+5521979260201",
    linkedin_url: "https://www.linkedin.com/in/eupedrogama",
    job_title: "RH",
  };

  it("lead to contact permits active authorized member and carries contact fields", async () => {
    const { client, inserted } = makeLeadRelationsClient({});
    const res = await ensureLeadRelations(client, sampleLead);
    expect(res.createdContact).toBe(true);
    expect(res.contactId).toBe("contacts-new-1");
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.payload).toMatchObject({
      email: "pedro.gama@activebi.com.br",
      phone: "+5521979260201",
      mobile_phone: "+5521988887777",
      whatsapp_e164: "+5521979260201",
      linkedin_url: "https://www.linkedin.com/in/eupedrogama",
      job_title: "RH",
    });
  });

  it("lead to contact denies member missing contact create permission", async () => {
    const { client } = makeLeadRelationsClient({ insertError: "Sem permissão para criar contato" });
    await expect(ensureLeadRelations(client, sampleLead)).rejects.toThrow(/Sem permissão/);
  });

  it("lead to contact respects explicit deny on contact creation", async () => {
    const { client } = makeLeadRelationsClient({ insertError: "Explicit deny (42501)" });
    await expect(ensureLeadRelations(client, sampleLead)).rejects.toThrow(/42501/);
  });

  it("lead to contact denies foreign workspace lead without valid tenant scope", async () => {
    const { client } = makeLeadRelationsClient({ insertError: "Foreign workspace denied" });
    await expect(
      ensureLeadRelations(client, { ...sampleLead, workspace_id: "ws-foreign" }),
    ).rejects.toThrow(/Foreign workspace/);
  });

  it("lead to contact denies inactive workspace member", async () => {
    const { client } = makeLeadRelationsClient({ insertError: "Inactive member denied" });
    await expect(ensureLeadRelations(client, sampleLead)).rejects.toThrow(/Inactive member/);
  });

  it("carrega o lead por id sem solicitar a coluna inexistente country e cria empresa e contato", async () => {
    const { client, inserted, selects } = makeLeadRelationsClient({
      leadRow: { ...sampleLead, company_name: "Active BI" },
    });
    const res = await ensureLeadRelations(client, "lead-1");
    const leadSelect = selects.find((s) => s.table === "leads");
    expect(leadSelect).toBeDefined();
    expect(leadSelect?.columns.split(",").map((c) => c.trim())).not.toContain("country");
    expect(res.createdCompany).toBe(true);
    expect(res.createdContact).toBe(true);
    expect(res.companyId).toBe("companies-new-1");
    expect(res.contactId).toBe("contacts-new-1");
    expect(inserted.map((i) => i.table)).toEqual(["companies", "contacts"]);
  });
});
