import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  record: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  personRead: vi.fn(),
  candidateRead: vi.fn(),
  single: vi.fn(),
  workspace: vi.fn(),
  permission: vi.fn(),
  filter: vi.fn(),
}));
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
vi.mock("@/lib/access-control/hr-records.server", () => ({
  assertHrCreate: mocks.create,
  assertHrRecordAccess: mocks.record,
}));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: mocks.workspace,
  assertAnyPermission: mocks.permission,
}));
vi.mock("@/lib/people/onboarding.functions", () => ({
  runAutoStart: vi.fn().mockResolvedValue({ status: "skipped_no_template" }),
}));
vi.mock("@/lib/phone/phone-boundary", () => ({
  workspacePhoneCountry: async () => "BR",
  humanPhoneForRow: async () => null,
  sourcePhone: (s: string) => s,
}));
import {
  archivePerson,
  listPeople,
  promoteCandidateToPerson,
  upsertPerson,
} from "./people.functions";
const client = { from: mocks.from };
function call(fn: unknown, data: object) {
  return (fn as (args: object) => Promise<unknown>)({
    data,
    context: { supabase: client, userId: "actor" },
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue("active-workspace");
  mocks.workspace.mockResolvedValue("active-workspace");
  mocks.permission.mockResolvedValue(undefined);
  mocks.record.mockResolvedValue(undefined);
  mocks.personRead.mockResolvedValue({ data: null, error: null });
  mocks.single.mockResolvedValue({ data: { id: "new-person" }, error: null });
  mocks.candidateRead.mockResolvedValue({
    data: {
      owner_id: "candidate-author",
      full_name: "Candidate",
      email: null,
      phone: null,
      location: null,
      photo_url: null,
      current_position: "Engineer",
    },
    error: null,
  });
  mocks.from.mockImplementation((table: string) => {
    const chain = {
      select: () => chain,
      eq: (key: string, value: unknown) => {
        mocks.filter(table, key, value);
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      or: () => chain,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
      insert: (value: unknown) => {
        mocks.insert(table, value);
        return chain;
      },
      update: (value: unknown) => {
        mocks.update(table, value);
        return chain;
      },
      maybeSingle: table === "ats_candidates" ? mocks.candidateRead : mocks.personRead,
      single: mocks.single,
    };
    return chain;
  });
});
it("narrows people lookup to the active workspace before the unchanged RLS row filtering", async () => {
  await expect(call(listPeople, { include_archived: false })).resolves.toEqual([]);
  expect(mocks.permission).toHaveBeenCalledWith(client, "actor", "active-workspace", [
    "techpeople.people.view.own",
    "techpeople.people.view.team",
    "techpeople.people.view.workspace",
  ]);
  expect(mocks.filter).toHaveBeenCalledWith("people", "workspace_id", "active-workspace");
});
it.each(["missing", "deny"])("does not query people with %s read permission", async (mode) => {
  mocks.permission.mockRejectedValue(new Error("Read " + mode));
  await expect(call(listPeople, { include_archived: false })).rejects.toThrow("Read " + mode);
  expect(mocks.from).not.toHaveBeenCalled();
});
it("does not query a people directory when the active membership is unavailable", async () => {
  mocks.workspace.mockRejectedValue(new Error("Inactive membership"));
  await expect(call(listPeople, {})).rejects.toThrow("Inactive membership");
  expect(mocks.permission).not.toHaveBeenCalled();
  expect(mocks.from).not.toHaveBeenCalled();
});
it("denies create before any person write when creation permission is absent", async () => {
  mocks.create.mockRejectedValue(new Error("Create denied"));
  await expect(call(upsertPerson, { full_name: "Person" })).rejects.toThrow("Create denied");
  expect(mocks.from).not.toHaveBeenCalled();
});
it("uses record update authorization and reports zero affected rows as failure", async () => {
  await expect(
    call(upsertPerson, { id: "person", full_name: "Person", status: "active" }),
  ).rejects.toThrow("sem permissão para editar");
  expect(mocks.record).toHaveBeenCalledWith(client, "people", "update", "person");
  expect(mocks.create).not.toHaveBeenCalled();
});
it("sets explicit tenant and actual actor as responsible on new person", async () => {
  await call(upsertPerson, { full_name: "Person", status: "active" });
  expect(mocks.insert).toHaveBeenCalledWith(
    "people",
    expect.objectContaining({
      workspace_id: "active-workspace",
      owner_id: "active-workspace",
      assigned_to: "actor",
      created_by: "actor",
    }),
  );
});
it("archive requires update and cannot succeed on a denied RLS update", async () => {
  await expect(call(archivePerson, { id: "person", archived: true })).rejects.toThrow(
    "sem permissão para arquivar",
  );
  expect(mocks.record).toHaveBeenCalledWith(client, "people", "update", "person");
});
it("promotion requires person creation before reading or writing candidate data", async () => {
  mocks.create.mockRejectedValue(new Error("Create denied"));
  await expect(call(promoteCandidateToPerson, { candidate_id: "candidate" })).rejects.toThrow(
    "Create denied",
  );
  expect(mocks.from).not.toHaveBeenCalled();
});
it("promotion requires candidate read access and does not adopt the candidate author's UUID as tenant", async () => {
  await call(promoteCandidateToPerson, { candidate_id: "candidate", employment_type: "pj" });
  expect(mocks.record).toHaveBeenCalledWith(client, "candidates", "view", "candidate");
  expect(mocks.insert).toHaveBeenCalledWith(
    "people",
    expect.objectContaining({
      candidate_id: "candidate",
      workspace_id: "active-workspace",
      owner_id: "active-workspace",
      assigned_to: "actor",
    }),
  );
});

it("ordinary person edits preserve omitted user, manager and candidate relationships", async () => {
  mocks.personRead.mockResolvedValueOnce({ data: { status: "active" }, error: null });
  mocks.personRead.mockResolvedValueOnce({ data: { id: "person" }, error: null });
  await call(upsertPerson, { id: "person", full_name: "Updated person", status: "active" });
  expect(mocks.update).toHaveBeenCalledWith(
    "people",
    expect.objectContaining({ full_name: "Updated person" }),
  );
  const payload = mocks.update.mock.calls[0][1];
  expect(payload).not.toHaveProperty("profile_id");
  expect(payload).not.toHaveProperty("manager_id");
  expect(payload).not.toHaveProperty("candidate_id");
});

it.each([null, "another-user"])(
  "generic person edit refuses explicit identity replacement %s",
  async (profile_id) => {
    await expect(
      call(upsertPerson, { id: "person", full_name: "Person", profile_id }),
    ).rejects.toThrow("Use o vínculo de acesso ao TechERP");
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  },
);

it("explicit manager and candidate changes remain protected by the existing person update boundary", async () => {
  mocks.personRead.mockResolvedValueOnce({ data: { status: "active" }, error: null });
  mocks.personRead.mockResolvedValueOnce({ data: { id: "person" }, error: null });
  await call(upsertPerson, {
    id: "person",
    full_name: "Person",
    status: "active",
    manager_id: null,
    candidate_id: null,
  });
  expect(mocks.record).toHaveBeenCalledWith(client, "people", "update", "person");
  expect(mocks.update).toHaveBeenCalledWith(
    "people",
    expect.objectContaining({ manager_id: null, candidate_id: null }),
  );
  expect(mocks.update.mock.calls[0][1]).not.toHaveProperty("profile_id");
});
