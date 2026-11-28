// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildInitialServiceScope,
  type ProposalServiceScope,
  type ScopeServiceItem,
  type ServiceFamily,
} from "@/lib/proposals/proposal-service-scope";

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  viewAs: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({ can: mocks.can }),
}));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: mocks.viewAs }));
vi.mock("@/components/ui/confirm-dialog", () => ({ confirmDialog: mocks.confirm }));
vi.mock("@/components/ui/select", async () => {
  const { createElement, Fragment } = await import("react");
  return {
    Select: ({
      value,
      onValueChange,
      disabled,
      children,
    }: {
      value: string;
      onValueChange: (value: string) => void;
      disabled?: boolean;
      children: React.ReactNode;
    }) =>
      createElement(
        "select",
        {
          value,
          disabled,
          onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
            onValueChange(event.target.value),
        },
        children,
      ),
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) =>
      createElement(Fragment, null, children),
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) =>
      createElement("option", { value }, children),
  };
});

import { ProposalScopeCopilot, type GeneratedScopeOutput } from "./proposal-scope-copilot";

const IDS = ["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002"];
const CATALOG = "20000000-0000-4000-8000-000000000001";
function service(family: ServiceFamily = "consultoria", id = IDS[0]!): ScopeServiceItem {
  return {
    id,
    origin: "manual",
    service_catalog_id: null,
    name: "Serviço técnico",
    serviceType: family,
    modality: "hourly",
    answers: {},
    freeNotes: "",
    modalityNotes: "",
  };
}
function scope(services: ScopeServiceItem[]): ProposalServiceScope {
  return { ...buildInitialServiceScope([]), services };
}

let host: HTMLDivElement;
let root: Root;
let last: ProposalServiceScope;
let generate: ReturnType<
  typeof vi.fn<(brief: ProposalServiceScope) => Promise<GeneratedScopeOutput>>
>;

