import { describe, expect, it } from "vitest";

import { composeProposalServiceScope } from "./proposal-service-scope-renderer";
import { parseVisualDesign } from "./visual-design";

const page = (id: string, text: string, scopeSlot = false) => ({
  id,
  name: id,
  ...(scopeSlot ? { scopeSlot: true } : {}),
  elements: [
    {
      id: `${id}-e`,
      name: "e",
      type: "text",
      x: 16,
      y: 40,
      w: 160,
      h: 6,
      z: 1,
      rotation: 0,
      style: { uppercase: true, textColor: "#2563EB", fontSize: 9.5 },
      props: { text },
    },
  ],
});
const design = parseVisualDesign({
  pages: [
    page("capa", "CAPA"),
    page("diag", "PADRAO-DIAG", true),
    page("met", "PADRAO-MET", true),
    page("inv", "INVESTIMENTO"),
  ],
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const scope: any = {
  version: 2,
  general: {
    objective: "OBJETIVO-REAL",
    deliverables: "",
    acceptance: "",
    client_responsibilities: "",
    expected_result: "",
    general_exclusions: "",
    timeline: "",
  },
  services: [],
  archivedServices: [],
};
const texts = (d: ReturnType<typeof parseVisualDesign>) =>
  d.pages.map((p) =>
    p.elements.map((e) => String((e.props as { text?: string }).text ?? "")).join(" "),
  );

describe("páginas de texto padrão substituídas pelo escopo", () => {
  it("troca as páginas marcadas pelas respostas, no lugar delas", () => {
    const out = composeProposalServiceScope("", design, scope).design!;
    const t = texts(out);
    expect(t[0]).toContain("CAPA");
    expect(t.at(-1)).toContain("INVESTIMENTO");
    expect(t.join("|")).not.toMatch(/PADRAO-/);
    expect(t[1]).toContain("OBJETIVO-REAL");
    expect(composeProposalServiceScope("", out, scope).design).toEqual(out);
  });
  it("sem respostas mantém o texto padrão", () => {
    const empty = { ...scope, general: { ...scope.general, objective: "" } };
    expect(texts(composeProposalServiceScope("", design, empty).design!).join("|")).toContain(
      "PADRAO-DIAG",
    );
  });
  it("modelo sem páginas marcadas continua anexando ao final", () => {
    const plain = parseVisualDesign({ pages: [page("capa", "CAPA"), page("inv", "INVESTIMENTO")] });
    const t = texts(composeProposalServiceScope("", plain, scope).design!);
    expect(t[1]).toContain("INVESTIMENTO");
    expect(t.at(-1)).toContain("OBJETIVO-REAL");
  });
});
