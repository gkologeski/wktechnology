import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { decideSuggestions, loadLinks } from "./reconciliation-links.server";
import {
  formatAliasSummary,
  formatBatchCounts,
  formatIsoDateBr,
} from "@/components/projects/reconciliation/recon-links-labels";
import type { Db, ReconCtx } from "./reconciliation.server";

const MIGRATION_0529 = readFileSync(
  "drizzle/migrations/0529_project_link_suggestions_alias_support.sql",
  "utf8",
);

const CTX: ReconCtx = {
  workspaceId: "184b9435-0a9b-4334-9e89-8854dc883f5d",
  userId: "10000000-0000-4000-8000-000000000001",
};

function makeDecisionDb(result: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { db: { rpc } as unknown as Db, rpc };
}

describe("reconciliation links alias — migration SQL contract", () => {
  it("keeps admin + reconciliation permission guards and revokes anon/public on both RPCs", () => {
    expect(MIGRATION_0529).toContain("work_area_authorize('techprojects.reconciliation', 'view')");
    expect(MIGRATION_0529).toContain(
      "work_area_authorize('techprojects.reconciliation', 'manage')",
    );
    expect(MIGRATION_0529).toContain("project_recon_assert_admin(p_ws, false)");
    expect(MIGRATION_0529).toContain("project_recon_assert_admin(p_ws, true)");
    expect(MIGRATION_0529).toContain(
      "REVOKE ALL ON FUNCTION public.project_link_suggestion_aliases(uuid) FROM PUBLIC, anon;",
    );
    expect(MIGRATION_0529).toContain(
      "REVOKE ALL ON FUNCTION public.project_link_suggestions_decide(uuid, uuid[], text, text, boolean) FROM PUBLIC, anon;",
    );
    expect(MIGRATION_0529).not.toContain("sandbox_exec");
  });

  it("requires note >= 5 chars for alias mode, blocks real person conflict and never overwrites person_id", () => {
    expect(MIGRATION_0529).toContain("p_allow_alias boolean DEFAULT false");
    expect(MIGRATION_0529).toContain(
      "IF p_action = 'confirm' AND v_allow_alias AND length(coalesce(v_note, '')) < 5",
    );
    expect(MIGRATION_0529).toContain("AND x.person_id IS NOT NULL");
    expect(MIGRATION_0529).toContain("AND x.person_id <> s.candidate_id");
    expect(MIGRATION_0529).toContain("AND e.person_id IS NULL");
    expect(MIGRATION_0529).toContain("'confirmed_same_person_alias'");
    expect(MIGRATION_0529).toContain("INSERT INTO public.project_link_review_rows");
    expect(MIGRATION_0529).toContain("set_config('app.project_link_backfill', 'off', true)");
  });
});

