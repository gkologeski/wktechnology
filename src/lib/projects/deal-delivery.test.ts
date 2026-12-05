import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  PENDING_LABEL,
  SKIP_REASON_LABEL,
  deliveryHeadline,
  groupKeyFromLabel,
  groupLabel,
} from "./deal-delivery-labels";
import { loadPolicy, savePolicy } from "./deal-delivery-history.server";
import { handleDeliveryAction } from "@/lib/workflows/engine/actions-delivery.server";
import { parseActionAtDepth } from "@/lib/workflows/schemas";
import { ACTION_LABELS } from "@/lib/workflows/types";

const base = {
  deal: { id: "d", stage_type: "won" as const, closed_at: null, has_company: true, contracts: 0 },
  policy: { enabled: true, activated_at: "2026-10-20T00:00:00Z", allow_groups: true },
  job: null,
  projects: [],
};

describe("entrega do negócio — rótulos", () => {
  it("nome do grupo vira chave técnica aceita pelo banco", () => {
    expect(groupKeyFromLabel("Desenvolvimento Mobile")).toBe("desenvolvimento-mobile");
    expect(groupKeyFromLabel("Implantação – Fase 1")).toBe("implantacao-fase-1");
    expect(groupKeyFromLabel("   ")).toBe("");
    expect(groupKeyFromLabel("x".repeat(60))).toHaveLength(40);
    expect(groupKeyFromLabel("Desenvolvimento Mobile")).toMatch(/^[a-z0-9][a-z0-9_-]{0,39}$/);
  });

  it("sem grupo é entrega única", () => {
    expect(groupLabel("default")).toBe("Entrega única");
    expect(groupLabel(null)).toBe("Entrega única");
  });

  it("todas as pendências têm rótulo em PT-BR", () => {
    for (const v of Object.values(PENDING_LABEL)) expect(v.length).toBeGreaterThan(3);
  });

  it("ganho sem projeto com falha mostra perigo; com projeto mostra sucesso", () => {
    expect(deliveryHeadline({ ...base, job: { status: "failed" } as never }).tone).toBe("danger");
    expect(deliveryHeadline({ ...base, projects: [{}] as never }).tone).toBe("success");
    const disabled = deliveryHeadline({ ...base, policy: { ...base.policy, enabled: false } });
    expect(disabled.tone).toBe("neutral");
    expect(disabled.text).toContain("desligada");
    expect(SKIP_REASON_LABEL["auto_creation_retired"]).toContain("desativada");
  });
});

describe("ação de workflow ensure_deal_delivery", () => {
  const ctx = {
    entity: "deals" as const,
    entityId: "11111111-1111-1111-1111-111111111111",
    ownerId: "o",
    workspaceId: "22222222-2222-2222-2222-222222222222",
    after: null,
    before: null,
  };

  it("tem rótulo e passa no validador", () => {
    expect(ACTION_LABELS.ensure_deal_delivery).toBeTruthy();
    expect(parseActionAtDepth({ type: "ensure_deal_delivery" }, 0)).toEqual({
      type: "ensure_deal_delivery",
    });
  });

  it("envia ao banco o negócio e o workspace do run (nunca outro)", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        job_status: "done",
        results: [{ group: "default", project_id: "p1", action: "existing" }],
      },
      error: null,
    });
    const step = await handleDeliveryAction(
      { rpc } as never,
      { type: "ensure_deal_delivery" },
      ctx,
      "t",
    );
    expect(rpc).toHaveBeenCalledWith("deal_delivery_workflow_ensure", {
      p_deal: ctx.entityId,
      p_workspace: ctx.workspaceId,
    });
    expect(step?.detail).toMatchObject({ created: 0, existing: 1, project_ids: ["p1"] });
  });

  it("recusa workflows que não são de Negócios", async () => {
    const rpc = vi.fn();
    await expect(
      handleDeliveryAction(
        { rpc } as never,
        { type: "ensure_deal_delivery" },
        { ...ctx, entity: "leads" },
        "t",
      ),
    ).rejects.toThrow("Negócios");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("falha do provisionamento vira erro do passo (fica pendente no negócio)", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { job_status: "failed", error: "x" }, error: null });
    await expect(
      handleDeliveryAction({ rpc } as never, { type: "ensure_deal_delivery" }, ctx, "t"),
    ).rejects.toThrow("x");
  });

  it("ignora outros tipos de passo", async () => {
    const rpc = vi.fn();
    expect(
      await handleDeliveryAction({ rpc } as never, { type: "wait", minutes: 1 } as never, ctx, "t"),
    ).toBeNull();
  });

  it("registra o passo como ignorado quando a criação automática foi desativada", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        job_status: "skipped",
        reason: "auto_creation_retired",
        results: [],
      },
      error: null,
    });
    const step = await handleDeliveryAction(
      { rpc } as never,
      { type: "ensure_deal_delivery" },
      ctx,
      "t",
    );
    expect(step?.ok).toBe(true);
    expect(step?.detail).toMatchObject({
      status: "skipped",
      skipped: "auto_creation_retired",
      created: 0,
      existing: 0,
      project_ids: [],
    });
  });
});

