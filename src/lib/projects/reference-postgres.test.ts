import { performance } from "node:perf_hooks";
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
const container = "techerp-project-references-ci-" + randomUUID();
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

  await db.unsafe(`
    CREATE TABLE contracts(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,role text,counterparty_company_id uuid,total_value numeric DEFAULT 98765,body_html text DEFAULT 'PRIVATE_CUSTOMER_TERMS');
    CREATE TABLE services(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,contract_id uuid,role text);
    CREATE TABLE projects(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,role text,company_id uuid,contract_id uuid,service_id uuid,planned_cost numeric DEFAULT 12345);
    CREATE TABLE project_lists(id uuid PRIMARY KEY,workspace_id uuid,created_by uuid,assigned_to uuid,project_id uuid);
    CREATE TABLE project_tasks(id uuid PRIMARY KEY,workspace_id uuid,list_id uuid,project_id uuid);
    CREATE TABLE work_resource_catalog(resource text PRIMARY KEY,table_name name,responsible_columns text[],parent_column name,parent_resource text,shared boolean);
    INSERT INTO work_resource_catalog VALUES
      ('techprojects.projects','projects',ARRAY['assigned_to','owner_id'],NULL,NULL,false),
      ('techprojects.lists','project_lists',ARRAY['assigned_to','created_by'],NULL,NULL,false),
      ('techcontracts.contracts','contracts',ARRAY['assigned_to','owner_id'],NULL,NULL,false),
      ('techservice.services','services',ARRAY['assigned_to','owner_id'],NULL,NULL,false);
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
    ["0218_order3_completion_prepare.sql", "work_area_authorize"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  for (const [table, resource] of [
    ["projects", "techprojects.projects"],
    ["project_lists", "techprojects.lists"],
    ["contracts", "techcontracts.contracts"],
    ["services", "techservice.services"],
  ]) {
    await db.unsafe(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY read_rows ON ${table} FOR SELECT TO authenticated USING(work_record_access('${resource}',id,'view'));
      CREATE POLICY update_rows ON ${table} FOR UPDATE TO authenticated USING(work_record_access('${resource}',id,'update')) WITH CHECK(work_record_access('${resource}',id,'update'));`);
  }
  await db.unsafe(`GRANT SELECT(id,workspace_id,owner_id,assigned_to,role,company_id,contract_id,service_id),UPDATE(contract_id,service_id) ON projects TO authenticated;
    GRANT SELECT(id,workspace_id,owner_id,assigned_to,role,counterparty_company_id) ON contracts TO authenticated;
    GRANT SELECT ON services,project_lists TO authenticated;GRANT UPDATE(project_id) ON project_lists TO authenticated;
    GRANT SELECT,INSERT,UPDATE ON project_tasks TO authenticated;`);
  await db.unsafe(`
    ALTER TABLE projects ADD COLUMN client_contact_id uuid,ADD COLUMN deal_id uuid;
    ALTER TABLE contacts ADD COLUMN company_id uuid;
    ALTER TABLE deals ADD COLUMN company_id uuid;
    CREATE TABLE project_deal_links(project_id uuid,deal_id uuid);
    -- Existing canonical journals; authenticated users retain no direct INSERT rights.
    CREATE TABLE project_link_batches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,kind text CHECK(kind IN('apply_exact','confirm_suggestion','reject_suggestion','revert')),actor uuid,counts jsonb);
    CREATE TABLE project_link_changes(id uuid DEFAULT gen_random_uuid(),workspace_id uuid,batch_id uuid,target_table text,target_id uuid,field text,subject_id uuid,old_value uuid,new_value uuid,criterion text,provider text,evidence jsonb,actor uuid);
    CREATE TABLE project_link_review_rows(batch_id uuid,workspace_id uuid,target_id uuid,kind text,before_values jsonb,after_values jsonb,after_xmin text);

    CREATE TABLE project_time_entries(id uuid DEFAULT gen_random_uuid(),workspace_id uuid,project_id uuid,user_id uuid,hours numeric,entry_date date,
      duration_seconds numeric,duration_minutes integer,started_at timestamptz,stopped_at timestamptz,description text,billable boolean DEFAULT true,task_id uuid,source text DEFAULT 'manual',status text DEFAULT 'draft',start_time text,end_time text,locked_at timestamptz,period_closing_id uuid,hourly_rate numeric DEFAULT 12345);
    CREATE TABLE project_members(project_id uuid,user_id uuid,workspace_id uuid,role_in_project text);
    CREATE TABLE project_time_approvers(id uuid,workspace_id uuid,project_id uuid,user_id uuid,subject_user_id uuid,revoked_at timestamptz,valid_from date,valid_to date,delegate_of uuid);
    CREATE TABLE workspace_modules(workspace_id uuid,module_id text,enabled boolean);
    -- Existing platform helper, definition read from production in the read-only audit.
    CREATE FUNCTION is_workspace_admin_v2(_workspace uuid,_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
      SELECT EXISTS(SELECT 1 FROM workspaces WHERE id=_workspace AND created_by=_user)
      OR EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=_workspace AND user_id=_user AND role IN('owner','admin')) $$;
    GRANT SELECT(client_contact_id),UPDATE(company_id,client_contact_id) ON projects TO authenticated;
    GRANT SELECT ON companies,contacts,project_deal_links TO authenticated;
  `);
  for (const [file, name] of [
    ["0169_techprojects_cycle1_reconciliation.sql", "project_entry_seconds"],
    ["0173_techprojects_cycle3_time_foundation.sql", "project_time_approver_row_active"],
    ["0218_order3_completion_prepare.sql", "work_time_context_from"],
    ["0218_order3_completion_prepare.sql", "work_time_context"],
    ["0218_order3_completion_prepare.sql", "work_time_context_access"],
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/" + file, name));
  await db.unsafe(`ALTER TABLE project_time_entries ENABLE ROW LEVEL SECURITY;
    CREATE POLICY work_time_view ON project_time_entries FOR SELECT TO authenticated
    USING(work_time_context_access((SELECT work_time_context()),workspace_id,project_id,user_id,'view'));
    GRANT SELECT(id,workspace_id,project_id,user_id,hours,entry_date,duration_seconds,duration_minutes,started_at,stopped_at,description,billable,task_id,source,status,start_time,end_time,locked_at,period_closing_id) ON project_time_entries TO authenticated;`);
  await db.unsafe(readFileSync("drizzle/migrations/0553_project_operational_hours.sql", "utf8"));
  await db.unsafe(readFileSync("drizzle/migrations/0559_project_hours_rls_pagination.sql", "utf8"));
  await db.unsafe(readFileSync("drizzle/migrations/0554_project_finance_module_gate.sql", "utf8"));
  // An inconsistent historical source is deliberately present before the new migration.
  await db`insert into project_lists(id,workspace_id,created_by) values(${LEGACY_LIST},${W},${U})`;
  await db`insert into project_tasks(id,workspace_id,list_id,project_id) values(${LEGACY_TASK},${W},${LEGACY_LIST},${P})`;
  await db.unsafe(
    readFileSync("drizzle/migrations/0536_project_reference_regularization.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0537_project_reference_private_trigger_acl.sql", "utf8"),
  );
  await db.unsafe(readFileSync("drizzle/migrations/0555_project_parties_links.sql", "utf8"));
  // Joint-release acceptance: real security wrappers, actual permission resolver,
  // disposable rows only. Platform admin helper is the audited production definition.
  await db.unsafe(`
    ALTER TABLE companies ADD COLUMN name text,ADD COLUMN deleted_at timestamptz,ADD COLUMN cnpj text;
    CREATE UNIQUE INDEX companies_fixture_cnpj_active ON companies(workspace_id,cnpj) WHERE deleted_at IS NULL AND cnpj IS NOT NULL;
    CREATE TABLE view_as_test_records(table_name text,record_id uuid);
    ALTER TABLE access_audit_log ADD COLUMN action text,ADD COLUMN entity_type text,ADD COLUMN entity_id uuid;
    CREATE FUNCTION public.is_workspace_admin(_workspace uuid,_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
     SELECT EXISTS(SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id
      WHERE m.workspace_id=_workspace AND m.user_id=_user AND m.role IN('owner','admin') AND coalesce(w.status,'active')<>'deleted')
     OR EXISTS(SELECT 1 FROM workspaces w WHERE w.id=_workspace AND w.created_by=_user AND coalesce(w.status,'active')<>'deleted') $$;
  `);
  for (const file of [
    "0548_perm_action_merge.sql",
    "0549_record_merge.sql",
    "0551_record_merge_private_schema.sql",
    "0552_record_merge_wrappers_fix.sql",
    "0556_record_merge_active_workspace.sql",
    "0557_record_merge_archive_secondary_first.sql",
  ])
    await db.unsafe(readFileSync("drizzle/migrations/" + file, "utf8"));
  await db`insert into workspaces(id,created_by) values(${W},${O}),(${B},${O})`;
  await db`insert into profiles(id,active_workspace_id) values(${U},${W}),(${O},${W})`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${B},${U})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U})`;
  for (const key of keys)
    await db`insert into permissions(key,module,resource,action,scope) values(${key},${key.split(".")[0]},${key.split(".")[1]},${key.split(".")[2]},'workspace') ON CONFLICT(key) DO NOTHING`;
  await db`insert into contracts(id,workspace_id,owner_id,role,counterparty_company_id) values(${C},${W},${U},'provider',${COMPANY}),(${BUY},${W},${U},'client',${COMPANY}),(${FOREIGN},${B},${U},'provider',${COMPANY}),(${OTHER},${W},${U},'provider',${randomUUID()})`;
  await db`insert into services(id,workspace_id,owner_id,role,contract_id) values(${S},${W},${U},'provider',${C}),(${S2},${W},${U},'client',${BUY})`;
  await db`insert into projects(id,workspace_id,owner_id,role,company_id) values(${P},${W},${U},'provider',${COMPANY}),(${P2},${W},${O},'provider',${COMPANY})`;
  await db`insert into project_lists(id,workspace_id,created_by) values(${L},${W},${U})`;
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

const P = "61000000-0000-4000-8000-000000000001",
  P2 = "61000000-0000-4000-8000-000000000002";
const C = "51000000-0000-4000-8000-000000000001",
  BUY = "51000000-0000-4000-8000-000000000002",
  FOREIGN = "51000000-0000-4000-8000-000000000003",
  OTHER = "51000000-0000-4000-8000-000000000004";
const S = "91000000-0000-4000-8000-000000000001",
  S2 = "91000000-0000-4000-8000-000000000002",
  L = "81000000-0000-4000-8000-000000000001",
  COMPANY = "71000000-0000-4000-8000-000000000001";
const keys = [
  "techprojects.projects.view.workspace",
  "techprojects.projects.update.workspace",
  "techprojects.lists.view.workspace",
  "techprojects.lists.update.workspace",
  "techcontracts.contracts.view.workspace",
  "techservice.services.view.workspace",
  "techprojects.time_entries.view.workspace",
  "techfinance.entries.view.workspace",
  "techsales.companies.merge.workspace",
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
  const rollback = Error("reference fixture rollback");
  try {
    await db.begin(async (tx) => {
      if (options.foreign) await tx`update profiles set active_workspace_id=${B} where id=${U}`;
      if (options.inactive)
        await tx`update workspace_members set status='inactive' where workspace_id=${W} and user_id=${U}`;
      for (const key of keys)
        if (key !== options.missing)
          await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},${key === options.deny ? "deny" : "grant"})`;
      if (options.deny) {
        const set = randomUUID();
        await tx`insert into permission_sets(id,workspace_id,module) values(${set},${W},'techprojects')`;
        await tx`insert into user_permission_sets(user_id,set_id,workspace_id) values(${U},${set},${W})`;
        await tx`insert into permission_set_items(set_id,permission_key) values(${set},${options.deny})`;
      }
      const session = randomUUID();
      if (options.readOnly)
        await tx`insert into view_as_sessions(session_id,mode) values(${session},'role')`;
      await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated", session_id: session })},true)`;
      await tx`set local role authenticated`;
      await fn(tx);
      throw rollback;
    });
  } catch (e) {
    if (e !== rollback) throw e;
  }
}
const link = (tx: postgres.TransactionSql, contract = C, service: string | null = S) =>
  tx`select project_regularize_references(${P},${contract},${service},null,null)`;
