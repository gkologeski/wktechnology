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
const container = "techerp-operational-ci-" + randomUUID();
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
let clientOptions: postgres.Options<Record<string, postgres.PostgresType>>;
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
    temporary = mkdtempSync(join(tmpdir(), "techerp-operational-pg-"));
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
    db = postgres(
      (clientOptions = {
        host: temporary,
        port: 5432,
        database: "postgres",
        username: "postgres",
        max: 1,
        connect_timeout: 1,
        onnotice: () => {},
      }),
    );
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
    db = postgres(
      (clientOptions = {
        host: "127.0.0.1",
        port: Number(mapped.split(":")[1]),
        database: "techerp_permission_ci",
        username: "postgres",
        password,
        max: 1,
        connect_timeout: 1,
        onnotice: () => {},
      }),
    );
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
  await db.unsafe(`CREATE SCHEMA extensions;CREATE EXTENSION pgcrypto SCHEMA extensions;
    ALTER TABLE profiles ADD COLUMN full_name text;
    ALTER TABLE job_roles ADD COLUMN restricted_visibility boolean DEFAULT false;
    ALTER TABLE deals ADD COLUMN name text,ADD COLUMN deleted_at timestamptz,ADD COLUMN company_id uuid,ADD COLUMN legal_entity_id uuid;
    CREATE TABLE legal_entities(id uuid PRIMARY KEY,workspace_id uuid,active boolean DEFAULT true);
    CREATE TABLE contracts(hiring_request_origin uuid,id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,role text,parent_contract_id uuid,legal_entity_id uuid,contracting_legal_entity_id uuid,counterparty_company_id uuid,counterparty_contact_id uuid,counterparty_kind text DEFAULT 'company',hiring_person_id uuid,currency text,number text,title text,status text,deal_id uuid,document_kind text DEFAULT 'main',created_at timestamptz DEFAULT now(),body_html text,total_value numeric);
    CREATE TABLE services(id uuid PRIMARY KEY,workspace_id uuid,contract_id uuid,legal_entity_id uuid,name text,quantity numeric,unit_price numeric);
    CREATE TABLE projects(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,name text,status text,contract_id uuid,service_id uuid,deal_id uuid,company_id uuid);
    CREATE TABLE project_deal_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,project_id uuid,deal_id uuid,delivery_group_key text,UNIQUE(project_id,deal_id),UNIQUE(deal_id,delivery_group_key));
    CREATE INDEX project_deal_links_project_idx ON project_deal_links(project_id);
    CREATE TABLE work_resource_catalog(resource text PRIMARY KEY,table_name name,responsible_columns text[],parent_column name,parent_resource text,shared boolean);
    INSERT INTO work_resource_catalog VALUES('techcontracts.contracts','contracts',ARRAY['assigned_to','owner_id'],NULL,NULL,false),('techprojects.projects','projects',ARRAY['assigned_to','owner_id'],NULL,NULL,false);
    CREATE TABLE allocation_fixture_visibility(kind text,id uuid,PRIMARY KEY(kind,id));
    GRANT SELECT ON allocation_fixture_visibility TO authenticated;
    CREATE TABLE financial_entries(id uuid PRIMARY KEY,contract_id uuid,amount numeric);
    CREATE TABLE esign_documents(id uuid PRIMARY KEY,contract_id uuid,body text,content_hash text,status text);
    CREATE TABLE contract_attachments(id uuid PRIMARY KEY,contract_id uuid,file_name text,sha256 text,source_stamp text);
    CREATE TABLE project_time_entries(id uuid PRIMARY KEY,project_id uuid,hours numeric);
  `);
  for (const [file, name] of [
    ["0031_workspace_members_status_inactive.sql", "is_workspace_member"],
    ["0031_workspace_members_status_inactive.sql", "current_user_workspaces"],
    ["0100_admin_of_requires_active_member.sql", "is_workspace_admin_of"],
    ["0127_rbac_wk_vis_local_per_role.sql", "user_effective_permissions"],
    ["0120_activities_team_scope_active_membership.sql", "my_team_member_pairs"],
    ["0046_view_as_role_only_readonly.sql", "is_read_only_view"],
    ["0216_work_core_prepare.sql", "work_access_context"],
    ["0218_order3_completion_prepare.sql", "work_action_prefix"],
    ["0218_order3_completion_prepare.sql", "work_context_access"],
    ["0218_order3_completion_prepare.sql", "work_record_context_access"],
    ["0218_order3_completion_prepare.sql", "work_record_access"],
    ["0218_order3_completion_prepare.sql", "work_deal_context_access"],
    ["0218_order3_completion_prepare.sql", "work_commercial_reference_allowed"],
    ["0219_order3_completion_activate.sql", "project_visible_to_current_user"],
    ["0223_order4_sales_activate.sql", "deal_visible_to_current_user"],
    ["0222_order4_sales_prepare.sql", "sales_access_context"],
    ["0222_order4_sales_prepare.sql", "sales_context_access"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  await db.unsafe(
    sourceFunction(
      "supabase/migrations/20260702201807_dbc392d9-6c74-4c4e-a34f-e3949206f95f.sql",
      "user_has_permission",
    ),
  );
  const sales = readFileSync("drizzle/migrations/0222_order4_sales_prepare.sql", "utf8");
  const tail = sales.slice(
    sales.lastIndexOf("CREATE OR REPLACE FUNCTION public.sales_record_access("),
  );
  await db.unsafe(tail.slice(0, tail.indexOf("END $$;") + 7));
  // Load the existing canonical context-bearing resolver used in production;
  // its authenticated caller still cannot access the allocation-private schema.
  await db.unsafe(
    readFileSync("drizzle/migrations/0328_sales_capabilities_single_context.sql", "utf8"),
  );
  await db.unsafe(`GRANT SELECT,UPDATE ON contracts TO authenticated;GRANT SELECT ON projects,deals,project_deal_links TO authenticated;
    ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;ALTER TABLE projects ENABLE ROW LEVEL SECURITY;ALTER TABLE deals ENABLE ROW LEVEL SECURITY;ALTER TABLE project_deal_links ENABLE ROW LEVEL SECURITY;
    CREATE POLICY contracts_read ON contracts FOR SELECT TO authenticated USING(work_record_access('techcontracts.contracts',id,'view'));
    CREATE POLICY contracts_update ON contracts FOR UPDATE TO authenticated USING(work_record_access('techcontracts.contracts',id,'update'));
    CREATE POLICY projects_read ON projects FOR SELECT TO authenticated USING(work_record_access('techprojects.projects',id,'view'));
    CREATE POLICY deals_read ON deals FOR SELECT TO authenticated USING(sales_context_access(sales_access_context(),workspace_id,'techsales.deals','view',ARRAY[coalesce(assigned_to,owner_id)]));
    CREATE POLICY project_deals_read ON project_deal_links FOR SELECT TO authenticated USING(workspace_id IN(SELECT public.current_user_workspaces()) AND(public.deal_visible_to_current_user(deal_id) OR public.project_visible_to_current_user(project_id)));
    CREATE POLICY work_delivery_link_view ON project_deal_links AS RESTRICTIVE FOR SELECT TO authenticated USING(workspace_id=(work_access_context()->>'workspace')::uuid AND work_record_access('techprojects.projects',project_id,'view') AND work_commercial_reference_allowed('deals',deal_id));
    CREATE POLICY contracts_hidden ON contracts AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='contract' AND v.id=contracts.id));
    CREATE POLICY contracts_write_hidden ON contracts AS RESTRICTIVE FOR UPDATE TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='contract_update' AND v.id=contracts.id));
    CREATE POLICY projects_hidden ON projects AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='project' AND v.id=projects.id));
    CREATE POLICY deals_hidden ON deals AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='deal' AND v.id=deals.id));
    CREATE POLICY project_links_hidden ON project_deal_links AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='project_link' AND v.id=project_deal_links.id));
  `);

  await db.unsafe(`ALTER TABLE contracts ADD COLUMN starts_at date, ADD COLUMN ends_at date;
    CREATE TABLE contract_legacy_records(contract_id uuid,workspace_id uuid,status text);`);
  await db.unsafe(readFileSync("drizzle/migrations/0508_operational_schedules.sql", "utf8"));
  await db.unsafe(
    readFileSync("drizzle/migrations/0509_contract_operational_execution.sql", "utf8"),
  );
  await db`insert into workspaces(id,created_by) values(${W},${O}),(${B},${O})`;
  await db`insert into profiles(id,active_workspace_id,full_name) values(${U},${W},'Operational author'),(${O},${W},'Responsible selected')`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${W},${O}),(${B},${U})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U})`;
  await db`insert into contracts(id,workspace_id,owner_id,role,status,body_html,total_value,currency) values(${C},${W},${U},'client','awaiting_signature','SUPPLIER_ORIGINAL',17000,'BRL'),(${S},${W},${U},'provider','active','CUSTOMER_ORIGINAL',26100,'BRL')`;
  await db`insert into services(id,workspace_id,contract_id,name,quantity,unit_price) values(${SERVICE},${W},${C},'Original service',170,100)`;
  await db`insert into financial_entries values(${randomUUID()},${C},17000)`;
  await db`insert into esign_documents values(${randomUUID()},${C},'ORIGINAL_SIGNATURE_BYTES','original-hash','sent')`;
  await db`insert into contract_attachments values(${randomUUID()},${C},'original.pdf','original-sha','original-stamp')`;
  const calendarRevision = randomUUID();
  await db`insert into operational_schedule_private.calendar_revisions(id,workspace_id,calendar_id,revision,actor_id,request_id,request_fingerprint,reason,definition) values(${calendarRevision},${W},${randomUUID()},1,${U},${randomUUID()},${"a".repeat(64)},'Initial calendar fixture','{}')`;
  const [schedule] =
    await db`insert into operational_schedule_private.schedule_revisions(workspace_id,contract_id,revision,actor_id,request_id,request_fingerprint,reason,calendar_revision_id,plan,computed,source_hash)values(${W},${C},7,${U},${randomUUID()},${"a".repeat(64)},'Initial schedule fixture',${calendarRevision},'{}','{}',${"a".repeat(64)}) returning id`;
  await db`insert into operational_schedule_private.schedule_heads(contract_id,workspace_id,revision_id)values(${C},${W},${schedule.id})`;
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

const C = "50000000-0000-4000-8000-000000000001",
  S = "50000000-0000-4000-8000-000000000002",
  SERVICE = "90000000-0000-4000-8000-000000000001";
const VIEW = "techcontracts.operational_execution.view.workspace",
  MANAGE = "techcontracts.operational_execution.manage.workspace";
const keys = [
  "techcontracts.contracts.view.workspace",
  "techcontracts.contracts.update.workspace",
  VIEW,
  MANAGE,
];
async function subject(
  fn: (tx: postgres.TransactionSql) => Promise<void>,
  options: {
    missing?: string;
    deny?: string;
    foreign?: boolean;
    inactive?: boolean;
    readOnly?: boolean;
  } = {},
) {
  const rollback = Error("allocation fixture rollback");
  try {
    await db.begin(async (tx) => {
      await tx`update profiles set active_workspace_id=${options.foreign ? B : W} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      for (const key of keys)
        if (key !== options.missing)
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},${key === options.deny ? "deny" : "grant"})`;
      if (options.deny) {
        const set = randomUUID();
        await tx`insert into permission_sets(id,workspace_id,module) values(${set},${W},'techcontracts')`;
        await tx`insert into user_permission_sets(user_id,set_id,workspace_id) values(${U},${set},${W})`;
        await tx`insert into permission_set_items(set_id,permission_key) values(${set},${options.deny})`;
      }
      const session = randomUUID();
      if (options.readOnly)
        await tx`insert into view_as_sessions(session_id,mode) values(${session},'role')`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: session })},true)`;
      await tx.unsafe("SET LOCAL ROLE authenticated");
      await fn(tx);
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  }
}

