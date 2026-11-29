import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkedMutationClient } from "@/lib/access-control/checked-mutation-client";
import {
  recordEnrichmentJobItem,
  runEnrichmentBatch,
} from "@/lib/integrations/enrichment-engine.server";

const apolloRawRequestMock = vi.fn();
vi.mock("@/lib/integrations/apollo-gateway.server", () => ({
  apolloRawRequest: (...args: unknown[]) => apolloRawRequestMock(...args),
}));
vi.mock("@/lib/integrations/apollo-enrich.server", () => ({
  apolloPhoneWebhookUrl: () => null,
}));

type ContactRow = {
  company_id?: string | null;
  id: string;
  workspace_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  job_title: string | null;
  linkedin_url: string | null;
  company_name: string | null;
  photo_url: string | null;
  photo_source: string | null;
};

type MockEnv = {
  activeWorkspaceId: string;
  memberActive: boolean;
  permissions: Set<string>;
  deniedPermissions: Set<string>;
  readOnlyView?: boolean;
  contacts: ContactRow[];
  companies?: Array<{
    id: string;
    workspace_id: string;
    legal_name: string | null;
    name: string;
    domain: string | null;
    website: string | null;
  }>;
  failItemInsertForEntityId?: string;
  failContactUpdateForId?: string;
};