beforeEach(() => {
  mocks.can.mockImplementation(() => true);
  mocks.viewAs.mockReturnValue(null);
  mocks.confirm.mockResolvedValue(true);
  generate = vi.fn().mockResolvedValue({
    html: "<p>Sugestão técnica</p>",
    sections: [{ title: "Sugestão", content: "Texto técnico" }],
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

async function render(
  initial: ProposalServiceScope,
  options: {
    action?: "create" | "update";
    canEdit?: boolean;
    source?: boolean;
    persisted?: ProposalServiceScope | null;
    legacy?: boolean;
  } = {},
) {
  function Harness() {
    const [brief, setBrief] = useState(initial);
    last = brief;
    return createElement(ProposalScopeCopilot, {
      brief,
      canEdit: options.canEdit ?? true,
      action: options.action ?? "create",
      hasSourceItems: options.source ?? false,
      persistedScope: options.persisted,
      hasLegacyScope: options.legacy,
      onChange: setBrief,
      onGenerate: generate,
      defaultOpen: true,
    });
  }
  await act(async () => root.render(createElement(Harness)));
}
function button(label: string) {
  const found = Array.from(host.querySelectorAll("button")).find(
    (node) => node.textContent?.includes(label) || node.getAttribute("aria-label") === label,
  );
  if (!found) throw new Error(`Botão ausente: ${label}`);
  return found;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
async function input(id: string, value: string) {
  const node = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
  if (!node) throw new Error(`Campo ausente: ${id}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      node instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function family(value: ServiceFamily) {
  const node = host.querySelector("select")!;
  await act(async () => {
    node.value = value;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Escopo por item", () => {
  it.each([
    ["consultoria", ["methodology", "activities", "participation"]],
    ["fabrica_software", ["features", "milestones", "effort", "acceptance", "changes"]],
    ["outsourcing", ["profile", "seniority", "headcount", "workload", "workmodel", "replacement"]],
    ["squad", ["composition", "capacity", "rituals", "replacement"]],
    ["hunting", ["profile", "selection", "deadlines", "replacement"]],
    ["ia_governanca", ["goal", "data", "evaluation", "security", "deliverables"]],
  ] as const)("edita os campos aprovados de %s sem depender de IA", async (type, fields) => {
    await render(scope([service(type)]));
    for (const key of fields) {
      expect(document.getElementById(`svc-${IDS[0]}-${key}`)).not.toBeNull();
    }
    await input(`svc-${IDS[0]}-${fields[0]}`, "Resposta do serviço");
    expect(last.services[0]?.answers[fields[0]]).toBe("Resposta do serviço");
    expect(generate).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("Valor hora");
    expect(host.textContent).not.toContain("Valor unitário");
    expect(host.textContent).not.toContain("Aplicar no documento");
  });

  it("preserva escopos independentes de duas linhas do mesmo catálogo", async () => {
    const initial = buildInitialServiceScope(
      IDS.map((id) => ({ id, name: "Consultoria Técnica", service_catalog_id: CATALOG })),
    );
    await render(initial, { source: true });
    await input(`svc-${IDS[0]}-methodology`, "Diagnóstico da primeira linha");
    await click("2. Consultoria Técnica");
    await input(`svc-${IDS[1]}-methodology`, "Acompanhamento da segunda linha");
    expect(last.services.map((item) => item.answers.methodology)).toEqual([
      "Diagnóstico da primeira linha",
      "Acompanhamento da segunda linha",
    ]);
    expect(host.textContent).not.toContain("Adicionar escopo de serviço");
    expect(host.querySelector('[aria-label^="Remover escopo"]')).toBeNull();
    expect((document.getElementById(`svc-name-${IDS[1]}`) as HTMLInputElement).readOnly).toBe(true);
  });

  it("desabilita todos os campos e ações quando a edição não é autorizada", async () => {
    await render(scope([{ ...service(), freeNotes: "Escopo preenchido" }]), { canEdit: false });
    for (const node of host.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >("input,textarea,select"))
      expect(node.disabled).toBe(true);
    expect(button("Adicionar escopo de serviço").disabled).toBe(true);
    expect(button("Remover escopo Serviço técnico").disabled).toBe(true);
    expect(button("Sugerir redação com IA").disabled).toBe(true);
    await click("Sugerir redação com IA");
    expect(generate).not.toHaveBeenCalled();
  });

  it("exige a ação update mesmo quando a pessoa pode criar propostas", async () => {
    mocks.can.mockImplementation((key: string) => key.includes(".create."));
    await render(scope([service()]), { action: "update" });
    expect((document.getElementById("scope-gen-objective") as HTMLTextAreaElement).disabled).toBe(
      true,
    );
    expect(button("Adicionar escopo de serviço").disabled).toBe(true);
  });

  it("bloqueia o escopo em sessão somente leitura", async () => {
    mocks.viewAs.mockReturnValue({ readOnly: true });
    await render(scope([service()]));
    expect(
      (document.getElementById(`svc-${IDS[0]}-methodology`) as HTMLTextAreaElement).disabled,
    ).toBe(true);
    expect(button("Sugerir redação com IA").disabled).toBe(true);
  });

  it("não arquiva um serviço adicionado e removido antes do primeiro salvamento", async () => {
    await render(scope([]));
    await click("Adicionar escopo de serviço");
    expect(last.services).toHaveLength(1);
    expect(last.services[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    await click("Remover escopo Serviço 1");
    expect(last.services).toEqual([]);
    expect(last.archivedServices).toEqual([]);
  });

  it("arquiva a cópia persistida quando um escopo removido tem edições locais", async () => {
    const initial = scope([{ ...service(), answers: { methodology: "Original salvo" } }]);
    await render(initial, { persisted: initial });
    await input(`svc-${IDS[0]}-methodology`, "Mudança local");
    await click("Remover escopo Serviço técnico");
    expect(last.services).toEqual([]);
    expect(last.archivedServices).toEqual(initial.services);
    expect(host.textContent).toContain("Original salvo");
    expect(host.textContent).not.toContain("Mudança local");
  });

  it("solicita confirmação antes de descartar campos de outra família", async () => {
    await render(
      scope([
        { ...service(), answers: { methodology: "Método anterior" }, freeNotes: "Nota preservada" },
      ]),
    );
    mocks.confirm.mockResolvedValueOnce(false);
    await family("hunting");
    expect(last.services[0]?.serviceType).toBe("consultoria");
    expect(last.services[0]?.answers.methodology).toBe("Método anterior");
    mocks.confirm.mockResolvedValueOnce(true);
    await family("hunting");
    expect(last.services[0]?.serviceType).toBe("hunting");
    expect(last.services[0]?.answers).toEqual({});
    expect(last.services[0]?.freeNotes).toBe("Nota preservada");
  });

  it("descarta resposta assíncrona da IA quando os campos mudam", async () => {
    let resolve!: (output: GeneratedScopeOutput) => void;
    generate.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await render(scope([{ ...service(), freeNotes: "Escopo inicial" }]));
    await click("Sugerir redação com IA");
    expect(generate).toHaveBeenCalledOnce();
    await input(`svc-notes-${IDS[0]}`, "Escopo revisado");
    await act(async () => resolve({ html: "<p>Resposta antiga</p>", sections: [] }));
    expect(host.textContent).not.toContain("Resposta antiga");
    expect(host.textContent).not.toContain("Copiar sugestão");
  });

  it("mantém a sugestão da IA somente para leitura e cópia", async () => {
    await render(scope([{ ...service(), freeNotes: "Escopo preenchido" }]), { legacy: true });
    await click("Sugerir redação com IA");
    expect(host.textContent).toContain("Sugestão técnica");
    expect(host.textContent).toContain("Copiar sugestão");
    expect(host.textContent).toContain("O escopo anterior e o texto existente estão preservados");
    expect(host.textContent).not.toContain("Aplicar no modelo");
    expect(last.services[0]?.freeNotes).toBe("Escopo preenchido");
  });
});

it("sanitiza a sugestão da IA antes de exibir HTML", async () => {
  generate.mockResolvedValueOnce({
    html: '<p>Texto válido</p><img src="x" onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">Link</a>',
    sections: [],
  });
  await render(scope([{ ...service(), freeNotes: "Escopo preenchido" }]));
  await click("Sugerir redação com IA");
  expect(host.textContent).toContain("Texto válido");
  expect(host.querySelector("script")).toBeNull();
  expect(host.querySelector("[onerror]")).toBeNull();
  expect(host.querySelector('[href^="javascript:"]')).toBeNull();
});
