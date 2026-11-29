// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  permissions: new Set<string>(),
  services: [] as { id: string; name: string }[],
  templates: [] as Record<string, unknown>[],
  list: vi.fn(),
  save: vi.fn(),
  brand: vi.fn(),
  confirm: vi.fn(),
  duplicate: vi.fn(),
  del: vi.fn(),
  success: vi.fn(),
  workspaceId: "11111111-1111-4111-8111-111111111111",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    can: (key: string) => m.permissions.has(key),
    workspaceId: m.workspaceId,
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.userId } }) }));
vi.mock("@/lib/proposals/proposal-templates.functions", () => ({
  listProposalTemplates: m.list,
  saveProposalTemplate: m.save,
  deleteProposalTemplate: m.del,
  duplicateProposalTemplate: m.duplicate,
}));
vi.mock("@/lib/proposals/proposal-assets.functions", () => ({ listBrandKitContext: m.brand }));
vi.mock("@/lib/contracts/templates.functions", () => ({ listContractTemplates: async () => [] }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ order: async () => ({ data: m.services, error: null }) }),
      }),
    }),
  },
}));
vi.mock("@/components/word-editor-lazy", () => ({ WordEditor: () => null }));
vi.mock("@/components/proposals/visual-editor/visual-proposal-editor", () => ({
  VisualProposalEditor: ({ value }: { value: unknown }) =>
    createElement("div", { "data-testid": "starter-design" }, JSON.stringify(value)),
}));
vi.mock("@/components/proposals/proposal-template-list", () => ({
  ProposalTemplateList: ({
    templates,
    onSelect,
    onDuplicate,
    onDelete,
  }: {
    templates: Array<{ id: string; name: string }>;
    onSelect: (item: unknown) => void;
    onDuplicate: (item: unknown) => void;
    onDelete: (item: unknown) => void;
  }) =>
    createElement(
      "div",
      { "data-testid": "template-list" },
      ...templates.flatMap((item) => [
        createElement(
          "button",
          { key: `open-${item.id}`, onClick: () => onSelect(item) },
          `Abrir ${item.name}`,
        ),
        createElement(
          "button",
          { key: `copy-${item.id}`, onClick: () => onDuplicate(item) },
          `Duplicar ${item.name}`,
        ),
        createElement(
          "button",
          { key: `delete-${item.id}`, onClick: () => onDelete(item) },
          `Excluir ${item.name}`,
        ),
      ]),
    ),
}));
vi.mock("@/components/ui/confirm-dialog", () => ({ confirmDialog: m.confirm }));
vi.mock("sonner", () => ({ toast: { success: m.success, error: vi.fn() } }));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => children,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => children,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => children,
  DropdownMenuItem: ({
    children,
    disabled,
    onSelect,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onSelect: () => void;
  }) => createElement("button", { type: "button", disabled, onClick: onSelect }, children),
}));

import { Route } from "@/routes/_authenticated/settings.proposal-templates";

