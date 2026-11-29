import { describe, expect, it } from "vitest";
import { buildInitialServiceScope } from "./proposal-service-scope";
import { composeProposalServiceScope } from "./proposal-service-scope-renderer";
import {
  createAiGovernanceSalesStarterDesign,
  createFactorySalesStarterDesign,
  createHuntingSalesStarterDesign,
  createOutsourcingSalesStarterDesign,
  createSquadSalesStarterDesign,
} from "./sales-service-starter-templates";
import {
  pageSizeMm,
  parseVisualDesign,
  type VisualBrandKit,
  type VisualDesign,
  type VisualElement,
} from "./visual-design";
import {
  buildTokenMap,
  renderVisualDesignPagesHtml,
  renderVisualDesignPrintDocument,
  type VisualRenderContext,
} from "./visual-renderer";

const models = [
  {
    family: "fabrica_software",
    service: "Fábrica de Software",
    build: createFactorySalesStarterDesign,
  },
  {
    family: "outsourcing",
    service: "Outsourcing de TI",
    build: createOutsourcingSalesStarterDesign,
  },
  {
    family: "squad",
    service: "Alocação de Squad",
    build: createSquadSalesStarterDesign,
  },
  {
    family: "hunting",
    service: "Hunting de TI",
    build: createHuntingSalesStarterDesign,
  },
  {
    family: "ia_governanca",
    service: "Engenharia de IA & Governança",
    build: createAiGovernanceSalesStarterDesign,
  },
] as const;

const agreedAnswers = {
  fabrica_software: {
    features: "FUNCIONALIDADE-ACORDADA",
    acceptance: "CRITERIO-VERIFICAVEL-DA-ENTREGA",
    milestones: "MARCO-ACORDADO",
  },
  outsourcing: {
    profile: "PERFIL-ACORDADO",
    seniority: "SENIORIDADE-ACORDADA",
    headcount: "3 profissionais",
    workload: "CARGA-ESPECIFICA",
    workmodel: "ATUACAO-REMOTA-ACORDADA",
    replacement: "REGRA-ESPECIFICA-DE-SUBSTITUICAO",
  },
  squad: {
    composition: "PAPEIS-E-COMPOSICAO-ACORDADOS",
    capacity: "CAPACIDADE-DO-SQUAD-ACORDADA",
    rituals: "RITOS-ESPECIFICOS-DO-CLIENTE",
    replacement: "CONTINUIDADE-ACORDADA-DO-SQUAD",
  },
  hunting: {
    profile: "REQUISITOS-DA-POSICAO-ACORDADOS",
    selection: "ETAPAS-DA-SELECAO-ACORDADAS",
    deadlines: "PRAZOS-E-DEVOLUTIVAS-ACORDADOS",
    replacement: "REPOSICAO-SOMENTE-CONFORME-NEGOCIACAO",
  },
  ia_governanca: {
    goal: "CASO-DE-USO-ACORDADO",
    data: "FONTES-E-LIMITES-AUTORIZADOS",
    evaluation: "METRICAS-DE-AVALIACAO-ACORDADAS",
    security: "ACESSO-E-REVISAO-HUMANA-ACORDADOS",
    deliverables: "ENTREGAVEIS-E-SUSTENTACAO-ACORDADOS",
  },
} as const;

