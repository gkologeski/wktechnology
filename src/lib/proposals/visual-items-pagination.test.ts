import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import {
  createBlankVisualDesign,
  parseVisualDesign,
  type VisualDesign,
  type VisualElement,
} from "./visual-design";
import {
  renderVisualDesignPagesHtml,
  renderVisualDesignPrintDocument,
  type VisualRenderContext,
  type VisualRenderItem,
} from "./visual-renderer";

function itemTable(paginateItems?: boolean): Extract<VisualElement, { type: "table" }> {
  return {
    id: "items",
    name: "Itens comerciais",
    type: "table",
    x: 16,
    y: 87,
    w: 178,
    h: 60,
    z: 2,
    rotation: 0,
    binding: "items",
    style: { fontFamily: "system-ui", fontSize: 9.5, textColor: "#111827" },
    props: {
      headers: ["Item / Serviço", "Cobrança"],
      rows: [["Exemplo que não pode virar item real", "{{total}}"]],
      ...(paginateItems === undefined ? {} : { paginateItems }),
    },
  };
}

function design(paginateItems?: boolean): VisualDesign {
  const value = createBlankVisualDesign({ headingFont: "system-ui", bodyFont: "system-ui" });
  value.master.enabled = false;
  value.pages = [
    {
      id: "investment",
      name: "Investimento",
      backgroundColor: "#FFFFFF",
      useMaster: true,
      elements: [itemTable(paginateItems)],
    },
  ];
  return value;
}

function items(count: number): VisualRenderItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `item-${i + 1}`,
    name: `Serviço ${String(i + 1).padStart(3, "0")}`,
    billing: `R$ ${i + 1},00 / hora`,
  }));
}

function documentOf(html: string) {
  return new JSDOM(html).window.document;
}

function readRows(html: string) {
  return [...documentOf(html).querySelectorAll("tbody tr")].map((tr) =>
    [...tr.querySelectorAll("td")].map((td) => td.textContent),
  );
}

