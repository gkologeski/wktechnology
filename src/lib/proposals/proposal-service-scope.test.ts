import { describe, expect, it } from "vitest";
import {
  buildInitialServiceScope,
  detectServiceFamily,
  parseProposalServiceScope,
  proposalServiceScopeSchema,
  toPublicServiceScope,
} from "./proposal-service-scope";
import { composeProposalServiceScope } from "./proposal-service-scope-renderer";
import { createBlankVisualDesign, pageSizeMm } from "./visual-design";
import { renderVisualDesignPagesHtml } from "./visual-renderer";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const source = (n: number, name = "Fábrica de Software") => ({
  id: id(n),
  name,
  service_catalog_id: id(90),
  billing: "170h · R$ 17.000,00",
});
function scope() {
  const value = buildInitialServiceScope([source(1)]);
  value.general.objective = "Aplicativo de atendimento";
  value.services[0]!.answers.features = "Autenticação e pedidos";
  return value;
}

describe("structured proposal service scope", () => {
  it.each([
    ["Consultoria Técnica", "consultoria"],
    ["Fábrica de Software", "fabrica_software"],
    ["Outsourcing de TI", "outsourcing"],
    ["Alocação de Squad", "squad"],
    ["Hunting de TI", "hunting"],
    ["Engenharia de IA & Governança", "ia_governanca"],
    ["Consultoria", "consultoria"],
    ["Serviço diverso", "personalizado"],
  ])("keeps the family of %s distinct", (name, expected) =>
    expect(detectServiceFamily(name)).toBe(expected),
  );

  it("keeps separate scopes for repeated catalogue services and reconciles by source line UUID", () => {
    const value = buildInitialServiceScope([source(1), source(2)]);
    value.services[0]!.answers.features = "Sistema A";
    value.services[1]!.answers.features = "Sistema B";
    const updated = buildInitialServiceScope([source(2, "Novo nome"), source(3)], value);
    expect(updated.services.map((service) => [service.id, service.answers.features])).toEqual([
      [id(2), "Sistema B"],
      [id(3), ""],
    ]);
    expect(updated.services[0]!.name).toBe("Novo nome");
    expect(updated.archivedServices).toEqual([value.services[0]]);
    const restored = buildInitialServiceScope([source(1), source(2)], updated);
    expect(restored.services[0]!.answers.features).toBe("Sistema A");
    expect(restored.archivedServices.map((service) => service.id)).toEqual([id(3)]);
  });

  it("leaves legacy billing and mixed price fields in legacy storage, outside technical scope", () => {
    const legacy = {
      general: { objective: "Legado" },
      services: [
        {
          id: id(1),
          name: "Outsourcing",
          serviceType: "alocacao" as const,
          modality: "monthly" as const,
          billing: "PREÇO-PRIVADO",
          answers: { profile_seniority: "Sênior", rate_and_timesheet: "R$ 99.999" },
          freeNotes: "Nota técnica",
        },
      ],
    };
    const value = buildInitialServiceScope([source(1, "Outsourcing")], null, legacy);
    expect(value.services[0]!.answers.profile).toBe("Sênior");
    expect(JSON.stringify(value)).not.toMatch(/99\.999|PREÇO-PRIVADO|billing|rate_and_timesheet/);
    expect(legacy.services[0]!.billing).toBe("PREÇO-PRIVADO");
  });

  it("rejects foreign family keys, arbitrary prices, duplicate item identities and oversize input", () => {
    const value = scope();
    expect(parseProposalServiceScope({ ...value, supplier_cost: 200 })).toBeNull();
    expect(
      parseProposalServiceScope({
        ...value,
        services: [{ ...value.services[0], billing: "R$100" }],
      }),
    ).toBeNull();
    expect(
      parseProposalServiceScope({
        ...value,
        services: [{ ...value.services[0], answers: { salary: "10" } }],
      }),
    ).toBeNull();
    expect(
      parseProposalServiceScope({ ...value, services: [...value.services, ...value.services] }),
    ).toBeNull();
    expect(
      parseProposalServiceScope({
        ...value,
        general: { ...value.general, objective: "x".repeat(4001) },
      }),
    ).toBeNull();
  });

  it("keeps removed scopes internally while excluding them from projections and documents", () => {
    const value = scope();
    value.archivedServices = [
      {
        ...value.services[0]!,
        id: id(2),
        name: "SIGILO-ANTIGO",
        answers: { features: "FORNECEDORA-CUSTOS" },
      },
    ];
    expect(toPublicServiceScope(value).archivedServices).toEqual([]);
    expect(
      JSON.stringify(composeProposalServiceScope("<p>Texto manual</p>", null, value)),
    ).not.toMatch(/SIGILO-ANTIGO|FORNECEDORA-CUSTOS/);
    expect(value.archivedServices).toHaveLength(1);
  });

  it("renders literal safe text without replacing manual content, and is idempotent", () => {
    const value = scope();
    value.services[0]!.answers.features = '<img src=x onerror="steal()"> & aprovar';
    const raw = "<h2>Escopo Técnico Detalhado</h2><p>Cláusula manual a preservar</p>";
    const first = composeProposalServiceScope(raw, null, value);
    expect(first.body).toContain(raw);
    expect(first.body).toContain("&lt;img");
    expect(first.body).not.toContain("<img src=x");
    expect(composeProposalServiceScope(first.body, null, value).body).toBe(first.body);
    expect(composeProposalServiceScope(raw, null, null).body).toBe(raw);
  });

  it.each(["portrait", "landscape"] as const)(
    "paginates long %s scope without dropping content or covering headers/footers",
    (orientation) => {
      const value = scope();
      value.services[0]!.answers.features = Array.from(
        { length: 100 },
        (_, n) => `Marco ${n}: funcionalidade e aceite com evidências.`,
      )
        .join("\n")
        .slice(0, 3980);
      value.services[0]!.freeNotes = "FIM-DO-ESCOPO";
      const raw = createBlankVisualDesign();
      raw.orientation = orientation;
      const composed = composeProposalServiceScope("", raw, value).design!;
      expect(composed.pages.length).toBeGreaterThan(raw.pages.length + 1);
      expect(JSON.stringify(composed)).toContain("FIM-DO-ESCOPO");
      expect(composeProposalServiceScope("", composed, value).design).toEqual(composed);
      const { height } = pageSizeMm(orientation);
      for (const page of composed.pages.slice(raw.pages.length))
        for (const el of page.elements) {
          expect(el.y).toBeGreaterThanOrEqual(composed.master.headerHeightMm + 9);
          expect(el.y + el.h).toBeLessThanOrEqual(height - composed.master.footerHeightMm - 8);
        }
      expect(raw.pages).toHaveLength(1);
    },
  );

  it("fails explicitly at the page limit instead of silently slicing the final scope", () => {
    const raw = createBlankVisualDesign();
    raw.pages = Array.from({ length: 40 }, (_, n) => ({ ...raw.pages[0]!, id: `p${n}` }));
    expect(() => composeProposalServiceScope("", raw, scope())).toThrow("40 páginas");
  });

  it("does not interpret commercial tokens pasted into technical answers", () => {
    const value = scope();
    value.services[0]!.answers.features = "Campo literal {{total}} e {{payment_terms_summary}}";
    const composed = composeProposalServiceScope("", createBlankVisualDesign(), value).design!;
    const html = renderVisualDesignPagesHtml(composed, {
      total: "PREÇO-PRIVADO",
      payment_terms_summary: "CUSTO-FORNECEDOR",
    });
    expect(html).toContain("{{total}}");
    expect(html).not.toMatch(/PREÇO-PRIVADO|CUSTO-FORNECEDOR/);
  });

  it("permits a partial manual draft without fabricating financial source records", () => {
    const value = buildInitialServiceScope([]);
    value.services.push({
      id: id(1),
      origin: "manual",
      service_catalog_id: null,
      name: "Serviço sem cotação",
      serviceType: "personalizado",
      modality: "fixed_price",
      answers: {},
      freeNotes: "",
      modalityNotes: "",
    });
    expect(proposalServiceScopeSchema.safeParse(value).success).toBe(true);
    expect(
      proposalServiceScopeSchema.safeParse({
        ...value,
        services: [{ ...value.services[0], service_catalog_id: id(4) }],
      }).success,
    ).toBe(false);
  });
});
