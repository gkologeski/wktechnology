import { disposablePostgresStorageArgs } from "../../../tests/fixtures/disposable-postgres-storage";
import { afterAll, beforeAll, expect, it } from "vitest";
import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Real PostgreSQL/RLS with production resolvers, isolated from all configured URLs.
// Claims are a SQL fixture, not a GoTrue login; real-JWT acceptance remains separate.
const docker =
  process.platform === "darwin"
    ? "/Applications/Docker.app/Contents/Resources/bin/docker"
    : "docker";
const image = "postgres@sha256:266d3c257594e195b309ae9d1805e54c788f1d7b375f56bf6c367aac6c917e7b";
const container = "techerp-operational-schedule-ci-" + randomUUID();
const W = "aaaaaaaa-0000-4000-8000-00000000000a",
  B = "aaaaaaaa-0000-4000-8000-00000000000b";
const U = "10000000-0000-4000-8000-000000000002",
  O = "10000000-0000-4000-8000-000000000001";
const R = "30000000-0000-4000-8000-0000000000a8";
const native = process.platform === "darwin" && process.env.TECHERP_NATIVE_PG === "1";
const pgBin = "/Applications/Postgres.app/Contents/Versions/16/bin/";
let nativeStarted = false;
let endpoint = "",
  temporary = "",
  started = false;