it("references SQL allows an active authorized member without reading protected commercial or cost columns", () =>
  subject(async (tx) => {
    await link(tx);
    const rows = await tx`select contract_id,service_id from projects where id=${P}`;
    expect(rows[0]).toEqual({ contract_id: C, service_id: S });
    const events = await tx`select actor_id,before_links,after_links from project_reference_events`;
    expect(events).toHaveLength(1);
    expect(events[0].actor_id).toBe(U);
    expect(JSON.stringify(events)).not.toMatch(/12345|98765|PRIVATE_CUSTOMER/);
  }));
it("references SQL denies missing update permission for projects", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { missing: keys[1] },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL makes explicit deny prevail over a granted permission set", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { deny: keys[1] },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL denies another active selected workspace", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { foreign: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL denies inactive membership", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { inactive: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL denies read-only view-as sessions", () =>
  expect(
    subject(
      async (tx) => {
        await link(tx);
      },
      { readOnly: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL rejects a purchase contract as the principal of a sale project", () =>
  expect(
    subject(async (tx) => {
      await link(tx, BUY, null);
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("references SQL rejects another canonical company", () =>
  expect(
    subject(async (tx) => {
      await link(tx, OTHER, null);
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("references SQL rejects a cross-workspace contract even with a visible project", () =>
  expect(
    subject(async (tx) => {
      await link(tx, FOREIGN, null);
    }),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL rejects a service from a different contract and party role", () =>
  expect(
    subject(async (tx) => {
      await link(tx, C, S2);
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("references SQL rejects a stale preview without replacing its links", () =>
  expect(
    subject(async (tx) => {
      await link(tx);
      await link(tx);
    }),
  ).rejects.toMatchObject({ code: "40001" }));
it("references SQL cannot replace an established link even with current expected values", () =>
  expect(
    subject(async (tx) => {
      await link(tx);
      await tx`select project_regularize_references(${P},${OTHER},null,${C},${S})`;
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("list references SQL links an empty orphan and records an actor audit event", () =>
  subject(async (tx) => {
    await tx`select project_list_link_project(${L},${P})`;
    expect((await tx`select project_id from project_lists where id=${L}`)[0].project_id).toBe(P);
    expect((await tx`select resource from project_reference_events`)[0].resource).toBe(
      "techprojects.lists",
    );
  }));
it("list references SQL denies a missing update key", () =>
  expect(
    subject(
      async (tx) => {
        await tx`select project_list_link_project(${L},${P})`;
      },
      { missing: keys[3] },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("list references SQL denies explicit deny despite granted set", () =>
  expect(
    subject(
      async (tx) => {
        await tx`select project_list_link_project(${L},${P})`;
      },
      { deny: keys[3] },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("list references SQL denies a different active workspace", () =>
  expect(
    subject(
      async (tx) => {
        await tx`select project_list_link_project(${L},${P})`;
      },
      { foreign: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("list references SQL denies inactive membership", () =>
  expect(
    subject(
      async (tx) => {
        await tx`select project_list_link_project(${L},${P})`;
      },
      { inactive: true },
    ),
  ).rejects.toMatchObject({ code: "42501" }));
it("list references SQL refuses reparenting instead of transferring tasks", () =>
  expect(
    subject(async (tx) => {
      await tx`select project_list_link_project(${L},${P})`;
      await tx`select project_list_link_project(${L},${P2})`;
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("list references SQL rejects a task whose project differs from its list", () =>
  expect(
    subject(async (tx) => {
      await tx`select project_list_link_project(${L},${P})`;
      await tx`insert into project_tasks(id,workspace_id,list_id,project_id) values(${randomUUID()},${W},${L},${P2})`;
    }),
  ).rejects.toMatchObject({ code: "23514" }));
it("references SQL audit cannot be forged or deleted by a user", () =>
  expect(
    subject(async (tx) => {
      await tx`delete from project_reference_events`;
    }),
  ).rejects.toMatchObject({ code: "42501" }));
it("references SQL denies anonymous RPC execution", async () => {
  const rows =
    await db`select has_function_privilege('anon','project_regularize_references(uuid,uuid,uuid,uuid,uuid)','execute') ok,has_function_privilege('anon','project_list_link_project(uuid,uuid)','execute') list_ok`;
  expect(rows[0]).toEqual({ ok: false, list_ok: false });
  const internal =
    await db`select proname,has_function_privilege('anon',oid,'execute') anon_exec,has_function_privilege('authenticated',oid,'execute') auth_exec from pg_proc where pronamespace='public'::regnamespace and proname in('project_reference_audit','project_reference_guard','project_list_reference_guard','project_task_list_reference_guard') order by proname`;
  expect(internal).toHaveLength(4);
  expect(internal.every((r) => !r.anon_exec && !r.auth_exec)).toBe(true);
});

const LEGACY_LIST = "81000000-0000-4000-8000-000000000002",
  LEGACY_TASK = "81000000-0000-4000-8000-000000000003";
it("list references SQL preserves historical inconsistent rows when their links are unchanged", () =>
  subject(async (tx) => {
    const before = (await tx`select * from project_tasks where id=${LEGACY_TASK}`)[0];
    await tx`update project_tasks set project_id=project_id,list_id=list_id where id=${LEGACY_TASK}`;
    expect((await tx`select * from project_tasks where id=${LEGACY_TASK}`)[0]).toEqual(before);
  }));

// New aggregate/module/party boundaries exercised under the actual effective-permission resolvers.
const HOURS = "techprojects.time_entries.view.workspace";
const FINANCE = "techfinance.entries.view.workspace";
it("project detail SQL aggregates every authorized entry beyond the API row ceiling", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) select ${W},${P},${U},1,'2026-12-01'::date from generate_series(1,1501)`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${O},3,'2026-12-02')`;
    await tx`set local role authenticated`;
    const result = (await tx`select project_operational_hours(${P}) j`)[0].j;
    expect(result).toMatchObject({ hours: 1504, entries: 1502, scope: "workspace" });
  }));
it("project detail SQL denies totals without a time permission", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { missing: HOURS },
  ));
it("project detail SQL respects an explicit deny even with another grant source", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { deny: HOURS },
  ));
it("project detail SQL denies totals in another active workspace", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { foreign: true },
  ));
it("project detail SQL denies totals for an inactive member", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_operational_hours(${P})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { inactive: true },
  ));
it("project detail SQL developer sees only own hours without profitability", () =>
  subject(
    async (tx) => {
      await tx`set local role postgres`;
      await tx`insert into permissions(key,module,resource,action,scope) values('techprojects.time_entries.view.own','techprojects','time_entries','view','own')`;
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techprojects.time_entries.view.own','grant')`;
      await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${U},2,'2026-12-01'),(${W},${P},${O},99,'2026-12-01')`;
      await tx`set local role authenticated`;
      expect((await tx`select project_operational_hours(${P}) j`)[0].j).toMatchObject({
        hours: 2,
        entries: 1,
        scope: "own",
      });
    },
    { missing: HOURS },
  ));
it("project detail SQL manager sees led members only with team scope", () =>
  subject(
    async (tx) => {
      await tx`set local role postgres`;
      await tx`insert into permissions(key,module,resource,action,scope) values('techprojects.time_entries.view.team','techprojects','time_entries','view','team')`;
      await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techprojects.time_entries.view.team','grant')`;
      await tx`insert into project_members values(${P},${U},${W},'manager')`;
      await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${U},2,'2026-12-01'),(${W},${P},${O},3,'2026-12-01')`;
      await tx`set local role authenticated`;
      expect((await tx`select project_operational_hours(${P}) j`)[0].j).toMatchObject({
        hours: 5,
        entries: 2,
        scope: "team",
      });
    },
    { missing: HOURS },
  ));
it("project finance SQL allows licensed effective finance access", () =>
  subject(async (tx) => {
    expect((await tx`select project_finance_authorize(${W})`).length).toBe(1);
  }));
it("project finance SQL denies profitability-only profiles", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_finance_authorize(${W})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { missing: FINANCE },
  ));
it("project finance SQL denies explicit finance denial", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_finance_authorize(${W})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { deny: FINANCE },
  ));
it("project finance SQL denies a foreign workspace parameter", () =>
  subject(async (tx) => {
    await expect(tx`select project_finance_authorize(${B})`).rejects.toMatchObject({
      code: "42501",
    });
  }));
it("project finance SQL denies inactive administrator before the bypass", () =>
  subject(
    async (tx) => {
      await expect(tx`select project_finance_authorize(${W})`).rejects.toMatchObject({
        code: "42501",
      });
    },
    { inactive: true },
  ));
it("project finance SQL denies an unlicensed finance module", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into workspace_modules values(${W},'projects',true),(${W},'finance',false)`;
    await tx`set local role authenticated`;
    await expect(tx`select project_finance_authorize(${W})`).rejects.toMatchObject({
      code: "42501",
    });
  }));
it("project parties SQL records an explicit compatible selection without changing documents", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${COMPANY},${W})`;
    await tx`set local role authenticated`;
    expect(
      (
        await tx`select project_update_parties(${P},${COMPANY},null,${COMPANY},null,'Conferência explícita') id`
      )[0].id,
    ).toBe(P);
  }));
it("project parties SQL rejects a foreign company", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${OTHER},${B})`;
    await tx`set local role authenticated`;
    await expect(
      tx`select project_update_parties(${P},${OTHER},null,${COMPANY},null,'Conferência explícita')`,
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("project parties SQL rejects a contact from another company", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${COMPANY},${W})`;
    await tx`insert into contacts(id,workspace_id,company_id) values(${OTHER},${W},${OTHER})`;
    await tx`set local role authenticated`;
    await expect(
      tx`select project_update_parties(${P},${COMPANY},${OTHER},${COMPANY},null,'Conferência explícita')`,
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("project parties SQL rejects stale expected links", () =>
  subject(async (tx) => {
    await expect(
      tx`select project_update_parties(${P},null,null,null,null,'Conferência explícita')`,
    ).rejects.toMatchObject({ code: "40001" });
  }));

it("project parties SQL rejects missing project update permission", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: "techprojects.projects.update.workspace" },
  ));
it("project parties SQL respects explicit project update deny", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { deny: "techprojects.projects.update.workspace" },
  ));
it("project parties SQL rejects another active workspace", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  ));
it("project parties SQL rejects an inactive member", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  ));
it("project parties SQL rejects read-only review sessions", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_update_parties(${P},null,null,${COMPANY},null,'Conferência explícita')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { readOnly: true },
  ));
it("project parties SQL checks hidden linked deals without exposing their data", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${COMPANY},${W})`;
    await tx`insert into deals(id,workspace_id,company_id) values(${OTHER},${W},${OTHER})`;
    await tx`insert into project_deal_links(project_id,deal_id) values(${P},${OTHER})`;
    await tx`set local role authenticated`;
    await expect(
      tx`select project_update_parties(${P},${COMPANY},null,${COMPANY},null,'Conferência explícita')`,
    ).rejects.toMatchObject({ code: "23514" });
  }));

it("project finance wrappers reject a project hidden by an additional restrictive policy", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx.unsafe(
      `CREATE POLICY fixture_private_project ON projects AS RESTRICTIVE FOR SELECT TO authenticated USING(id <> '${P}')`,
    );
    await tx`set local role authenticated`;
    await expect(
      tx`select project_finance_profitability(${P},'2026-12-01','2026-12-10','BRL')`,
    ).rejects.toMatchObject({ code: "42501" });
  }));
it("project finance wrapper denies missing finance access before any legacy calculation", () =>
  subject(
    async (tx) => {
      await expect(
        tx`select project_finance_profitability(${P},'2026-12-01','2026-12-10','BRL')`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: FINANCE },
  ));
it("project finance wrappers keep anonymous execution revoked", async () => {
  const rows =
    await db`select proname,has_function_privilege('anon',oid,'execute') allowed from pg_proc where pronamespace='public'::regnamespace and proname in('project_finance_profitability','project_finance_measurements','project_finance_purchase_profitability')`;
  expect(rows).toHaveLength(3);
  expect(rows.every((r) => r.allowed === false)).toBe(true);
});

it("project hours SQL uses the official duration and keeps legacy hours separate without cost access", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,duration_seconds,entry_date,description) values(${W},${P},${U},9,3600,'2026-12-01','Conferir 100% literal')`;
    await tx`set local role authenticated`;
    const rows = (
      await tx`select project_hours_grid_read(${P},'2026-12-01','2026-12-10',null,'100%','draft','hours','asc',100,0,null,'page') j`
    )[0].j;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ hours: 1, legacy_hours: 9 });
    expect(rows[0]).not.toHaveProperty("hourly_rate");
    expect((await tx`select project_operational_hours(${P}) j`)[0].j.hours).toBe(1);
  }));
it("project hours SQL rejects arbitrary ordering without executing it", () =>
  subject(async (tx) => {
    await expect(
      tx`select project_hours_grid_read(${P},null,null,null,'',null,'hours;drop table projects','asc',100,0,null,'page')`,
    ).rejects.toMatchObject({ code: "22023" });
  }));
it("project hours SQL export cannot reuse view-only grants", () =>
  subject(async (tx) => {
    await expect(
      tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',100,0,null,'export')`,
    ).rejects.toMatchObject({ code: "42501" });
  }));

it("project parties SQL journals explicit company decisions in both canonical histories without granting journal writes", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${OTHER},${W})`;
    await tx`set local role authenticated`;
    await tx`select project_update_parties(${P},${OTHER},null,${COMPANY},null,'Escolha explícita conferida')`;
    expect(
      (
        await tx`select has_table_privilege('authenticated','project_link_changes','insert') allowed`
      )[0].allowed,
    ).toBe(false);
    await tx`set local role postgres`;
    const changes = await tx`select old_value,new_value,evidence,actor from project_link_changes`;
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ old_value: COMPANY, new_value: OTHER, actor: U });
    const reviewed =
      await tx`select before_values,after_values,after_xmin from project_link_review_rows`;
    expect(reviewed).toHaveLength(1);
    expect(reviewed[0].after_values).toEqual({ company_id: OTHER });
    expect(reviewed[0].after_xmin).toBe(
      (await tx`select xmin::text v from projects where id=${P}`)[0].v,
    );
  }));

it("project parties SQL keeps free-text reasons out of the project-view event surface", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into companies(id,workspace_id) values(${OTHER},${W})`;
    await tx`set local role authenticated`;
    await tx`select project_update_parties(${P},${OTHER},null,${COMPANY},null,'Nota interna de revisão')`;
    const events = await tx`select before_links,after_links from project_reference_events`;
    expect(JSON.stringify(events)).not.toContain("Nota interna");
    expect(
      (
        await tx`select has_table_privilege('authenticated','project_reference_notes','select') allowed`
      )[0].allowed,
    ).toBe(false);
    await tx`set local role postgres`;
    expect((await tx`select reason from project_reference_notes`)[0].reason).toBe(
      "Nota interna de revisão",
    );
  }));

it("project hours SQL intersects export own with the broader visible workspace rows", () =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into permissions(key,module,resource,action,scope) values('techprojects.time_entries.export.own','techprojects','time_entries','export','own')`;
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},'techprojects.time_entries.export.own','grant')`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${U},1,'2026-12-01'),(${W},${P},${O},2,'2026-12-01')`;
    await tx`set local role authenticated`;
    const visible = (
      await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',100,0,null,'page') j`
    )[0].j;
    expect(visible).toHaveLength(2);
    const exported = (
      await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',100,0,null,'export') j`
    )[0].j;
    expect(exported).toHaveLength(1);
    expect(exported[0].user_id).toBe(U);
  }));

const MA = "72000000-0000-4000-8000-000000000001",
  MB = "72000000-0000-4000-8000-000000000002";
async function mergeFixtureRows(tx: postgres.TransactionSql) {
  await tx`set local role postgres`;
  await tx`insert into companies(id,workspace_id,name) values(${MA},${W},'Principal fictícia'),(${MB},${W},'Secundária fictícia')`;
  await tx`set local role authenticated`;
}
it("joint SQL security preserves the allowed merge and undo through invoker wrappers", () =>
  subject(async (tx) => {
    await mergeFixtureRows(tx);
    expect((await tx`select record_merge_preview('companies',${MA},${MB}) j`)[0].j).toEqual([]);
    const id = (await tx`select record_merge_apply('companies',${MA},${MB},ARRAY['name']) id`)[0]
      .id;
    await tx`set local role postgres`;
    expect((await tx`select name from companies where id=${MA}`)[0].name).toBe(
      "Secundária fictícia",
    );
    await tx`set local role authenticated`;
    await tx`select record_merge_undo(${id})`;
    await tx`set local role postgres`;
    expect((await tx`select name,deleted_at from companies where id=${MA}`)[0].name).toBe(
      "Principal fictícia",
    );
    expect((await tx`select deleted_at from companies where id=${MB}`)[0].deleted_at).toBeNull();
  }));
it("joint release copies a unique CNPJ after archiving and restores both companies on undo", () =>
  subject(async (tx) => {
    await mergeFixtureRows(tx);
    await tx`set local role postgres`;
    await tx`update companies set cnpj='11111111000111' where id=${MB}`;
    await tx`set local role authenticated`;
    const id = (await tx`select record_merge_apply('companies',${MA},${MB},ARRAY['cnpj']) id`)[0]
      .id;
    await tx`set local role postgres`;
    expect((await tx`select cnpj from companies where id=${MA}`)[0].cnpj).toBe("11111111000111");
    expect(
      (await tx`select deleted_at is not null archived from companies where id=${MB}`)[0].archived,
    ).toBe(true);
    await tx`set local role authenticated`;
    await tx`select record_merge_undo(${id})`;
    await tx`set local role postgres`;
    expect((await tx`select cnpj from companies where id=${MA}`)[0].cnpj).toBeNull();
    expect((await tx`select cnpj,deleted_at from companies where id=${MB}`)[0]).toMatchObject({
      cnpj: "11111111000111",
      deleted_at: null,
    });
  }));
it("joint SQL security denies missing merge permission", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { missing: "techsales.companies.merge.workspace" },
  ));
it("joint SQL security makes explicit merge deny prevail", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { deny: "techsales.companies.merge.workspace" },
  ));
it("joint SQL security denies a foreign active workspace", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { foreign: true },
  ));
it("joint SQL security denies an inactive member", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { inactive: true },
  ));
it("joint SQL security denies a read-only review", () =>
  subject(
    async (tx) => {
      await mergeFixtureRows(tx);
      await expect(
        tx`select record_merge_apply('companies',${MA},${MB},ARRAY[]::text[])`,
      ).rejects.toMatchObject({ code: "42501" });
    },
    { readOnly: true },
  ));
it("joint SQL security prevents caller mutation of the undo journal and anonymous execution", async () => {
  const privileges =
    await db`select has_table_privilege('authenticated','record_merges','update') u,has_table_privilege('authenticated','record_merges','insert') i,has_table_privilege('authenticated','record_merges','delete') d,has_function_privilege('anon','public.record_merge_apply(text,uuid,uuid,text[])','execute') e`;
  expect(privileges[0]).toEqual({ u: false, i: false, d: false, e: false });
  const wrappers =
    await db`select proname,prosecdef from pg_proc where oid in('public.record_merge_apply(text,uuid,uuid,text[])'::regprocedure,'public.record_merge_undo(uuid)'::regprocedure,'public.record_merge_preview(text,uuid,uuid)'::regprocedure)`;
  expect(wrappers).toHaveLength(3);
  expect(wrappers.every((r) => r.prosecdef === false)).toBe(true);
});

it(
  "project hours SQL reads 57776 entries with a large real permission context within the unchanged eight second budget",
  () =>
    subject(async (tx) => {
      await tx`set local role postgres`;
      await tx.unsafe(`INSERT INTO permissions(key,module,resource,action,scope)
      SELECT 'techsales.volume_'||n||'.view.workspace','techsales','volume_'||n,'view','workspace' FROM generate_series(1,5000) n;
      INSERT INTO job_role_permission_overrides(workspace_id,role_id,permission_key,effect)
      SELECT '${W}','${R}',key,'grant' FROM permissions WHERE key LIKE 'techsales.volume_%';`);
      await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date)
      select ${W},${P},case when n%2=0 then ${U}::uuid else ${O}::uuid end,1,'2026-12-01'::date
      from generate_series(1,57776) n`;
      await tx`set local statement_timeout='8s'`;
      await tx`set local role authenticated`;
      expect((await tx`select project_operational_hours(${P}) j`)[0].j).toMatchObject({
        hours: 57776,
        entries: 57776,
        scope: "workspace",
      });
      const first = (
        await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',101,0,null,'page') j`
      )[0].j;
      const next = (
        await tx`select project_hours_grid_read(${P},null,null,null,'',null,'entry_date','desc',101,101,null,'page') j`
      )[0].j;
      expect(first).toHaveLength(101);
      expect(next).toHaveLength(101);
      expect(new Set([...first, ...next].map((row: { id: string }) => row.id)).size).toBe(202);
      expect(JSON.stringify(first)).not.toMatch(/cost_rate|bill_rate|planned_cost|total_value/);
      await tx`set local role postgres`;
      await tx`delete from job_role_permission_overrides where role_id=${R} and permission_key=${HOURS}`;
      for (const scope of ["own", "team"]) {
        const key = "techprojects.time_entries.view." + scope;
        await tx`insert into permissions(key,module,resource,action,scope) values(${key},'techprojects','time_entries','view',${scope}) ON CONFLICT DO NOTHING`;
        await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
        if (scope === "team")
          await tx`insert into project_members values(${P},${U},${W},'manager')`;
        await tx`set local role authenticated`;
        expect((await tx`select project_operational_hours(${P}) j`)[0].j).toMatchObject({
          hours: scope === "own" ? 28888 : 57776,
          entries: scope === "own" ? 28888 : 57776,
          scope,
        });
        await tx`set local role postgres`;
      }
    }),
  30000,
);

it.each(["own", "team", "own_team", "workspace"])(
  "project hours optimized RLS preserves the original visible row set for %s",
  (scope) =>
    subject(
      async (tx) => {
        await tx`set local role postgres`;
        for (const kind of ["own", "team"]) {
          const key = "techprojects.time_entries.view." + kind;
          await tx`insert into permissions(key,module,resource,action,scope) values(${key},'techprojects','time_entries','view',${kind}) ON CONFLICT DO NOTHING`;
          if (scope === kind || scope === "own_team")
            await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
        }
        await tx`insert into project_members values(${P},${U},${W},'manager')`;
        await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values
      (${W},${P},${U},2,'2026-12-01'),(${W},${P},${O},99,'2026-12-01'),(${W},${P2},${O},7,'2026-12-01'),(${B},${P},${U},1000,'2026-12-01')`;
        await tx`set local role authenticated`;
        const optimized = await tx`select id from project_time_entries order by id`;
        await tx`set local role postgres`;
        await tx.unsafe(
          "ALTER POLICY work_time_view ON project_time_entries USING(work_time_context_access((SELECT work_time_context()),workspace_id,project_id,user_id,'view'))",
        );
        await tx`set local role authenticated`;
        const original = await tx`select id from project_time_entries order by id`;
        expect(optimized).toEqual(original);
        expect(optimized).toHaveLength(scope === "workspace" ? 3 : scope === "own" ? 1 : 2);
      },
      scope === "workspace" ? {} : { missing: HOURS },
    ),
);

it.each([
  { name: "missing permission", options: { missing: HOURS } },
  { name: "explicit deny", options: { deny: HOURS } },
  { name: "foreign active workspace", options: { foreign: true } },
  { name: "inactive membership", options: { inactive: true } },
])("project hours optimized direct table RLS denies $name", ({ options }) =>
  subject(async (tx) => {
    await tx`set local role postgres`;
    await tx`insert into project_time_entries(workspace_id,project_id,user_id,hours,entry_date) values(${W},${P},${U},42,'2026-12-01')`;
    await tx`set local role authenticated`;
    expect(await tx`select id from project_time_entries`).toHaveLength(0);
  }, options),
);