const date = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const why = "Explicit operational decision with independent finance.";
const context = async (tx: postgres.TransactionSql, id = C, zone = "UTC") =>
  (await tx`select contract_operational_context(${id},${zone}) r`)[0].r;
async function act(
  tx: postgres.TransactionSql,
  action = "release",
  options: {
    id?: string;
    revision?: number;
    source?: string;
    request?: string;
    responsible?: string;
    effective?: string;
    reason?: string;
    zone?: string;
  } = {},
) {
  const c =
    options.revision !== undefined && options.source !== undefined
      ? { revision: options.revision, sourceHash: options.source }
      : await context(tx, options.id ?? C);
  return (
    await tx`select contract_operational_transition(${options.id ?? C},${options.revision ?? c.revision},${options.source ?? c.sourceHash},${options.request ?? randomUUID()},${action},${options.effective ?? date}::date,${options.zone ?? "UTC"},${options.responsible ?? O},${options.reason ?? why}) r`
  )[0].r;
}
async function rejected(tx: postgres.TransactionSql, fn: () => Promise<unknown>, code: string) {
  await expect(tx.savepoint(async () => fn())).rejects.toMatchObject({ code });
}
it("operational execution permits authorized scoped read and real release/start/suspend/resume", async () => {
  await subject(async (tx) => {
    expect((await context(tx)).state).toBe("not_released");
    for (const [action, state] of [
      ["release", "released"],
      ["start", "in_progress"],
      ["suspend", "suspended"],
      ["resume", "in_progress"],
    ])
      expect(await act(tx, action)).toMatchObject({ state, duplicate: false });
    const c = await context(tx);
    expect(c.history).toHaveLength(4);
    expect(c.history[0].schedule).toMatchObject({ revision: 7 });
    expect(c.history[0].responsible.name).toBe("Responsible selected");
  });
});
it.each([VIEW, MANAGE])("rejects operational writes without %s", async (key) => {
  await subject(
    async (tx) => {
      await expect(
        tx.savepoint(
          async () =>
            tx`select contract_operational_transition(${C},0,${"a".repeat(64)},${randomUUID()},'release',${date}::date,'UTC',${O},${why})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: key },
  );
});
it("rejects operational explicit deny over other grants", async () => {
  await subject(
    async (tx) => {
      await expect(
        tx.savepoint(
          async () =>
            tx`select contract_operational_transition(${C},0,${"a".repeat(64)},${randomUUID()},'release',${date}::date,'UTC',${O},${why})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    },
    { deny: MANAGE },
  );
});
it("rejects another active workspace", async () => {
  await subject(
    async (tx) => {
      await expect(
        tx.savepoint(
          async () =>
            tx`select contract_operational_transition(${C},0,${"a".repeat(64)},${randomUUID()},'release',${date}::date,'UTC',${O},${why})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  );
});
it("rejects inactive membership", async () => {
  await subject(
    async (tx) => {
      await expect(
        tx.savepoint(
          async () =>
            tx`select contract_operational_transition(${C},0,${"a".repeat(64)},${randomUUID()},'release',${date}::date,'UTC',${O},${why})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  );
});
it("keeps Ver Como read-only and permits no writes", async () => {
  await subject(
    async (tx) => {
      expect((await context(tx)).actions).toEqual([]);
      await rejected(tx, () => act(tx), "42501");
    },
    { readOnly: true },
  );
});
it("requires the independent view key even for historical metadata", async () => {
  await subject(
    async (tx) => {
      await expect(
        tx.savepoint(async () => tx`select contract_operational_context(${C},'UTC')`),
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: VIEW },
  );
});
it("uses actual restrictive SELECT and UPDATE under the non-bypass subject", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('contract_update',${C})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await rejected(tx, () => act(tx), "42501");
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('contract',${C})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await rejected(tx, () => context(tx), "42501");
  });
});
it("requires active explicitly selected responsible and never activates a substitute", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${O}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await tx`select contract_operational_responsibles(${C},'Responsible') r`)[0].r).toEqual(
      [],
    );
    await rejected(tx, () => act(tx), "42501");
  });
});
it("enforces real dates, IANA timezone, date order and explicit reason", async () => {
  await subject(async (tx) => {
    for (const patch of [
      { effective: "2999-01-01" },
      { zone: "not/a/timezone" },
      { reason: "short" },
    ])
      await rejected(tx, () => act(tx, "release", patch), "22023");
    const before = await context(tx, C, "Pacific/Kiritimati");
    expect(before.timeZone).toBe("Pacific/Kiritimati");
    await act(tx);
    await rejected(tx, () => act(tx, "start", { effective: "0001-01-01" }), "22023");
  });
});
it("rejects skipped states and leaves canonical states unchanged", async () => {
  await subject(async (tx) => {
    await rejected(tx, () => act(tx, "start"), "23514");
    await act(tx);
    await rejected(tx, () => act(tx, "resume"), "23514");
  });
});
it("allows pending signature explicitly without changing documents, service, projects or finance", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    const original =
      await tx`select to_jsonb(c) c,(select jsonb_agg(s) from services s) services,(select jsonb_agg(e) from esign_documents e) signatures,(select jsonb_agg(f) from financial_entries f) finance,(select jsonb_agg(a) from contract_attachments a) attachments from contracts c where id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await act(tx);
    await act(tx, "start");
    await act(tx, "suspend");
    await act(tx, "resume");
    await tx.unsafe("RESET ROLE");
    expect(
      await tx`select to_jsonb(c) c,(select jsonb_agg(s) from services s) services,(select jsonb_agg(e) from esign_documents e) signatures,(select jsonb_agg(f) from financial_entries f) finance,(select jsonb_agg(a) from contract_attachments a) attachments from contracts c where id=${C}`,
    ).toEqual(original);
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const c = await context(tx);
    for (const secret of [
      "SUPPLIER_ORIGINAL",
      "CUSTOMER_ORIGINAL",
      "17000",
      "26100",
      "unit_price",
      "public_token",
    ])
      expect(JSON.stringify(c)).not.toContain(secret);
    expect((await context(tx, S)).state).toBe("not_released");
  });
});
it("preserves TechHire and legacy guards rather than inventing signature or approval evidence", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set hiring_request_origin=${randomUUID()} where id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await context(tx)).actions).toEqual([]);
    await rejected(tx, () => act(tx), "23514");
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set hiring_request_origin=null where id=${C}`;
    await tx`update contracts set hiring_person_id=${randomUUID()} where id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await context(tx)).actions).toEqual([]);
    await rejected(tx, () => act(tx), "23514");
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set hiring_person_id=null where id=${C}`;
    await tx`insert into contract_legacy_records values(${C},${W},'pending')`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await context(tx)).actions).toEqual([]);
    await rejected(tx, () => act(tx), "23514");
  });
});
it("allows only suspension of a started cancelled contract", async () => {
  await subject(async (tx) => {
    await act(tx);
    await act(tx, "start");
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set status='terminated' where id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await context(tx)).actions).toEqual(["suspend"]);
    await act(tx, "suspend");
    await rejected(tx, () => act(tx, "resume"), "23514");
  });
});
it("preserves exact idempotency and refuses stale CAS, source and changed request payload", async () => {
  await subject(async (tx) => {
    const c = await context(tx),
      request = randomUUID();
    expect(await act(tx, "release", { revision: 0, source: c.sourceHash, request })).toMatchObject({
      revision: 1,
      duplicate: false,
    });
    expect(await act(tx, "release", { revision: 0, source: c.sourceHash, request })).toMatchObject({
      revision: 1,
      duplicate: true,
      operationRevision: 1,
    });
    await rejected(
      tx,
      () =>
        act(tx, "release", {
          revision: 0,
          source: c.sourceHash,
          request,
          reason: why + " changed",
        }),
      "23514",
    );
    await rejected(tx, () => act(tx, "start", { revision: 0 }), "40001");
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set status='draft' where id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await rejected(tx, () => act(tx, "start", { source: c.sourceHash }), "40001");
    expect((await context(tx)).sourceChanged).toBe(true);
  });
});
it("bounds history and hides raw private tables and helpers", async () => {
  await subject(async (tx) => {
    // Each real RPC returns the CAS for the next decision. Reuse that response
    // instead of running another full permission/history read before every call.
    let current = await act(tx);
    for (const action of [
      "start",
      ...Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? "suspend" : "resume")),
    ])
      current = await act(tx, action, {
        revision: current.revision,
        source: current.sourceHash,
      });
    const saved = await context(tx);
    expect(saved).toMatchObject({ revision: 22, historyHasMore: true });
    expect(saved.history).toHaveLength(20);
    await rejected(tx, () => tx`select * from operational_execution_private.events`, "42501");
    await tx.unsafe("RESET ROLE");
    await rejected(
      tx,
      () => tx`update operational_execution_private.events set reason='must not mutate'`,
      "42501",
    );
    await tx.unsafe("SET LOCAL ROLE authenticated");
  });
});