describe("reconciliation links alias — server boundary and authorization", () => {
  it("links alias suggestion when active admin with permission confirms with justification", async () => {
    const { db, rpc } = makeDecisionDb({
      data: {
        confirmed: 1,
        applied: 1,
        rows_linked: 3868,
        blocked: [],
        batch_id: "b0000000-0000-4000-8000-000000000001",
      },
      error: null,
    });
    const res = await decideSuggestions(db, CTX, {
      ids: ["77233036-e5bc-46fe-aacf-681d0ead8d4e"],
      action: "confirm",
      allowAlias: true,
      note: "Mesma pessoa com conta histórica duplicada do Clockify",
    });
    expect(rpc).toHaveBeenCalledWith("project_link_suggestions_decide", {
      p_ws: CTX.workspaceId,
      p_ids: ["77233036-e5bc-46fe-aacf-681d0ead8d4e"],
      p_action: "confirm",
      p_note: "Mesma pessoa com conta histórica duplicada do Clockify",
      p_allow_alias: true,
    });
    expect(res).toMatchObject({ applied: 1, rows_linked: 3868, blocked: [] });
  });

  it("returns mixed batch result with applied valid suggestions and blocked alias list", async () => {
    const { db, rpc } = makeDecisionDb({
      data: {
        confirmed: 1,
        applied: 1,
        rows_linked: 120,
        blocked: [
          {
            id: "77233036-e5bc-46fe-aacf-681d0ead8d4e",
            reason:
              'Pessoa já ligada a outra conta. Use "Confirmar como outra conta da mesma pessoa" com justificativa.',
          },
        ],
        batch_id: "b0000000-0000-4000-8000-000000000002",
      },
      error: null,
    });
    const res = await decideSuggestions(db, CTX, {
      ids: ["11111111-1111-4111-8111-111111111111", "77233036-e5bc-46fe-aacf-681d0ead8d4e"],
      action: "confirm",
      allowAlias: false,
      note: null,
    });
    expect(rpc).toHaveBeenCalledWith(
      "project_link_suggestions_decide",
      expect.objectContaining({ p_allow_alias: false }),
    );
    expect(res.applied).toBe(1);
    expect(res.blocked).toHaveLength(1);
    expect(res.blocked?.[0]?.id).toBe("77233036-e5bc-46fe-aacf-681d0ead8d4e");
  });

  it("rejects alias confirmation when justification is missing or too short", async () => {
    const { db } = makeDecisionDb({
      data: null,
      error: {
        message:
          "Informe uma justificativa com pelo menos 5 caracteres para confirmar outra conta da mesma pessoa.",
      },
    });
    await expect(
      decideSuggestions(db, CTX, {
        ids: ["77233036-e5bc-46fe-aacf-681d0ead8d4e"],
        action: "confirm",
        allowAlias: true,
        note: "ok",
      }),
    ).rejects.toThrow("pelo menos 5 caracteres");
  });

  it("keeps real conflict blocked when account is already linked to another person", async () => {
    const { db } = makeDecisionDb({
      data: null,
      error: {
        message:
          "Um dos usuários já está ligado a outra pessoa. Desvincule antes ou recuse a sugestão.",
      },
    });
    await expect(
      decideSuggestions(db, CTX, {
        ids: ["77233036-e5bc-46fe-aacf-681d0ead8d4e"],
        action: "confirm",
        allowAlias: true,
        note: "Tentativa em conta com outra pessoa",
      }),
    ).rejects.toThrow("já está ligado a outra pessoa");
  });

  it("denies suggestion decision when user lacks reconciliation permission key", async () => {
    const { db } = makeDecisionDb({
      data: null,
      error: { message: "Sem permissão para conciliar." },
    });
    await expect(
      decideSuggestions(db, CTX, {
        ids: ["77233036-e5bc-46fe-aacf-681d0ead8d4e"],
        action: "confirm",
        allowAlias: true,
        note: "Justificativa válida",
      }),
    ).rejects.toThrow("Sem permissão");
  });

  it("denies suggestion decision when explicit deny rule applies", async () => {
    const { db } = makeDecisionDb({
      data: null,
      error: { message: "Acesso negado explicitamente para techprojects.reconciliation." },
    });
    await expect(
      decideSuggestions(db, CTX, {
        ids: ["77233036-e5bc-46fe-aacf-681d0ead8d4e"],
        action: "confirm",
        allowAlias: true,
        note: "Justificativa válida",
      }),
    ).rejects.toThrow("negado explicitamente");
  });

  it("denies suggestion decision for a foreign workspace", async () => {
    const { db } = makeDecisionDb({
      data: null,
      error: { message: "Workspace inválido." },
    });
    await expect(
      decideSuggestions(
        db,
        { ...CTX, workspaceId: "bbbbbbbb-0000-4000-8000-00000000000b" },
        {
          ids: ["77233036-e5bc-46fe-aacf-681d0ead8d4e"],
          action: "confirm",
          allowAlias: true,
          note: "Justificativa válida",
        },
      ),
    ).rejects.toThrow("Workspace inválido");
  });

  it("denies suggestion decision for an inactive workspace member", async () => {
    const { db } = makeDecisionDb({
      data: null,
      error: { message: "Apenas administradores ativos do workspace ativo." },
    });
    await expect(
      decideSuggestions(db, CTX, {
        ids: ["77233036-e5bc-46fe-aacf-681d0ead8d4e"],
        action: "confirm",
        allowAlias: true,
        note: "Justificativa válida",
      }),
    ).rejects.toThrow("administradores ativos");
  });

  it("loads alias_of_user details for person suggestions without leaking errors", async () => {
    const suggId = "77233036-e5bc-46fe-aacf-681d0ead8d4e";
    const subId = "52d5f64b-e3a3-4ada-8fd0-5d4ddfdf779c";
    const candId = "7fe5eaa7-d2f4-4556-9bcd-433cb06d5756";
    const otherId = "2ee23492-ab23-4845-bd10-efc015d39fa9";
    const rpc = vi.fn().mockImplementation(async (name: string) => {
      if (name === "project_link_people_overview") {
        return {
          data: [
            {
              user_id: subId,
              user_name: "Benjamim Mendes Junior",
              member_status: "inactive",
              entries: 3868,
              entries_with_person: 0,
              person_ids: [],
              suggestions: 1,
              linked_by_trace: 0,
            },
          ],
          error: null,
        };
      }
      if (name === "project_link_suggestion_aliases") {
        return {
          data: [
            {
              suggestion_id: suggId,
              subject_unlinked_entries: 3868,
              subject_other_person_id: null,
              subject_other_person_name: null,
              alias_user_id: otherId,
              alias_user_name: "Benjamim Mendes Junior",
              alias_member_status: "inactive",
              alias_entries: 1732,
              alias_min_date: "2022-10-10",
              alias_max_date: "2023-10-10",
              alias_users_count: 1,
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });
    const makeChain = (rows: unknown[]) => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: async () => ({ data: rows, error: null }),
          }),
        }),
        in: async () => ({ data: rows, error: null }),
      }),
    });
    const from = vi.fn().mockImplementation((table: string) => {
      if (table === "project_link_suggestions") {
        return makeChain([
          {
            id: suggId,
            kind: "person",
            provider: "erp",
            subject_id: subId,
            candidate_id: candId,
            criterion: "name_exact",
            status: "suggested",
            note: null,
            decided_at: null,
          },
        ]);
      }
      if (table === "people") {
        return makeChain([{ id: candId, full_name: "Benjamim Mendes Junior", email: null }]);
      }
      return makeChain([]);
    });
    const loaded = await loadLinks({ rpc, from } as unknown as Db, CTX);
    expect(loaded.suggestions).toHaveLength(1);
    expect(loaded.suggestions[0]?.unlinkedEntries).toBe(3868);
    expect(loaded.suggestions[0]?.aliasOfUser).toEqual({
      userId: otherId,
      userName: "Benjamim Mendes Junior",
      memberStatus: "inactive",
      entries: 1732,
      minDate: "2022-10-10",
      maxDate: "2023-10-10",
      totalAccounts: 1,
    });
  });
});

