import { disposablePostgresStorageArgs } from "./disposable-postgres-storage";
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
export function sourceFunction(file: string, name: string) {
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
export async function setupProjectReferencesFixture() {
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
  // The canonical legacy computation creates temporary scratch tables. Execute
  // that real PostgreSQL requirement without reading/writing financial fixtures.
  await db.unsafe(`CREATE FUNCTION public.project_profitability(uuid,uuid,uuid,date,date,text) RETURNS jsonb
    LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
      CREATE TEMP TABLE IF NOT EXISTS pg_temp.project_profitability_scratch(value integer) ON COMMIT DROP;
      TRUNCATE pg_temp.project_profitability_scratch;
      INSERT INTO pg_temp.project_profitability_scratch VALUES(1);
      RETURN jsonb_build_object('calculated',(SELECT count(*)=1 FROM pg_temp.project_profitability_scratch));
    END $$;`);
  await db.unsafe(
    readFileSync("drizzle/migrations/0564_project_finance_calculation_compat.sql", "utf8"),
  );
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
  // Preserve the concurrent bulk-move implementation; execute its real bodies
  // against disposable FK rows so the joint release tests authorization and undo.
  for (const name of ["merge_private.record_merge_apply", "merge_private.record_merge_undo"])
    await db.unsafe(sourceFunction("drizzle/migrations/0561_record_merge_bulk_move.sql", name));
  await db.unsafe(readFileSync("drizzle/migrations/0562_record_merge_staged_chunks.sql", "utf8"));
  await db.unsafe(`CREATE TABLE project_merge_fixture_refs(
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid REFERENCES companies(id),note text);
    CREATE INDEX ON project_merge_fixture_refs(company_id);`);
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
}
export async function cleanupProjectReferencesFixture() {
  if (db) await db.end();
  if (started) dockerRun("rm", "-f", "-v", container);
  if (nativeStarted)
    execFileSync(pgBin + "pg_ctl", ["-D", join(temporary, "data"), "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
      timeout: 15000,
    });
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}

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

const LEGACY_LIST = "81000000-0000-4000-8000-000000000002",
  LEGACY_TASK = "81000000-0000-4000-8000-000000000003";

export {
  db,
  clientOptions,
  container,
  W,
  B,
  U,
  O,
  R,
  P,
  P2,
  C,
  BUY,
  FOREIGN,
  OTHER,
  S,
  S2,
  L,
  COMPANY,
  LEGACY_LIST,
  LEGACY_TASK,
  keys,
};