let db: ReturnType<typeof postgres>;
const dockerRun = (...args: string[]) =>
  execFileSync(docker, ["--host", endpoint, ...args], {
    encoding: "utf8",
    timeout: 90000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
function sourceFunction(file: string, name: string) {
  const source = readFileSync(file, "utf8"),
    start = source.search(
      new RegExp(
        "CREATE(?: OR REPLACE)? FUNCTION " +
          (name.includes(".") ? name : "public." + name).replaceAll(".", "\\.") +
          "\\(",
      ),
    );
  if (start < 0) throw Error("Missing production function: " + name);
  const tail = source.slice(start),
    opening = /\bAS\s+(\$[a-z_]*\$)/i.exec(tail);
  if (!opening) throw Error("Missing SQL function body: " + name);
  const end = tail.indexOf(opening[1], opening.index + opening[0].length);
  if (end < 0) throw Error("Incomplete SQL function: " + name);
  return tail.slice(0, end + opening[1].length) + ";";
}
beforeAll(async () => {
  if (native) {
    temporary = mkdtempSync(join(tmpdir(), "techerp-journey-pg-"));
    execFileSync(
      pgBin + "initdb",
      [
        "-D",
        join(temporary, "data"),
        "-U",
        "postgres",
        "--auth-local=trust",
        "--auth-host=reject",
        "--no-locale",
        "--encoding=UTF8",
      ],
      { stdio: "pipe", timeout: 30000 },
    );
    execFileSync(
      pgBin + "pg_ctl",
      [
        "-D",
        join(temporary, "data"),
        "-l",
        join(temporary, "postgres.log"),
        "-o",
        "-k " + temporary + " -h '' -F -c jit=on",
        "-w",
        "start",
      ],
      { stdio: "pipe", timeout: 30000 },
    );
    nativeStarted = true;
    db = postgres({
      host: temporary,
      port: 5432,
      database: "postgres",
      username: "postgres",
      max: 1,
      connect_timeout: 1,
      onnotice: () => {},
    });
  } else {
    if (process.platform === "darwin" && !existsSync(docker))
      throw Error("Docker Desktop is required for mandatory SQL permission tests.");
    endpoint = execFileSync(
      docker,
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      { encoding: "utf8", timeout: 10000 },
    ).trim();
    if (!endpoint.startsWith("unix://")) throw Error("Only a local Unix Docker socket is allowed.");
    temporary = mkdtempSync(join(tmpdir(), "techerp-permission-ci-"));
    const password = randomUUID() + randomUUID(),
      envFile = join(temporary, "postgres.env");
    writeFileSync(
      envFile,
      "POSTGRES_DB=techerp_permission_ci\nPOSTGRES_PASSWORD=" + password + "\n",
      { mode: 0o600 },
    );
    dockerRun(
      "run",
      "-d",
      "--rm",
      "--name",
      container,
      ...disposablePostgresStorageArgs,
      "--env-file",
      envFile,
      "-p",
      "127.0.0.1::5432",
      image,
      "-c",
      "fsync=off",
    );
    started = true;
    const mapped = dockerRun("port", container, "5432/tcp");
    if (!/^127\.0\.0\.1:\d+$/.test(mapped)) throw Error("Unexpected disposable DB binding");
    db = postgres({
      host: "127.0.0.1",
      port: Number(mapped.split(":")[1]),
      database: "techerp_permission_ci",
      username: "postgres",
      password,
      max: 1,
      connect_timeout: 1,
      onnotice: () => {},
    });
  }
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await db`select 1`;
      ready = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (!ready) throw Error("Disposable PostgreSQL did not become ready");
  await db.unsafe(readFileSync("tests/fixtures/permission-postgres-ci.sql", "utf8"));
  await db.unsafe(`CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions;
    ALTER TABLE profiles ADD COLUMN full_name text;
    CREATE TABLE contracts(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,role text,contracting_legal_entity_id uuid,legal_entity_id uuid,starts_at date,ends_at date,body_html text,total_value numeric,signed_at timestamptz);
    CREATE TABLE work_resource_catalog(resource text PRIMARY KEY,table_name name,responsible_columns text[],parent_column name,parent_resource text,shared boolean);
    INSERT INTO work_resource_catalog VALUES('techcontracts.contracts','contracts',ARRAY['assigned_to','owner_id'],NULL,NULL,false);
    CREATE TABLE schedule_fixture_hidden(id uuid PRIMARY KEY,block_update boolean DEFAULT false);
    GRANT SELECT ON schedule_fixture_hidden TO authenticated;
    CREATE TABLE financial_entries(id uuid PRIMARY KEY,amount numeric);
  `);
  for (const [file, name] of [
    ["0031_workspace_members_status_inactive.sql", "is_workspace_member"],
    ["0127_rbac_wk_vis_local_per_role.sql", "user_effective_permissions"],
    ["0120_activities_team_scope_active_membership.sql", "my_team_member_pairs"],
    ["0046_view_as_role_only_readonly.sql", "is_read_only_view"],
    ["0216_work_core_prepare.sql", "work_access_context"],
    ["0218_order3_completion_prepare.sql", "work_action_prefix"],
    ["0218_order3_completion_prepare.sql", "work_context_access"],
    ["0218_order3_completion_prepare.sql", "work_record_context_access"],
    ["0218_order3_completion_prepare.sql", "work_record_access"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  await db.unsafe(
    sourceFunction(
      "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
      "user_has_permission",
    ),
  );
  await db.unsafe(`GRANT SELECT,UPDATE ON contracts TO authenticated;
    ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY schedule_contract_read ON contracts FOR SELECT TO authenticated USING(work_record_access('techcontracts.contracts',id,'view'));
    CREATE POLICY schedule_contract_update ON contracts FOR UPDATE TO authenticated USING(work_record_access('techcontracts.contracts',id,'update'));
    CREATE POLICY schedule_contract_hidden ON contracts AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM schedule_fixture_hidden h WHERE h.id=contracts.id AND NOT h.block_update));
    CREATE POLICY schedule_contract_update_hidden ON contracts AS RESTRICTIVE FOR UPDATE TO authenticated USING(NOT EXISTS(SELECT 1 FROM schedule_fixture_hidden h WHERE h.id=contracts.id AND h.block_update));
  `);
  await db.unsafe(readFileSync("drizzle/migrations/0508_operational_schedules.sql", "utf8"));
  await db`insert into workspaces(id,created_by) values(${W},${O}),(${B},${O})`;
  await db`insert into profiles(id,active_workspace_id,full_name) values(${U},${W},'Schedule QA')`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${B},${U})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U})`;
  await db`insert into contracts(id,workspace_id,owner_id,role,starts_at,ends_at,body_html,total_value,signed_at) values(${BUY},${W},${U},'client','2026-11-17','2026-12-15','SIGNED_SUPPLIER_BYTES',17000,now()),(${SELL},${W},${U},'provider','2026-11-01','2026-12-20','SIGNED_CUSTOMER_BYTES',26100,now()),(${FOREIGN},${B},${U},'provider',null,null,'FOREIGN',1,null)`;
  await db`insert into financial_entries values(${randomUUID()},4500)`;
}, 120000);
afterAll(async () => {
  if (db) await db.end();
  if (started) dockerRun("rm", "-f", "-v", container);
  if (nativeStarted)
    execFileSync(pgBin + "pg_ctl", ["-D", join(temporary, "data"), "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
      timeout: 15000,
    });
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}, 30000);
const BUY = "50000000-0000-4000-8000-000000000011",
  SELL = "50000000-0000-4000-8000-000000000012",
  FOREIGN = "50000000-0000-4000-8000-000000000013";
const CAL_VIEW = "techcontracts.business_calendars.view.workspace",
  CAL_MANAGE = "techcontracts.business_calendars.manage.workspace",
  MANAGE = "techcontracts.operational_schedules.manage.workspace";
const KEYS = [
  "techcontracts.contracts.view.workspace",
  "techcontracts.contracts.update.workspace",
  CAL_VIEW,
  CAL_MANAGE,
  MANAGE,
];
const CAL = {
  name: "Synthetic explicit calendar",
  timeZone: "America/Sao_Paulo",
  weekdays: [1, 2, 3, 4, 5],
  exceptions: [{ date: "2026-11-20", isWorking: false, label: "Synthetic closed day" }],
  confirmed: true,
};
const PLAN = {
  startOn: "2026-11-17",
  includeStartDay: true,
  items: [
    {
      id: "60000000-0000-4000-8000-000000000011",
      label: "Synthetic delivery",
      offsetBusinessDays: 0,
      durationBusinessDays: 20,
    },
  ],
};
async function subject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: { missing?: string; deny?: string; inactive?: boolean; readonly?: boolean } = {},
) {
  const rollback = Error("schedule fixture rollback");
  try {
    await db.begin(async (tx) => {
      for (const key of KEYS)
        if (key !== options.missing)
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},${options.deny === key ? "deny" : "grant"})`;
      if (options.deny) {
        const set = randomUUID();
        await tx`insert into permission_sets(id,workspace_id,module) values(${set},${W},'techcontracts')`;
        await tx`insert into user_permission_sets(user_id,set_id,workspace_id) values(${U},${set},${W})`;
        await tx`insert into permission_set_items(set_id,permission_key) values(${set},${options.deny})`;
      }
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      const session = randomUUID();
      if (options.readonly)
        await tx`insert into view_as_sessions(session_id,mode) values(${session},'role')`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: session })},true)`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await fn(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
const calendar = async (tx: postgres.TransactionSql, definition: unknown = CAL) =>
  (
    await tx`select business_calendar_save(null,0,${randomUUID()},'Synthetic calendar reviewed',${tx.json(definition as postgres.JSONValue)}::jsonb) result`
  )[0].result;
const preview = async (
  tx: postgres.TransactionSql,
  revision: string,
  contract = BUY,
  plan: unknown = PLAN,
) =>
  (
    await tx`select contract_schedule_preview(${contract},${revision},${tx.json(plan as postgres.JSONValue)}::jsonb) result`
  )[0].result;
async function save(
  tx: postgres.TransactionSql,
  cal: string,
  contract = BUY,
  plan: unknown = PLAN,
  expected = 0,
  request = randomUUID(),
) {
  const check = await preview(tx, cal, contract, plan);
  return (
    await tx`select contract_schedule_save(${contract},${cal},${tx.json(plan as postgres.JSONValue)}::jsonb,${expected},${request},'Synthetic operational review',${check.previewHash}) result`
  )[0].result;
}
const context = async (tx: postgres.TransactionSql, contract = BUY) =>
  (await tx`select contract_schedule_context(${contract}) result`)[0].result;

it("Operational schedule allows authorized member", async () => {
  await subject(async (tx) => {
    const cal = await calendar(tx);
    const result = await save(tx, cal.revisionId);
    expect(result).toMatchObject({
      revision: 1,
      needsReview: false,
      computed: { status: "ready", endsOn: "2026-12-15" },
    });
    expect(result.plan.items).toHaveLength(1);
  });
});
it("Operational schedule rejects missing permission", async () => {
  await subject(
    async (tx) => {
      const cal = await calendar(tx);
      await expect(tx.savepoint((sp) => preview(sp, cal.revisionId))).rejects.toMatchObject({
        code: "42501",
      });
      expect((await context(tx)).canManage).toBe(false);
    },
    { missing: MANAGE },
  );
});
it("Operational schedule rejects explicit deny", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint((sp) => calendar(sp))).rejects.toMatchObject({ code: "42501" });
    },
    { deny: CAL_MANAGE },
  );
});
it("Operational schedule rejects foreign workspace", async () => {
  await subject(async (tx) => {
    const cal = await calendar(tx);
    await expect(tx.savepoint((sp) => preview(sp, cal.revisionId, FOREIGN))).rejects.toMatchObject({
      code: "42501",
    });
    await tx.unsafe("RESET ROLE");
    const foreignCalendar = randomUUID(),
      foreignRevision = randomUUID();
    await tx`insert into operational_schedule_private.calendar_revisions(id,workspace_id,calendar_id,revision,actor_id,request_id,request_fingerprint,reason,definition) select ${foreignRevision},${B},${foreignCalendar},1,${U},${randomUUID()},request_fingerprint,'Synthetic foreign calendar',definition from operational_schedule_private.calendar_revisions where id=${cal.revisionId}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => preview(sp, foreignRevision))).rejects.toMatchObject({
      code: "42501",
    });
  });
});
it("Operational schedule rejects inactive member", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint((sp) => calendar(sp))).rejects.toMatchObject({ code: "42501" });
      await expect(tx.savepoint((sp) => context(sp))).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  );
});
it("P16 keeps purchase and sale schedules and signed source bytes independent", async () => {
  await subject(async (tx) => {
    const before =
      await tx`select id,body_html,total_value,starts_at,ends_at,signed_at from contracts order by id`;
    const cal = await calendar(tx);
    await save(tx, cal.revisionId);
    await save(tx, cal.revisionId, SELL, {
      ...PLAN,
      items: [{ ...PLAN.items[0], durationBusinessDays: 27 }],
    });
    expect((await context(tx, BUY)).computed.endsOn).not.toBe(
      (await context(tx, SELL)).computed.endsOn,
    );
    expect(
      await tx`select id,body_html,total_value,starts_at,ends_at,signed_at from contracts order by id`,
    ).toEqual(before);
  });
});
it("P16 saves a pending schedule without inventing a start date", async () => {
  await subject(async (tx) => {
    const cal = await calendar(tx);
    expect(await save(tx, cal.revisionId, BUY, { ...PLAN, startOn: null })).toMatchObject({
      plan: { startOn: null },
      computed: { status: "start_required", endsOn: null },
    });
  });
});
it("P16 preserves selected calendar revisions after a calendar changes", async () => {
  await subject(async (tx) => {
    const cal = await calendar(tx);
    const saved = await save(tx, cal.revisionId);
    await tx`select business_calendar_save(${cal.id},1,${randomUUID()},'Synthetic different calendar',${tx.json({ ...CAL, weekdays: [1, 2, 3, 4] })}::jsonb)`;
    const current = await context(tx);
    expect(current.calendarUpdated).toBe(true);
    expect(current.computed).toEqual(saved.computed);
    expect(current.calendarSnapshot.revision).toBe(1);
  });
});
it("P16 rejects actual restrictive SELECT and UPDATE policies", async () => {
  await subject(async (tx) => {
    const cal = await calendar(tx);
    await tx.unsafe("RESET ROLE");
    await tx`insert into schedule_fixture_hidden(id,block_update) values(${BUY},false)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => context(sp))).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    await tx`update schedule_fixture_hidden set block_update=true where id=${BUY}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint((sp) => save(sp, cal.revisionId))).rejects.toMatchObject({
      code: "42501",
    });
  });
});
it("P16 rejects read-only changes and raw private table access", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint((sp) => calendar(sp))).rejects.toMatchObject({ code: "42501" });
      await expect(
        tx.savepoint((sp) => sp`select * from operational_schedule_private.schedule_revisions`),
      ).rejects.toMatchObject({ code: "42501" });
    },
    { readonly: true },
  );
});
it("P16 replays an identical operation once and rejects reused request data", async () => {
  await subject(async (tx) => {
    const cal = await calendar(tx);
    const request = randomUUID();
    const check = await preview(tx, cal.revisionId);
    const call = (sp: postgres.TransactionSql, reason: string) =>
      sp`select contract_schedule_save(${BUY},${cal.revisionId},${sp.json(PLAN)}::jsonb,0,${request},${reason},${check.previewHash}) result`;
    expect((await call(tx, "Synthetic operational review"))[0].result.duplicate).toBe(false);
    expect((await call(tx, "Synthetic operational review"))[0].result.duplicate).toBe(true);
    await expect(
      tx.savepoint((sp) => call(sp, "Changed reason for same operation")),
    ).rejects.toMatchObject({ code: "23514" });
    expect((await context(tx)).revision).toBe(1);
  });
});
it("P16 rejects stale schedule revisions and source previews", async () => {
  await subject(async (tx) => {
    const cal = await calendar(tx);
    await save(tx, cal.revisionId);
    await expect(tx.savepoint((sp) => save(sp, cal.revisionId))).rejects.toMatchObject({
      code: "40001",
    });
    const check = await preview(tx, cal.revisionId);
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set ends_at='2027-01-01' where id=${BUY}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(
      tx.savepoint(
        (sp) =>
          sp`select contract_schedule_save(${BUY},${cal.revisionId},${sp.json(PLAN)}::jsonb,1,${randomUUID()},'Synthetic stale source check',${check.previewHash})`,
      ),
    ).rejects.toMatchObject({ code: "40001" });
  });
});
it("P16 blocks snapshot injection and keeps the P17 snapshot private", async () => {
  await subject(async (tx) => {
    const cal = await calendar(tx);
    await save(tx, cal.revisionId);
    await expect(
      tx.savepoint((sp) => sp`select operational_schedule_private.schedule_snapshot(${BUY})`),
    ).rejects.toMatchObject({ code: "42501" });
    await tx.unsafe("RESET ROLE");
    const row = (
      await tx`select operational_schedule_private.schedule_snapshot(${BUY}) snapshot`
    )[0].snapshot;
    expect(Object.keys(row).sort()).toEqual(["revision", "revisionId", "sourceHash"]);
  });
});
it("P16 rejects direct SQL unknown fields, duplicate phases and calendar assumptions", async () => {
  await subject(async (tx) => {
    for (const definition of [
      { ...CAL, amount: 9000 },
      { ...CAL, timeZone: "Invalid/Zone" },
      { ...CAL, weekdays: [] },
      { ...CAL, confirmed: false },
      { ...CAL, exceptions: [...CAL.exceptions, CAL.exceptions[0]] },
    ]) {
      await expect(tx.savepoint((sp) => calendar(sp, definition))).rejects.toMatchObject({
        code: "22023",
      });
    }
    const cal = await calendar(tx);
    for (const plan of [
      { ...PLAN, actorId: U },
      { ...PLAN, items: [PLAN.items[0], PLAN.items[0]] },
      { ...PLAN, items: [{ ...PLAN.items[0], hourlyRate: 100 }] },
      { ...PLAN, items: [{ ...PLAN.items[0], durationBusinessDays: 0 }] },
    ]) {
      await expect(
        tx.savepoint((sp) => preview(sp, cal.revisionId, BUY, plan)),
      ).rejects.toMatchObject({ code: "22023" });
    }
  });
});
it("P16 freezes immutable calendar and schedule history and preserves unrelated finance", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    const before = await tx`select * from financial_entries`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const cal = await calendar(tx);
    await save(tx, cal.revisionId);
    await tx.unsafe("RESET ROLE");
    await expect(
      tx.savepoint(
        (sp) =>
          sp`update operational_schedule_private.calendar_revisions set reason='Changed synthetic history' where id=${cal.revisionId}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      tx.savepoint(
        (sp) =>
          sp`delete from operational_schedule_private.schedule_revisions where contract_id=${BUY}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await tx`select * from financial_entries`).toEqual(before);
    await tx.unsafe("SET LOCAL ROLE authenticated");
  });
});
it("P16 requires calendar view independently of schedule management", async () => {
  await subject(
    async (tx) => {
      expect((await context(tx)).canViewCalendars).toBe(false);
      await expect(tx.savepoint((sp) => sp`select business_calendar_list()`)).rejects.toMatchObject(
        { code: "42501" },
      );
      await expect(tx.savepoint((sp) => calendar(sp))).rejects.toMatchObject({ code: "42501" });
    },
    { missing: CAL_VIEW },
  );
});
it("P16 calendar revisions have compare-and-swap and request deduplication", async () => {
  await subject(async (tx) => {
    const request = randomUUID();
    const call = (sp: postgres.TransactionSql, definition: unknown = CAL) =>
      sp`select business_calendar_save(null,0,${request},'Synthetic calendar reviewed',${sp.json(definition as postgres.JSONValue)}::jsonb) result`;
    const first = (await call(tx))[0].result;
    expect((await call(tx))[0].result).toMatchObject({
      id: first.id,
      revisionId: first.revisionId,
      duplicate: true,
    });
    await expect(
      tx.savepoint((sp) => call(sp, { ...CAL, name: "Different calendar" })),
    ).rejects.toMatchObject({ code: "23514" });
    await tx`select business_calendar_save(${first.id},1,${randomUUID()},'Synthetic calendar version two',${tx.json({ ...CAL, name: "Version two" })}::jsonb)`;
    await expect(
      tx.savepoint(
        (sp) =>
          sp`select business_calendar_save(${first.id},1,${randomUUID()},'Synthetic stale calendar writer',${sp.json(CAL)}::jsonb)`,
      ),
    ).rejects.toMatchObject({ code: "40001" });
  });
});
