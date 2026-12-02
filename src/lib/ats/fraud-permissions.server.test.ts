import { expect, it, vi } from "vitest";
import { fraudHandlerClient } from "../../../tests/fixtures/fraud-handler-client";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const chain = {
      middleware: () => chain,
      inputValidator: () => chain,
      handler: (fn: unknown) => fn,
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { scanCandidateFraud, listCandidateFlags, resolveCandidateFlag } from "./fraud.functions";

type Fixture = ReturnType<typeof fraudHandlerClient>;
type Handler = (args: {
  context: { userId: string; supabase: Fixture["client"] };
  data?: unknown;
}) => Promise<unknown>;
const call = (fn: unknown, fixture: Fixture, data?: unknown) =>
  (fn as Handler)({ context: { userId: "actor", supabase: fixture.client }, data });
const deniedCalls = async (f: Fixture) => {
  await expect(call(scanCandidateFraud, f)).rejects.toThrow();
  await expect(call(listCandidateFlags, f)).rejects.toThrow();
  await expect(call(resolveCandidateFlag, f, { id: "own-flag" })).rejects.toThrow();
  expect(f.state.queries).toEqual([]);
};

it("fraud handlers allow an active authorized member through real access helpers and candidate RPC", async () => {
  const f = fraudHandlerClient();
  expect(await call(listCandidateFlags, f)).toHaveLength(3);
  expect(await call(resolveCandidateFlag, f, { id: "own-flag" })).toEqual({ ok: true });
  expect(f.state.rows.ats_candidate_flags.find((r) => r.id === "own-flag")?.resolved).toBe(true);
  expect(f.state.rpcCalls).toContainEqual({
    name: "hr_record_access",
    args: { _resource: "candidates", _action: "view", _id: "candidate-a" },
  });
  expect(await call(scanCandidateFraud, f)).toEqual({ flags_created: 2 });
});

it("fraud handlers reject missing fraud keys before reading candidates or flags", async () => {
  const f = fraudHandlerClient();
  for (const key of f.state.grants)
    if (key.startsWith("techhire.fraud_flags.")) f.state.grants.delete(key);
  await deniedCalls(f);
});

it("fraud handlers honor explicit deny despite matching workspace grants", async () => {
  const f = fraudHandlerClient();
  for (const key of f.state.grants)
    if (key.startsWith("techhire.fraud_flags.")) f.state.denies.add(key);
  await deniedCalls(f);
});

it("fraud handlers isolate another workspace's flags and candidates", async () => {
  const f = fraudHandlerClient();
  await expect(call(resolveCandidateFlag, f, { id: "foreign-flag" })).rejects.toThrow();
  const flags = (await call(listCandidateFlags, f)) as Array<{ id: string }>;
  expect(flags.map((r) => r.id)).not.toContain("foreign-flag");
  await call(scanCandidateFraud, f);
  expect(f.state.rows.ats_candidate_flags.find((r) => r.id === "foreign-flag")).toMatchObject({
    workspace_id: "foreign",
    candidate_id: "foreign-candidate",
  });
  expect(
    f.state.queries
      .filter((q) => q.table === "ats_candidates")
      .every((q) =>
        q.filters.some((filter) => filter.field === "workspace_id" && filter.value === "workspace"),
      ),
  ).toBe(true);
});

it("fraud handlers reject inactive membership even while the same keys remain granted", async () => {
  const f = fraudHandlerClient();
  f.state.active = false;
  await deniedCalls(f);
});

it("fraud scan requires workspace view create delete and candidate visibility before candidate reads", async () => {
  for (const key of [
    "techhire.fraud_flags.view.workspace",
    "techhire.fraud_flags.create.workspace",
    "techhire.fraud_flags.delete.workspace",
    "techhire.candidates.view.workspace",
  ]) {
    const f = fraudHandlerClient();
    f.state.grants.delete(key);
    f.state.grants.add(key.replace(".workspace", ".own"));
    await expect(call(scanCandidateFraud, f)).rejects.toThrow();
    expect(f.state.queries).toEqual([]);
  }
});

it("fraud scan cleans only recalculated candidate IDs and preserves manual and unscanned flags", async () => {
  const f = fraudHandlerClient();
  await call(scanCandidateFraud, f);
  const remaining = f.state.rows.ats_candidate_flags.map((r) => r.id);
  expect(remaining).toContain("manual-flag");
  expect(remaining).toContain("unscanned-flag");
  expect(remaining).toContain("foreign-flag");
  expect(remaining).not.toContain("own-flag");
  expect(remaining).not.toContain("peer-flag");
  const cleanup = f.state.queries.find((q) => q.action === "delete");
  expect(cleanup?.filters).toContainEqual({
    field: "candidate_id",
    kind: "in",
    value: ["candidate-a", "candidate-b"],
  });
  expect(cleanup?.filters).toContainEqual({ field: "kind", kind: "neq", value: "manual" });
});

it("fraud scan stops before inserting when automatic-flag cleanup fails", async () => {
  const f = fraudHandlerClient();
  f.state.deleteError = true;
  await expect(call(scanCandidateFraud, f)).rejects.toThrow("delete failed");
  expect(f.state.queries.some((q) => q.action === "insert")).toBe(false);
  expect(f.state.rows.ats_candidate_flags).toHaveLength(5);
});

it("fraud resolution never reports success when its checked update affects no row", async () => {
  const f = fraudHandlerClient();
  f.state.zeroUpdate = true;
  await expect(call(resolveCandidateFlag, f, { id: "own-flag" })).rejects.toThrow(
    "Alerta indisponível",
  );
  expect(f.state.rows.ats_candidate_flags.find((r) => r.id === "own-flag")).not.toHaveProperty(
    "resolved",
  );
});

it("fraud own scope cannot list or resolve another author's flag and cannot run a workspace scan", async () => {
  const f = fraudHandlerClient();
  for (const key of f.state.grants)
    if (key.startsWith("techhire.fraud_flags.")) f.state.grants.delete(key);
  f.state.grants.add("techhire.fraud_flags.view.own");
  f.state.grants.add("techhire.fraud_flags.update.own");
  const rows = (await call(listCandidateFlags, f)) as Array<{ id: string }>;
  expect(rows.map((r) => r.id)).toEqual(["own-flag", "manual-flag"]);
  await expect(call(resolveCandidateFlag, f, { id: "peer-flag" })).rejects.toThrow();
  await expect(call(scanCandidateFraud, f)).rejects.toThrow();
});

it("fraud resolution rechecks candidate visibility before updating its otherwise editable flag", async () => {
  const f = fraudHandlerClient();
  f.state.revokeCandidateAfterFlagRead = true;
  await expect(call(resolveCandidateFlag, f, { id: "own-flag" })).rejects.toThrow();
  expect(f.state.rpcCalls).toContainEqual({
    name: "hr_record_access",
    args: { _resource: "candidates", _action: "view", _id: "candidate-a" },
  });
  expect(f.state.queries.some((q) => q.action === "update")).toBe(false);
});
