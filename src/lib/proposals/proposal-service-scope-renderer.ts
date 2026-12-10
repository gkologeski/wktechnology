import {
  GENERAL_SERVICE_SCOPE_FIELDS,
  SERVICE_SCOPE_FIELDS,
  serviceScopeSections,
  type ProposalServiceScope,
} from "./proposal-service-scope";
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

/** One section per question: the question is the title, the answer is the text. */
export function serviceScopeQuestionSections(
  scope: ProposalServiceScope,
): Array<{ group: string; title: string; content: string }> {
  const out: Array<{ group: string; title: string; content: string }> = [];
  for (const f of GENERAL_SERVICE_SCOPE_FIELDS) {
    const value = scope.general[f.key as keyof ProposalServiceScope["general"]];
    if (value.trim()) out.push({ group: "Escopo geral", title: f.label, content: value });
  }
  for (const service of scope.services) {
    for (const f of SERVICE_SCOPE_FIELDS[service.serviceType]) {
      const value = service.answers[f.key]?.trim();
      if (value) out.push({ group: service.name, title: f.label, content: value });
    }
    if (service.freeNotes.trim())
      out.push({
        group: service.name,
        title: "Informações complementares",
        content: service.freeNotes,
      });
    if (service.modalityNotes.trim())
      out.push({
        group: service.name,
        title: "Regras de execução",
        content: service.modalityNotes,
      });
  }
  return out;
}

type StyleOf = VisualElement["style"];

/** Pages marked scopeSlot are swapped, in place, for question/answer pages in the template's own style. */
function replaceScopeSlotPages(
  design: VisualDesign,
  scope: ProposalServiceScope,
): VisualDesign | null {
  const isGenerated = (page: VisualPage) => page.id.startsWith(`${PREFIX}slot-`);
  const firstSlot = design.pages.findIndex((page) => page.scopeSlot || isGenerated(page));
  if (firstSlot < 0) return null;
  const base = design.pages.filter((page) => !page.id.startsWith(PREFIX));
  const sections = serviceScopeQuestionSections(scope);
  if (!sections.length) return { ...design, pages: base };
  const sample =
    design.pages.find((page) => page.scopeSlot) ??
    design.pages.find(isGenerated) ??
    design.pages[firstSlot]!;
  const texts = sample.elements.filter((e) => e.type === "text" || e.type === "heading");
  const eyebrow: StyleOf = texts.find((e) => e.type === "text" && e.style.uppercase)?.style ?? {
    fontFamily: design.brandKit.bodyFont,
    fontSize: 9.5,
    fontWeight: "700",
    uppercase: true,
    textColor: design.brandKit.primaryColor,
  };
  const headingCandidates = texts.filter((e) => e.type === "heading");
  const heading: StyleOf = {
    fontFamily: design.brandKit.headingFont,
    fontSize: 14,
    fontWeight: "700",
    lineHeight: 1.25,
    textColor: design.brandKit.textColor,
    ...(headingCandidates.find((e) => (e.style.fontSize ?? 0) <= 16)?.style ?? {}),
  };
  const body: StyleOf = {
    fontFamily: design.brandKit.bodyFont,
    fontSize: 10.2,
    fontWeight: "400",
    lineHeight: 1.55,
    textColor: design.brandKit.mutedColor,
    ...(texts.find((e) => e.type === "text" && !e.style.uppercase && (e.style.fontSize ?? 0) >= 10)
      ?.style ?? {}),
  };
  const x = Math.min(...texts.map((e) => e.x), 18);
  const { width, height } = pageSizeMm(design.orientation);
  const contentWidth = width - x * 2;
  const top = Math.max(24, design.master.enabled ? design.master.headerHeightMm + 9 : 24);
  const bottom =
    height - Math.max(22, design.master.enabled ? design.master.footerHeightMm + 8 : 22);
  const bodySize = Number(body.fontSize ?? 10.2);
  const lineHeight = bodySize * 0.3528 * Number(body.lineHeight ?? 1.55);
  const lineLimit = Math.max(24, Math.floor(contentWidth / (bodySize * 0.3528 * 0.62)));
  const pages: VisualPage[] = [];
  let elements: VisualElement[] = [];
  let y = top;
  let serial = 0;
  let sectionNo =
    design.pages.slice(0, firstSlot).filter((p) => !p.id.startsWith(PREFIX)).length + 1;
  const flush = () => {
    if (!elements.length) return;
    pages.push({
      id: `${PREFIX}slot-${pages.length + 1}`,
      name: `Escopo ${pages.length + 1}`,
      backgroundColor: sample.backgroundColor,
      useMaster: sample.useMaster,
      elements,
    });
    elements = [];
    y = top;
  };
  const add = (
    type: "text" | "heading" | "divider",
    style: StyleOf,
    text: string,
    h: number,
    w = contentWidth,
  ) => {
    elements.push({
      id: `${PREFIX}slot-el-${++serial}`,
      name:
        type === "divider"
          ? "Filete do escopo"
          : type === "heading"
            ? "Pergunta do escopo"
            : "Resposta do escopo",
      type,
      x,
      y,
      w,
      h,
      z: 2,
      rotation: 0,
      style,
      props: type === "divider" ? { strokeStyle: "solid" } : { text },
    } as VisualElement);
    y += h;
  };
  let lastGroup = "";
  for (const section of sections) {
    const titleLines = linesOf(section.title, Math.floor(lineLimit * 0.7));
    const titleH = titleLines.length * 6 + 3;
    const lines = linesOf(section.content, lineLimit);
    let cursor = 0;
    while (cursor < lines.length) {
      const newGroup = section.group !== lastGroup || !elements.length;
      const groupH = newGroup ? 12 : 0;
      if (bottom - y < groupH + titleH + lineHeight * 2) flush();
      if (section.group !== lastGroup || !elements.length) {
        if (section.group !== lastGroup) sectionNo += 1;
        const label = `${String(sectionNo - 1).padStart(2, "0")} / ${section.group}`;
        add("text", eyebrow, label, 6, Math.min(contentWidth, 160));
        add("divider", { bgColor: design.brandKit.primaryColor }, "", 1.2, 28);
        y += 5;
        lastGroup = section.group;
      }
      const title = cursor ? `${section.title} (continuação)` : section.title;
      const tl = linesOf(title, Math.floor(lineLimit * 0.7));
      add("heading", heading, tl.join("\n"), tl.length * 6 + 3);
      const count = Math.max(1, Math.floor((bottom - y - 4) / lineHeight));
      const chunk = lines.slice(cursor, cursor + count);
      add("text", body, chunk.join("\n"), chunk.length * lineHeight + 2);
      cursor += chunk.length;
      y += 6;
      if (cursor < lines.length) flush();
    }
  }
  flush();
  const kept = base.filter((page) => !page.scopeSlot);
  const insertAt = design.pages
    .slice(0, firstSlot)
    .filter((page) => !page.scopeSlot && !page.id.startsWith(PREFIX)).length;
  const all = [...kept.slice(0, insertAt), ...pages, ...kept.slice(insertAt)];
  if (all.length > 40)
    throw new Error(
      "O escopo ultrapassa o limite de 40 páginas da proposta. Reduza o conteúdo ou use um anexo.",
    );
  return parseVisualDesign({ ...design, pages: all });
}

/** Deterministic pagination: never truncate or silently drop pages when a scope is long. */
export function appendServiceScopePages(
  design: VisualDesign,
  scope: ProposalServiceScope,
): VisualDesign {
  const slotted = replaceScopeSlotPages(design, scope);
  if (slotted) return slotted;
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
