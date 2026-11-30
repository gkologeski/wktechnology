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
const container = "techerp-regularization-ci-" + randomUUID();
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
  await db.unsafe(
    `CREATE TABLE contract_purchase_proposals(id uuid PRIMARY KEY, workspace_id uuid, contract_id uuid, version integer, status text, attachment_id uuid, sha256 text)`,
  );
  await db.unsafe(
    readFileSync("drizzle/migrations/0510_purchase_assisted_regularization.sql", "utf8"),
  );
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
  "techcontracts.purchase_regularization.view.workspace",
  "techcontracts.purchase_regularization.manage.workspace",
  "techcontracts.purchase_proposals.view.workspace",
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
  const rollback = Error("regularization fixture rollback");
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

const conditions = () => ({
  hours: 170,
  businessDays: 20,
  startsOn: "2026-11-17",
  endsOn: "2026-12-15",
  sourceReference: "Synthetic agreed source, not a real contract",
  notes: "Only the supplier's own conditions.",
  payments: [
    { id: randomUUID(), basisPoints: 5000, expectedOn: "2026-12-04" },
    { id: randomUUID(), basisPoints: 5000, expectedOn: "2026-12-21" },
  ],
});
const getPreparation = async (tx: postgres.TransactionSql) =>
  (await tx`select contract_purchase_regularization_context(${C}) result`)[0].result;
const record = async (
  tx: postgres.TransactionSql,
  data = conditions(),
  expected = 0,
  stamp?: string,
  request = randomUUID(),
  confirmed = true,
) => {
  const actualStamp = stamp ?? String((await getPreparation(tx)).sourceStamp);
  return (
    await tx`select contract_purchase_regularization_save(${C},${expected},${actualStamp},${request},'Explicit source review only',${confirmed},${tx.json(data)}::jsonb) result`
  )[0].result;
};
async function reject(
  tx: postgres.TransactionSql,
  operation: () => Promise<unknown>,
  code = "42501",
) {
  await expect(tx.savepoint(operation)).rejects.toMatchObject({ code });
}