let host: HTMLDivElement;
let root: Root;
let qc: QueryClient;
const FACTORY = "22222222-2222-4222-8222-222222222222";
const OUTSOURCING = "33333333-3333-4333-8333-333333333333";
const extendedStarters = [
  {
    menu: "Squad",
    name: "[Venda/SQ/Alocação de Squad]",
    service: "Alocação de Squad",
    id: "10000000-0000-4000-8000-000000000001",
  },
  {
    menu: "Hunting",
    name: "[Venda/H/Hunting de TI]",
    service: "Hunting de TI",
    id: "10000000-0000-4000-8000-000000000002",
  },
  {
    menu: "IA/Governança",
    name: "[Venda/IA/Engenharia de IA & Governança]",
    service: "Engenharia de IA & Governança",
    id: "10000000-0000-4000-8000-000000000003",
  },
] as const;

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 25));
  });
}
function render() {
  const Component = Route.options.component!;
  root.render(createElement(QueryClientProvider, { client: qc }, createElement(Component)));
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function storedTemplate(id: string, name: string) {
  return {
    id,
    name,
    description: "",
    html: "<p>Conteúdo próprio</p>",
    services: [],
    contract_template_id: null,
    layout_kind: "rich_text",
    design_json: null,
  };
}
async function rename(value: string) {
  const field = host.querySelector<HTMLInputElement>("#pt-name")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find((el) => el.textContent?.trim() === text);
  expect(button, `Button ${text}`).toBeTruthy();
  await act(async () => button!.click());
  await settle();
}

beforeEach(async () => {
  vi.clearAllMocks();
  m.workspaceId = "11111111-1111-4111-8111-111111111111";
  m.userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  m.permissions = new Set([
    "techsales.proposal_templates.view.workspace",
    "techsales.proposal_templates.create.workspace",
    "techsales.proposal_templates.update.workspace",
    "techsales.proposal_templates.delete.workspace",
  ]);
  m.services = [
    { id: FACTORY, name: "Fábrica de Software" },
    { id: OUTSOURCING, name: "Outsourcing de TI" },
    ...extendedStarters.map(({ id, service }) => ({ id, name: service })),
  ];
  m.templates = [];
  m.list.mockReset().mockImplementation(async () => m.templates);
  m.save.mockReset().mockResolvedValue({ id: "44444444-4444-4444-8444-444444444444" });
  m.brand.mockReset().mockResolvedValue({
    workspacePrimaryColor: "#2C596A",
    workspaceLogoUrl: "https://example.test/workspace-logo.svg",
    legalEntities: [],
  });
  m.confirm.mockReset().mockResolvedValue(true);
  m.duplicate.mockReset();
  m.del.mockReset().mockResolvedValue({ ok: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  await act(async () => render());
  await settle();
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
});

it("factory starter saves a new branded sale template with its unique service through the canonical writer", async () => {
  await click("Fábrica de Software");
  expect(m.save).not.toHaveBeenCalled();
  await click("Salvar modelo");
  const data = m.save.mock.calls[0][0].data;
  expect(data).toMatchObject({
    id: null,
    name: "[Venda/FS/Fábrica de Software]",
    services: [FACTORY],
    contract_template_id: null,
    layout_kind: "visual",
  });
  expect(data.design_json.brandKit).toMatchObject({
    primaryColor: "#2C596A",
    logoUrl: "https://example.test/workspace-logo.svg",
  });
  expect(data.design_json.pages).toHaveLength(6);
});

it("outsourcing starter creates its own sale scope without inheriting an opened purchase model", async () => {
  m.templates = [
    {
      id: "55555555-5555-4555-8555-555555555555",
      name: "Compra privada",
      description: "",
      html: "<p>custo privado</p>",
      services: [FACTORY],
      contract_template_id: "66666666-6666-4666-8666-666666666666",
      layout_kind: "rich_text",
      design_json: null,
    },
  ];
  await act(async () => {
    await qc.invalidateQueries({ queryKey: ["proposal-templates-admin"] });
  });
  await settle();
  await click("Outsourcing");
  await click("Salvar modelo");
  const data = m.save.mock.calls[0][0].data;
  expect(data).toMatchObject({
    id: null,
    name: "[Venda/OUT/Alocação de Profissionais]",
    services: [OUTSOURCING],
    contract_template_id: null,
  });
  expect(JSON.stringify(data)).not.toContain("custo privado");
  expect(JSON.stringify(data)).not.toContain("66666666-6666-4666-8666-666666666666");
});

it.each(extendedStarters)(
  "$menu starter saves its own branded sale model and discards a previously opened purchase linkage",
  async ({ menu, name, id }) => {
    const privateModel = {
      ...storedTemplate("55555555-5555-4555-8555-555555555555", "Compra privada"),
      html: "<p>FORNECEDORA-SIGILOSA CUSTO-INTERNO</p>",
      services: [FACTORY],
      contract_template_id: "66666666-6666-4666-8666-666666666666",
    };
    m.templates = [privateModel];
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ["proposal-templates-admin"] });
    });
    await settle();
    await click("Abrir Compra privada");
    await click(menu);
    expect(m.save).not.toHaveBeenCalled();
    await click("Salvar modelo");
    expect(m.save).toHaveBeenCalledOnce();
    const data = m.save.mock.calls[0][0].data;
    expect(data).toMatchObject({
      id: null,
      name,
      services: [id],
      contract_template_id: null,
      layout_kind: "visual",
    });
    expect(data.design_json.pages).toHaveLength(6);
    expect(data.design_json.brandKit).toMatchObject({
      primaryColor: "#2C596A",
      logoUrl: "https://example.test/workspace-logo.svg",
    });
    expect(JSON.stringify(data)).not.toMatch(/FORNECEDORA-SIGILOSA|CUSTO-INTERNO/);
    expect(JSON.stringify(data)).not.toContain(privateModel.id);
    expect(JSON.stringify(data)).not.toContain(privateModel.contract_template_id);
  },
);

