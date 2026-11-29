import { describe, expect, it, vi } from "vitest";
import {
  enrichmentCompanyContext,
  loadEnrichmentCompanyContexts,
} from "./enrichment-company-context.server";

const row = { id: "contact-1", company_id: "company-1", company_name: null };
type CompanyFixture = {
  id: string;
  workspace_id: string;
  legal_name: string | null;
  name: string;
  domain: string | null;
  website: string | null;
};
const company: CompanyFixture = {
  id: "company-1",
  workspace_id: "wk",
  legal_name: "EMPRESA LTDA",
  name: "Empresa",
  domain: "https://www.empresa.com.br/pagina",
  website: null,
};

function client(
  options: {
    allowed?: boolean;
    inactive?: boolean;
    deny?: boolean;
    companies?: CompanyFixture[];
    queryError?: string;
    accessError?: string;
  } = {},
) {
  const result = {
    data: options.companies ?? [company],
    error: options.queryError ? { message: options.queryError } : null,
  };
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockResolvedValue(result),
  };
  const rpc = vi.fn().mockResolvedValue({
    data: null,
    error: options.accessError
      ? { code: "57014", message: options.accessError }
      : options.allowed === false || options.inactive || options.deny
        ? { code: "42501", message: "Acesso negado" }
        : null,
  });
  const from = vi.fn(() => query);
  return { api: { rpc, from } as never, rpc, from, query };
}

describe("linked company enrichment context", () => {
  it("allowed: usa razão social e domínio da empresa visível no workspace", async () => {
    const mock = client();
    const contexts = await loadEnrichmentCompanyContexts(mock.api, "wk", [
      row,
      { ...row, id: "contact-2" },
    ]);
    expect(enrichmentCompanyContext(row, contexts)).toEqual({
      company_name: "EMPRESA LTDA",
      domain: "empresa.com.br",
    });
    expect(mock.query.eq).toHaveBeenCalledWith("workspace_id", "wk");
    expect(mock.query.in).toHaveBeenCalledWith("id", ["company-1"]);
    expect(mock.from).toHaveBeenCalledTimes(1);
    expect(row.company_name).toBeNull();
  });
  it("missing_permission: não lê empresas nem usa seu nome sem chave", async () => {
    const mock = client({ allowed: false });
    expect((await loadEnrichmentCompanyContexts(mock.api, "wk", [row])).size).toBe(0);
    expect(mock.from).not.toHaveBeenCalled();
  });
  it("explicit_deny: não lê empresas com deny mesmo quando a permissão existe", async () => {
    const mock = client({ allowed: true, deny: true });
    expect((await loadEnrichmentCompanyContexts(mock.api, "wk", [row])).size).toBe(0);
    expect(mock.from).not.toHaveBeenCalled();
  });
  it("foreign_workspace: não usa empresa de outro workspace", async () => {
    const mock = client({ companies: [{ ...company, workspace_id: "outro" }] });
    expect(
      enrichmentCompanyContext(row, await loadEnrichmentCompanyContexts(mock.api, "wk", [row])),
    ).toEqual({ company_name: null, domain: null });
  });
  it("inactive_member: não lê empresas para membro inativo", async () => {
    const mock = client({ allowed: true, inactive: true });
    expect((await loadEnrichmentCompanyContexts(mock.api, "wk", [row])).size).toBe(0);
    expect(mock.from).not.toHaveBeenCalled();
  });
  it("preserva empresa textual e não consulta empresas desnecessariamente", async () => {
    const mock = client();
    const direct = { ...row, company_name: "Nome informado" };
    expect(
      enrichmentCompanyContext(
        direct,
        await loadEnrichmentCompanyContexts(mock.api, "wk", [direct]),
      ),
    ).toEqual({ company_name: "Nome informado", domain: null });
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(mock.from).not.toHaveBeenCalled();
  });
  it("usa nome e website quando razão social e domínio estão vazios", async () => {
    const mock = client({
      companies: [
        { ...company, legal_name: " ", domain: "", website: "www.empresa.com.br/contato" },
      ],
    });
    expect(
      enrichmentCompanyContext(row, await loadEnrichmentCompanyContexts(mock.api, "wk", [row])),
    ).toEqual({ company_name: "Empresa", domain: "empresa.com.br" });
  });
  it("sem vínculo ou empresa invisível mantém contexto vazio", async () => {
    const mock = client({ companies: [] });
    const contexts = await loadEnrichmentCompanyContexts(mock.api, "wk", [row]);
    expect(enrichmentCompanyContext(row, contexts).company_name).toBeNull();
    expect(enrichmentCompanyContext({ id: "sem-vinculo" }, contexts).domain).toBeNull();
  });
  it("não disfarça falha da leitura como ausência de empresa", async () => {
    const mock = client({ queryError: "statement timeout" });
    await expect(loadEnrichmentCompanyContexts(mock.api, "wk", [row])).rejects.toThrow(
      "statement timeout",
    );
  });
  it("não disfarça falha da autorização como falta de permissão", async () => {
    const mock = client({ accessError: "statement timeout" });
    await expect(loadEnrichmentCompanyContexts(mock.api, "wk", [row])).rejects.toThrow(
      "statement timeout",
    );
    expect(mock.from).not.toHaveBeenCalled();
  });
});