const brand: VisualBrandKit = {
  primaryColor: "#7A153C",
  secondaryColor: "#10172B",
  accentColor: "#DA8C1E",
  darkSurfaceColor: "#182932",
  lightSurfaceColor: "#EDF1E2",
  textColor: "#0C2019",
  mutedColor: "#41515C",
  headingFont: "Inter",
  bodyFont: "Lato",
  legalEntityId: "10000000-0000-4000-8000-000000000001",
  legalEntityName: "EMISSORA-DO-TESTE",
  logoUrl: "https://brand.example.test/logo.png",
  logoStoragePath: "workspace-fixture/logo.png",
};
const context: VisualRenderContext = {
  proposalTitle: "PROPOSTA-DA-VENDA",
  companyName: "CLIENTE-DA-VENDA",
  counterpartyName: "CLIENTE-DA-VENDA",
  companyLegalName: "CLIENTE-DA-VENDA LTDA",
  companyCnpj: "00000000000100",
  contactName: "CONTATO-DO-CLIENTE",
  signerFullName: "SIGNATARIO-DO-CLIENTE",
  contactEmail: "test@example.test",
  dealName: "NEGOCIO-DA-VENDA",
  total: "R$ 12.345,67",
  validUntil: "20/12/2026",
  date: "29/11/2026",
  contractingName: "EMISSORA-DA-VENDA",
  contractingCnpj: "11111111000111",
  contractingLogoUrl: "https://issuer.example.test/logo.png",
  clientLogoUrl: "https://client.example.test/logo.png",
  agentName: "RESPONSAVEL-COMERCIAL",
  paymentMethod: "MEIO-NEGOCIADO",
  installmentsSummary: "RESUMO-PARCELAS-DA-VENDA",
  paymentTermsSummary: "CONDICOES-NEGOCIADAS-DA-VENDA",
};

function textOf(element: VisualElement): string {
  if (element.type === "heading" || element.type === "text") return element.props.text;
  if (element.type === "price_card") return Object.values(element.props).join(" ");
  if (element.type === "table") return JSON.stringify([element.props.headers, element.props.rows]);
  return "";
}
function elementsOf(design: VisualDesign): VisualElement[] {
  return [
    ...design.master.headerElements,
    ...design.pages.flatMap((page) => page.elements),
    ...design.master.footerElements,
  ];
}