it.each(extendedStarters)(
  "$menu starter leaves ambiguous catalogue labels for an explicit service selection",
  async ({ menu, service }) => {
    m.services.push({ id: "77777777-7777-4777-8777-777777777777", name: service });
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ["service-catalog-min"] });
    });
    await settle();
    await click(menu);
    await click("Salvar modelo");
    expect(m.save.mock.calls[0][0].data.services).toEqual([]);
  },
);

it("starter choices and saving stay blocked without create permission", async () => {
  m.permissions.delete("techsales.proposal_templates.create.workspace");
  await act(async () => render());
  await settle();
  for (const label of ["Fábrica de Software", ...extendedStarters.map(({ menu }) => menu)]) {
    const button = [...host.querySelectorAll("button")].find(
      (el) => el.textContent?.trim() === label,
    )!;
    expect(button.disabled).toBe(true);
    await click(label);
  }
  expect(host.querySelector("#pt-name")).toBeNull();
  expect(m.save).not.toHaveBeenCalled();
});

it("revoking create permission blocks saving an already prepared starter", async () => {
  await click("Fábrica de Software");
  m.permissions.delete("techsales.proposal_templates.create.workspace");
  await act(async () => render());
  await settle();
  const save = [...host.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === "Salvar modelo",
  )!;
  expect(save.disabled).toBe(true);
  await click("Salvar modelo");
  expect(m.save).not.toHaveBeenCalled();
});

it("unavailable workspace identity prevents preparing a service starter", async () => {
  m.brand.mockRejectedValue(new Error("Brand unavailable"));
  await act(async () => {
    await qc.invalidateQueries({ queryKey: ["sales-template-starter-brand"] });
  });
  await settle();
  const button = [...host.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === "Outsourcing",
  )!;
  expect(button.disabled).toBe(true);
  expect(host.textContent).toContain("Não foi possível carregar a identidade");
});

it("duplicate service labels require explicit choice instead of guessing a service ID", async () => {
  m.services.push({ id: "77777777-7777-4777-8777-777777777777", name: "Fábrica de Software" });
  await act(async () => {
    await qc.invalidateQueries({ queryKey: ["service-catalog-min"] });
  });
  await settle();
  await click("Fábrica de Software");
  await click("Salvar modelo");
  expect(m.save.mock.calls[0][0].data.services).toEqual([]);
});