describe("política de entrega — criação automática desativada e autorização", () => {
  const WS = "184b9435-0a9b-4334-9e89-8854dc883f5d";
  const FOREIGN_WS = "bbbbbbbb-0000-4000-8000-000000000001";
  const baseInput = {
    enabled: false,
    allowGroups: true,
    origins: { user: false, system: false, workflow: false, import: false },
    creatorId: null,
    defaultOwnerId: null,
    resetActivation: false,
  };

  it("recusa reativação da criação automática antes mesmo de chamar o banco", async () => {
    const rpc = vi.fn();
    const db = { rpc } as unknown as SupabaseClient<Database>;
    await expect(
      savePolicy(db, { workspaceId: WS }, { ...baseInput, enabled: true }),
    ).rejects.toThrow(/desativada/i);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("delivery policy permits an authorized active workspace admin saving with enabled false", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { policy: { enabled: false }, worker: {}, jobs: {}, projects: {}, reviews_open: 0 },
      error: null,
    });
    const db = { rpc } as unknown as SupabaseClient<Database>;
    const res = await savePolicy(db, { workspaceId: WS }, baseInput);
    expect(res.policy?.enabled).toBe(false);
    expect(rpc).toHaveBeenCalledWith(
      "deal_delivery_policy_save",
      expect.objectContaining({
        p_ws: WS,
        p_enabled: false,
        p_reset_activation: false,
      }),
    );
  });

  it("delivery policy rejects a caller missing techprojects.delivery permission", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "Sem permissão para techprojects.delivery.manage." },
    });
    const db = { rpc } as unknown as SupabaseClient<Database>;
    await expect(savePolicy(db, { workspaceId: WS }, baseInput)).rejects.toThrow(/Sem permissão/);
  });

  it("delivery policy respects explicit deny over granted sets", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "Acesso negado explicitamente (deny) em techprojects.delivery." },
    });
    const db = { rpc } as unknown as SupabaseClient<Database>;
    await expect(loadPolicy(db, { workspaceId: WS })).rejects.toThrow(/deny|negado/i);
  });

  it("delivery policy rejects a foreign workspace", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "Workspace inválido." },
    });
    const db = { rpc } as unknown as SupabaseClient<Database>;
    await expect(savePolicy(db, { workspaceId: FOREIGN_WS }, baseInput)).rejects.toThrow(
      /Workspace inválido/,
    );
  });

  it("delivery policy rejects an inactive workspace member", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "Membro inativo no workspace." },
    });
    const db = { rpc } as unknown as SupabaseClient<Database>;
    await expect(loadPolicy(db, { workspaceId: WS })).rejects.toThrow(/inativo/i);
  });

  it("migração 0535 remove enfileiramento em negócio ganho, bloqueia origens automáticas e preserva vínculo manual e revisões", () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        "drizzle/migrations/0535_retire_auto_project_creation_on_won_deals.sql",
      ),
      "utf8",
    );
    expect(sql).toContain("UPDATE public.deal_delivery_policies");
    expect(sql).toContain("SET enabled = false");
    expect(sql).toContain("skip_reason = 'auto_creation_retired'");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.deal_delivery_on_deal_change()");
    expect(sql).not.toContain("INSERT INTO public.deal_delivery_jobs");
    expect(sql).toContain("review_deal_left_won");
    expect(sql).toContain("review_company_changed");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.deal_delivery_process_job");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.deal_delivery_workflow_ensure");
    expect(sql).toContain("IF coalesce(p_origin, '') NOT IN ('manual', 'history') THEN");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.deal_delivery_policy_save");
    expect(sql).toContain("work_area_authorize('techprojects.delivery','manage')");
    expect(sql).toContain("project_recon_assert_admin(p_ws, true)");
    expect(sql).toContain("IF coalesce(p_enabled, false) THEN");
  });
});
