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
  // An inconsistent historical source is deliberately present before the new migration.
  await db`insert into project_lists(id,workspace_id,created_by) values(${LEGACY_LIST},${W},${U})`;
  await db`insert into project_tasks(id,workspace_id,list_id,project_id) values(${LEGACY_TASK},${W},${LEGACY_LIST},${P})`;
  await db.unsafe(
    readFileSync("drizzle/migrations/0536_project_reference_regularization.sql", "utf8"),
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0537_project_reference_private_trigger_acl.sql", "utf8"),
  );
  await db`insert into workspaces(id,created_by) values(${W},${O}),(${B},${O})`;
  await db`insert into profiles(id,active_workspace_id) values(${U},${W}),(${O},${W})`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${B},${U})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U})`;
  for (const key of keys)
    await db`insert into permissions(key,module,resource,action,scope) values(${key},'techprojects',${key.split(".")[1]},${key.split(".")[2]},'workspace')`;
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
