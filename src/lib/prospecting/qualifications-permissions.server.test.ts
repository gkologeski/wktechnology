import { beforeEach, expect, it, vi } from "vitest";
import { qualificationClient } from "../../../tests/fixtures/qualification-client";

const sideEffects = vi.hoisted(() => ({ score: vi.fn(), activity: vi.fn() }));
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
vi.mock("@/lib/access-control/sales-permission.middleware", () => ({
  requireSalesPermission: () => ({}),
}));
vi.mock("@/lib/scoring/icp.server", () => ({
  applyScoreContribution: sideEffects.score,
  getLeadIcpFit: async () => ({ points: 0, max: 0 }),
}));
vi.mock("@/lib/prospecting/qualification-activity.server", () => ({
  logQualificationActivity: sideEffects.activity,
}));

import {
  listQualificationsForEntity,
  saveQualification,
  setDecision,
  nurtureLead,
} from "./qualifications.functions";

type Handler = (input: {
  context: { supabase: ReturnType<typeof qualificationClient>["client"]; userId: string };
  data: unknown;
}) => Promise<unknown>;
const save = { questionnaire_id: "questionnaire", entity: "lead", entity_id: "lead", answers: {} };
const nurture = {
  lead_id: "lead",
  questionnaire_id: "questionnaire",
  qualification_id: "qualification",
  queue_id: "queue",
  answers: {},
  stage_id: "nurturing",
  pipeline_id: "pipeline",
};
const calls = [
  [listQualificationsForEntity, { entity: "lead", entity_id: "lead" }],
  [saveQualification, save],
  [setDecision, { id: "qualification", decision: "pending" }],
  [nurtureLead, nurture],
] as const;
const invoke = (fn: unknown, data: unknown, fixture: ReturnType<typeof qualificationClient>) =>
  (fn as Handler)({ context: { supabase: fixture.client, userId: "actor" }, data });

beforeEach(() => vi.clearAllMocks());

it("qualification handlers allow an active authorized owner through the real guards and checked client", async () => {
  const f = qualificationClient();
  expect(await invoke(listQualificationsForEntity, calls[0][1], f)).toHaveLength(1);
  expect(await invoke(saveQualification, save, f)).toMatchObject({ id: expect.any(String) });
  expect(await invoke(setDecision, calls[2][1], f)).toEqual({ ok: true });
  expect(await invoke(nurtureLead, nurture, f)).toEqual({
    ok: true,
    enrolled: true,
    cadence_name: "Cadência",
  });
  expect(f.state.mutations.some((m) => m.table === "prospecting_enrollments")).toBe(true);
  expect(f.state.rows.prospecting_queues[0].item_ids).toEqual([]);
  expect(f.state.rows.leads[0].status).toBe("nurturing");
  expect(f.state.rows.leads[0].stage_id).toBe("nurturing");
  expect(f.state.rows.leads[0].pipeline_id).toBe("pipeline");
  expect(
    f.state.rpcCalls.some((c) => c.name === "sales_record_access" && c.args.t === "leads"),
  ).toBe(true);
});

it("qualification handlers reject a missing key before any business write or accessory effect", async () => {
  const f = qualificationClient();
  for (const key of f.state.grants)
    if (key.startsWith("techsales.prospecting_qualifications.")) f.state.grants.delete(key);
  for (const [fn, data] of calls) await expect(invoke(fn, data, f)).rejects.toThrow();
  expect(f.state.mutations).toEqual([]);
  expect(sideEffects.score).not.toHaveBeenCalled();
  expect(sideEffects.activity).not.toHaveBeenCalled();
});

it("qualification handlers respect explicit deny despite matching own grants", async () => {
  const f = qualificationClient();
  for (const action of ["view", "create", "update"])
    f.state.denies.add(`techsales.prospecting_qualifications.${action}.own`);
  for (const [fn, data] of calls) await expect(invoke(fn, data, f)).rejects.toThrow();
  expect(f.state.mutations).toEqual([]);
  expect(sideEffects.score).not.toHaveBeenCalled();
});

it("qualification handlers reject a target in another selected workspace", async () => {
  const f = qualificationClient();
  f.state.workspace = "foreign";
  f.state.rows.profiles[0].active_workspace_id = "foreign";
  for (const [fn, data] of calls) await expect(invoke(fn, data, f)).rejects.toThrow();
  expect(f.state.mutations).toEqual([]);
  expect(sideEffects.activity).not.toHaveBeenCalled();
});

it("qualification handlers reject inactive membership even while keys remain granted", async () => {
  const f = qualificationClient();
  f.state.active = false;
  for (const [fn, data] of calls) await expect(invoke(fn, data, f)).rejects.toThrow();
  expect(f.state.mutations).toEqual([]);
  expect(sideEffects.score).not.toHaveBeenCalled();
});

it("qualification creation cannot borrow update permission and editing preserves the author", async () => {
  const f = qualificationClient();
  f.state.grants.delete("techsales.prospecting_qualifications.create.own");
  await expect(invoke(saveQualification, save, f)).rejects.toThrow();
  expect(f.state.mutations).toEqual([]);
  f.state.rows.prospecting_qualifications[0].owner_id = "peer";
  f.state.grants.add("techsales.prospecting_qualifications.view.workspace");
  f.state.grants.add("techsales.prospecting_qualifications.update.workspace");
  await invoke(saveQualification, { ...save, id: "qualification" }, f);
  expect(f.state.mutations[0].payload).not.toHaveProperty("owner_id");
  expect(f.state.rows.prospecting_qualifications[0].owner_id).toBe("peer");
});

it("qualification references cannot rebind an existing response or an unrelated survey activity", async () => {
  const f = qualificationClient();
  await expect(
    invoke(
      saveQualification,
      { ...save, id: "qualification", entity: "contact", entity_id: "contact" },
      f,
    ),
  ).rejects.toThrow("Referência");
  await expect(
    invoke(saveQualification, { ...save, activity_id: "wrong-activity", decision: "qualified" }, f),
  ).rejects.toThrow("Referência");
  expect(f.state.mutations).toEqual([]);
  expect(sideEffects.score).not.toHaveBeenCalled();
  expect(sideEffects.activity).not.toHaveBeenCalled();
});

it("qualification own scope does not expose another owner's entity or a foreign linked entity", async () => {
  const f = qualificationClient();
  await expect(
    invoke(listQualificationsForEntity, { entity: "lead", entity_id: "other-lead" }, f),
  ).rejects.toThrow();
  f.state.rows.prospecting_qualifications[0].entity_id = "foreign-lead";
  await expect(
    invoke(setDecision, { id: "qualification", decision: "qualified" }, f),
  ).rejects.toThrow();
  expect(f.state.mutations).toEqual([]);
});

it("qualification nurture checks queue and cadence permissions before changing the lead", async () => {
  for (const resource of ["techsales.prospecting_queue", "techsales.prospecting_cadences"]) {
    const f = qualificationClient();
    f.state.grants.delete(resource + ".update.own");
    f.state.grants.delete(resource + ".create.own");
    await expect(invoke(nurtureLead, nurture, f)).rejects.toThrow();
    expect(f.state.mutations).toEqual([]);
    expect(f.state.rows.leads[0]).not.toHaveProperty("status");
  }
});

it("qualification nurture rejects contact queues and non-lead pipeline references before writes", async () => {
  for (const table of ["prospecting_queues", "pipelines"]) {
    const f = qualificationClient();
    f.state.rows[table][0].entity = "contact";
    await expect(invoke(nurtureLead, nurture, f)).rejects.toThrow("Referência");
    expect(f.state.mutations).toEqual([]);
  }
});
