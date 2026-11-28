import { serviceScopeSections, type ProposalServiceScope } from "./proposal-service-scope";
import {
  pageSizeMm,
  parseVisualDesign,
  type VisualDesign,
  type VisualElement,
  type VisualPage,
} from "./visual-design";

const PREFIX = "service-scope-v2-";
const START = "<!--service-scope-v2:start-->";
const END = "<!--service-scope-v2:end-->";
const esc = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** Only our explicitly marked section is replaceable. Manual and legacy HTML is untouched. */
export function renderServiceScopeHtml(scope: ProposalServiceScope): string {
  const sections = serviceScopeSections(scope);
  if (!sections.length) return "";
  return `${START}<section aria-label="Escopo técnico por serviço"><h2>Escopo técnico por serviço</h2>${sections
    .map(
      (section) =>
        `<h3 style="overflow-wrap:anywhere;word-break:break-word">${esc(section.title)}</h3><p style="overflow-wrap:anywhere;word-break:break-word">${esc(section.content).replace(/\n/g, "<br>")}</p>`,
    )
    .join("")}</section>${END}`;
}

/** Explicit hard wraps bound each line, including uninterrupted URLs and long words. */
function linesOf(text: string, limit: number): string[] {
  return text.split("\n").flatMap((paragraph) => {
    if (!paragraph) return [""];
    const chars = [...paragraph];
    const lines: string[] = [];
    while (chars.length > limit) {
      const space = chars.slice(0, limit).lastIndexOf(" ");
      const take = space > limit / 2 ? space : limit;
      lines.push(chars.splice(0, take).join(""));
      if (chars[0] === " ") chars.shift();
    }
    lines.push(chars.join(""));
    return lines;
  });
}

/** Deterministic pagination: never truncate or silently drop pages when a scope is long. */
export function appendServiceScopePages(
  design: VisualDesign,
  scope: ProposalServiceScope,
): VisualDesign {
  const base = design.pages.filter((page) => !page.id.startsWith(PREFIX));
  const sections = serviceScopeSections(scope);
  if (!sections.length) return { ...design, pages: base };
  const { width, height } = pageSizeMm(design.orientation);
  const top = Math.max(24, design.master.enabled ? design.master.headerHeightMm + 9 : 24);
  const bottom =
    height - Math.max(22, design.master.enabled ? design.master.footerHeightMm + 8 : 22);
  const contentWidth = width - 36;
  // Ten points is 3.53 mm/em. Reserve 1.25 em per code point, including wide
  // glyphs/emoji and uninterrupted URLs, instead of estimating average letters.
  const lineLimit = Math.max(24, Math.floor(contentWidth / 4.4));
  const lineHeight = 5.2;
  const pages: VisualPage[] = [];
  let elements: VisualElement[] = [];
  let y = top;
  let serial = 0;
  const flush = () => {
    if (!elements.length) return;
    pages.push({
      id: `${PREFIX}page-${pages.length + 1}`,
      name: `Escopo técnico ${pages.length + 1}`,
      backgroundColor: "#FFFFFF",
      useMaster: true,
      elements,
    });
    elements = [];
    y = top;
  };
  const addText = (text: string, heading: boolean, h: number) => {
    elements.push({
      id: `${PREFIX}text-${++serial}`,
      name: heading ? "Título do escopo" : "Conteúdo do escopo",
      type: heading ? "heading" : "text",
      x: 18,
      y,
      w: contentWidth,
      h,
      z: 2,
      rotation: 0,
      style: {
        fontFamily: heading ? design.brandKit.headingFont : design.brandKit.bodyFont,
        fontSize: heading ? 12 : 10,
        fontWeight: heading ? "700" : "400",
        lineHeight: 1.35,
        textColor: heading ? design.brandKit.primaryColor : design.brandKit.textColor,
      },
      props: { text },
    });
    y += h;
  };
  for (const section of sections) {
    const titleLines = linesOf(section.title, Math.floor(lineLimit * 0.8));
    const titleH = titleLines.length * 6 + 4;
    const lines = linesOf(section.content, lineLimit);
    let cursor = 0;
    while (cursor < lines.length) {
      if (bottom - y < titleH + lineHeight * 2) flush();
      const title = cursor ? `${section.title} (continuação)` : section.title;
      const headingLines = linesOf(title, Math.floor(lineLimit * 0.8));
      addText(headingLines.join("\n"), true, headingLines.length * 6 + 4);
      const count = Math.max(1, Math.floor((bottom - y - 4) / lineHeight));
      const chunk = lines.slice(cursor, cursor + count);
      addText(chunk.join("\n"), false, chunk.length * lineHeight + 2);
      cursor += chunk.length;
      y += 5;
      if (cursor < lines.length) flush();
    }
  }
  flush();
  if (base.length + pages.length > 40)
    throw new Error(
      "O escopo ultrapassa o limite de 40 páginas da proposta. Reduza o conteúdo ou use um anexo.",
    );
  return parseVisualDesign({ ...design, pages: [...base, ...pages] });
}

/** Shared by wizard, internal record, public document and PDF. Raw content remains editable. */
export function composeProposalServiceScope(
  body: string,
  design: VisualDesign | null,
  scope?: ProposalServiceScope | null,
): { body: string; design: VisualDesign | null } {
  if (!scope) return { body, design };
  const start = body.indexOf(START);
  const end = start < 0 ? -1 : body.indexOf(END, start);
  const baseBody =
    start >= 0 && end >= 0 ? body.slice(0, start) + body.slice(end + END.length) : body;
  return {
    body: `${baseBody}${renderServiceScopeHtml(scope)}`,
    design: design ? appendServiceScopePages(design, scope) : null,
  };
}
