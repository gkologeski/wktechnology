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
const container = "techerp-profitability-ci-" + randomUUID();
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
  await db.unsafe(`CREATE SCHEMA extensions;CREATE EXTENSION pgcrypto SCHEMA extensions;
    ALTER TABLE profiles ADD COLUMN full_name text;
    ALTER TABLE job_roles ADD COLUMN restricted_visibility boolean DEFAULT false;
    ALTER TABLE deals ADD COLUMN name text,ADD COLUMN deleted_at timestamptz,ADD COLUMN company_id uuid,ADD COLUMN legal_entity_id uuid;
    CREATE TABLE legal_entities(id uuid PRIMARY KEY,workspace_id uuid,active boolean DEFAULT true);
    CREATE TABLE contracts(id uuid PRIMARY KEY,workspace_id uuid,owner_id uuid,assigned_to uuid,role text,parent_contract_id uuid,legal_entity_id uuid,contracting_legal_entity_id uuid,counterparty_company_id uuid,counterparty_contact_id uuid,counterparty_kind text DEFAULT 'company',hiring_person_id uuid,currency text,number text,title text,status text,deal_id uuid,document_kind text DEFAULT 'main',created_at timestamptz DEFAULT now(),body_html text,total_value numeric);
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
  await db.unsafe(readFileSync("drizzle/migrations/0464_purchase_contract_sales.sql", "utf8"));
  await db.unsafe(`GRANT EXECUTE ON FUNCTION contract_purchase_sale_set(uuid,uuid,boolean) TO service_role;
    GRANT INSERT,UPDATE,DELETE ON contract_purchase_sales TO authenticated;
    CREATE POLICY broad_raw_fixture ON contract_purchase_sales FOR ALL TO authenticated USING(true) WITH CHECK(true);
    CREATE ROLE allocation_fixture_executor NOLOGIN NOSUPERUSER BYPASSRLS;
    GRANT techerp_api_subject TO allocation_fixture_executor;
  `);
  const [pre] =
    await db`select oid,proowner,proacl,proconfig from pg_proc where oid='contract_purchase_sale_set(uuid,uuid,boolean)'::regprocedure`;
  await db.unsafe(readFileSync("drizzle/migrations/0504_purchase_project_allocations.sql", "utf8"));
  const optimizedFunctions = [
    "purchase_allocations_private.visible_targets(uuid,jsonb)",
    "purchase_allocations_private.graph_valid(contracts,jsonb)",
  ];
  const beforeOptimization =
    await db`select oid,proowner,proacl,proconfig,prosecdef,provolatile,proparallel,procost,prorows
    from pg_proc where oid=any(${optimizedFunctions}::regprocedure[]) order by oid`;
  await db.unsafe(
    readFileSync("drizzle/migrations/0505_purchase_allocation_context_reuse.sql", "utf8"),
  );
  expect(
    await db`select oid,proowner,proacl,proconfig,prosecdef,provolatile,proparallel,procost,prorows
      from pg_proc where oid=any(${optimizedFunctions}::regprocedure[]) order by oid`,
  ).toEqual(beforeOptimization);
  const [post] =
    await db`select oid,proowner,proacl,proconfig from pg_proc where oid='contract_purchase_sale_set(uuid,uuid,boolean)'::regprocedure`;
  expect(post).toEqual(pre);
  // The executor deliberately mirrors managed non-superuser/BYPASSRLS postgres:
  // it must possess EXECUTE on subject-owned helpers after the bulk revocation.
  await db.unsafe(`GRANT USAGE ON SCHEMA purchase_allocations_private TO allocation_fixture_executor;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public,purchase_allocations_private TO allocation_fixture_executor;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public,purchase_allocations_private TO allocation_fixture_executor;
    REVOKE EXECUTE ON FUNCTION purchase_allocations_private.visible_contract(uuid),purchase_allocations_private.visible_project(uuid),purchase_allocations_private.visible_deal(uuid),purchase_allocations_private.writable_contract(uuid),purchase_allocations_private.project_has_deal(uuid,uuid),purchase_allocations_private.visible_targets(uuid,jsonb),purchase_allocations_private.project_deals_visible(uuid,jsonb) FROM allocation_fixture_executor;
  `);
  await db`insert into workspaces(id,created_by) values(${W},${O}),(${B},${O})`;
  await db`insert into profiles(id,active_workspace_id,full_name) values(${U},${W},'Allocation QA'),(${O},${W},'Fixture owner')`;
  await db`insert into workspace_members(workspace_id,user_id) values(${W},${U}),(${B},${U})`;
  await db`insert into job_roles(id,workspace_id) values(${R},${W})`;
  await db`insert into user_job_roles(role_id,user_id,workspace_id,owner_id) values(${R},${U},${W},${U})`;
  await db`insert into legal_entities(id,workspace_id) values(${L},${W}),(${M},${W})`;
  await db`insert into contracts(id,workspace_id,owner_id,role,parent_contract_id,legal_entity_id,counterparty_company_id,currency,number,title,status,body_html,total_value) values(${C},${W},${U},'client',${S},${L},${V},'BRL','BUY-1','Compra QA','awaiting_signature','SUPPLIER_ONLY_DOCUMENT',17000),(${S},${W},${U},'provider',null,${L},${CUSTOMER},'BRL','SELL-1','Venda QA','active','CUSTOMER_ONLY_DOCUMENT',26100),(${T},${W},${U},'provider',null,${L},${CUSTOMER},'BRL','SELL-2','Aditivo QA','active','CUSTOMER_PRICE_SECRET',11100)`;
  await db`update contracts set deal_id=${D} where id=${S}`;
  await db`update contracts set deal_id=${E},document_kind='amendment' where id=${T}`;
  await db`insert into deals(id,workspace_id,owner_id,name,company_id,legal_entity_id) values(${D},${W},${U},'Venda principal',${CUSTOMER},${L}),(${E},${W},${U},'Aditivo',${CUSTOMER},${L})`;
  await db`insert into services(id,workspace_id,contract_id,name,quantity,unit_price) values(${SERVICE},${W},${S},'Consultoria',261,100)`;
  await db`insert into projects(id,workspace_id,owner_id,name,status,contract_id,service_id,deal_id,company_id) values(${J},${W},${U},'Projeto cliente','active',${S},${SERVICE},${D},${CUSTOMER}),(${K},${W},${U},'Projeto interno','draft',null,null,null,null)`;
  await db`insert into project_deal_links(workspace_id,project_id,deal_id,delivery_group_key) values(${W},${J},${E},'same-project')`;
  await db`insert into financial_entries values(${randomUUID()},${C},17000)`;
  await db`insert into esign_documents values(${randomUUID()},${C},'SUPPLIER_ONLY_DOCUMENT','signed-original-hash','sent')`;
  await db`insert into contract_attachments values(${randomUUID()},${C},'cronograma.pdf','immutable-sha','original-stamp')`;
  await db`insert into project_time_entries values(${randomUUID()},${J},18)`;

  await db.unsafe(`
    ALTER TABLE financial_entries ADD COLUMN workspace_id uuid,ADD COLUMN owner_id uuid,ADD COLUMN assigned_to uuid,ADD COLUMN direction text DEFAULT 'payable',ADD COLUMN currency text DEFAULT 'BRL',ADD COLUMN competence_date date DEFAULT '2026-11-10',ADD COLUMN project_id uuid,ADD COLUMN service_id uuid,ADD COLUMN legal_entity_id uuid,ADD COLUMN counterparty_company_id uuid,ADD COLUMN status text DEFAULT 'open';
    CREATE TABLE financial_payments(id uuid PRIMARY KEY,workspace_id uuid,entry_id uuid,amount numeric,paid_at date);
    CREATE SCHEMA finance_reconciliation_private;CREATE SCHEMA services_private;
    CREATE TABLE finance_reconciliation_private.contract_associations(entry_id uuid PRIMARY KEY,workspace_id uuid,contract_id uuid,target_identity jsonb);
    CREATE TABLE services_private.contract_associations(service_id uuid PRIMARY KEY,workspace_id uuid,contract_id uuid);
    INSERT INTO shared_field_catalog(resource,table_name,field,configurable,guard_fields) VALUES('techfinance.entries','financial_entries','amount',true,ARRAY['amount']),('techfinance.payments','financial_payments','amount',true,ARRAY['amount']),('techcontracts.contracts','contracts','total_value',true,ARRAY['total_value']);
    CREATE TABLE profitability_fixture_field_rules(resource text,field text,mode text);
    CREATE FUNCTION public.shared_field_context()RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$SELECT jsonb_build_object('rules',coalesce((SELECT jsonb_object_agg(resource,values)FROM(SELECT resource,jsonb_object_agg(field,mode)values FROM profitability_fixture_field_rules GROUP BY resource)x),'{}'))$$;
    GRANT SELECT ON shared_field_catalog TO authenticated;
  `);
  for (const name of [
    "finance_access_context",
    "finance_context_access",
    "finance_context_entry_access",
    "finance_context_payment_access",
  ])
    await db.unsafe(sourceFunction("drizzle/migrations/0210_finance_core_actions.sql", name));
  await db.unsafe(
    sourceFunction("drizzle/migrations/0228_order5_fields_prepare.sql", "shared_field_mode_for"),
  );
  await db.unsafe(
    sourceFunction(
      "drizzle/migrations/0502_service_contract_association.sql",
      "services_private.association_contract_identity",
    ),
  );
  await db.unsafe(
    sourceFunction(
      "drizzle/migrations/0503_financial_contract_reconciliation.sql",
      "finance_reconciliation_private.contract_identity",
    ),
  );
  await db.unsafe(`GRANT SELECT ON financial_entries,financial_payments TO authenticated;
    ALTER TABLE financial_entries ENABLE ROW LEVEL SECURITY;ALTER TABLE financial_payments ENABLE ROW LEVEL SECURITY;
    CREATE POLICY finance_view ON financial_entries FOR SELECT TO authenticated USING(finance_context_entry_access((SELECT finance_access_context()),workspace_id,'view',coalesce(assigned_to,owner_id)));
    CREATE POLICY payments_view ON financial_payments FOR SELECT TO authenticated USING(finance_context_payment_access((SELECT finance_access_context()),entry_id,workspace_id,'view'));
    CREATE POLICY finance_hidden ON financial_entries AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='finance'AND v.id=financial_entries.id));
    CREATE POLICY payments_hidden ON financial_payments AS RESTRICTIVE FOR SELECT TO authenticated USING(NOT EXISTS(SELECT 1 FROM allocation_fixture_visibility v WHERE v.kind='payment'AND v.id=financial_payments.id));
    CREATE INDEX financial_project_fixture ON financial_entries(workspace_id,project_id);
    CREATE INDEX financial_contract_fixture ON financial_entries(workspace_id,contract_id);
    CREATE INDEX payment_period_fixture ON financial_payments(workspace_id,paid_at,entry_id);
  `);
  await db`update financial_entries set workspace_id=${W},owner_id=${U},legal_entity_id=${L},counterparty_company_id=${V}`;
  await db`insert into financial_entries(id,workspace_id,owner_id,contract_id,project_id,direction,amount,legal_entity_id,counterparty_company_id)values(${RECEIVABLE},${W},${U},${S},${J},'receivable',26100,${L},${CUSTOMER})`;
  const [payable] = await db`select id from financial_entries where direction='payable'`;
  await db`insert into financial_payments values(${randomUUID()},${W},${payable.id},5000,'2026-11-20'),(${randomUUID()},${W},${RECEIVABLE},12000,'2026-11-20')`;
  await db.unsafe(
    readFileSync("drizzle/migrations/0507_purchase_project_profitability.sql", "utf8"),
  );
  // P19 coexistence uses the same real Finance/P13/P14/P15 resolvers and RLS.
  await db.unsafe(`ALTER TABLE contracts ADD COLUMN starts_at date DEFAULT '2026-11-17',ADD COLUMN ends_at date DEFAULT '2026-12-15',ADD COLUMN hiring_request_origin uuid,ADD COLUMN signed_at timestamptz;
    CREATE TABLE contract_legacy_records(contract_id uuid,workspace_id uuid,status text);
    CREATE TABLE contract_purchase_proposals(id uuid PRIMARY KEY,contract_id uuid,workspace_id uuid,version integer,status text,attachment_id uuid,sha256 text);
  `);
  for (const migration of [
    "0508_operational_schedules.sql",
    "0509_contract_operational_execution.sql",
    "0510_purchase_assisted_regularization.sql",
  ])
    await db.unsafe(readFileSync("drizzle/migrations/" + migration, "utf8"));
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
const RECEIVABLE = "a0000000-0000-4000-8000-000000000001";
const C = "50000000-0000-4000-8000-000000000001",
  S = "50000000-0000-4000-8000-000000000002",
  T = "50000000-0000-4000-8000-000000000003";
const J = "60000000-0000-4000-8000-000000000001",
  K = "60000000-0000-4000-8000-000000000002";
const D = "70000000-0000-4000-8000-000000000001",
  E = "70000000-0000-4000-8000-000000000002";
const L = "80000000-0000-4000-8000-000000000001",
  M = "80000000-0000-4000-8000-000000000002",
  SERVICE = "90000000-0000-4000-8000-000000000001";
const V = "90000000-0000-4000-8000-000000000002",
  CUSTOMER = "90000000-0000-4000-8000-000000000003";
const VIEW = "techcontracts.purchase_allocations.view.workspace",
  MANAGE = "techcontracts.purchase_allocations.manage.workspace";
const keys = [
  "techcontracts.business_calendars.view.workspace",
  "techcontracts.business_calendars.manage.workspace",
  "techcontracts.operational_schedules.manage.workspace",
  "techcontracts.operational_execution.view.workspace",
  "techcontracts.operational_execution.manage.workspace",
  "techcontracts.purchase_regularization.view.workspace",
  "techcontracts.purchase_regularization.manage.workspace",
  "techcontracts.purchase_proposals.view.workspace",
  "techprojects.profitability.view.workspace",
  "techfinance.entries.view.workspace",
  "techfinance.payments.view.workspace",
  "techcontracts.contracts.view.workspace",
  "techcontracts.contracts.update.workspace",
  "techprojects.projects.view.workspace",
  "techsales.deals.view.workspace",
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
  const rollback = Error("profitability fixture rollback");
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
const plan = (basisPoints: number | null = 7000) => [{ projectId: J, basisPoints, deals: [] }];
const save = async (
  tx: postgres.TransactionSql,
  items: unknown = plan(),
  revision = 0,
  request = randomUUID(),
  reason = "Explicit project allocation",
) =>
  (
    await tx`select contract_purchase_allocation_save(${C},${revision},${request},${reason},${tx.json(items as postgres.JSONValue)}::jsonb) result`
  )[0].result;
const context = async (tx: postgres.TransactionSql) =>
  (await tx`select contract_purchase_allocation_context(${C}) result`)[0].result;
async function rejected(tx: postgres.TransactionSql, fn: () => Promise<unknown>, code: string) {
  await expect(tx.savepoint(async () => fn())).rejects.toMatchObject({ code });
}

const profitability = async (tx: postgres.TransactionSql, deal = false) =>
  (
    await tx`select purchase_profitability(${deal ? null : J},${deal ? D : null},'2026-11-01','2026-11-30','BRL')result`
  )[0].result;
const fullPlan = () => [
  { projectId: J, basisPoints: 10000, deals: [{ dealId: D, basisPoints: 10000 }] },
];

it("Purchase profitability allows authorized member", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    const result = await profitability(tx);
    expect(result.status).toBe("complete");
    expect(result.contracted).toEqual({ allocatedCost: 17000, complete: true, sources: 1 });
    expect(result.finance).toEqual({ revenue: 26100, cost: 17000, margin: 9100 });
    expect(result.cash).toEqual({ received: 12000, paid: 5000, margin: 7000 });
  });
});
it("Purchase profitability rejects missing permission", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint(async () => profitability(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    {
      missing: "techprojects.profitability.view.workspace",
    },
  );
});
it("Purchase profitability rejects explicit deny", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint(async () => profitability(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    {
      deny: "techprojects.profitability.view.workspace",
    },
  );
});
it("Purchase profitability rejects foreign workspace", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint(async () => profitability(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    { foreign: true },
  );
});
it("Purchase profitability rejects inactive member", async () => {
  await subject(
    async (tx) => {
      await expect(tx.savepoint(async () => profitability(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    { inactive: true },
  );
});
it("does not infer economic access from project or operational allocation access", async () => {
  await subject(async (tx) => rejected(tx, () => profitability(tx), "42501"), { missing: VIEW });
});
it("preserves record scope and restrictive project RLS", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('project',${J})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await rejected(tx, () => profitability(tx), "42501");
  });
});
it("redacts the entire result when a purchase target is hidden", async () => {
  await subject(async (tx) => {
    await save(tx, [
      { projectId: J, basisPoints: 5000, deals: [] },
      { projectId: K, basisPoints: 5000, deals: [] },
    ]);
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('project',${K})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result.status).toBe("restricted");
    expect(result).not.toHaveProperty("contracted");
    expect(result).not.toHaveProperty("finance");
    expect(JSON.stringify(result)).not.toContain(K);
  });
});
it("separates deal child percentage from project percentage without using sales hours", async () => {
  await subject(async (tx) => {
    await save(tx, [
      { projectId: J, basisPoints: 6000, deals: [{ dealId: D, basisPoints: 2500 }] },
      { projectId: K, basisPoints: 4000, deals: [] },
    ]);
    const result = await profitability(tx, true);
    expect(result.contracted.allocatedCost).toBe(2550);
    expect(result.finance.cost).toBe(2550);
    expect(result.finance.margin).toBeNull();
    expect(result.issues).toContain("PARTIAL_ALLOCATION");
  });
});
it("does not allocate purchase cost equally when a deal split is absent", async () => {
  await subject(async (tx) => {
    await save(tx, [{ projectId: J, basisPoints: 10000, deals: [] }]);
    const result = await profitability(tx, true);
    expect(result.contracted.allocatedCost).toBeNull();
    expect(result.issues).toContain("NO_ALLOCATION");
    expect(result.finance.margin).toBeNull();
  });
});
it("keeps missing percentage unknown while preserving explicit zero", async () => {
  await subject(async (tx) => {
    await save(tx, plan(null));
    expect((await profitability(tx)).contracted.allocatedCost).toBeNull();
    await save(tx, plan(0), 1);
    expect((await profitability(tx)).contracted.allocatedCost).toBe(0);
  });
});
it("keeps stale allocation economics unknown instead of recalculating a changed source", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set legal_entity_id=${M} where id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result.issues).toContain("NEEDS_REVIEW");
    expect(result.contracted.allocatedCost).toBeNull();
    expect(result.finance.cost).toBeNull();
    expect(result.finance.margin).toBeNull();
  });
});
it("omits finance when entry permission is missing rather than returning a zero total", async () => {
  await subject(
    async (tx) => {
      await save(tx, fullPlan());
      const result = await profitability(tx);
      expect(result.contracted.allocatedCost).toBe(17000);
      expect(result).not.toHaveProperty("finance");
      expect(result).not.toHaveProperty("cash");
    },
    { missing: "techfinance.entries.view.workspace" },
  );
});
it("keeps financial own scope and hides incomplete monetary totals", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`delete from job_role_permission_overrides where role_id=${R} and permission_key='techfinance.entries.view.workspace'`;
    await tx`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect)values(${W},${R},'techfinance.entries.view.own','grant')`;
    await tx`update financial_entries set owner_id=${O} where direction='payable'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result).not.toHaveProperty("finance");
    expect(result.issues).toContain("FINANCE_UNAVAILABLE");
  });
});
it("honors actual financial restrictive RLS independently of capabilities", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility select 'finance',id from financial_entries where direction='payable'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result).not.toHaveProperty("finance");
    expect(result.issues).toEqual(["FINANCE_UNAVAILABLE"]);
    expect(result).not.toHaveProperty("hiddenCount");
  });
});
it("does not reveal validation categories or currency of an unreadable financial source", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`update financial_entries set currency='USD',amount='NaN'::numeric where id=${RECEIVABLE}`;
    await tx`insert into allocation_fixture_visibility values('finance',${RECEIVABLE})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result).not.toHaveProperty("finance");
    expect(result).not.toHaveProperty("cash");
    expect(result.issues).toEqual(["FINANCE_UNAVAILABLE"]);
    expect(JSON.stringify(result)).not.toContain("USD");
    expect(JSON.stringify(result)).not.toContain("NaN");
  });
});
it("honors hidden or masked monetary fields on entries and payments", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`insert into profitability_fixture_field_rules values('techfinance.entries','amount','masked')`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect(await profitability(tx)).not.toHaveProperty("finance");
    await tx.unsafe("RESET ROLE");
    await tx`delete from profitability_fixture_field_rules`;
    await tx`insert into profitability_fixture_field_rules values('techfinance.payments','amount','hidden')`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result.finance.revenue).toBe(26100);
    expect(result).not.toHaveProperty("cash");
  });
});
it("omits cash if actual payment RLS hides one payment", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility select 'payment',id from financial_payments limit 1`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result).not.toHaveProperty("cash");
    expect(result.finance.margin).toBe(9100);
    expect(result.issues).toContain("PAYMENTS_UNAVAILABLE");
  });
});
it("does not multiply an explicitly project-attributed title by its contract allocation again", async () => {
  await subject(async (tx) => {
    await save(tx, plan(5000));
    await tx.unsafe("RESET ROLE");
    await tx`update financial_entries set project_id=${J} where direction='payable'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result.contracted.allocatedCost).toBe(8500);
    expect(result.finance.cost).toBe(17000);
    expect(result.cash.paid).toBe(5000);
  });
});
it("deduplicates the same title through direct and P13 references", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`insert into finance_reconciliation_private.contract_associations select f.id,${W},${C},finance_reconciliation_private.contract_identity(c)from financial_entries f cross join contracts c where f.direction='payable'and c.id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result.finance.cost).toBe(17000);
    expect(result.cash.paid).toBe(5000);
  });
});
it("keeps competence and cash dates independent and never reads paid_amount as payment truth", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`update financial_entries set competence_date='2026-10-10'where direction='receivable'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result.finance.revenue).toBe(0);
    expect(result.cash.received).toBe(12000);
  });
});
it("keeps currencies separate without inventing an exchange rate", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`update financial_entries set currency='USD'where direction='receivable'`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result.issues).toContain("CURRENCY_MISMATCH");
    expect(result.finance.margin).toBeNull();
  });
});
it("keeps non-finite or missing financial amounts unknown", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    await tx`update financial_entries set amount='NaN'::numeric where id=${RECEIVABLE}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const result = await profitability(tx);
    expect(result.issues).toContain("UNKNOWN_AMOUNT");
    expect(result.finance.revenue).toBeNull();
    expect(result.finance.margin).toBeNull();
    expect(JSON.stringify(result)).not.toContain("NaN");
  });
});
it("preserves a purchased cent across every explicit project share and residual", async () => {
  const third = randomUUID();
  const items = [
    { projectId: J, basisPoints: 3333, deals: [] },
    { projectId: K, basisPoints: 3333, deals: [] },
    { projectId: third, basisPoints: 3334, deals: [] },
  ];
  const [row] =
    await db`select sum(purchase_profitability_private.money_share(0.05,${db.json(items)}::jsonb,p.id,null))amount from unnest(${[J, K, third]}::uuid[])p(id)`;
  expect(Number(row.amount)).toBe(0.05);
});
it("does not expose the private monetary reader or cent allocator to API roles", async () => {
  await subject(async (tx) => {
    await rejected(
      tx,
      () =>
        tx`select purchase_profitability_private.finance_rows(${W},'{}','2026-11-01','2026-11-30')`,
      "42501",
    );
    await rejected(
      tx,
      () => tx`select purchase_profitability_private.money_share(17000,'[]',null,null)`,
      "42501",
    );
  });
});
it("does not write business, P14, signature or financial rows when read repeatedly", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    const snapshot = async () =>
      tx`select jsonb_build_object('finance',(select jsonb_agg(to_jsonb(f)order by id)from financial_entries f),'payments',(select jsonb_agg(to_jsonb(f)order by id)from financial_payments f),'documents',(select jsonb_agg(to_jsonb(f)order by id)from esign_documents f),'contracts',(select jsonb_agg(to_jsonb(f)order by id)from contracts f),'heads',(select jsonb_agg(to_jsonb(f))from purchase_allocations_private.heads f))v`;
    const before = await snapshot();
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await profitability(tx);
    await profitability(tx);
    await tx.unsafe("RESET ROLE");
    expect(await snapshot()).toEqual(before);
  });
});

