import { describe, it, expect } from "vitest";
import {
  buildScopeMatrixRows,
  effectiveScope,
  groupRowsByResource,
  keysForResourceSelection,
  keysForSelection,
  MIXED_LABEL,
  MIXED_VALUE,
  resourceSelectValue,
  resolveScopeForRow,
  scopeSelectLabel,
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

describe("permissão em massa por recurso", () => {
  const resourceCatalog: ScopePermissionRow[] = [
    perm("techsales", "quotes", "view", "own"),
    perm("techsales", "quotes", "view", "team"),
    perm("techsales", "quotes", "view", "workspace"),
    perm("techsales", "quotes", "create", "own"),
    perm("techsales", "quotes", "create", "workspace"),
    perm("techsales", "quotes", "update", "own"),
    perm("techsales", "quotes", "update", "workspace"),
    perm("techsales", "quotes", "delete", "own"),
    perm("techsales", "quotes", "delete", "team"),
    perm("techsales", "quotes", "delete", "workspace"),
    perm("techsales", "quotes", "export", "workspace"),
    perm("techsales", "quotes", "approve", "team"),
    perm("techsales", "quotes", "approve", "workspace"),
    perm("techsales", "deals", "view", "own"),
    perm("techsales", "deals", "view", "workspace"),
  ];

  const allRows = buildScopeMatrixRows(resourceCatalog);
  const groups = groupRowsByResource(allRows);
  const quotesGroup = groups.find((g) => g.resource === "quotes")!;

  it("agrupa linhas por (módulo, recurso) preservando ordem e opções disponíveis", () => {
    expect(groups.map((g) => g.id)).toEqual(["techsales.deals", "techsales.quotes"]);
    expect(quotesGroup.rows.map((r) => r.action)).toEqual([
      "view",
      "create",
      "update",
      "delete",
      "approve",
      "export",
    ]);
    expect(quotesGroup.options).toEqual(["workspace", "team", "own"]);
  });

  it("Todos (workspace) aplica workspace nas ações escopáveis e preserva escopo fixo de Criar e Exportar", () => {
    const { grant, revoke } = keysForResourceSelection(quotesGroup.rows, "workspace");
    expect(grant.sort()).toEqual([
      "techsales.quotes.approve.workspace",
      "techsales.quotes.create.own",
      "techsales.quotes.delete.workspace",
      "techsales.quotes.export.workspace",
      "techsales.quotes.update.workspace",
      "techsales.quotes.view.workspace",
    ]);
    expect(revoke).toContain("techsales.quotes.view.own");
    expect(revoke).toContain("techsales.quotes.view.team");
    expect(revoke).toContain("techsales.quotes.create.workspace");
    expect(revoke).not.toContain("techsales.quotes.create.own");
    expect(resourceSelectValue(quotesGroup.rows, new Set(grant))).toBe("workspace");
  });

  it("fallback usa o maior escopo disponível abaixo do escolhido quando a ação não oferece o escopo", () => {
    const updateRow = quotesGroup.rows.find((r) => r.action === "update")!;
    const approveRow = quotesGroup.rows.find((r) => r.action === "approve")!;
    const exportRow = quotesGroup.rows.find((r) => r.action === "export")!;

    // update tem [workspace, own]: ao pedir team, cai para own
    expect(resolveScopeForRow(updateRow, "team")).toBe("own");
    // approve tem [workspace, team]: ao pedir own, não eleva para team (fica null)
    expect(resolveScopeForRow(approveRow, "own")).toBeNull();
    // export tem lockedScope = workspace: preserva o escopo fixo
    expect(resolveScopeForRow(exportRow, "own")).toBe("workspace");

    const teamRes = keysForResourceSelection(quotesGroup.rows, "team");
    expect(teamRes.grant).toContain("techsales.quotes.view.team");
    expect(teamRes.grant).toContain("techsales.quotes.update.own");
    expect(teamRes.grant).toContain("techsales.quotes.approve.team");
    expect(teamRes.grant).toContain("techsales.quotes.create.own");
    expect(teamRes.grant).toContain("techsales.quotes.export.workspace");
    expect(resourceSelectValue(quotesGroup.rows, new Set(teamRes.grant))).toBe("team");
  });

  it("Nenhuma (null) revoga todas as chaves do recurso", () => {
    const { grant, revoke } = keysForResourceSelection(quotesGroup.rows, null);
    expect(grant).toEqual([]);
    expect(revoke).toHaveLength(13);
    expect(resourceSelectValue(quotesGroup.rows, new Set())).toBe(NONE_VALUE);
  });

  it("retorna Misto quando as ações do recurso estão em estados diferentes", () => {
    const mixed = new Set(["techsales.quotes.view.workspace", "techsales.quotes.update.own"]);
    expect(resourceSelectValue(quotesGroup.rows, mixed)).toBe(MIXED_VALUE);
    expect(scopeSelectLabel(MIXED_VALUE)).toBe(MIXED_LABEL);
  });

  it("funciona também para recursos sem Acesso total (manage)", () => {
    const dealsGroup = groups.find((g) => g.resource === "deals")!;
    expect(dealsGroup.rows.some((r) => r.action === "manage")).toBe(false);
    const { grant } = keysForResourceSelection(dealsGroup.rows, "workspace");
    expect(grant).toEqual(["techsales.deals.view.workspace"]);
    expect(resourceSelectValue(dealsGroup.rows, new Set(grant))).toBe("workspace");
  });
});
