import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  storageFrom: vi.fn(),
  upload: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: m.rpc, from: m.from, storage: { from: m.storageFrom } },
}));
vi.mock("./service.server", () => ({ BUCKET: "role-profile-files" }));

import { sha256 } from "@/lib/import/document-source";
import { LinkError, publicSubmit, publicView } from "./public-link.server";

const TOKEN = "a".repeat(43);
const WORKSPACE = "10000000-0000-0000-0000-000000000001";
const OTHER_WORKSPACE = "10000000-0000-0000-0000-000000000002";
const PROFILE = "20000000-0000-0000-0000-000000000001";
const LINK = "30000000-0000-0000-0000-000000000001";
const RESPONSE = "40000000-0000-0000-0000-000000000001";

type Row = Record<string, unknown>;

async function fixture() {
  // The RPC fixture represents its stored capability decision. The real helpers,
  // hash, allowlist and query filters run; this suite does not certify SQL itself.
  const tokenHash = await sha256(TOKEN);
  const link: Row = {
    link_id: LINK,
    profile_id: PROFILE,
    workspace_id: WORKSPACE,
    allowed_fields: ["role.team", "hunting.fee_value"],
    expires_at: "2027-01-01T00:00:00Z",
    reason: null,
  };
  const profile: Row = {
    id: PROFILE,
    workspace_id: WORKSPACE,
    title: "Perfil de teste",
    quantity: 1,
    modality: "outsourcing",
    priority: "normal",
    seniority: "senior",
    data: { role: { team: "Equipe atual" }, hunting: { fee_value: 25, fee_terms: "SEGREDO" } },
    status: "draft",
    archived_at: null,
    revision: 3,
    assigned_to: null,
    deal_id: "50000000-0000-0000-0000-000000000001",
  };
  const writes: { table: string; method: string; values: unknown }[] = [];
  const queries: { table: string; filters: [string, unknown][] }[] = [];
  m.rpc.mockImplementation(async (name: string, args: { _hash: string; _write: boolean }) => {
    expect(name).toBe("role_profile_link_consume");
    return {
      data: args._hash === tokenHash ? [link] : [{ reason: "not_found" }],
      error: null,
    };
  });
  m.from.mockImplementation((table: string) => {
    const filters: [string, unknown][] = [];
    queries.push({ table, filters });
    const builder = {
      select: () => builder,
      eq: (key: string, value: unknown) => {
        filters.push([key, value]);
        return builder;
      },
      maybeSingle: async () => {
        const row = table === "deal_role_profiles" ? profile : { id: WORKSPACE, name: "WK teste" };
        return {
          data: filters.every(([key, value]) => row[key] === value) ? row : null,
          error: null,
        };
      },
      insert: (values: unknown) => {
        writes.push({ table, method: "insert", values });
        return builder;
      },
      update: (values: unknown) => {
        writes.push({ table, method: "update", values });
        return builder;
      },
      single: async () => ({ data: { id: RESPONSE }, error: null }),
      then: (resolve: (value: { data: null; error: null }) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(resolve),
    };
    return builder;
  });
  m.upload.mockResolvedValue({ error: null });
  m.storageFrom.mockReturnValue({ upload: m.upload });
  return { link, profile, writes, queries, tokenHash };
}

beforeEach(() => vi.resetAllMocks());

it("public role profile allows the stored token capability without exposing internal fields", async () => {
  const f = await fixture();
  const result = await publicView(TOKEN);
  expect(result.workspaceName).toBe("WK teste");
  expect(result.view.fields).toEqual([
    { key: "role.team", label: "Equipe", value: "Equipe atual" },
  ]);
  expect(JSON.stringify(result)).not.toMatch(/SEGREDO|fee_value|fee_terms/);
  expect(m.rpc).toHaveBeenLastCalledWith("role_profile_link_consume", {
    _hash: f.tokenHash,
    _write: false,
  });
  expect(f.tokenHash).not.toBe(TOKEN);

  await expect(
    publicSubmit(TOKEN, { changes: { "role.team": "Equipe proposta" }, confirm: true }),
  ).resolves.toEqual({ ok: true });
  expect(m.rpc).toHaveBeenLastCalledWith("role_profile_link_consume", {
    _hash: f.tokenHash,
    _write: true,
  });
  expect(f.writes).toEqual([
    {
      table: "deal_role_profile_client_proposals",
      method: "insert",
      values: {
        profile_id: PROFILE,
        workspace_id: WORKSPACE,
        link_id: LINK,
        base_revision: 3,
        payload: { "role.team": "Equipe proposta" },
        confirmed: true,
      },
    },
    {
      table: "deal_role_profile_events",
      method: "insert",
      values: expect.objectContaining({
        profile_id: PROFILE,
        workspace_id: WORKSPACE,
        kind: "client_confirmed",
        details: { proposal_id: RESPONSE, fields: ["role.team"] },
      }),
    },
  ]);
  expect(f.profile.data).toEqual({
    role: { team: "Equipe atual" },
    hunting: { fee_value: 25, fee_terms: "SEGREDO" },
  });
});

it("public role profile rejects a missing malformed or unknown token before privileged reads", async () => {
  const f = await fixture();
  for (const token of ["", "invalid", "b".repeat(43)]) {
    await expect(publicView(token)).rejects.toMatchObject({ status: 404 });
    await expect(publicSubmit(token, { changes: {}, confirm: false })).rejects.toMatchObject({
      status: 404,
    });
  }
  expect(m.from).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
  expect(m.storageFrom).not.toHaveBeenCalled();
});

it("public role profile rejects a revoked token for both reading and submission", async () => {
  const f = await fixture();
  f.link.reason = "revoked";
  await expect(publicView(TOKEN)).rejects.toMatchObject({ status: 410 });
  await expect(publicSubmit(TOKEN, { changes: {}, confirm: true })).rejects.toMatchObject({
    status: 410,
  });
  expect(m.from).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
  expect(m.upload).not.toHaveBeenCalled();
});

it("public role profile rejects a profile outside the token workspace before any effect", async () => {
  const f = await fixture();
  f.profile.workspace_id = OTHER_WORKSPACE;
  await expect(publicView(TOKEN)).rejects.toMatchObject({ status: 404 });
  await expect(
    publicSubmit(TOKEN, {
      changes: { "role.team": "Alteração indevida" },
      confirm: true,
      attachment: { filename: "teste.pdf", base64: btoa("%PDF-1.4 fixture") },
    }),
  ).rejects.toMatchObject({ status: 404 });
  expect(f.queries.filter((q) => q.table === "deal_role_profiles")).toHaveLength(2);
  for (const q of f.queries)
    expect(q.filters).toEqual([
      ["id", PROFILE],
      ["workspace_id", WORKSPACE],
    ]);
  expect(f.writes).toEqual([]);
  expect(m.storageFrom).not.toHaveBeenCalled();
});

it("public role profile rejects an expired inactive capability without reading profile data", async () => {
  const f = await fixture();
  f.link.reason = "expired";
  await expect(publicView(TOKEN)).rejects.toMatchObject({ status: 410 });
  await expect(publicSubmit(TOKEN, { changes: {}, confirm: false })).rejects.toMatchObject({
    status: 410,
  });
  expect(m.from).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
  expect(m.upload).not.toHaveBeenCalled();
});

it("public role profile rejects an archived profile and an incomplete token scope", async () => {
  const f = await fixture();
  f.profile.archived_at = "2026-12-01T00:00:00Z";
  await expect(publicView(TOKEN)).rejects.toBeInstanceOf(LinkError);
  await expect(publicSubmit(TOKEN, { changes: {}, confirm: false })).rejects.toMatchObject({
    status: 404,
  });
  m.from.mockClear();
  f.link.workspace_id = null;
  await expect(publicView(TOKEN)).rejects.toBeInstanceOf(LinkError);
  await expect(publicSubmit(TOKEN, { changes: {}, confirm: false })).rejects.toBeInstanceOf(
    LinkError,
  );
  expect(m.from).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
});

it("public role profile rejects mass assignment before recording a client response", async () => {
  const f = await fixture();
  await expect(
    publicSubmit(TOKEN, { changes: { "hunting.fee_value": 1 }, confirm: false }),
  ).rejects.toMatchObject({ status: 400 });
  expect(f.writes).toEqual([]);
  expect(m.upload).not.toHaveBeenCalled();
});