it("keeps the maximum 50-project 200-distinct-deal plan with 1000 titles inside eight seconds", async () => {
  await subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    const projects = Array.from({ length: 50 }, () => randomUUID());
    const deals = [D, ...Array.from({ length: 199 }, () => randomUUID())];
    const seed = deals
      .slice(1)
      .map((deal, index) => ({ deal, sale: randomUUID(), name: "Scale " + index }));
    await tx`insert into deals(id,workspace_id,owner_id,name,company_id,legal_entity_id)select(x.value->>'deal')::uuid,${W},${U},x.value->>'name',${CUSTOMER},${L} from jsonb_array_elements(${tx.json(seed)}::jsonb)x`;
    await tx`insert into contracts(id,workspace_id,owner_id,role,legal_entity_id,counterparty_company_id,currency,title,deal_id)select(x.value->>'sale')::uuid,${W},${U},'provider',${L},${CUSTOMER},'BRL','Synthetic scale sale',(x.value->>'deal')::uuid from jsonb_array_elements(${tx.json(seed)}::jsonb)x`;
    await tx.unsafe(
      "ALTER TABLE contract_purchase_sales DISABLE TRIGGER purchase_sales_integrity_guard",
    );
    try {
      await tx`insert into contract_purchase_sales(workspace_id,purchase_contract_id,sale_contract_id,created_by)select ${W},${C},(x.value->>'sale')::uuid,${U} from jsonb_array_elements(${tx.json(seed)}::jsonb)x`;
    } finally {
      await tx.unsafe(
        "ALTER TABLE contract_purchase_sales ENABLE TRIGGER purchase_sales_integrity_guard",
      );
    }
    const items = projects.map((projectId, index) => ({
      projectId,
      basisPoints: 200,
      deals: deals.slice(index * 4, index * 4 + 4).map((dealId) => ({ dealId, basisPoints: 2500 })),
    }));
    for (const item of items) {
      await tx`insert into projects(id,workspace_id,owner_id,name,status,contract_id,deal_id,company_id)values(${item.projectId},${W},${U},'Synthetic scale project','active',${S},${D},${CUSTOMER})`;
      await tx`insert into project_deal_links(workspace_id,project_id,deal_id,delivery_group_key)select ${W},${item.projectId},id,${"profit-" + item.projectId} from deals where id=any(${item.deals.map((d) => d.dealId)}::uuid[])`;
    }
    const revision = randomUUID();
    await tx`insert into purchase_allocations_private.revisions(id,workspace_id,purchase_id,revision,actor_id,request_id,request_fingerprint,reason,items,graph_stamp)select ${revision},${W},${C},1,${U},gen_random_uuid(),repeat('a',64),'Synthetic authorized baseline',${tx.json(items)}::jsonb,purchase_allocations_private.graph_stamp(c,${tx.json(items)}::jsonb)from contracts c where id=${C}`;
    await tx`insert into purchase_allocations_private.heads values(${C},${W},${revision})`;
    await tx`insert into financial_entries(id,workspace_id,owner_id,contract_id,direction,amount,legal_entity_id,counterparty_company_id)select gen_random_uuid(),${W},${U},${C},'payable',100,${L},${V} from generate_series(1,1000)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await tx`select set_config('statement_timeout','8000',true)`;
    const start = performance.now();
    const result = (
      await tx`select purchase_profitability(${projects[0]},null,'2026-11-01','2026-11-30','BRL')result`
    )[0].result;
    const milliseconds = Math.round(performance.now() - start);
    const metricsFile = process.env.TECHERP_P15_METRICS_FILE;
    if (metricsFile) {
      if (
        !metricsFile.endsWith(
          "/outputs/commercial-purchase-packages15-19-2026-11-30/qa/p15-max-metrics.json",
        )
      )
        throw Error("Only the scoped QA metrics output is allowed");
      writeFileSync(
        metricsFile,
        JSON.stringify({
          projects: 50,
          distinctDeals: 200,
          titles: 1001,
          milliseconds,
          statementBudgetMs: 8000,
          jit: "on",
          productionWrites: 0,
        }) + "\n",
      );
    }
    console.info(
      "P15 maximum source measurements",
      JSON.stringify({ projects: 50, distinctDeals: 200, titles: 1001, milliseconds }),
    );
    expect(milliseconds).toBeLessThan(8000);
    expect(result.status).toBe("complete");
    expect(result.contracted.allocatedCost).toBe(340);
    expect(result.finance.cost).toBe(2340);
  });
}, 20000);

async function integratedSchedule(tx: postgres.TransactionSql, duration = 20, revision = 0) {
  const calendar = (
    await tx`select business_calendar_save(null,0,${randomUUID()},'Explicit synthetic calendar',${tx.json({ name: "Synthetic weekdays", timeZone: "America/Sao_Paulo", weekdays: [1, 2, 3, 4, 5], exceptions: [{ date: "2026-11-20", isWorking: false, label: "Explicit synthetic exception" }], confirmed: true })}::jsonb)result`
  )[0].result;
  const schedulePlan = {
    startOn: "2026-11-17",
    includeStartDay: true,
    items: [
      {
        id: randomUUID(),
        label: "Synthetic delivery",
        offsetBusinessDays: 0,
        durationBusinessDays: duration,
      },
    ],
  };
  const preview = (
    await tx`select contract_schedule_preview(${C},${calendar.revisionId},${tx.json(schedulePlan)}::jsonb)result`
  )[0].result;
  const schedule = (
    await tx`select contract_schedule_save(${C},${calendar.revisionId},${tx.json(schedulePlan)}::jsonb,${revision},${randomUUID()},'Explicit synthetic schedule',${preview.previewHash})result`
  )[0].result;
  return { schedule, preview };
}
const integratedContext = async (tx: postgres.TransactionSql) =>
  (await tx`select contract_operational_context(${C},'America/Sao_Paulo')result`)[0].result;
async function integratedTransition(
  tx: postgres.TransactionSql,
  action: string,
  date: string,
  context?: { revision: number; sourceHash: string },
) {
  const current = context ?? (await integratedContext(tx));
  return (
    await tx`select contract_operational_transition(${C},${current.revision},${current.sourceHash},${randomUUID()},${action},${date},'America/Sao_Paulo',${U},'Explicit synthetic operational decision')result`
  )[0].result;
}
it("P19 integrates 170-hour purchase, explicit calendar, operational decisions and attributed profitability without canonical writes", async () => {
  await subject(async (tx) => {
    await save(tx, fullPlan());
    await tx.unsafe("RESET ROLE");
    const snapshot = async () =>
      tx`select jsonb_build_object('contracts',(select jsonb_agg(to_jsonb(x)order by id)from contracts x),'finance',(select jsonb_agg(to_jsonb(x)order by id)from financial_entries x),'payments',(select jsonb_agg(to_jsonb(x)order by id)from financial_payments x),'signed',(select jsonb_agg(to_jsonb(x)order by id)from esign_documents x),'attachments',(select jsonb_agg(to_jsonb(x)order by id)from contract_attachments x))result`;
    const before = await snapshot();
    await tx.unsafe("SET LOCAL ROLE authenticated");
    const regularization = (
      await tx`select contract_purchase_regularization_context(${C})result`
    )[0].result;
    const conditions = {
      hours: 170,
      businessDays: 20,
      startsOn: "2026-11-17",
      endsOn: "2026-12-15",
      sourceReference: "Synthetic source reviewed explicitly",
      notes: "Internal technical preparation only",
      payments: [
        { id: randomUUID(), basisPoints: 5000, expectedOn: "2026-11-30" },
        { id: randomUUID(), basisPoints: 5000, expectedOn: "2026-12-15" },
      ],
    };
    const prepared = (
      await tx`select contract_purchase_regularization_save(${C},0,${regularization.sourceStamp},${randomUUID()},'Synthetic purchase terms explicitly checked',true,${tx.json(conditions)}::jsonb)result`
    )[0].result;
    expect(prepared.confirmed).toBe(true);
    expect(prepared.data.hours).toBe(170);
    const { preview, schedule } = await integratedSchedule(tx);
    expect(preview.computed.endsOn).toBe("2026-12-15");
    expect(schedule.revision).toBe(1);
    for (const [action, date, state] of [
      ["release", "2026-11-17", "released"],
      ["start", "2026-11-18", "in_progress"],
      ["suspend", "2026-11-19", "suspended"],
      ["resume", "2026-11-23", "in_progress"],
    ])
      expect((await integratedTransition(tx, action, date)).state).toBe(state);
    const result = await profitability(tx);
    expect(result.finance.margin).toBe(9100);
    expect(result.cash.margin).toBe(7000);
    expect(
      (await tx`select contract_purchase_regularization_context(${C})result`)[0].result.confirmed,
    ).toBe(true);
    await tx.unsafe("RESET ROLE");
    expect(await snapshot()).toEqual(before);
    expect(
      (await tx`select count(*)::integer n from operational_execution_private.events`)[0].n,
    ).toBe(4);
  });
});
it("P19 rejects an operational decision whose P16 schedule source changed", async () => {
  await subject(async (tx) => {
    await integratedSchedule(tx);
    const old = await integratedContext(tx);
    await integratedSchedule(tx, 21, 1);
    await expect(
      tx.savepoint(async () => integratedTransition(tx, "release", "2026-11-17", old)),
    ).rejects.toMatchObject({ code: "40001" });
    expect((await integratedContext(tx)).revision).toBe(0);
  });
});
it.each([
  ["foreign workspace", { foreign: true }],
  ["inactive member", { inactive: true }],
  ["explicit deny", { deny: "techcontracts.operational_execution.manage.workspace" }],
] as const)("P19 preserves integrated rejection for %s", async (_, options) => {
  await subject(async (tx) => {
    await expect(
      tx.savepoint(async () =>
        integratedTransition(tx, "release", "2026-11-17", {
          revision: 0,
          sourceHash: "a".repeat(64),
        }),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  }, options);
});