it("does not turn the dedicated operational key into workspace-wide contract access", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`delete from job_role_permission_overrides where role_id=${R} and permission_key in ('techcontracts.contracts.view.workspace','techcontracts.contracts.update.workspace')`;
    for (const action of ["view", "update"])
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${"techcontracts.contracts." + action + ".own"},'grant')`;
    await tx`update contracts set owner_id=${O} where id=${S}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await act(tx);
    await rejected(tx, () => context(tx, S), "42501");
    await rejected(tx, () => act(tx, "release", { id: S }), "42501");
  });
});
it("rejects a responsible from another workspace without modifying their membership", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`delete from workspace_members where workspace_id=${W} and user_id=${O}`;
    await tx`insert into workspace_members(workspace_id,user_id)values(${B},${O})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await rejected(tx, () => act(tx), "42501");
  });
});
it("serializes concurrent decisions so an outdated expected revision cannot overwrite the winner", async () => {
  const a = postgres(clientOptions),
    b = postgres(clientOptions);
  let release!: () => void, locked!: () => void;
  const lockedSignal = new Promise<void>((resolve) => {
      locked = resolve;
    }),
    releaseSignal = new Promise<void>((resolve) => {
      release = resolve;
    });
  const login = async (tx: postgres.TransactionSql) => {
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
  };
  try {
    for (const key of keys)
      await db`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${R},${key},'grant')`;
    const source = await db.begin(async (tx) => {
      await login(tx);
      return (await context(tx)).sourceHash;
    });
    const first = a.begin(async (tx) => {
      await login(tx);
      const r = await act(tx, "release", { revision: 0, source });
      locked();
      await releaseSignal;
      return r;
    });
    await Promise.race([lockedSignal, first.then(() => undefined)]);
    let pid = 0;
    const second = b.begin(async (tx) => {
      await login(tx);
      pid = (await tx`select pg_backend_pid() pid`)[0].pid;
      return act(tx, "release", { revision: 0, source });
    });
    const result = second.then(
      (value) => ({ value, error: null }),
      (error) => ({ value: null, error }),
    );
    let observed = false;
    for (let i = 0; i < 100; i++) {
      if (pid && (await db`select cardinality(pg_blocking_pids(${pid}))>0 waiting`)[0].waiting) {
        observed = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(observed).toBe(true);
    release();
    expect(await first).toMatchObject({ revision: 1 });
    expect((await result).error).toMatchObject({ code: "40001" });
  } finally {
    release?.();
    await Promise.all([a.end(), b.end()]);
    await db.unsafe(
      "TRUNCATE operational_execution_private.heads,operational_execution_private.events",
    );
    await db`delete from job_role_permission_overrides where role_id=${R}`;
  }
}, 15000);

it("rejects a decision opened against schedule7 after a separate schedule8 revision", async () => {
  await subject(async (tx) => {
    await act(tx);
    const opening = await context(tx);
    await tx.unsafe("RESET ROLE");
    const [next] =
      await tx`insert into operational_schedule_private.schedule_revisions(workspace_id,contract_id,revision,actor_id,request_id,request_fingerprint,reason,calendar_revision_id,plan,computed,source_hash) select workspace_id,contract_id,8,actor_id,gen_random_uuid(),request_fingerprint,'Revised immutable schedule fixture',calendar_revision_id,plan,computed,${"b".repeat(64)} from operational_schedule_private.schedule_revisions where contract_id=${C} and revision=7 returning id`;
    await tx`update operational_schedule_private.schedule_heads set revision_id=${next.id} where contract_id=${C} and workspace_id=${W}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await context(tx)).sourceHash).not.toBe(opening.sourceHash);
    await rejected(tx, () => act(tx, "start", { source: opening.sourceHash }), "40001");
    expect(await context(tx)).toMatchObject({ revision: 1, sourceChanged: true });
    expect((await context(tx)).history).toHaveLength(1);
    await act(tx, "start");
    expect((await context(tx)).history[0].schedule).toMatchObject({ revision: 8 });
  });
});