function buildMockSupabase(env: MockEnv) {
  const jobs: Array<Record<string, unknown>> = [];
  const items: Array<Record<string, unknown>> = [];
  const contactUpdates: Array<{ id: string; patch: Record<string, unknown> }> = [];
  const creditEntries: Array<Record<string, unknown>> = [];

  const hasKey = (key: string) =>
    env.memberActive && !env.deniedPermissions.has(key) && env.permissions.has(key);

  const canEnrichAction = (action: string, wsId: string) => {
    if (!env.memberActive) return false;
    if (wsId !== env.activeWorkspaceId) return false;
    if (env.readOnlyView && action !== "view") return false;
    return (
      hasKey(`techsales.prospecting_enrichment.${action}.workspace`) ||
      hasKey(`techsales.prospecting_enrichment.${action}.own`)
    );
  };

  const rawClient = {
    rpc(fn: string, params: Record<string, unknown>) {
      if (fn === "sales_area_authorize") {
        const r = String(params["r"] ?? "");
        const a = String(params["a"] ?? "");
        if (!env.memberActive) {
          return Promise.resolve({
            data: null,
            error: { code: "42501", message: "Membro inativo no workspace." },
          });
        }
        if (env.deniedPermissions.has(`${r}.${a}.workspace`)) {
          return Promise.resolve({
            data: null,
            error: { code: "42501", message: "Permissão explicitamente negada." },
          });
        }
        if (!hasKey(`${r}.${a}.workspace`) && !hasKey(`${r}.${a}.own`)) {
          return Promise.resolve({
            data: null,
            error: { code: "42501", message: "Sem permissão para esta área." },
          });
        }
        return Promise.resolve({ data: true, error: null });
      }
      if (fn === "sales_record_access") {
        const id = String(params["i"] ?? "");
        const action = String(params["a"] ?? "");
        const row = env.contacts.find((c) => c.id === id);
        if (!row || row.workspace_id !== env.activeWorkspaceId || !env.memberActive) {
          return Promise.resolve({ data: false, error: null });
        }
        if (
          env.deniedPermissions.has(`techsales.contacts.${action}.workspace`) ||
          !hasKey(`techsales.contacts.${action}.workspace`)
        ) {
          return Promise.resolve({ data: false, error: null });
        }
        return Promise.resolve({ data: true, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
    from(table: string) {
      const state: {
        op: "select" | "insert" | "update" | "delete";
        payload?: Record<string, unknown>;
        eqFilters: Record<string, unknown>;
        inFilter?: { col: string; vals: unknown[] };
        wantSingle?: boolean;
      } = { op: "select", eqFilters: {} };

      const exec = () => {
        if (table === "companies" && state.op === "select") {
          const rows = (env.companies ?? []).filter(
            (company) =>
              env.memberActive &&
              hasKey("techsales.companies.view.workspace") &&
              company.workspace_id === env.activeWorkspaceId &&
              company.workspace_id === state.eqFilters["workspace_id"] &&
              state.inFilter?.vals.includes(company.id),
          );
          return Promise.resolve({ data: rows, error: null });
        }
        if (table === "contacts") {
          if (state.op === "select") {
            let rows = env.contacts.filter((c) => c.workspace_id === env.activeWorkspaceId);
            if (state.eqFilters["workspace_id"]) {
              rows = rows.filter((c) => c.workspace_id === state.eqFilters["workspace_id"]);
            }
            if (state.inFilter?.col === "id") {
              rows = rows.filter((c) => state.inFilter?.vals.includes(c.id));
            }
            return Promise.resolve({ data: rows, error: null });
          }
          if (state.op === "update") {
            const id = String(state.eqFilters["id"] ?? "");
            if (env.failContactUpdateForId && id === env.failContactUpdateForId) {
              return Promise.resolve({
                data: null,
                error: { code: "23514", message: "Telefone fora do formato E.164." },
              });
            }
            const target = env.contacts.find(
              (c) => c.id === id && c.workspace_id === env.activeWorkspaceId,
            );
            if (!target) return Promise.resolve({ data: [], error: null });
            Object.assign(target, state.payload ?? {});
            contactUpdates.push({ id, patch: state.payload ?? {} });
            return Promise.resolve({ data: [{ id }], error: null });
          }
        }

        if (table === "enrichment_jobs") {
          if (state.op === "insert") {
            const wsId = String(state.payload?.["workspace_id"] ?? "");
            if (!canEnrichAction("create", wsId) || !canEnrichAction("view", wsId)) {
              return Promise.resolve({
                data: null,
                error: {
                  code: "42501",
                  message: 'new row violates row-level security policy for table "enrichment_jobs"',
                },
              });
            }
            const id = `00000000-0000-4000-8000-${String(jobs.length + 1).padStart(12, "0")}`;
            const row = { id, ...(state.payload ?? {}) };
            jobs.push(row);
            return Promise.resolve({ data: state.wantSingle ? row : [row], error: null });
          }
          if (state.op === "update") {
            const id = String(state.eqFilters["id"] ?? "");
            const job = jobs.find((j) => j["id"] === id);
            if (!job) return Promise.resolve({ data: [], error: null });
            const wsId = String(job["workspace_id"] ?? "");
            if (!canEnrichAction("update", wsId) || !canEnrichAction("view", wsId)) {
              return Promise.resolve({
                data: null,
                error: {
                  code: "42501",
                  message: 'new row violates row-level security policy for table "enrichment_jobs"',
                },
              });
            }
            Object.assign(job, state.payload ?? {});
            return Promise.resolve({ data: [{ id }], error: null });
          }
        }

        if (table === "enrichment_job_items") {
          if (state.op === "insert") {
            const entityId = String(state.payload?.["entity_id"] ?? "");
            if (env.failItemInsertForEntityId && entityId === env.failItemInsertForEntityId) {
              return Promise.resolve({
                data: null,
                error: {
                  code: "42501",
                  message:
                    'new row violates row-level security policy for table "enrichment_job_items"',
                },
              });
            }
            const jobId = String(state.payload?.["job_id"] ?? "");
            const parent = jobs.find((j) => j["id"] === jobId);
            const wsId = String(parent?.["workspace_id"] ?? "");
            const allowed =
              !!parent &&
              ((canEnrichAction("create", wsId) && canEnrichAction("view", wsId)) ||
                (canEnrichAction("update", wsId) && canEnrichAction("view", wsId)));
            if (!allowed) {
              return Promise.resolve({
                data: null,
                error: {
                  code: "42501",
                  message:
                    'new row violates row-level security policy for table "enrichment_job_items"',
                },
              });
            }
            const row = { id: `item-${items.length + 1}`, ...(state.payload ?? {}) };
            items.push(row);
            return Promise.resolve({ data: [row], error: null });
          }
        }

        if (table === "credit_ledger" && state.op === "insert") {
          creditEntries.push({ ...(state.payload ?? {}) });
          return Promise.resolve({ data: [{ id: "credit-1" }], error: null });
        }

        return Promise.resolve({ data: [], error: null });
      };

      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        insert(payload: Record<string, unknown>) {
          state.op = "insert";
          state.payload = payload;
          return builder;
        },
        update(payload: Record<string, unknown>) {
          state.op = "update";
          state.payload = payload;
          return builder;
        },
        eq(col: string, val: unknown) {
          state.eqFilters[col] = val;
          return builder;
        },
        in(col: string, vals: unknown[]) {
          state.inFilter = { col, vals };
          return builder;
        },
        single() {
          state.wantSingle = true;
          return builder;
        },
        then(resolveFn: (v: unknown) => unknown, rejectFn?: (e: unknown) => unknown) {
          return exec().then(resolveFn, rejectFn);
        },
      };
      return builder;
    },
  };

  const supabase = checkedMutationClient(rawClient, { server: true });
  return { supabase, rawClient, jobs, items, contactUpdates, creditEntries };
}

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONTACT_1 = "cccccccc-cccc-4ccc-8ccc-000000000001";
const CONTACT_2 = "cccccccc-cccc-4ccc-8ccc-000000000002";

const FULL_ENRICH_KEYS = [
  "techsales.prospecting_enrichment.view.workspace",
  "techsales.prospecting_enrichment.create.workspace",
  "techsales.prospecting_enrichment.update.workspace",
  "techsales.prospecting_enrichment.manage.workspace",
  "techsales.contacts.view.workspace",
  "techsales.contacts.update.workspace",
];

function makeContact(id: string, workspaceId: string, overrides?: Partial<ContactRow>): ContactRow {
  return {
    id,
    workspace_id: workspaceId,
    first_name: "Ana",
    last_name: "Silva",
    email: "ana@empresa.com.br",
    phone: null,
    job_title: null,
    linkedin_url: null,
    company_name: "Empresa Teste",
    photo_url: null,
    photo_source: null,
    ...overrides,
  };
}

describe("enrichment_job_items RLS and batch resilience", () => {
  const originalApolloKey = process.env["APOLLO_API_KEY"];

  beforeEach(() => {
    process.env["APOLLO_API_KEY"] = "test-apollo-key";
    apolloRawRequestMock.mockReset();
  });

  afterEach(() => {
    if (originalApolloKey === undefined) delete process.env["APOLLO_API_KEY"];
    else process.env["APOLLO_API_KEY"] = originalApolloKey;
  });

  it("permite gravar itens de enriquecimento e concluir o lote para membro ativo autorizado no workspace", async () => {
    apolloRawRequestMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: JSON.stringify({
        person: {
          email: "ana@empresa.com.br",
          title: "Diretora de Operações",
          linkedin_url: "https://linkedin.com/in/ana-silva",
        },
      }),
    });

    const { supabase, jobs, items, contactUpdates, creditEntries } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(),
      contacts: [makeContact(CONTACT_1, WS_A)],
    });

    const res = await runEnrichmentBatch({
      supabase: supabase as never,
      ownerId: USER_A,
      workspaceId: WS_A,
      providers: ["apollo"],
      entity: "contact",
      ids: [CONTACT_1],
      mode: "fill_empty",
      dryRun: false,
    });

    expect(res.succeeded).toBe(1);
    expect(res.failed).toBe(0);
    expect(res.creditsUsed).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0]?.["status"]).toBe("ok");
    expect(items[0]?.["entity_id"]).toBe(CONTACT_1);
    expect(contactUpdates).toHaveLength(1);
    expect(contactUpdates[0]?.patch).toMatchObject({
      job_title: "Diretora de Operações",
      linkedin_url: "https://linkedin.com/in/ana-silva",
    });
    expect(jobs[0]?.["status"]).toBe("done");
    expect(creditEntries).toHaveLength(1);
  });

  it("enriquece contato sem email ou empresa textual usando empresa vinculada sem alterar o vínculo", async () => {
    apolloRawRequestMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: JSON.stringify({ person: { title: "Diretora" } }),
    });
    const contact = makeContact(CONTACT_1, WS_A, {
      email: null,
      company_name: null,
      company_id: "company-1",
    });
    const { supabase, contactUpdates } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set([...FULL_ENRICH_KEYS, "techsales.companies.view.workspace"]),
      deniedPermissions: new Set(),
      contacts: [contact],
      companies: [
        {
          id: "company-1",
          workspace_id: WS_A,
          legal_name: "EMPRESA LTDA",
          name: "Empresa",
          domain: "empresa.com.br",
          website: null,
        },
      ],
    });
    const result = await runEnrichmentBatch({
      supabase: supabase as never,
      ownerId: USER_A,
      workspaceId: WS_A,
      providers: ["apollo"],
      entity: "contact",
      ids: [CONTACT_1],
      mode: "fill_empty",
      dryRun: false,
    });
    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(0);
    expect(apolloRawRequestMock).toHaveBeenCalledWith(
      "/api/v1/people/match",
      "test-apollo-key",
      expect.objectContaining({
        body: expect.objectContaining({
          first_name: "Ana",
          last_name: "Silva",
          organization_name: "EMPRESA LTDA",
          domain: "empresa.com.br",
        }),
      }),
    );
    expect(contactUpdates[0]?.patch).toMatchObject({ job_title: "Diretora" });
    expect(contactUpdates[0]?.patch).not.toHaveProperty("company_name");
    expect(contact.company_name).toBeNull();
    expect(contact.company_id).toBe("company-1");
  });

  it("bloqueia enriquecimento e gravação de itens quando falta a chave de permissão", async () => {
    const { supabase, items, contactUpdates } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(["techsales.prospecting_enrichment.view.workspace"]),
      deniedPermissions: new Set(),
      contacts: [makeContact(CONTACT_1, WS_A)],
    });

    await expect(
      runEnrichmentBatch({
        supabase: supabase as never,
        ownerId: USER_A,
        workspaceId: WS_A,
        providers: ["apollo"],
        entity: "contact",
        ids: [CONTACT_1],
        mode: "fill_empty",
        dryRun: false,
      }),
    ).rejects.toThrow(/row-level security policy/i);

    expect(apolloRawRequestMock).not.toHaveBeenCalled();
    expect(items).toHaveLength(0);
    expect(contactUpdates).toHaveLength(0);
  });

  it("bloqueia enriquecimento e gravação de itens quando há deny explícito na permissão", async () => {
    const { supabase, items, contactUpdates } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(["techsales.prospecting_enrichment.manage.workspace"]),
      contacts: [makeContact(CONTACT_1, WS_A)],
    });

    const res = await runEnrichmentBatch({
      supabase: supabase as never,
      ownerId: USER_A,
      workspaceId: WS_A,
      providers: ["apollo"],
      entity: "contact",
      ids: [CONTACT_1],
      mode: "fill_empty",
      dryRun: false,
    });

    expect(apolloRawRequestMock).not.toHaveBeenCalled();
    expect(res.succeeded).toBe(0);
    expect(res.failed).toBe(1);
    expect(contactUpdates).toHaveLength(0);
    expect(items).toHaveLength(1);
    expect(items[0]?.["status"]).toBe("error");
    expect(String(items[0]?.["error"])).toMatch(/negada/i);
  });

  it("impede criar lote ou gravar itens em outro workspace", async () => {
    const { supabase, items, contactUpdates } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(),
      contacts: [makeContact(CONTACT_1, WS_B)],
    });

    await expect(
      runEnrichmentBatch({
        supabase: supabase as never,
        ownerId: USER_A,
        workspaceId: WS_B,
        providers: ["apollo"],
        entity: "contact",
        ids: [CONTACT_1],
        mode: "fill_empty",
        dryRun: false,
      }),
    ).rejects.toThrow(/row-level security policy/i);

    expect(apolloRawRequestMock).not.toHaveBeenCalled();
    expect(items).toHaveLength(0);
    expect(contactUpdates).toHaveLength(0);
  });

  it("impede membro inativo de iniciar lote ou gravar itens de enriquecimento", async () => {
    const { supabase, items, contactUpdates } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: false,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(),
      contacts: [makeContact(CONTACT_1, WS_A)],
    });

    await expect(
      runEnrichmentBatch({
        supabase: supabase as never,
        ownerId: USER_A,
        workspaceId: WS_A,
        providers: ["apollo"],
        entity: "contact",
        ids: [CONTACT_1],
        mode: "fill_empty",
        dryRun: false,
      }),
    ).rejects.toThrow(/row-level security policy/i);

    expect(apolloRawRequestMock).not.toHaveBeenCalled();
    expect(items).toHaveLength(0);
    expect(contactUpdates).toHaveLength(0);
  });

  it("não aborta o lote nem deixa o job travado em running se um item falhar ao gravar", async () => {
    apolloRawRequestMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: JSON.stringify({
        person: { title: "Gerente Comercial" },
      }),
    });

    const { supabase, jobs, items } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(),
      contacts: [
        makeContact(CONTACT_1, WS_A, { email: "um@empresa.com.br" }),
        makeContact(CONTACT_2, WS_A, { email: "dois@empresa.com.br" }),
      ],
      failItemInsertForEntityId: CONTACT_1,
    });

    const res = await runEnrichmentBatch({
      supabase: supabase as never,
      ownerId: USER_A,
      workspaceId: WS_A,
      providers: ["apollo"],
      entity: "contact",
      ids: [CONTACT_1, CONTACT_2],
      mode: "fill_empty",
      dryRun: false,
    });

    expect(res.succeeded).toBe(2);
    expect(items).toHaveLength(1);
    expect(items[0]?.["entity_id"]).toBe(CONTACT_2);
    expect(jobs[0]?.["status"]).toBe("partial");
    expect(jobs[0]?.["succeeded"]).toBe(1);
    expect(jobs[0]?.["failed"]).toBe(1);
    expect(jobs[0]?.["finished_at"]).toBeTruthy();
  });

  it("conta contato encontrado sem campos novos como unchanged em vez de failed", async () => {
    apolloRawRequestMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: JSON.stringify({
        person: {
          email: "ana@empresa.com.br",
          first_name: "Ana",
          last_name: "Silva",
        },
      }),
    });

    const { supabase, jobs, contactUpdates } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(),
      contacts: [makeContact(CONTACT_1, WS_A)],
    });

    const res = await runEnrichmentBatch({
      supabase: supabase as never,
      ownerId: USER_A,
      workspaceId: WS_A,
      providers: ["apollo"],
      entity: "contact",
      ids: [CONTACT_1],
      mode: "fill_empty",
      dryRun: false,
    });

    expect(res.succeeded).toBe(0);
    expect(res.unchanged).toBe(1);
    expect(res.failed).toBe(0);
    expect(jobs[0]?.["status"]).toBe("done");
    expect(contactUpdates).toHaveLength(1);
    expect(contactUpdates[0]?.id).toBe(CONTACT_1);
    expect(typeof contactUpdates[0]?.patch["enriched_at"]).toBe("string");
  });

  it("grava enriched_at ao atualizar contato e não grava em simulação (dryRun)", async () => {
    apolloRawRequestMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: JSON.stringify({
        person: {
          email: "ana@empresa.com.br",
          title: "Head de Operações",
        },
      }),
    });

    const dryHarness = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(),
      contacts: [makeContact(CONTACT_1, WS_A)],
    });
    const dryRes = await runEnrichmentBatch({
      supabase: dryHarness.supabase as never,
      ownerId: USER_A,
      workspaceId: WS_A,
      providers: ["apollo"],
      entity: "contact",
      ids: [CONTACT_1],
      mode: "fill_empty",
      dryRun: true,
    });
    expect(dryRes.succeeded).toBe(1);
    expect(dryHarness.contactUpdates).toHaveLength(0);
    expect(dryRes.preview?.[0]?.update).not.toHaveProperty("enriched_at");

    const realHarness = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(),
      contacts: [makeContact(CONTACT_1, WS_A)],
    });
    const realRes = await runEnrichmentBatch({
      supabase: realHarness.supabase as never,
      ownerId: USER_A,
      workspaceId: WS_A,
      providers: ["apollo"],
      entity: "contact",
      ids: [CONTACT_1],
      mode: "fill_empty",
      dryRun: false,
    });
    expect(realRes.succeeded).toBe(1);
    expect(realHarness.contactUpdates).toHaveLength(1);
    expect(realHarness.contactUpdates[0]?.patch["job_title"]).toBe("Head de Operações");
    expect(typeof realHarness.contactUpdates[0]?.patch["enriched_at"]).toBe("string");
  });

  it("captura erro de recordEnrichmentJobItem sem lançar exceção quando RLS bloqueia", async () => {
    const { supabase } = buildMockSupabase({
      activeWorkspaceId: WS_A,
      memberActive: true,
      permissions: new Set(FULL_ENRICH_KEYS),
      deniedPermissions: new Set(),
      readOnlyView: true,
      contacts: [],
    });

    const result = await recordEnrichmentJobItem(supabase as never, {
      job_id: "00000000-0000-4000-8000-000000000099",
      entity_id: CONTACT_1,
      status: "ok",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/row-level security policy/i);
    }
  });

  it("migration 0499 define políticas de gravação/atualização e modo somente leitura sem liberar DELETE", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "drizzle/migrations/0499_enrichment_job_items_rls_write_policies.sql"),
      "utf8",
    );
    expect(sql).toContain("CREATE POLICY sales_create ON public.enrichment_job_items");
    expect(sql).toContain("CREATE POLICY sales_update ON public.enrichment_job_items");
    expect(sql).toContain("CREATE POLICY view_as_ro_ins ON public.enrichment_job_items");
    expect(sql).toContain("CREATE POLICY view_as_ro_upd ON public.enrichment_job_items");
    expect(sql).toContain("system.hubspot_sync");
    expect(sql).toContain("techsales.prospecting_enrichment");
    expect(sql).toContain("NOT public.is_read_only_view()");
    expect(sql).not.toMatch(/FOR\s+DELETE/i);
  });

  it("migration 0500 cria contacts.enriched_at com grants por coluna e visão shared_fields_contacts", () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        "drizzle/migrations/0500_contacts_enriched_at_column_and_backfill.sql",
      ),
      "utf8",
    );
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS enriched_at timestamptz");
    expect(sql).toContain(
      "GRANT SELECT (enriched_at), INSERT (enriched_at), UPDATE (enriched_at) ON public.contacts TO authenticated",
    );
    expect(sql).toContain("GRANT SELECT (enriched_at) ON public.contacts TO techerp_shared_fields");
    expect(sql).toContain("CREATE OR REPLACE VIEW public.shared_fields_contacts");
    expect(sql).toContain("b.enriched_at");
    expect(sql).not.toMatch(/TO\s+anon/i);
  });
});