it("changing workspace hides the old draft immediately and uses only the new brand and services", async () => {
  await click("Fábrica de Software");
  expect(host.querySelector("#pt-name")).not.toBeNull();
  const nextBrand = deferred<Record<string, unknown>>();
  m.brand.mockReturnValueOnce(nextBrand.promise);
  m.workspaceId = "88888888-8888-4888-8888-888888888888";
  const nextService = "99999999-9999-4999-8999-999999999999";
  m.services = [{ id: nextService, name: "Fábrica de Software" }];
  await act(async () => render());
  await settle();
  expect(host.querySelector("#pt-name")).toBeNull();
  expect(host.querySelector('[data-testid="starter-design"]')).toBeNull();
  const factory = [...host.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === "Fábrica de Software",
  )!;
  expect(factory.disabled).toBe(true);
  nextBrand.resolve({
    workspacePrimaryColor: "#754C38",
    workspaceLogoUrl: "https://example.test/new-workspace.svg",
    legalEntities: [],
  });
  await settle();
  await click("Fábrica de Software");
  await click("Salvar modelo");
  const data = m.save.mock.calls[0][0].data;
  expect(data.services).toEqual([nextService]);
  expect(data.design_json.brandKit.logoUrl).toBe("https://example.test/new-workspace.svg");
  expect(JSON.stringify(data)).not.toContain(FACTORY);
  expect(JSON.stringify(data)).not.toContain("https://example.test/workspace-logo.svg");
});

it("changing actor in the same workspace never reuses the old model catalogue", async () => {
  m.templates = [
    storedTemplate("55555555-5555-4555-8555-555555555555", "Modelo privado do ator anterior"),
  ];
  await act(async () => {
    await qc.invalidateQueries({ queryKey: ["proposal-templates-admin"] });
  });
  await settle();
  expect(host.textContent).toContain("Modelo privado do ator anterior");
  const nextList = deferred<Record<string, unknown>[]>();
  m.list.mockReturnValueOnce(nextList.promise);
  m.userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  m.templates = [];
  await act(async () => render());
  await settle();
  expect(host.textContent).not.toContain("Modelo privado do ator anterior");
  expect(host.querySelector("#pt-name")).toBeNull();
  nextList.resolve([]);
  await settle();
  await click("Outsourcing");
  await click("Salvar modelo");
  expect(m.save.mock.calls[0][0].data.id).toBeNull();
  expect(m.save.mock.calls[0][0].data.contract_template_id).toBeNull();
});

it("an old save response cannot take over a new workspace draft", async () => {
  const pending = deferred<{ id: string }>();
  m.save.mockReturnValueOnce(pending.promise);
  await click("Fábrica de Software");
  await click("Salvar modelo");
  m.workspaceId = "88888888-8888-4888-8888-888888888888";
  await act(async () => render());
  await settle();
  await click("Outsourcing");
  pending.resolve({ id: "99999999-9999-4999-8999-999999999999" });
  await settle();
  expect(host.querySelector<HTMLInputElement>("#pt-name")?.value).toBe(
    "[Venda/OUT/Alocação de Profissionais]",
  );
  expect(m.success).not.toHaveBeenCalled();
  await click("Salvar modelo");
  expect(m.save.mock.calls[1][0].data.id).toBeNull();
});

it.each(["duplicate", "delete"] as const)(
  "an old %s response is not applied to another actor",
  async (operation) => {
    const old = storedTemplate("55555555-5555-4555-8555-555555555555", "Modelo anterior");
    m.templates = [old];
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ["proposal-templates-admin"] });
    });
    await settle();
    const pending = deferred<unknown>();
    if (operation === "duplicate") m.duplicate.mockReturnValueOnce(pending.promise);
    else m.del.mockReturnValueOnce(pending.promise);
    await click(`${operation === "duplicate" ? "Duplicar" : "Excluir"} Modelo anterior`);
    expect(operation === "duplicate" ? m.duplicate : m.del).toHaveBeenCalledOnce();
    m.userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    m.templates = [storedTemplate("77777777-7777-4777-8777-777777777777", "Modelo do novo ator")];
    await act(async () => render());
    await settle();
    pending.resolve(
      operation === "duplicate"
        ? storedTemplate("99999999-9999-4999-8999-999999999999", "Cópia do ator anterior")
        : { ok: true },
    );
    await settle();
    expect(host.textContent).toContain("Modelo do novo ator");
    expect(host.textContent).not.toContain("Cópia do ator anterior");
    expect(host.querySelector<HTMLInputElement>("#pt-name")?.value).toBe("Modelo do novo ator");
    expect(m.success).not.toHaveBeenCalled();
  },
);