it("allows authorized preparation without changing documents, finance, origin or allocation", async () => {
  const [before] =
    await db`select md5((select jsonb_agg(to_jsonb(c) order by id)::text from contracts c)) contracts,md5((select jsonb_agg(to_jsonb(f) order by id)::text from financial_entries f)) finance,md5((select jsonb_agg(to_jsonb(e) order by id)::text from esign_documents e)) signature`;
  await subject(async (tx) => {
    const result = await record(tx);
    expect(result.revision).toBe(1);
    expect(result.confirmed).toBe(true);
    expect(result.data.hours).toBe(170);
    expect(result.history[0].actorId).toBe(U);
    expect(result.document.status).toBe("awaiting_signature");
    expect(JSON.stringify(result)).not.toContain("CUSTOMER_PRICE_SECRET");
    await tx.unsafe("RESET ROLE");
    expect(
      (await tx`select count(*)::integer n from purchase_allocations_private.revisions`)[0].n,
    ).toBe(0);
    expect(
      (
        await tx`select md5((select jsonb_agg(to_jsonb(c) order by id)::text from contracts c)) contracts,md5((select jsonb_agg(to_jsonb(f) order by id)::text from financial_entries f)) finance,md5((select jsonb_agg(to_jsonb(e) order by id)::text from esign_documents e)) signature`
      )[0],
    ).toEqual(before);
  });
});
it("denies preparation without the dedicated view key", async () =>
  subject(
    async (tx) => {
      await expect(tx.savepoint(async () => getPreparation(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    { missing: "techcontracts.purchase_regularization.view.workspace" },
  ));
it("honors explicit deny despite a second grant", async () =>
  subject(
    async (tx) => {
      await expect(tx.savepoint(async () => getPreparation(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    { deny: "techcontracts.purchase_regularization.view.workspace" },
  ));
it("denies preparation from another active workspace", async () =>
  subject(
    async (tx) => {
      await expect(tx.savepoint(async () => getPreparation(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    { foreign: true },
  ));
it("denies an inactive member with otherwise valid permissions", async () =>
  subject(
    async (tx) => {
      await expect(tx.savepoint(async () => getPreparation(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    { inactive: true },
  ));
it("does not expose negotiation notes without purchase-content view", async () =>
  subject(
    async (tx) => {
      await expect(tx.savepoint(async () => getPreparation(tx))).rejects.toMatchObject({
        code: "42501",
      });
    },
    { missing: "techcontracts.purchase_proposals.view.workspace" },
  ));
it("separates view from the permission to record preparation", async () =>
  subject(
    async (tx) => {
      const ctx = await getPreparation(tx);
      expect(ctx.canManage).toBe(false);
      await reject(tx, () => record(tx));
    },
    { missing: "techcontracts.purchase_regularization.manage.workspace" },
  ));
it("denies read-only view writes", async () =>
  subject(
    async (tx) => {
      await reject(tx, () => record(tx));
    },
    { readOnly: true },
  ));
it("keeps restrictive contract SELECT RLS even with broad workspace keys", async () =>
  subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('contract',${C})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await expect(tx.savepoint(async () => getPreparation(tx))).rejects.toMatchObject({
      code: "42501",
    });
  }));
it("keeps restrictive contract UPDATE RLS when recording a new revision", async () =>
  subject(async (tx) => {
    await tx.unsafe("RESET ROLE");
    await tx`insert into allocation_fixture_visibility values('contract_update',${C})`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    await reject(tx, () => record(tx));
  }));
it("replays the same request once and rejects changed request contents", async () =>
  subject(async (tx) => {
    const stamp = (await getPreparation(tx)).sourceStamp,
      data = conditions(),
      request = randomUUID();
    expect((await record(tx, data, 0, stamp, request)).revision).toBe(1);
    expect((await record(tx, data, 0, stamp, request)).revision).toBe(1);
    await reject(tx, () => record(tx, { ...data, hours: 169 }, 0, stamp, request), "40001");
    await reject(tx, () => record(tx, data, 0, stamp), "40001");
  }));
it("invalidates prepared conditions after the contract source changes", async () =>
  subject(async (tx) => {
    const original = await getPreparation(tx);
    await record(tx);
    await tx.unsafe("RESET ROLE");
    await tx`update contracts set title='Changed by another editor' where id=${C}`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await getPreparation(tx)).needsReview).toBe(true);
    await reject(tx, () => record(tx, conditions(), 1, original.sourceStamp), "40001");
  }));
it("invalidates preparation when an annex version is added", async () =>
  subject(async (tx) => {
    await record(tx);
    await tx.unsafe("RESET ROLE");
    await tx`insert into contract_purchase_proposals(id,workspace_id,contract_id,version,status) values(${randomUUID()},${W},${C},1,'draft')`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
    expect((await getPreparation(tx)).needsReview).toBe(true);
  }));
it("preserves incomplete preparation without falsely confirming it", async () =>
  subject(async (tx) => {
    const data = { ...conditions(), hours: null, payments: [] } as unknown as ReturnType<
      typeof conditions
    >;
    await reject(tx, () => record(tx, data), "22023");
    const result = await record(tx, data, 0, undefined, randomUUID(), false);
    expect(result.confirmed).toBe(false);
    expect(result.data.hours).toBeNull();
  }));
it("rejects the old 135-percent allocation and unknown economic fields", async () =>
  subject(async (tx) => {
    const data = conditions();
    data.payments[1].basisPoints = 8500;
    await reject(tx, () => record(tx, data), "22023");
    await reject(
      tx,
      () => record(tx, { ...conditions(), clientPrice: 999999 } as ReturnType<typeof conditions>),
      "22023",
    );
  }));
it("keeps preparation history and helper functions inaccessible through raw API", async () =>
  subject(async (tx) => {
    await record(tx);
    await reject(tx, () => tx`select * from purchase_regularization_private.revisions`);
    await reject(tx, () => tx`select purchase_regularization_private.source_stamp(${C})`);
    await reject(tx, () => tx`select purchase_regularization_private.actor(${C},false)`);
    await tx.unsafe("RESET ROLE");
    await reject(
      tx,
      () => tx`update purchase_regularization_private.revisions set confirmed=false`,
    );
  }));
it("never treats a sale as a supplier preparation", async () =>
  subject(async (tx) => {
    await reject(tx, () => tx`select contract_purchase_regularization_context(${S})`);
  }));

it("replays a committed preparation after its response is lost across a new connection", async () => {
  const first = postgres(clientOptions),
    retry = postgres(clientOptions);
  const data = conditions(),
    operation = randomUUID();
  const login = async (tx: postgres.TransactionSql) => {
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: U, role: "authenticated" })},true)`;
    await tx.unsafe("SET LOCAL ROLE authenticated");
  };
  try {
    for (const key of keys)
      await db`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
    const stamp = await first.begin(async (tx) => {
      await login(tx);
      return String((await getPreparation(tx)).sourceStamp);
    });
    const [before] =
      await db`select md5((select jsonb_agg(to_jsonb(c) order by id)::text from contracts c)) contracts,md5((select jsonb_agg(to_jsonb(f) order by id)::text from financial_entries f)) finance,md5((select jsonb_agg(to_jsonb(e) order by id)::text from esign_documents e)) signature`;
    // Deliberately discard the successful response. The next connection knows
    // only the original command identity, as after an interrupted transport.
    await first.begin(async (tx) => {
      await login(tx);
      await record(tx, data, 0, stamp, operation);
    });
    const replay = await retry.begin(async (tx) => {
      await login(tx);
      return record(tx, data, 0, stamp, operation);
    });
    expect(replay).toMatchObject({ revision: 1, confirmed: true, data });
    expect(replay.history).toHaveLength(1);
    expect(
      (
        await db`select count(*)::int n from purchase_regularization_private.revisions where contract_id=${C}`
      )[0].n,
    ).toBe(1);
    const [after] =
      await db`select md5((select jsonb_agg(to_jsonb(c) order by id)::text from contracts c)) contracts,md5((select jsonb_agg(to_jsonb(f) order by id)::text from financial_entries f)) finance,md5((select jsonb_agg(to_jsonb(e) order by id)::text from esign_documents e)) signature`;
    expect(after).toEqual(before);
  } finally {
    await Promise.all([first.end(), retry.end()]);
    // Only this disposable cluster is cleared; production history is immutable.
    await db.unsafe(
      "TRUNCATE purchase_regularization_private.heads,purchase_regularization_private.revisions",
    );
    await db`delete from job_role_permission_overrides where role_id=${R}`;
  }
}, 15000);

it("serializes two preparation writers so one expected revision wins without losing conditions", async () => {
  const first = postgres(clientOptions),
    second = postgres(clientOptions);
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
  const data = conditions();
  try {
    for (const key of keys)
      await db`insert into job_role_permission_overrides(workspace_id,role_id,permission_key,effect) values(${W},${R},${key},'grant')`;
    const stamp = await db.begin(async (tx) => {
      await login(tx);
      return String((await getPreparation(tx)).sourceStamp);
    });
    const winner = first.begin(async (tx) => {
      await login(tx);
      const result = await record(tx, data, 0, stamp);
      locked();
      await releaseSignal;
      return result;
    });
    await Promise.race([lockedSignal, winner.then(() => undefined)]);
    let pid = 0;
    const stale = second.begin(async (tx) => {
      await login(tx);
      pid = (await tx`select pg_backend_pid() pid`)[0].pid;
      return record(tx, { ...data, hours: 169 }, 0, stamp);
    });
    const settled = stale.then(
      (value) => ({ value, error: null }),
      (error) => ({ value: null, error }),
    );
    let observed = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (pid && (await db`select cardinality(pg_blocking_pids(${pid}))>0 waiting`)[0].waiting) {
        observed = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(observed).toBe(true);
    release();
    expect(await winner).toMatchObject({ revision: 1, data });
    expect((await settled).error).toMatchObject({ code: "40001" });
    const current = await first.begin(async (tx) => {
      await login(tx);
      return getPreparation(tx);
    });
    expect(current).toMatchObject({ revision: 1, data });
    expect(
      (
        await db`select count(*)::int n from purchase_regularization_private.revisions where contract_id=${C}`
      )[0].n,
    ).toBe(1);
  } finally {
    release?.();
    await Promise.all([first.end(), second.end()]);
    await db.unsafe(
      "TRUNCATE purchase_regularization_private.heads,purchase_regularization_private.revisions",
    );
    await db`delete from job_role_permission_overrides where role_id=${R}`;
  }
}, 15000);