describe("reconciliation links labels helpers", () => {
  it("formats ISO dates and alias period summary in PT-BR", () => {
    expect(formatIsoDateBr("2022-10-10")).toBe("10/10/2022");
    expect(formatIsoDateBr(null)).toBeNull();
    expect(
      formatAliasSummary({
        userName: "Benjamim Mendes Junior",
        entries: 1732,
        minDate: "2022-10-10",
        maxDate: "2023-10-10",
        totalAccounts: 1,
      }),
    ).toBe("Benjamim Mendes Junior · 1.732 apontamentos · 10/10/2022 a 10/10/2023");
    expect(
      formatAliasSummary({
        userName: "Conta A",
        entries: 5,
        minDate: "2024-01-02",
        maxDate: "2024-01-02",
        totalAccounts: 3,
      }),
    ).toBe("Conta A · 5 apontamentos · 02/01/2024 · +2 outras contas");
  });

  it("omits non-numeric metadata keys from batch summary so NaN never appears", () => {
    const formatted = formatBatchCounts({
      mode: "reviewed",
      changed: 3868,
      confirmed: 1,
      rows_linked: 3868,
      blocked: 0,
    });
    expect(formatted).not.toContain("NaN");
    expect(formatted).toContain("1 confirmadas");
    expect(formatted).toContain("3.868 registros ligados");
    expect(formatted).not.toContain("bloqueadas");
  });
});