it("a discard confirmation opened in another workspace cannot create a stale starter", async () => {
  await click("Fábrica de Software");
  await rename("Rascunho local");
  const pending = deferred<boolean>();
  m.confirm.mockReturnValueOnce(pending.promise);
  await click("Outsourcing");
  expect(m.confirm).toHaveBeenCalledOnce();
  m.workspaceId = "88888888-8888-4888-8888-888888888888";
  await act(async () => render());
  await settle();
  pending.resolve(true);
  await settle();
  expect(host.querySelector("#pt-name")).toBeNull();
  expect(m.save).not.toHaveBeenCalled();
});

it("a pending discard from an earlier A session cannot replace a new draft after A→B→A", async () => {
  const originalWorkspace = m.workspaceId;
  await click("Fábrica de Software");
  await rename("Primeiro rascunho em A");
  const pending = deferred<boolean>();
  m.confirm.mockReturnValueOnce(pending.promise);
  await click("Outsourcing");
  m.workspaceId = "88888888-8888-4888-8888-888888888888";
  await act(async () => render());
  await settle();
  m.workspaceId = originalWorkspace;
  await act(async () => render());
  await settle();
  await click("Fábrica de Software");
  await rename("Novo rascunho em A");
  pending.resolve(true);
  await settle();
  expect(host.querySelector<HTMLInputElement>("#pt-name")?.value).toBe("Novo rascunho em A");
  await click("Salvar modelo");
  expect(m.save).toHaveBeenCalledOnce();
  expect(m.save.mock.calls[0][0].data).toMatchObject({ id: null, name: "Novo rascunho em A" });
});

it("a save response from an earlier A session stays obsolete after A→B→A", async () => {
  const originalWorkspace = m.workspaceId;
  const pending = deferred<{ id: string }>();
  m.save.mockReturnValueOnce(pending.promise);
  await click("Fábrica de Software");
  await click("Salvar modelo");
  m.workspaceId = "88888888-8888-4888-8888-888888888888";
  await act(async () => render());
  await settle();
  m.workspaceId = originalWorkspace;
  await act(async () => render());
  await settle();
  await click("Outsourcing");
  pending.resolve({ id: "99999999-9999-4999-8999-999999999999" });
  await settle();
  expect(host.querySelector<HTMLInputElement>("#pt-name")?.value).toBe(
    "[Venda/OUT/Alocação de Profissionais]",
  );
  expect(m.success).not.toHaveBeenCalled();
  await click("Salvar modelo");
  expect(m.save.mock.calls[1][0].data.id).toBeNull();
});

it("a confirmation predating a view revocation does not revive after access is restored", async () => {
  await click("Fábrica de Software");
  await rename("Rascunho antes da revogação");
  const pending = deferred<boolean>();
  m.confirm.mockReturnValueOnce(pending.promise);
  await click("Outsourcing");
  m.permissions.delete("techsales.proposal_templates.view.workspace");
  await act(async () => render());
  await settle();
  expect(host.querySelector("#pt-name")).toBeNull();
  m.permissions.add("techsales.proposal_templates.view.workspace");
  await act(async () => render());
  await settle();
  await click("Fábrica de Software");
  await rename("Novo rascunho após liberação");
  pending.resolve(true);
  await settle();
  expect(host.querySelector<HTMLInputElement>("#pt-name")?.value).toBe(
    "Novo rascunho após liberação",
  );
  expect(m.save).not.toHaveBeenCalled();
});

it("revoking view removes the draft and prevents callbacks from exposing it", async () => {
  await click("Fábrica de Software");
  m.permissions.delete("techsales.proposal_templates.view.workspace");
  await act(async () => render());
  await settle();
  expect(host.querySelector("#pt-name")).toBeNull();
  expect(host.querySelector('[data-testid="starter-design"]')).toBeNull();
  expect(host.textContent).toContain("Você não tem permissão");
  expect(m.save).not.toHaveBeenCalled();
});