describe("paginação opt-in de itens comerciais", () => {
  for (const count of [0, 1, 30, 80]) {
    it(`preserva os ${count} itens, na ordem e sem duplicação, na ficha e no PDF`, () => {
      const rows = items(count);
      const value = parseVisualDesign(design(true));
      const ctx = { items: rows, date: "29/11/2026" };
      const html = renderVisualDesignPagesHtml(value, ctx);
      const pdf = renderVisualDesignPrintDocument(value, ctx);
      const expected = rows.map((row) => [row.name, row.billing]);
      expect(readRows(html)).toEqual(expected);
      expect(readRows(pdf)).toEqual(expected);
      expect(html).not.toContain("Exemplo que não pode virar item real");
      expect(documentOf(html).querySelectorAll(".vp-page").length).toBeGreaterThanOrEqual(1);
      if (count >= 30) {
        expect(documentOf(html).querySelectorAll(".vp-page").length).toBeGreaterThan(1);
        expect(html).toContain("Itens comerciais (continuação)");
      }
    });
  }

  it("não inventa linhas do modelo quando o contexto ainda não tem itens", () => {
    expect(readRows(renderVisualDesignPagesHtml(design(true), {}))).toEqual([]);
  });

  it("deixa nomes e cobranças extensos quebrarem naturalmente sem perder texto ou interpretar tokens", () => {
    const name = "W".repeat(200) + "{{total}}";
    const billing = "R$ 500,00 / hora — ".repeat(8);
    const html = renderVisualDesignPagesHtml(design(true), {
      items: [{ name, billing }],
      total: "NÃO SUBSTITUIR O TEXTO DO ITEM",
    });
    expect(readRows(html)).toEqual([[name, billing]]);
    expect(documentOf(html).querySelectorAll("tbody br")).toHaveLength(0);
    expect(html).toContain("table-layout:fixed");
    expect(html).toContain("overflow-wrap:anywhere");
    expect(html).not.toContain("NÃO SUBSTITUIR O TEXTO DO ITEM");
    expect(documentOf(html).querySelectorAll(".vp-page")).toHaveLength(2);
  });

  it("escapa textos dos itens e não consulta dados privados adicionais do contexto", () => {
    const name = '<img src=x onerror="alert(1)">';
    const ctx = {
      items: [{ name, billing: "<script>segredo</script>" }],
      purchase_private: { supplierCost: "CUSTO NÃO COMPARTILHADO" },
    } as VisualRenderContext;
    const html = renderVisualDesignPagesHtml(design(true), ctx);
    expect(readRows(html)).toEqual([[name, "<script>segredo</script>"]]);
    expect(documentOf(html).querySelector("img, script")).toBeNull();
    expect(html).not.toContain("CUSTO NÃO COMPARTILHADO");
  });

  it("mantém os demais elementos e seções uma só vez, com continuações antes da próxima seção", () => {
    const value = design(true);
    const conditions: VisualElement = {
      id: "terms",
      name: "Condições",
      type: "text",
      x: 16,
      y: 155,
      w: 178,
      h: 35,
      z: 3,
      rotation: 0,
      style: {},
      props: { text: "Condições comerciais preservadas" },
    };
    value.pages[0].elements.push(conditions);
    value.pages.push({
      ...value.pages[0],
      id: "next-section",
      name: "Próxima seção",
      elements: [{ ...conditions, id: "next", props: { text: "PRÓXIMA SEÇÃO" } }],
    });
    const dom = documentOf(renderVisualDesignPagesHtml(value, { items: items(80) }));
    expect(dom.querySelectorAll('[data-el-id="terms"]')).toHaveLength(1);
    expect(dom.querySelector('[data-el-id="terms"]')?.getAttribute("style")).toContain("top:155mm");
    const pages = [...dom.querySelectorAll(".vp-page")];
    expect(pages.at(-1)?.textContent).toBe("PRÓXIMA SEÇÃO");
    expect(readRows(dom.documentElement.outerHTML)).toHaveLength(80);
  });

  it("repete o mestre e calcula a numeração usando todas as páginas reais", () => {
    const value = design(true);
    value.master.enabled = true;
    value.master.skipFirstPage = false;
    value.master.headerElements = [
      {
        id: "header",
        name: "Paginação",
        type: "text",
        x: 16,
        y: 5,
        w: 178,
        h: 10,
        z: 1,
        rotation: 0,
        style: {},
        props: { text: "{{page.number}}/{{page.total}}" },
      },
    ];
    value.master.footerElements = [];
    const dom = documentOf(renderVisualDesignPagesHtml(value, { items: items(80) }));
    const pages = [...dom.querySelectorAll(".vp-page")];
    expect(pages.length).toBeGreaterThan(1);
    expect([...dom.querySelectorAll('[data-el-id="header"]')].map((el) => el.textContent)).toEqual(
      pages.map((_, i) => `${i + 1}/${pages.length}`),
    );
  });

  it("não modifica o design, seus estilos ou os itens usados pelo chamador", () => {
    const value = design(true);
    const ctx = { items: items(80) };
    const previousDesign = structuredClone(value);
    const previousContext = structuredClone(ctx);
    renderVisualDesignPagesHtml(value, ctx);
    expect(value).toEqual(previousDesign);
    expect(ctx).toEqual(previousContext);
  });

  it("rejeita um item maior que uma página sem retornar um documento cortado", () => {
    expect(() =>
      renderVisualDesignPagesHtml(design(true), {
        items: [{ name: "W".repeat(5_000), billing: "R$ 100,00" }],
      }),
    ).toThrow("Um item comercial ultrapassa uma página inteira");
  });

  it("rejeita mais de quarenta páginas em vez de omitir os itens excedentes", () => {
    expect(() => renderVisualDesignPagesHtml(design(true), { items: items(1_500) })).toThrow(
      "limite de 40 páginas",
    );
  });

  it("inclui as páginas de escopo já existentes ao conferir o limite total", () => {
    const value = design(true);
    value.pages.push(
      ...Array.from({ length: 39 }, (_, i) => ({
        id: `scope-${i}`,
        name: "Escopo técnico",
        backgroundColor: "#FFFFFF",
        useMaster: true,
        elements: [],
      })),
    );
    expect(() => renderVisualDesignPagesHtml(value, { items: items(30) })).toThrow(
      "limite de 40 páginas",
    );
  });

  it("recusa paginação fora do corpo, rotação e tabela que não representa os itens", () => {
    const master = design(true);
    master.master.headerElements = [itemTable(true)];
    expect(() => renderVisualDesignPagesHtml(master, {})).toThrow("fora da página mestre");
    const rotated = design(true);
    rotated.pages[0].elements[0].rotation = 90;
    expect(() => renderVisualDesignPagesHtml(rotated, {})).toThrow("sem rotação");
    const unbound = design(true);
    unbound.pages[0].elements[0].binding = null;
    expect(() => renderVisualDesignPagesHtml(unbound, {})).toThrow("tabela de itens");
  });

  it("preserva exatamente o HTML legado quando a tabela não opta por paginação", () => {
    const legacy = `<div class="vp-deck"><section class="vp-page" data-page-index="0" style="position:relative;width:210mm;height:297mm;background:#FFFFFF;overflow:hidden;box-sizing:border-box"><div class="vp-el" data-el-id="items" style="position:absolute;left:16mm;top:87mm;width:178mm;height:60mm;z-index:2;box-sizing:border-box;overflow:hidden;font-family:'system-ui',system-ui,sans-serif"><table style="width:100%;border-collapse:collapse;border:1px solid #E5E7EB"><thead><tr><th style="text-align:left;padding:2.5mm 3mm;background:#111318;color:#FFFFFF;font-weight:700;font-size:9.5pt">Item / Serviço</th><th style="text-align:left;padding:2.5mm 3mm;background:#111318;color:#FFFFFF;font-weight:700;font-size:9.5pt">Cobrança</th></tr></thead><tbody><tr style="background:#FFFFFF;"><td style="padding:2.5mm 3mm;border-top:1px solid #E5E7EB;color:#111827;font-size:9.5pt">Serviço 001</td><td style="padding:2.5mm 3mm;border-top:1px solid #E5E7EB;color:#111827;font-size:9.5pt">R$ 1,00 / hora</td></tr></tbody></table></div></section></div>`;
    expect(renderVisualDesignPagesHtml(design(), { items: items(1) })).toBe(legacy);
    expect(renderVisualDesignPagesHtml(design(false), { items: items(1) })).toBe(legacy);
    const parsed = parseVisualDesign(design());
    expect(parsed.pages[0].elements[0].props).not.toHaveProperty("paginateItems");
  });

  it("pagina condições extensas inteiras sem substituir tokens introduzidos pelo texto negociado", () => {
    const value = design();
    const conditions: VisualElement = {
      id: "conditions",
      name: "Condições comerciais",
      type: "text",
      x: 23,
      y: 218,
      w: 164,
      h: 21,
      z: 3,
      rotation: 0,
      style: { fontSize: 10, lineHeight: 1.5 },
      props: { text: "{{payment_terms_summary}}", paginateText: true },
    };
    value.pages[0].elements = [conditions];
    const summary =
      Array.from(
        { length: 25 },
        (_, i) => `Marco ${i + 1}: R$ 1.000,00, mediante aceite expresso.\n`,
      ).join("") + "{{total}} / {{provider.logo}} / FIM-DAS-CONDIÇÕES";
    const ctx = {
      paymentTermsSummary: summary,
      total: "NÃO INTERPRETAR NOVAMENTE",
      workspaceLogoUrl: "https://example.com/logo.png",
    };
    const before = structuredClone(value);
    for (const html of [
      renderVisualDesignPagesHtml(value, ctx),
      renderVisualDesignPrintDocument(value, ctx),
    ]) {
      const dom = documentOf(html);
      const chunks = [...dom.querySelectorAll('[data-el-id^="conditions"]')];
      expect(chunks.length).toBeGreaterThan(1);
      expect(chunks.map((el) => el.textContent).join("")).toBe(summary.replace(/\n/g, ""));
      expect(chunks.reduce((count, el) => count + el.querySelectorAll("br").length, 0)).toBe(
        summary.split("\n").length - 1,
      );
      expect(html).not.toContain("NÃO INTERPRETAR NOVAMENTE");
      expect(dom.querySelector("img")).toBeNull();
      expect(dom.body.textContent).toContain("FIM-DAS-CONDIÇÕES");
    }
    expect(value).toEqual(before);
  });

  it("conta itens e condições no mesmo limite de páginas e rejeita excesso sem cortar", () => {
    const value = design(true);
    value.pages[0].elements.push({
      id: "conditions",
      name: "Condições comerciais",
      type: "text",
      x: 23,
      y: 218,
      w: 164,
      h: 21,
      z: 3,
      rotation: 0,
      style: { fontSize: 10, lineHeight: 1.5 },
      props: { text: "{{payment_terms_summary}}", paginateText: true },
    });
    expect(() =>
      renderVisualDesignPagesHtml(value, {
        items: items(80),
        paymentTermsSummary: "Condição negociada. ".repeat(8_000),
      }),
    ).toThrow("limite de 40 páginas");
  });

  it("prefere palavras inteiras em títulos e condições sem apagar os espaços negociados", () => {
    const value = design();
    value.pages[0].elements = [
      {
        id: "conditions",
        name: "Condições comerciais",
        type: "text",
        x: 23,
        y: 218,
        w: 164,
        h: 21,
        z: 3,
        rotation: 0,
        style: { fontSize: 10, lineHeight: 1.5 },
        props: { text: "{{payment_terms_summary}}", paginateText: true },
      },
    ];
    const sentence = "O aceite expresso confirma cada entrega.  ";
    const summary = sentence.repeat(20);
    const dom = documentOf(renderVisualDesignPagesHtml(value, { paymentTermsSummary: summary }));
    const title = dom.querySelector('[data-el-id^="text-continuation-title"]');
    expect(title?.innerHTML).toBe("Condições comerciais <br>(continuação)");
    const chunks = [...dom.querySelectorAll('[data-el-id^="conditions"]')];
    expect(chunks.map((el) => el.textContent).join("")).toBe(summary);
    expect(chunks.every((el) => el.querySelector("br") === null)).toBe(true);
    const words = new Set(sentence.trim().split(/\s+/));
    for (const chunk of chunks) {
      for (const line of chunk.innerHTML.split(/<br\s*\/?>/)) {
        const lastWord = line.trim().split(/\s+/).at(-1);
        if (lastWord) expect(words.has(lastWord)).toBe(true);
      }
    }
  });

  it("mantém o texto legado e só permite a numeração dinâmica fora do bloco de fluxo", () => {
    const value = design();
    const text: Extract<VisualElement, { type: "text" }> = {
      id: "conditions",
      name: "Condições comerciais",
      type: "text",
      x: 23,
      y: 218,
      w: 164,
      h: 21,
      z: 3,
      rotation: 0,
      style: {},
      props: { text: "Página {{page.number}}: {{payment_terms_summary}}" },
    };
    value.pages[0].elements = [text];
    const ctx = { paymentTermsSummary: "Pagamento acordado" };
    const legacy = renderVisualDesignPagesHtml(value, ctx);
    const parsed = parseVisualDesign(value);
    expect(parsed.pages[0].elements[0].props).not.toHaveProperty("paginateText");
    text.props.paginateText = false;
    expect(renderVisualDesignPagesHtml(value, ctx)).toBe(legacy);
    text.props.paginateText = true;
    expect(() => renderVisualDesignPagesHtml(value, ctx)).toThrow("sem variáveis de numeração");
  });
});

describe("investimento com quatro colunas opt-in", () => {
  it("preserva desconto e total em todas as páginas da prévia e impressão", () => {
    const value = design(true);
    const table = value.pages[0]?.elements[0];
    if (!table || table.type !== "table") throw new Error("Tabela necessária");
    table.props.showItemTotals = true;
    const rows = items(80).map((item) => ({
      ...item,
      discount: "R$ 5.000,00",
      total: "R$ 25.000,00",
    }));
    const expected = rows.map((row) => [row.name, row.billing, row.discount, row.total]);
    expect(readRows(renderVisualDesignPagesHtml(value, { items: rows }))).toEqual(expected);
    expect(readRows(renderVisualDesignPrintDocument(value, { items: rows }))).toEqual(expected);
  });
  it("mantém duas colunas no documento sem opção explícita", () => {
    const rows = [{ name: "Consultoria", billing: "300 × 100", discount: "5000", total: "25000" }];
    expect(readRows(renderVisualDesignPagesHtml(design(true), { items: rows }))).toEqual([
      ["Consultoria", "300 × 100"],
    ]);
  });
});
