import { describe, it, expect } from "vitest";
import {
  buildActionMatrix,
  resolveResources,
  scopeLabel,
  type PermissionCatalogRow,
} from "./action-matrix";

const catalog: PermissionCatalogRow[] = [
  {
    key: "techsales.deals.view.own",
    module: "techsales",
    resource: "deals",
    action: "view",
    scope: "own",
    label_pt: "Ver próprios negócios",
  },
  {
    key: "techsales.deals.view.team",
    module: "techsales",
    resource: "deals",
    action: "view",
    scope: "team",
    label_pt: "Ver negócios da equipe",
  },
  {
    key: "techsales.deals.view.workspace",
    module: "techsales",
    resource: "deals",
    action: "view",
    scope: "workspace",
    label_pt: "Ver todos os negócios",
  },
  {
    key: "techsales.deals.create.own",
    module: "techsales",
    resource: "deals",
    action: "create",
    scope: "own",
    label_pt: "Criar negócios",
  },
  {
    key: "techsales.deals.approve.team",
    module: "techsales",
    resource: "deals",
    action: "approve",
    scope: "team",
    label_pt: "Aprovar descontos",
  },
];

describe("resolveResources", () => {
  it("usa o catálogo quando a chave existe", () => {
    expect(resolveResources(["techsales.deals.view.workspace"], catalog)).toEqual([
      "techsales.deals",
    ]);
  });

  it("faz parse tolerante de chaves sem escopo", () => {
    expect(resolveResources(["techsales.prospecting_search.view"], catalog)).toEqual([
      "techsales.prospecting_search",
    ]);
  });
});

describe("buildActionMatrix", () => {
  it("mantém a associação e a conciliação posteriores separadas da edição comum", () => {
    for (const [module, resource, action, label] of [
      ["techservice", "services", "associate_contract", "Associar contrato posteriormente"],
      ["techfinance", "entries", "reconcile_contract", "Conciliar lançamento com contrato"],
    ]) {
      const ordinary = `${module}.${resource}.update.workspace`;
      const exceptional = `${module}.${resource}.${action}.workspace`;
      const rows = buildActionMatrix(
        [`${module}.${resource}`],
        [
          {
            key: ordinary,
            module,
            resource,
            action: "update",
            scope: "workspace",
            label_pt: "Editar",
          },
          {
            key: exceptional,
            module,
            resource,
            action: "update",
            scope: "workspace",
            label_pt: label,
          },
        ],
        new Set([ordinary]),
      );
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.action === action)).toMatchObject({
        label,
        effectiveScope: null,
        grantedKey: null,
      });
      expect(rows.find((row) => row.action === "update")?.grantedKey).toBe(ordinary);
    }
  });
  it("separa as autorizações de entradas avulsas da criação comum sem concedê-las", () => {
    const specials = [
      ["techsales", "proposals", "create_without_quote", "Criar proposta sem cotação"],
      [
        "techcontracts",
        "contract_drafts",
        "create_without_proposal",
        "Preparar minuta sem proposta",
      ],
      [
        "techcontracts",
        "contracts",
        "create_without_origin",
        "Criar contrato sem etapas anteriores",
      ],
      ["techservice", "services", "create_without_contract", "Criar serviço sem contrato"],
    ];
    for (const [module, resource, action, label] of specials) {
      const ordinaryKey = `${module}.${resource}.create.own`;
      const specialKey = `${module}.${resource}.${action}.workspace`;
      const rows = buildActionMatrix(
        [`${module}.${resource}`],
        [
          { key: ordinaryKey, module, resource, action: "create", scope: "own", label_pt: "Criar" },
          {
            key: specialKey,
            module,
            resource,
            action: "create",
            scope: "workspace",
            label_pt: label,
          },
        ],
        new Set([ordinaryKey]),
      );
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.action === action)).toMatchObject({
        label,
        effectiveScope: null,
        grantedKey: null,
      });
      expect(rows.find((row) => row.action === "create")?.effectiveScope).toBe("own");
    }
  });
  it("não confunde editar serviço com autorizar seu início sem contrato", () => {
    const ordinary: PermissionCatalogRow = {
      key: "techservice.services.update.workspace",
      module: "techservice",
      resource: "services",
      action: "update",
      scope: "workspace",
      label_pt: "Editar serviço",
    };
    const special: PermissionCatalogRow = {
      ...ordinary,
      key: "techservice.services.start_without_contract.workspace",
      action: "manage",
      label_pt: "Iniciar execução sem contrato",
    };
    const rows = buildActionMatrix(
      ["techservice.services"],
      [ordinary, special],
      new Set([ordinary.key]),
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.action === "update")?.grantedKey).toBe(ordinary.key);
    expect(rows.find((row) => row.action === "start_without_contract")).toMatchObject({
      label: "Iniciar execução sem contrato",
      effectiveScope: null,
      grantedKey: null,
    });
  });
  it("retorna vazio quando o recurso não existe no catálogo", () => {
    expect(buildActionMatrix(["techsales.unknown"], catalog, new Set())).toEqual([]);
  });

  it("marca sem acesso quando nenhuma chave foi concedida", () => {
    const rows = buildActionMatrix(["techsales.deals"], catalog, new Set());
    expect(rows.map((r) => r.label)).toEqual(["Exibir", "Criar", "Aprovar"]);
    expect(rows.every((r) => r.effectiveScope === null)).toBe(true);
    expect(scopeLabel(rows[0].effectiveScope)).toBe("Sem acesso");
  });

  it("prevalece o escopo mais amplo concedido", () => {
    const rows = buildActionMatrix(
      ["techsales.deals"],
      catalog,
      new Set(["techsales.deals.view.own", "techsales.deals.view.workspace"]),
    );
    const view = rows.find((r) => r.action === "view")!;
    expect(view.effectiveScope).toBe("workspace");
    expect(scopeLabel(view.effectiveScope)).toBe("Todos os registros");
  });

  it("oculta ações inexistentes no catálogo do recurso", () => {
    const rows = buildActionMatrix(["techsales.deals"], catalog, new Set());
    expect(rows.some((r) => r.action === "delete")).toBe(false);
  });
});
