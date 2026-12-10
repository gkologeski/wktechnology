import { beforeEach, expect, it, vi } from "vitest";
const W = "10000000-0000-4000-8000-000000000001",
  P = "20000000-0000-4000-8000-000000000001",
  C = "30000000-0000-4000-8000-000000000001",
  K = "40000000-0000-4000-8000-000000000001";
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (i: unknown) => i;
    const b: any = {
      middleware: () => b,
      inputValidator: (v: typeof validate) => {
        validate = v;
        return b;
      },
      handler: (h: any) => (a: any) => h({ ...a, data: validate(a.data) }),
    };
    return b;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: async () => W }));
import { getProjectPartyLabels } from "./party-links.functions";
function fixture({ record = true, permissions = true, hidden = false, empty = false } = {}) {
  const queries: Record<string, any> = {};
  const db = {
    rpc: vi.fn(async (fn: string) => ({
      data: fn === "work_record_access" ? record : permissions,
      error: null,
    })),
    from: vi.fn((table: string) => {
      const q: any = {};
      for (const name of ["select", "eq"]) q[name] = vi.fn(() => q);
      const data =
        table === "projects"
          ? { company_id: empty ? null : C, client_contact_id: empty ? null : K }
          : hidden
            ? null
            : table === "companies"
              ? { id: C, name: "Cliente autorizado" }
              : { id: K, first_name: "Contato", last_name: "Autorizado" };
      q.single = q.maybeSingle = vi.fn(async () => ({ data, error: null }));
      queries[table] = q;
      return q;
    }),
  };
  return {
    db,
    queries,
    run: () =>
      (getProjectPartyLabels as any)({
        data: { projectId: P },
        context: { supabase: db, userId: W },
      }),
  };
}
beforeEach(() => vi.clearAllMocks());
it("project party labels read only the current authorized references and operational names", async () => {
  const h = fixture();
  expect(await h.run()).toEqual({ company: "Cliente autorizado", contact: "Contato Autorizado" });
  expect(h.queries.projects.select).toHaveBeenCalledWith("company_id,client_contact_id");
  expect(h.queries.companies.eq).toHaveBeenCalledWith("id", C);
  expect(h.queries.contacts.eq).toHaveBeenCalledWith("id", K);
  expect(h.db.from).not.toHaveBeenCalledWith("contracts");
  expect(h.db.from).not.toHaveBeenCalledWith("financial_entries");
});
it("project party labels do not query target tables without their effective view permission", async () => {
  const h = fixture({ permissions: false });
  expect(await h.run()).toEqual({
    company: "Empresa vinculada — sem acesso ao cadastro",
    contact: "Contato vinculado — sem acesso ao cadastro",
  });
  expect(h.db.from).toHaveBeenCalledTimes(1);
});
it("project party labels respect target RLS without revealing a hidden name", async () => {
  const h = fixture({ hidden: true });
  expect(await h.run()).toEqual({
    company: "Empresa vinculada — cadastro indisponível",
    contact: "Contato vinculado — cadastro indisponível",
  });
});
it("project party labels distinguish absent references without searching unrelated records", async () => {
  const h = fixture({ empty: true });
  expect(await h.run()).toEqual({
    company: "Sem empresa vinculada",
    contact: "Sem contato vinculado",
  });
  expect(h.db.from).toHaveBeenCalledTimes(1);
});
it("project party labels stop before any table read when the authoritative project gate denies", async () => {
  const h = fixture({ record: false });
  await expect(h.run()).rejects.toThrow(/indisponível/);
  expect(h.db.from).not.toHaveBeenCalled();
});