describe.each(models)("$service sale starter", ({ family, service, build }) => {
  it("produces a native editable six-page document with content clear of page-master regions", () => {
    const design = parseVisualDesign(build());
    expect(design.pages).toHaveLength(6);
    expect(design.brandKit.headingFont).toBe("DM Sans");
    expect(design.brandKit.bodyFont).toBe("DM Sans");
    const { width, height } = pageSizeMm(design.orientation);
    const pageIds = design.pages.map((page) => page.id);
    expect(new Set(pageIds).size).toBe(pageIds.length);
    for (const page of design.pages) {
      const ids = page.elements.map((element) => element.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const element of page.elements) {
        expect(element.x).toBeGreaterThanOrEqual(0);
        expect(element.x + element.w).toBeLessThanOrEqual(width);
        expect(element.y).toBeGreaterThanOrEqual(page.useMaster ? design.master.headerHeightMm : 0);
        expect(element.y + element.h).toBeLessThanOrEqual(
          page.useMaster ? height - design.master.footerHeightMm : height,
        );
      }
    }
    const text = elementsOf(design).map(textOf).join("\n");
    expect(text).toContain(service.toLocaleUpperCase("pt-BR"));
    expect(text).not.toMatch(
      /NEXID|AM IT|TechERP|TechSales|160\s*(?:h|horas)|15 dias|10 dias|90 dias|aceite tácito/i,
    );
    expect(text).not.toMatch(/\{\{[^}]*\b(?:purchase|supplier|margin|cost)\b/i);
    expect(
      elementsOf(design).filter(
        (element) => element.type === "table" && element.binding === "items",
      ),
    ).toHaveLength(1);
  });

  it("inherits every supplied White Label value without mutating or sharing the caller's objects", () => {
    const input = Object.freeze({ ...brand });
    const first = build(input);
    const second = build(input);
    expect(first.brandKit).toEqual(brand);
    expect(first).toEqual(second);
    expect(first.brandKit).not.toBe(input);
    first.pages[0]!.elements.splice(0);
    first.brandKit.primaryColor = "#000000";
    expect(second.pages[0]!.elements.length).toBeGreaterThan(0);
    expect(second.brandKit.primaryColor).toBe(brand.primaryColor);
    expect(input.primaryColor).toBe(brand.primaryColor);
    const html = renderVisualDesignPagesHtml(second, context);
    for (const color of [
      brand.primaryColor,
      brand.darkSurfaceColor,
      brand.lightSurfaceColor,
      brand.textColor,
    ])
      expect(html).toContain(color);
    expect(html).toContain("Inter");
    expect(html).toContain("Lato");
    expect(html).toContain('src="https://issuer.example.test/logo.png"');
    expect(html).toContain('src="https://client.example.test/logo.png"');
    expect(html).not.toContain('src="https://brand.example.test/logo.png"');
  });

  it("leaves quantities, deadlines, fees and guarantees to the negotiated service scope", () => {
    const text = elementsOf(build()).map(textOf).join("\n");
    expect(text).not.toMatch(/\b\d+(?:[.,]\d+)?\s*(?:%|dias?\b|horas?\b|profissionais\b|meses\b)/i);
    expect(text).not.toMatch(/R\$\s*\d|aceite t[aá]cito|aprova[çc][aã]o autom[aá]tica/i);
    expect(text).not.toMatch(/reposi[çc][aã]o (?:gratuita|ilimitada|garantida)/i);
    expect(text).toMatch(/escopo|condi[çc][oõ]es|acordad/i);
  });

  it("uses only supported dynamic tokens and renders the sale's own parties, prices and terms safely", () => {
    const design = build();
    const supported = buildTokenMap(context, 0, design.pages.length);
    const text = elementsOf(design).map(textOf).join("\n");
    for (const match of text.matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g))
      expect(Object.hasOwn(supported, match[1]!)).toBe(true);
    const html = renderVisualDesignPagesHtml(design, {
      ...context,
      companyName: 'CLIENTE <script>alert("x")</script>',
      items: [{ name: '<img src=x onerror="bad()">', billing: "PRECO-VENDA" }],
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img src=x");
    for (const value of [
      "EMISSORA-DA-VENDA",
      "NEGOCIO-DA-VENDA",
      "R$ 12.345,67",
      "CONDICOES-NEGOCIADAS-DA-VENDA",
      "PRECO-VENDA",
    ])
      expect(html).toContain(value);
    expect(html).not.toMatch(/\{\{\s*[a-zA-Z0-9_.]+\s*\}\}/);
    expect(html).not.toMatch(/FORNECEDORA-SIGILOSA|CUSTO-INTERNO|MARGEM-INTERNA/);
    const print = renderVisualDesignPrintDocument(design, {
      ...context,
      items: [{ name: service, billing: "CONDICAO-DO-ITEM" }],
    });
    expect(print).toContain("@page { size: 210mm 297mm; margin: 0; }");
    expect(print).toContain("CONDICAO-DO-ITEM");
    expect(print).toContain("CONDICOES-NEGOCIADAS-DA-VENDA");
  });

  it("composes the actual service-specific scope on extra pages while keeping archived material private", () => {
    const design = build();
    const scope = buildInitialServiceScope([
      {
        id: "10000000-0000-4000-8000-000000000002",
        name: service,
        service_catalog_id: null,
        billing: "PRECO-DA-VENDA",
      },
    ]);
    expect(scope.services[0]!.serviceType).toBe(family);
    scope.general.objective = "RESULTADO-ESPECIFICO-DO-CLIENTE";
    Object.assign(scope.services[0]!.answers, agreedAnswers[family]);
    scope.archivedServices = [
      {
        ...scope.services[0]!,
        id: "10000000-0000-4000-8000-000000000003",
        name: "FORNECEDORA-SIGILOSA",
        freeNotes: "CUSTO-INTERNO",
      },
    ];
    const result = composeProposalServiceScope("<p>ABERTURA-DA-VENDA</p>", design, scope);
    expect(result.design!.pages.length).toBeGreaterThan(6);
    expect(design.pages).toHaveLength(6);
    expect(composeProposalServiceScope(result.body, result.design, scope)).toEqual(result);
    const html = renderVisualDesignPagesHtml(result.design!, context);
    const print = renderVisualDesignPrintDocument(result.design!, context);
    for (const output of [html, print, result.body]) {
      expect(output).toContain("RESULTADO-ESPECIFICO-DO-CLIENTE");
      expect(output).not.toMatch(/FORNECEDORA-SIGILOSA|CUSTO-INTERNO/);
      const expected = Object.values(agreedAnswers[family]);
      for (const value of expected) expect(output).toContain(value);
    }
  });
});
