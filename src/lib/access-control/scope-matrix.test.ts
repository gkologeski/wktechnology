import { describe, it, expect } from "vitest";
import {
  buildScopeMatrixRows,
  effectiveScope,
  keysForSelection,
  selectValue,
  prettyResource,
  describeFunctionality,
  NONE_VALUE,
  type ScopePermissionRow,
} from "./scope-matrix";

function perm(
  module: string,
  resource: string,
  action: string,
  scope: string,
  label_pt = `${action} ${resource}`,
): ScopePermissionRow {
  return {
    key: `${module}.${resource}.${action}.${scope}`,
    module,
    resource,
    action,
    scope,
    label_pt,
  };
}

const catalog: ScopePermissionRow[] = [
  perm("techsales", "activities", "view", "own"),
  perm("techsales", "activities", "view", "team"),
  perm("techsales", "activities", "view", "workspace"),
  perm("techsales", "activities", "create", "own"),
  perm("techsales", "activities", "create", "workspace"),
  perm("techsales", "activities", "export", "workspace"),
  perm("techsales", "deals", "approve", "team"),
  perm("techsales", "deals", "approve", "workspace"),
];

describe("buildScopeMatrixRows", () => {
  it("não mistura a chave avulsa com criar nem remove concessões de outra ação", () => {
    for (const [module, resource, action] of [
      ["techsales", "proposals", "create_without_quote"],
      ["techcontracts", "contract_drafts", "create_without_proposal"],
      ["techcontracts", "contracts", "create_without_origin"],
      ["techservice", "services", "create_without_contract"],
    ]) {
      const ordinary = perm(module, resource, "create", "own");
      const special = {
        ...perm(module, resource, "create", "workspace"),
        key: `${module}.${resource}.${action}.workspace`,
      };
      const result = buildScopeMatrixRows([ordinary, special]);
      const ordinaryRow = result.find((row) => row.action === "create")!;
      const specialRow = result.find((row) => row.action === action)!;
      expect(result).toHaveLength(2);
      expect(ordinaryRow.allKeys).toEqual([ordinary.key]);
      expect(specialRow.allKeys).toEqual([special.key]);
      expect(effectiveScope(specialRow, new Set([ordinary.key]))).toBeNull();
      expect(keysForSelection(specialRow, "workspace")).toEqual({
        grant: [special.key],
        revoke: [],
      });
      expect(keysForSelection(specialRow, null).revoke).toEqual([special.key]);
      expect(effectiveScope(ordinaryRow, new Set([special.key]))).toBeNull();
    }
  });
  it("altera a autorização de início operacional sem revogar a edição comum do serviço", () => {
    const ordinary = perm("techservice", "services", "update", "workspace");
    const special = {
      ...ordinary,
      key: "techservice.services.start_without_contract.workspace",
      action: "manage",
    };
    const rows = buildScopeMatrixRows([ordinary, special]);
    const start = rows.find((row) => row.action === "start_without_contract")!;
    const update = rows.find((row) => row.action === "update")!;
    expect(rows).toHaveLength(2);
    expect(effectiveScope(start, new Set([ordinary.key]))).toBeNull();
    expect(keysForSelection(start, "workspace")).toEqual({ grant: [special.key], revoke: [] });
    expect(keysForSelection(start, null).revoke).toEqual([special.key]);
    expect(update.allKeys).toEqual([ordinary.key]);
  });
  const rows = buildScopeMatrixRows(catalog);
  const byId = new Map(rows.map((r) => [r.id, r]));

  it("cria uma linha por módulo/recurso/ação", () => {
    expect(rows).toHaveLength(4);
    expect(byId.has("techsales.activities.view")).toBe(true);
  });

  it("expõe os três escopos em ações escopáveis", () => {
    expect(byId.get("techsales.activities.view")!.options).toEqual(["workspace", "team", "own"]);
    expect(byId.get("techsales.activities.view")!.lockedScope).toBeNull();
  });

  it("trava Criar em Meu(s)/Minha(s)", () => {
    const row = byId.get("techsales.activities.create")!;
    expect(row.options).toEqual(["own"]);
    expect(row.lockedScope).toBe("own");
  });

  it("trava Exportar em Todos", () => {
    const row = byId.get("techsales.activities.export")!;
    expect(row.options).toEqual(["workspace"]);
    expect(row.lockedScope).toBe("workspace");
  });

  it("mantém escolha quando só há team/workspace", () => {
    const row = byId.get("techsales.deals.approve")!;
    expect(row.options).toEqual(["workspace", "team"]);
    expect(row.lockedScope).toBeNull();
  });

  it("ordena ações na ordem canônica", () => {
    const acts = rows.filter((r) => r.resource === "activities").map((r) => r.action);
    expect(acts).toEqual(["view", "create", "export"]);
  });
});

describe("escopo efetivo e diff de chaves", () => {
  const rows = buildScopeMatrixRows(catalog);
  const view = rows.find((r) => r.id === "techsales.activities.view")!;

  it("retorna o escopo mais amplo concedido", () => {
    expect(effectiveScope(view, new Set(["techsales.activities.view.own"]))).toBe("own");
    expect(
      effectiveScope(
        view,
        new Set(["techsales.activities.view.own", "techsales.activities.view.workspace"]),
      ),
    ).toBe("workspace");
  });

  it("sem chaves concedidas → sem acesso", () => {
    expect(effectiveScope(view, new Set())).toBeNull();
    expect(selectValue(view, new Set())).toBe(NONE_VALUE);
  });

  it("selecionar um escopo concede uma chave e revoga as demais", () => {
    expect(keysForSelection(view, "team")).toEqual({
      grant: ["techsales.activities.view.team"],
      revoke: ["techsales.activities.view.own", "techsales.activities.view.workspace"],
    });
  });

  it("selecionar Nenhuma revoga tudo", () => {
    const res = keysForSelection(view, null);
    expect(res.grant).toEqual([]);
    expect(res.revoke).toHaveLength(3);
  });
});

describe("prettyResource", () => {
  it("usa rótulo PT-BR quando existe e formata o slug caso contrário", () => {
    expect(prettyResource("task_queues")).toBe("Filas de tarefas");
    expect(prettyResource("marketing.landing_pages")).toBe("Landing pages");
    expect(prettyResource("foo.bar_baz")).toBe("Bar baz");
  });
});

describe("describeFunctionality", () => {
  it("explica escopo fixo de Criar e Exportar", () => {
    expect(describeFunctionality("create", "Atividades")).toContain(
      "cadastrar novos registros de atividades",
    );
    expect(describeFunctionality("export", "Atividades")).toContain(
      "apenas o que a pessoa já consegue ver",
    );
  });
  it("avisa que Acesso total inclui registros de outros usuários", () => {
    expect(describeFunctionality("manage", "Empresas")).toContain("registros de outros usuários");
  });
  it("Editar menciona o escopo escolhido", () => {
    expect(describeFunctionality("update", "Leads")).toContain("O escopo escolhido define quais");
  });
});
